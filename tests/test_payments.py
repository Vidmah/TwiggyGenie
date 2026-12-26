import hashlib
import hmac
import json
import time

from fastapi.testclient import TestClient
import pytest

from twiggy import commerce as c, db
from twiggy.api import create_app


ORIGIN = "http://localhost:3000"
WEBHOOK_SECRET = "whsec_fixture_only"


class TestGatewayStub:
    __test__ = False
    mode = "stripe_test"

    def __init__(self):
        self.sessions = {}
        self.capture_calls = 0
        self.lose_response = False

    def start(self, amount, origin, proof):
        checkout_id = f"cs_test_{proof}"
        self.sessions[checkout_id] = {
            "id": checkout_id, "status": "open", "livemode": False, "amount_total": amount,
            "payment_intent": {"id": f"pi_{proof}", "status": "requires_capture", "currency": "inr",
                               "amount": amount, "amount_capturable": amount,
                               "capture_method": "manual", "livemode": False},
        }
        return {"id": checkout_id, "url": f"https://checkout.stripe.com/c/pay/{checkout_id}"}

    def inspect(self, checkout_id):
        return self.sessions[checkout_id]

    def capture(self, intent_id, amount):
        self.capture_calls += 1
        intent = next(item["payment_intent"] for item in self.sessions.values() if item["payment_intent"]["id"] == intent_id)
        intent.update(status="succeeded", amount_received=amount)
        if self.lose_response:
            raise c.Problem("Gateway response interrupted", 502)
        return intent


@pytest.fixture
def checkout_service(tmp_path, monkeypatch):
    monkeypatch.setenv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET)
    monkeypatch.setenv("CORS_ORIGINS", ORIGIN)
    gateway = TestGatewayStub()
    engine = db.make_engine(f"sqlite:///{tmp_path}/checkout.sqlite3")
    with TestClient(create_app(engine, evaluation=True, stripe_gateway=gateway)) as client:
        yield client, gateway
    engine.dispose()


def account(client):
    result = client.post("/api/eval/token", json={"city": "Bengaluru", "diet": "veg", "allergens": []})
    return {"Authorization": f"Bearer {result.json()['token']}"}


def address(client, headers, **overrides):
    return client.put("/api/delivery/address", headers=headers, json={
        "city": "Bengaluru", "address": "12 Main Street, Bengaluru", **overrides,
    })


def preview(client, headers, quantity=1):
    assert client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": quantity}).is_success
    result = client.post("/api/orders/preview", headers=headers, json={})
    assert result.is_success
    return result.json()


def begin(client, headers, review, **kwargs):
    return client.post("/api/payments/start", headers=headers, json={
        "confirmation_id": review["confirmation_id"], "origin": ORIGIN, **kwargs,
    })


def finish(client, headers, session_id):
    return client.post("/api/payments/finish", headers=headers, json={"session_id": session_id})


def send_event(client, session_id, signed=True):
    now = int(time.time())
    payload = json.dumps({
        "id": "evt_test_fixture", "object": "event", "livemode": False, "type": "checkout.session.completed",
        "data": {"object": {"id": session_id}},
    }).encode()
    signature = hmac.new(WEBHOOK_SECRET.encode(), str(now).encode() + b"." + payload, hashlib.sha256).hexdigest()
    return client.post("/api/payments/webhook", content=payload,
                       headers={"Stripe-Signature": f"t={now},v1={signature if signed else 'invalid'}"})


def test_delivery_validation_and_gateway_required(checkout_service):
    client, gateway = checkout_service
    headers = account(client)
    review = preview(client, headers)
    assert begin(client, headers, review).status_code == 400
    assert address(client, headers, city="Mumbai").status_code == 409
    assert address(client, headers, address="short").status_code == 422
    assert address(client, headers, location={"lat": 0, "lng": 0}).status_code == 400
    location = {"lat": 12.9716, "lng": 77.5946}
    assert client.post("/api/delivery/detect", headers=headers, json=location).json() == {"city": "Bengaluru", "serviceable": True}
    assert address(client, headers, location=location).json()["lat"] == location["lat"]
    assert client.get("/api/profile", headers=headers).json()["address"] == "12 Main Street, Bengaluru"
    assert begin(client, headers, review).status_code == 409  # Address change invalidated the quote.
    for path in ("/api/orders/place", "/api/genie/confirm"):
        assert client.post(path, headers=headers, json={"confirmation_id": review["confirmation_id"]}).status_code == 409
    assert not gateway.sessions


