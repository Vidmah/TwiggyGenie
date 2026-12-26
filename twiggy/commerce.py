import math
import os
import secrets
import time
import uuid
from hashlib import sha256

from sqlalchemy import delete, select

from . import db
from .delivery import distance_km, serves
from .schemas import (Cart, ChangeCart, DishView, Item, Menu, MenuResult, OrderView, PlaceInput,
                      Preview, PreviewInput, RestaurantView, Search, SearchResult, normalize_allergen)


class Problem(Exception):
    def __init__(self, detail, status=400):
        super().__init__(detail)
        self.status = status


def digest(value):
    return sha256(value.encode()).hexdigest()


def minimum(*values):
    return min((v for v in values if v is not None), default=None)


def compatible(dish, diets, avoids):
    tags = dish.get("allergens")
    if not isinstance(tags, list) or any(not isinstance(v, str) or not v.strip() for v in tags):
        return False
    kind = dish.get("veg_type")
    if kind not in {"veg", "egg", "nonveg"}:
        return False
    if any((diet == "veg" and kind != "veg") or
           (diet == "jain" and (kind != "veg" or dish.get("jain_friendly") is not True)) or
           (diet == "eggetarian" and kind == "nonveg") for diet in diets):
        return False
    allergens = {normalize_allergen(a) for a in tags}
    if kind == "egg":
        allergens.add("egg")
    return not (allergens & {normalize_allergen(a) for a in avoids})


def delivery(restaurant, profile):
    lat, lng = profile.get("lat"), profile.get("lng")
    if lat is None or lng is None:
        km = 4.0  # Unknown route: local reference trip, not a geocoded promise.
    else:
        km = distance_km(restaurant["lat"], restaurant["lng"], lat, lng) * 1.25
    return 4 + math.ceil(km * 60 / 24), 25 + max(0, math.ceil(km - 4)) * 5


def dish_view(dish, restaurant, profile, diets, avoids):
    travel, fee = delivery(restaurant, profile)
    return DishView(**{**dish, "allergens": dish.get("allergens")}, eta_minutes=dish["prep_minutes"] + travel,
                    delivery_fee=fee, eligible=compatible(dish, diets, avoids))


def restaurant_view(restaurant, dishes, profile):
    travel, _ = delivery(restaurant, profile)
    return RestaurantView(**restaurant, eta_minutes=min((d.prep_minutes for d in dishes), default=0) + travel,
                          min_price=min((d.price for d in dishes), default=0))


def restrictions(user, diet=None, allergens=()):
    return ([user.profile["diet"], *user.restrictions.get("diets", []), diet],
            [*user.profile["allergens"], *user.restrictions.get("allergens", []), *allergens])


def bind_constraints(user, requested):
    budget = minimum(user.request_budget, requested.max_budget)
    previous = user.restrictions
    updated = {
        "diets": sorted(set(previous.get("diets", []) + ([requested.diet] if requested.diet else []))),
        "allergens": sorted(set(previous.get("allergens", []) + requested.avoid_allergens)),
        "max_delivery_minutes": minimum(previous.get("max_delivery_minutes"), requested.max_delivery_minutes),
    }
    if not updated["diets"] and not updated["allergens"] and updated["max_delivery_minutes"] is None:
        updated = {}
    changed = updated != previous or budget != user.request_budget
    user.request_budget, user.restrictions = budget, updated
    return changed


def filter_dishes(rows, restaurant, user, f, *, query=True):
    if not serves(restaurant, user.profile):
        return []
    diets, avoids = restrictions(user, f.diet, f.avoid_allergens)
    budget = minimum(user.profile.get("budget"), user.request_budget, f.max_budget)
    eta_limit = minimum(user.restrictions.get("max_delivery_minutes"), f.max_delivery_minutes)
    prepared = []
    for row in rows:
        d = row.data
        if query and f.query.casefold() not in d["name"].casefold():
            continue
        if not compatible(d, diets, avoids):
            continue
        v = dish_view(d, restaurant, user.profile, diets, avoids)
        if ((budget is not None and v.price + v.delivery_fee > budget)
            or (f.max_price is not None and v.price > f.max_price)
            or (eta_limit is not None and v.eta_minutes > eta_limit)
            or (f.min_spice_level is not None and v.spice_level < f.min_spice_level)
            or (f.max_spice_level is not None and v.spice_level > f.max_spice_level)):
            continue
        prepared.append(v)
    return sorted(prepared, key=lambda v: (-v.rating, v.price, v.id))


def search(engine, uid, f: Search, *, public_profile=None):
    with db.transaction(engine) as session:
        user = session.get(db.User, uid) if uid else db.User(profile=public_profile, restrictions={})
        restaurants = list(session.scalars(select(db.Restaurant).where(db.Restaurant.city == (f.city or user.profile["city"]))))
        by_restaurant = {}
        if restaurants:
            for dish in session.scalars(select(db.Dish).where(db.Dish.restaurant_id.in_([r.id for r in restaurants]))):
                by_restaurant.setdefault(dish.restaurant_id, []).append(dish)
        results = []
        for r in restaurants:
            data = r.data
            if (f.is_open is not None and data["is_open"] != f.is_open) or data["rating"] < f.min_rating:
                continue
            if f.cuisine.casefold() not in data["cuisine"].casefold():
                continue
            use_query = f.query.casefold() not in f"{data['name']} {data['cuisine']}".casefold()
            matches = filter_dishes(by_restaurant.get(r.id, []), data, user, f, query=use_query)
            if matches:
                results.append(restaurant_view(data, matches, user.profile))
        results.sort(key=lambda r: (-r.rating, r.eta_minutes, r.id))
        return SearchResult(restaurants=results[:f.limit])


