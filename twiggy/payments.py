"""Stripe-hosted, test-mode Checkout with server-verified manual capture."""
import os
import re
import time
from urllib.parse import urlparse

import httpx
import stripe
from fastapi import Depends, Request
from pydantic import Field
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from . import commerce as c, db, schemas as s


class StartInput(s.PlaceInput):
    origin: str = Field(max_length=250)


class FinishInput(s.Input):
    session_id: str = Field(pattern=r"^cs_test_[A-Za-z0-9_]+$", max_length=200)


class StartResult(s.Input):
    checkout_url: str


class StripeTestGateway:
    mode = "stripe_test"

    def __init__(self, key):
        self.key = key

    def request(self, method, path, *, data=None, params=None, idempotency_key=None):
        headers = {"Stripe-Version": "2024-06-20"}
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        try:
            response = httpx.request(method, f"https://api.stripe.com/v1{path}", auth=(self.key, ""),
                                     data=data, params=params, headers=headers, timeout=6)
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict):
                raise ValueError("Unexpected response")
            return result
        except (httpx.HTTPError, ValueError):
            raise c.Problem("Stripe test checkout is unavailable. You can retry the same checkout.", 502) from None

    def start(self, amount, origin, proof):
        return self.request("POST", "/checkout/sessions", data={
            "mode": "payment",
            "payment_method_types[0]": "card",
            "payment_intent_data[capture_method]": "manual",
            "line_items[0][price_data][currency]": "inr",
            "line_items[0][price_data][unit_amount]": str(amount),
            "line_items[0][price_data][product_data][name]": "Twiggy Genie test order",
            "line_items[0][quantity]": "1",
            "success_url": f"{origin}/?payment_session={{CHECKOUT_SESSION_ID}}",
            "cancel_url": f"{origin}/?payment_cancelled=1",
        }, idempotency_key=f"twiggy-checkout-{proof}")

    def inspect(self, checkout_id):
        return self.request("GET", f"/checkout/sessions/{checkout_id}", params={"expand[]": "payment_intent"})

    def capture(self, intent_id, amount):
        return self.request("POST", f"/payment_intents/{intent_id}/capture",
                            data={"amount_to_capture": str(amount)}, idempotency_key=f"twiggy-capture-{intent_id}")


def gateway_from_env():
    key = os.getenv("STRIPE_SECRET_KEY", "")
    if key.startswith(("sk_test_", "rk_test_")) and os.getenv("STRIPE_WEBHOOK_SECRET", "").startswith("whsec_"):
        return StripeTestGateway(key)
    return False if key else None


def valid_origin(origin, allowed):
    if origin in allowed:
        return True
    # Make dev previews have a generated host. Only allow their exact HTTPS origin.
    return bool(re.fullmatch(r"https://app-[a-z0-9]+\.makeproxy-c\.figma\.site", origin))


def begin(engine, gateway, uid, body, origins, supplied_origin):
    if not valid_origin(body.origin, origins) or (supplied_origin and supplied_origin != body.origin):
        raise c.Problem("Checkout return origin is not allowed", 403)
    with db.transaction(engine, uid, lock=True) as session:
        c.ensure_checkout_idle(session, uid)
        user = session.get(db.User, uid)
        if len(user.profile.get("address", "").strip()) < 8:
            raise c.Problem("Save your delivery address before starting payment")
        proof = c.validate_confirmation(session, user, c.digest(body.confirmation_id), body.confirm_high_value)
        attempt = session.get(db.PaymentAttempt, proof.digest)
        if attempt:
            return {"checkout_url": attempt.checkout_url}
        amount = proof.snapshot["total"] * 100  # Stripe expects paise for INR.
        checkout = gateway.start(amount, body.origin, proof.digest)
        url, checkout_id = checkout.get("url", ""), checkout.get("id", "")
        parsed = urlparse(url)
        if (not re.fullmatch(r"cs_test_[A-Za-z0-9_]+", checkout_id)
                or parsed.scheme != "https" or parsed.netloc != "checkout.stripe.com"):
            raise c.Problem("Stripe did not create a valid test checkout", 502)
        session.add(db.PaymentAttempt(confirmation_digest=proof.digest, user_id=uid, checkout_id=checkout_id,
                                      checkout_url=url, amount=amount, status="started"))
        return {"checkout_url": url}