def test_signed_checkout_and_idempotent_retry(checkout_service):
    client, gateway = checkout_service
    headers = account(client)
    assert address(client, headers).is_success
    review = preview(client, headers, quantity=25)
    assert review["requires_additional_confirmation"]
    assert begin(client, headers, review).status_code == 409
    assert begin(client, headers, review, origin="https://unknown.example", confirm_high_value=True).status_code == 403
    result = begin(client, headers, review, confirm_high_value=True)
    assert result.is_success, result.text
    checkout_id = result.json()["checkout_url"].rsplit("/", 1)[-1]
    assert gateway.sessions[checkout_id]["amount_total"] == review["total"] * 100
    assert begin(client, headers, review, confirm_high_value=True).json() == result.json()
    assert finish(client, account(client), checkout_id).status_code == 404
    assert finish(client, headers, checkout_id).status_code == 409
    gateway.sessions[checkout_id]["status"] = "complete"
    assert send_event(client, checkout_id, signed=False).status_code == 400
    assert client.get("/api/orders", headers=headers).json() == []
    assert send_event(client, checkout_id).is_success
    order = finish(client, headers, checkout_id).json()
    assert order["payment_mode"] == "stripe_test"
    assert order["cart"]["total"] == review["total"]
    assert send_event(client, checkout_id).is_success
    assert [item["order_id"] for item in client.get("/api/orders", headers=headers).json()] == [order["order_id"]]
    assert client.get("/api/cart", headers=headers).json()["items"] == []
    assert gateway.capture_calls == 1


def test_capture_loss_and_wrong_amount(checkout_service):
    client, gateway = checkout_service
    headers = account(client)
    assert address(client, headers).is_success
    review = preview(client, headers)
    checkout_id = begin(client, headers, review).json()["checkout_url"].rsplit("/", 1)[-1]
    remote = gateway.sessions[checkout_id]
    remote["status"] = "complete"
    amount = remote["amount_total"]
    remote["amount_total"] -= 100
    assert finish(client, headers, checkout_id).status_code == 409
    assert gateway.capture_calls == 0
    remote["amount_total"] = amount
    gateway.lose_response = True
    assert finish(client, headers, checkout_id).status_code == 502
    assert address(client, headers).status_code == 409
    assert client.get("/api/orders", headers=headers).json() == []
    assert finish(client, headers, checkout_id).is_success
    assert gateway.capture_calls == 1


def test_unconfigured_payments_fail_closed(tmp_path, monkeypatch):
    monkeypatch.delenv("STRIPE_SECRET_KEY", raising=False)
    monkeypatch.setenv("ENABLE_SIMULATED_CHECKOUT", "0")
    engine = db.make_engine(f"sqlite:///{tmp_path}/unconfigured.sqlite3")
    with TestClient(create_app(engine, evaluation=True)) as client:
        headers = account(client)
        result = client.post("/api/payments/start", headers=headers, json={"confirmation_id": "unused", "origin": ORIGIN})
        assert result.status_code == 503
        assert client.post("/api/payments/demo", headers=headers, json={"confirmation_id": "unused"}).status_code == 503
        assert client.get("/api/orders", headers=headers).json() == []
    engine.dispose()


def test_demo_uses_owner_confirmation_and_never_calls_stripe(tmp_path, monkeypatch):
    monkeypatch.delenv("STRIPE_SECRET_KEY", raising=False)
    monkeypatch.delenv("ENABLE_SIMULATED_CHECKOUT", raising=False)

    def deny_network(*args, **kwargs):
        pytest.fail("Demo payment must not call Stripe")

    monkeypatch.setattr("twiggy.payments.httpx.request", deny_network)
    engine = db.make_engine(f"sqlite:///{tmp_path}/demo.sqlite3")
    with TestClient(create_app(engine, evaluation=True)) as client:
        owner, guest = account(client), account(client)
        assert client.get("/api/payments/config").json() == {"mode": "demo"}
        review = preview(client, owner, quantity=8)
        assert review["requires_additional_confirmation"]
        body = {"confirmation_id": review["confirmation_id"], "confirm_high_value": True}
        assert client.post("/api/payments/demo", headers=owner, json=body).status_code == 400
        assert address(client, owner).is_success and address(client, guest).is_success
        assert client.post("/api/payments/demo", headers=owner, json=body).status_code == 409
        fresh = client.post("/api/orders/preview", headers=owner, json={}).json()
        body["confirmation_id"] = fresh["confirmation_id"]
        assert client.post("/api/payments/demo", headers=guest, json=body).status_code == 409
        assert client.post("/api/payments/demo", headers=owner, json={**body, "confirm_high_value": False}).status_code == 409
        response = client.post("/api/payments/demo", headers=owner, json=body)
        assert response.is_success, response.text
        order = response.json()
        assert order["payment_mode"] == "demo" and order["status"] == "PLACED"
        assert order["cart"]["total"] == fresh["total"]
        assert client.post("/api/payments/demo", headers=owner, json=body).json()["order_id"] == order["order_id"]
        assert client.get("/api/orders", headers=owner).json() == [order]
        assert client.get("/api/cart", headers=owner).json()["items"] == []
    engine.dispose()


def test_demo_cannot_bypass_stripe_checkout(checkout_service):
    client, gateway = checkout_service
    headers = account(client)
    assert address(client, headers).is_success
    review = preview(client, headers)
    response = client.post("/api/payments/demo", headers=headers, json={"confirmation_id": review["confirmation_id"]})
    assert response.status_code == 503
    assert client.get("/api/orders", headers=headers).json() == []
    assert gateway.capture_calls == 0
