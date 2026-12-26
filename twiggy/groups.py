import secrets
import time
from typing import Annotated

from fastapi import Depends, Header, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import commerce as c, db, schemas as s
from .delivery import serves

Invite = Annotated[str, Header(alias="X-Twiggy-Invite", pattern=r"^[A-Za-z0-9_-]{43}$")]
LIFETIME_SECONDS = 7200


class SharedCart(BaseModel):
    items: list[s.Item]
    subtotal: int
    delivery_fee: int
    total: int
    eta_minutes: int


class GroupView(BaseModel):
    is_host: bool
    expires_at: float
    restaurant_name: str
    cuisine: str
    city: s.City
    accepting_items: bool
    cart: SharedCart
    dishes: list[s.DishView]


class ShareLink(s.Input):
    code: str


class Contribution(s.Input):
    dish_id: str = Field(min_length=1, max_length=24)
    quantity: int = Field(default=1, strict=True, ge=1, le=99)


def find_share(session, code):
    share = session.scalar(select(db.CartShare).where(db.CartShare.invite_digest == c.digest(code)))
    if not share or share.expires <= time.time():
        raise c.Problem("This group link has expired or was closed. Ask the host for a new link.", 404)
    return share


def snapshot(session, share, uid):
    host = session.get(db.User, share.owner_id)
    cart = c.read_cart(session, host)
    restaurant = session.get(db.Restaurant, share.restaurant_id)
    if cart.restaurant_id != restaurant.id or restaurant.city != host.profile["city"]:
        raise c.Problem("This shared cart is no longer available.", 404)
    is_host = uid == host.id
    profile = session.get(db.User, uid).profile
    reserved = session.scalar(select(db.PaymentAttempt.confirmation_digest).where(
        db.PaymentAttempt.user_id == host.id, db.PaymentAttempt.status == "reserved"
    ).limit(1))
    accepting = (not reserved and restaurant.data["is_open"] and serves(restaurant.data, host.profile)
                 and cart.dietary_ok and cart.budget_ok)
    dishes = []
    if accepting:
        rows = session.scalars(select(db.Dish).where(db.Dish.restaurant_id == restaurant.id))
        per_dish_budget = cart.budget - cart.subtotal if cart.budget is not None else None
        quantities = {item.id: item.quantity for item in cart.items}
        dishes = [dish for dish in c.filter_dishes(rows, restaurant.data, host, s.Filters(limit=100))
                  if c.compatible(dish.model_dump(), [profile["diet"]], profile["allergens"])
                  and quantities.get(dish.id, 0) < 99
                  and (per_dish_budget is None or dish.price + dish.delivery_fee <= per_dish_budget)]
    return GroupView(is_host=is_host, expires_at=share.expires, restaurant_name=restaurant.data["name"],
                     city=restaurant.city, cuisine=restaurant.data["cuisine"], accepting_items=bool(accepting),
                     cart=SharedCart.model_validate(cart.model_dump()), dishes=dishes)


def register_groups(app, engine, current):
    @app.post("/api/group", status_code=201, response_model=ShareLink)
    def create_group(response: Response, uid=Depends(current)):
        response.headers["Cache-Control"] = "no-store"
        with db.transaction(engine, uid, lock=True) as session:
            c.ensure_checkout_idle(session, uid)
            cart = c.read_cart(session, session.get(db.User, uid), strict=True)
            if not cart.items:
                raise c.Problem("Add a dish to your cart before sharing it.", 409)
            code = secrets.token_urlsafe(32)
            share = session.get(db.CartShare, uid)
            if not share:
                share = db.CartShare(owner_id=uid)
                session.add(share)
            share.restaurant_id = cart.restaurant_id
            share.invite_digest = c.digest(code)
            share.expires = time.time() + LIFETIME_SECONDS
        return ShareLink(code=code)

    @app.get("/api/group", response_model=GroupView)
    def view_group(invite: Invite, response: Response, uid=Depends(current)):
        response.headers["Cache-Control"] = "no-store"
        with db.transaction(engine) as session:
            return snapshot(session, find_share(session, invite), uid)

    @app.post("/api/group/items", response_model=GroupView)
    def add_to_group(invite: Invite, contribution: Contribution, response: Response, uid=Depends(current)):
        response.headers["Cache-Control"] = "no-store"
        with db.transaction(engine) as session:
            owner_id = find_share(session, invite).owner_id
        with db.transaction(engine) as session:
            for member_id in sorted({owner_id, uid}):
                db.lock_user(session, member_id)
            share = find_share(session, invite)
            data = snapshot(session, share, uid)
            if not data.accepting_items or contribution.dish_id not in {dish.id for dish in data.dishes}:
                raise c.Problem("This dish cannot be added to the shared cart. Check the menu and order limits.", 409)
            try:
                c.mutate_cart(session, session.get(db.User, share.owner_id), s.ChangeCart(**contribution.model_dump()))
            except c.Problem as exc:
                if uid == share.owner_id:
                    raise
                raise c.Problem("This addition exceeds the shared order limits or the cart is no longer accepting items.", 409) from exc
            return snapshot(session, share, uid)

    @app.delete("/api/group")
    def close_group(invite: Invite, response: Response, uid=Depends(current)):
        response.headers["Cache-Control"] = "no-store"
        with db.transaction(engine, uid, lock=True) as session:
            share = session.get(db.CartShare, uid)
            if not share or share.invite_digest != c.digest(invite):
                raise c.Problem("Only the host can close this group link.", 404)
            session.delete(share)
        return {"closed": True}