def paid_intent(intent, attempt):
    return (intent.get("id") == attempt.intent_id and intent.get("status") == "succeeded"
            and intent.get("currency") == "inr" and intent.get("amount_received") == attempt.amount
            and intent.get("livemode") is False)


def owned_attempt(session, uid, checkout_id):
    attempt = session.scalar(select(db.PaymentAttempt).where(db.PaymentAttempt.user_id == uid,
                                                            db.PaymentAttempt.checkout_id == checkout_id))
    if not attempt:
        raise c.Problem("Payment session not found for this account", 404)
    return attempt


def completed_order(session, attempt):
    order = session.scalar(select(db.Order).where(db.Order.confirmation_digest == attempt.confirmation_digest,
                                                 db.Order.user_id == attempt.user_id))
    if not order:
        raise c.Problem("Payment is still being reconciled", 409)
    return c.order_view(order)


def finish(engine, gateway, uid, checkout_id):
    with db.transaction(engine) as session:
        attempt = owned_attempt(session, uid, checkout_id)
        if attempt.status == "paid":
            return completed_order(session, attempt)
        if attempt.status == "released":
            raise c.Problem("The payment was not captured. Start with a new order preview.", 409)

    remote = gateway.inspect(checkout_id)
    intent = remote.get("payment_intent")
    if (remote.get("id") != checkout_id or remote.get("status") != "complete" or remote.get("livemode") is not False
            or not isinstance(intent, dict) or intent.get("livemode") is not False
            or intent.get("currency") != "inr" or intent.get("capture_method") != "manual"
            or not re.fullmatch(r"pi_[A-Za-z0-9_]+", str(intent.get("id", "")))):
        raise c.Problem("Stripe has not reported a completed test authorization", 409)

    # Persist an owner-bound reservation before contacting Stripe to capture.
    # A lost capture response can then be reconciled safely with the same session.
    released = False
    with db.transaction(engine, uid, lock=True) as session:
        attempt = owned_attempt(session, uid, checkout_id)
        if attempt.status == "paid":
            return completed_order(session, attempt)
        if attempt.status == "released":
            raise c.Problem("Start with a new order preview", 409)
        if remote.get("amount_total") != attempt.amount or intent.get("amount") != attempt.amount:
            raise c.Problem("The authorized amount does not match this order", 409)
        if attempt.status == "started":
            if intent.get("status") != "requires_capture" or intent.get("amount_capturable") != attempt.amount:
                raise c.Problem("Stripe has not authorized the expected amount", 409)
            c.ensure_checkout_idle(session, uid)
            user = session.get(db.User, uid)
            proof = c.validate_confirmation(session, user, attempt.confirmation_digest, True)
            proof.consumed = True
            attempt.intent_id, attempt.status, attempt.reserved_at = intent["id"], "reserved", time.time()
        elif attempt.intent_id != intent["id"]:
            raise c.Problem("Payment session does not match this reservation", 409)
        elif intent.get("status") in {"canceled", "requires_payment_method"}:
            attempt.status = "released"
            released = True
    if released:
        raise c.Problem("Stripe did not capture the payment. Preview your order again.", 409)

    with db.transaction(engine, uid, lock=True) as session:
        attempt = owned_attempt(session, uid, checkout_id)
        if attempt.status == "paid":
            return completed_order(session, attempt)
        if attempt.status != "reserved":
            raise c.Problem("The payment reservation is no longer active", 409)
        if intent.get("status") == "requires_capture" and not paid_intent(intent, attempt):
            intent = gateway.capture(attempt.intent_id, attempt.amount)
        if not paid_intent(intent, attempt):
            raise c.Problem("Stripe has not confirmed capture. Check the same payment again.", 409)
        attempt.status = "paid"
        return c.record_order(session, session.get(db.User, uid), session.get(db.Confirmation, attempt.confirmation_digest),
                              payment_mode="stripe_test")