def menu(engine, uid, f: Menu, *, public_profile=None):
    with db.transaction(engine) as session:
        user = session.get(db.User, uid) if uid else db.User(profile=public_profile, restrictions={})
        restaurant = session.get(db.Restaurant, f.restaurant_id)
        if not restaurant:
            raise Problem("Restaurant not found", 404)
        rows = session.scalars(select(db.Dish).where(db.Dish.restaurant_id == restaurant.id))
        matches = filter_dishes(rows, restaurant.data, user, f)
        return MenuResult(restaurant=restaurant_view(restaurant.data, matches, user.profile), dishes=matches[:f.limit])


def details(engine, uid, dish_id):
    with db.transaction(engine) as session:
        user = session.get(db.User, uid)
        dish = session.get(db.Dish, dish_id)
        if not dish:
            raise Problem("Dish not found", 404)
        restaurant = session.get(db.Restaurant, dish.restaurant_id)
        return dish_view(dish.data, restaurant.data, user.profile, *restrictions(user))


def read_cart(session, user, *, strict=False):
    statement = (select(db.CartLine, db.Dish, db.Restaurant)
                           .join(db.Dish, db.Dish.id == db.CartLine.dish_id)
                           .join(db.Restaurant, db.Restaurant.id == db.Dish.restaurant_id)
                           .where(db.CartLine.user_id == user.id).order_by(db.Dish.id))
    if strict and session.bind.dialect.name == "postgresql":
        statement = statement.with_for_update(read=True, of=[db.Dish, db.Restaurant])
    rows = session.execute(statement).all()
    items = []
    rid, name = None, None
    fee, eta = 0, 0
    diets, avoids = restrictions(user)
    for line, dish, restaurant in rows:
        view = dish_view(dish.data, restaurant.data, user.profile, diets, avoids)
        if strict:
            if restaurant.city != user.profile["city"]:
                raise Problem("This restaurant is outside your delivery city")
            if not serves(restaurant.data, user.profile):
                raise Problem("This restaurant does not deliver to your detected location")
            if not restaurant.data["is_open"]:
                raise Problem("This restaurant is closed")
            if not view.eligible:
                raise Problem("Dish conflicts with dietary or allergen restrictions, or allergen metadata is unknown")
        if rid is not None and rid != restaurant.id:
            raise Problem("Use one restaurant per order")
        rid, name = restaurant.id, restaurant.data["name"]
        fee, eta = max(fee, view.delivery_fee), max(eta, view.eta_minutes)
        items.append(Item(**view.model_dump(), quantity=line.quantity, line_total=view.price * line.quantity))
    subtotal = sum(i.line_total for i in items)
    total = subtotal + fee
    budget = minimum(user.request_budget, user.profile.get("budget"))
    budget_ok = budget is None or total <= budget
    eta_limit = user.restrictions.get("max_delivery_minutes")
    if strict and not budget_ok:
        raise Problem(f"Cart total ₹{total} exceeds the ₹{budget} budget, including delivery")
    if strict and eta_limit is not None and eta > eta_limit:
        raise Problem(f"Estimated delivery exceeds {eta_limit} minutes")
    return Cart(cart_id=user.id, version=user.cart_version, restaurant_id=rid, restaurant_name=name,
                items=items, subtotal=subtotal, delivery_fee=fee, total=total, budget=budget,
                budget_ok=budget_ok, dietary_ok=all(i.eligible for i in items), eta_minutes=eta)


def view_cart(engine, uid):
    with db.transaction(engine) as session:
        return read_cart(session, session.get(db.User, uid))


def ensure_checkout_idle(session, uid):
    if session.scalar(select(db.PaymentAttempt.confirmation_digest).where(
        db.PaymentAttempt.user_id == uid, db.PaymentAttempt.status == "reserved"
    ).limit(1)):
        raise Problem("A payment is being verified. Finish checking it before editing your order.", 409)


def change_cart(engine, uid, change: ChangeCart):
    with db.transaction(engine, uid, lock=True) as session:
        return mutate_cart(session, session.get(db.User, uid), change)


def mutate_cart(session, user, change: ChangeCart):
    uid = user.id
    ensure_checkout_idle(session, uid)
    if not session.get(db.Dish, change.dish_id):
        raise Problem("Dish not found", 404)
    line = session.get(db.CartLine, (uid, change.dish_id))
    old = line.quantity if line else 0
    if change.operation == "replace":
        replaced = session.get(db.CartLine, (uid, change.replace_dish_id))
        if not replaced:
            raise Problem("The item to replace is no longer in your cart", 409)
        new = old + replaced.quantity
        session.delete(replaced)
    else:
        new = change.quantity + old if change.operation == "add" else change.quantity if change.operation == "set" else 0
    if (change.operation == "add" and change.quantity == 0) or new > 99:
        raise Problem("Quantity must be between 1 and 99 when adding")
    if new > 0:
        if line:
            line.quantity = new
        else:
            session.add(db.CartLine(user_id=uid, dish_id=change.dish_id, quantity=new))
    elif line:
        session.delete(line)
    bind_constraints(user, change)
    user.cart_version += 1
    session.flush()
    cart = read_cart(session, user, strict=new >= old and new > 0)
    if not cart.items:
        user.request_budget = None
        user.restrictions = {}
        cart = read_cart(session, user)
    share = session.get(db.CartShare, uid)
    if share and share.restaurant_id != cart.restaurant_id:
        session.delete(share)
    return cart


def preview(engine, uid, requested: PreviewInput):
    with db.transaction(engine, uid, lock=True) as session:
        ensure_checkout_idle(session, uid)
        user = session.get(db.User, uid)
        if bind_constraints(user, requested):
            user.cart_version += 1
        cart = read_cart(session, user, strict=True)
        if not cart.items:
            raise Problem("Your cart is empty")
        code = secrets.token_urlsafe(32)
        expiration = time.time() + max(1, int(os.getenv("CONFIRMATION_TTL_SECONDS", "300")))
        session.add(db.Confirmation(digest=digest(code), user_id=uid, version=user.cart_version,
                                    snapshot=cart.model_dump(), expires=expiration))
        return Preview(**cart.model_dump(), confirmation_id=code, expires_at=expiration,
                       requires_additional_confirmation=cart.total > 2000)


def order_view(order):
    return OrderView(order_id=order.id, status=order.status, placed_at=order.created,
                     estimated_delivery_at=order.created + order.snapshot["eta_minutes"] * 60,
                     cart=Cart.model_validate(order.snapshot), payment_mode=order.snapshot.get("payment_mode", "simulated"))


def validate_confirmation(session, user, confirmation_digest, confirm_high_value):
    proof = session.scalar(select(db.Confirmation).where(db.Confirmation.digest == confirmation_digest,
                                                        db.Confirmation.user_id == user.id))
    if not proof or proof.consumed or proof.expires <= time.time() or proof.version != user.cart_version:
        raise Problem("Confirmation is invalid, expired, used or stale. Preview your cart again.", 409)
    current = read_cart(session, user, strict=True)
    if not current.items or current.model_dump() != proof.snapshot:
        raise Problem("Cart or prices changed. Preview your cart again.", 409)
    if current.total > 2000 and not confirm_high_value:
        raise Problem("Orders above ₹2,000 require separate high-value approval", 409)
    return proof


def record_order(session, user, proof, *, payment_mode="simulated"):
    order = db.Order(id=uuid.uuid4().hex, user_id=user.id, confirmation_digest=proof.digest,
                     snapshot={**proof.snapshot, "delivery_address": user.profile.get("address", ""), "payment_mode": payment_mode},
                     created=time.time(), status="PLACED")
    session.add(order)
    share = session.get(db.CartShare, user.id)
    if share:
        session.delete(share)
    proof.consumed = True
    user.cart_version += 1
    user.request_budget = None
    user.restrictions = {}
    session.execute(delete(db.CartLine).where(db.CartLine.user_id == user.id))
    return order_view(order)


def place(engine, uid, request: PlaceInput):
    with db.transaction(engine, uid, lock=True) as session:
        ensure_checkout_idle(session, uid)
        user = session.get(db.User, uid)
        proof = validate_confirmation(session, user, digest(request.confirmation_id), request.confirm_high_value)
        return record_order(session, user, proof)


def lookup(engine, uid, order_id, *, cancel=False):
    with db.transaction(engine, uid, lock=True) as session:
        order = session.scalar(select(db.Order).where(db.Order.id == order_id, db.Order.user_id == uid))
        if not order:
            raise Problem("Order not found", 404)
        db.advance(order)
        if cancel:
            if order.snapshot.get("payment_mode") == "stripe_test":
                raise Problem("This test-paid order cannot be cancelled in-app", 409)
            if order.status not in {"PLACED", "ACCEPTED"}:
                raise Problem(f"Order cannot be cancelled while {order.status.lower()}", 409)
            order.status = "CANCELLED"
        return order_view(order)


def history(engine, uid):
    with db.transaction(engine) as session:
        return [order_view(o) for o in session.scalars(select(db.Order).where(db.Order.user_id == uid)
                                                      .order_by(db.Order.created.desc()).limit(100))]


def advance_all(engine):
    with db.transaction(engine) as session:
        uids = list(session.scalars(select(db.Order.user_id).where(db.Order.status.in_(db.STAGES[:-1])).distinct()))
    for uid in uids:
        with db.transaction(engine, uid, lock=True) as session:
            for order in session.scalars(select(db.Order).where(db.Order.user_id == uid, db.Order.status.in_(db.STAGES[:-1]))):
                db.advance(order)