def handle_event(engine, gateway, event):
    event_type = event["type"]
    if event["livemode"] is not False or event_type not in {
        "checkout.session.completed", "payment_intent.succeeded", "payment_intent.canceled"
    }:
        return
    obj = event["data"]["object"]
    field = db.PaymentAttempt.checkout_id if event_type == "checkout.session.completed" else db.PaymentAttempt.intent_id
    with db.transaction(engine) as session:
        attempt = session.scalar(select(db.PaymentAttempt).where(field == obj["id"]))
        if not attempt:
            return
        uid, checkout_id = attempt.user_id, attempt.checkout_id
    if event_type == "payment_intent.canceled":
        with db.transaction(engine, uid, lock=True) as session:
            attempt = owned_attempt(session, uid, checkout_id)
            if attempt.status == "reserved" and attempt.intent_id == obj["id"] and obj["status"] == "canceled":
                attempt.status = "released"
        return
    try:
        finish(engine, gateway, uid, checkout_id)
    except c.Problem as exc:
        # A stale preview or declined authorization cannot be captured. Stripe
        # retries transient gateway errors; duplicate events use the same attempt.
        if exc.status != 409:
            raise


def demo_checkout(engine, uid, body):
    confirmation_digest = c.digest(body.confirmation_id)
    with db.transaction(engine, uid, lock=True) as session:
        existing = session.scalar(select(db.Order).where(db.Order.user_id == uid, db.Order.confirmation_digest == confirmation_digest))
        if existing and existing.snapshot.get("payment_mode") == "demo":
            return c.order_view(existing)
        c.ensure_checkout_idle(session, uid)
        user = session.get(db.User, uid)
        if len(user.profile.get("address", "").strip()) < 8:
            raise c.Problem("Save your delivery address before confirming the demo payment")
        proof = c.validate_confirmation(session, user, confirmation_digest, body.confirm_high_value)
        return c.record_order(session, user, proof, payment_mode="demo")


def register_payments(app, engine, current, rate_limit, origins, gateway, allow_demo):
    webhook_secret = os.getenv("STRIPE_WEBHOOK_SECRET", "")

    @app.get("/api/payments/config")
    def config():
        return {"mode": gateway.mode if gateway else "demo" if allow_demo else "unavailable"}

    @app.post("/api/payments/demo", response_model=s.OrderView)
    def demo(body: s.PlaceInput, request: Request, uid=Depends(current)):
        if not allow_demo or gateway is not None:
            raise c.Problem("Demo payment is disabled on this service", 503)
        rate_limit(request, "payment-demo", 20)
        return demo_checkout(engine, uid, body)

    @app.post("/api/payments/start", response_model=StartResult)
    def start(body: StartInput, request: Request, uid=Depends(current)):
        if not gateway:
            raise c.Problem("Stripe test checkout is not configured", 503)
        rate_limit(request, "payment-start", 20)
        return begin(engine, gateway, uid, body, origins, request.headers.get("origin"))

    @app.post("/api/payments/finish", response_model=s.OrderView)
    def reconcile(body: FinishInput, request: Request, uid=Depends(current)):
        if not gateway:
            raise c.Problem("Stripe test checkout is not configured", 503)
        rate_limit(request, "payment-finish", 30)
        return finish(engine, gateway, uid, body.session_id)

    @app.post("/api/payments/webhook")
    async def webhook(request: Request):
        if not gateway or not webhook_secret:
            raise c.Problem("Stripe webhook is not configured", 503)
        payload = bytearray()
        async for chunk in request.stream():
            if len(payload) + len(chunk) > 256_000:
                raise c.Problem("Webhook payload is too large", 413)
            payload.extend(chunk)
        try:
            event = stripe.Webhook.construct_event(bytes(payload), request.headers.get("Stripe-Signature", ""), webhook_secret)
        except (ValueError, stripe.SignatureVerificationError):
            raise c.Problem("Invalid Stripe webhook signature or payload", 400) from None
        await run_in_threadpool(handle_event, engine, gateway, event)
        return {"received": True}
