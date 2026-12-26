"""Owner-scoped order recall and the chat's simulated order feed."""
import asyncio
from collections import Counter
import json
import re
import time

from starlette.concurrency import run_in_threadpool
from sqlalchemy import or_, select

from . import auth, commerce as c, db, schemas as s

ORDER_STREAM_SECONDS = 120
ORDER_PUSH_INTERVAL = 4


class Usual(s.DishView):
    restaurant_name: str
    cuisine: str
    times_ordered: int
    quoted_total: int


def normalized_name(name):
    return " ".join(re.findall(r"\w+", name.casefold().replace("’", "").replace("'", "")))


def find_usual(engine, uid, requested, restaurant=""):
    restaurant_key = normalized_name(restaurant)
    if restaurant and not restaurant_key:
        return None
    with db.transaction(engine) as session:
        user = session.get(db.User, uid)
        cart = c.read_cart(session, user)
        budget = c.minimum(cart.budget, requested.get("max_budget"))
        eta = c.minimum(user.restrictions.get("max_delivery_minutes"), requested.get("max_delivery_minutes"))
        diets, avoids = c.restrictions(user, requested.get("diet"), requested.get("avoid_allergens", []))
        if not all(c.compatible(item.model_dump(), diets, avoids) for item in cart.items):
            return None
        rows = session.scalars(
            select(db.Order.snapshot).where(db.Order.user_id == uid, db.Order.status != "CANCELLED")
            .order_by(db.Order.created.desc(), db.Order.id).limit(100)
        )
        counts = Counter()
        for snapshot in rows:
            counts.update(dict.fromkeys((item["id"] for item in snapshot["items"]), 1))
        if not counts:
            return None
        catalog = {dish.id: (dish, venue) for dish, venue in session.execute(
            select(db.Dish, db.Restaurant).join(db.Restaurant)
            .where(db.Dish.id.in_(tuple(counts)), db.Restaurant.city == user.profile["city"])
        )}
        filters = s.Filters(**requested)
        for dish_id, count in counts.most_common():
            if dish_id not in catalog:
                continue
            dish, venue = catalog[dish_id]
            data = venue.data
            if not data["is_open"] or (cart.restaurant_id and cart.restaurant_id != venue.id):
                continue
            if restaurant_key and f" {restaurant_key} " not in f" {normalized_name(data['name'])} ":
                continue
            matches = c.filter_dishes([dish], data, user, filters)
            if not matches:
                continue
            view = matches[0]
            total = cart.subtotal + view.price + max(cart.delivery_fee, view.delivery_fee)
            if ((budget is not None and total > budget) or (eta is not None and max(cart.eta_minutes, view.eta_minutes) > eta)
                    or any(item.id == dish_id and item.quantity >= 99 for item in cart.items)):
                continue
            return Usual(**view.model_dump(), restaurant_name=data["name"], cuisine=data["cuisine"],
                         times_ordered=count, quoted_total=total)
    return None


def order_updates(engine, uid, session_digest):
    with db.transaction(engine) as session:
        token = session.get(db.Token, session_digest)
        if not token or token.user_id != uid or token.expires <= time.time():
            return None
        orders = session.scalars(
            select(db.Order).where(db.Order.user_id == uid, or_(
                db.Order.status.in_(db.STAGES[:-1]), db.Order.created >= time.time() - 86400
            )).order_by(db.Order.created.desc(), db.Order.id).limit(40)
        )
        return [{
            "type": "order_update", "order_id": order.id,
            "status": order.status, "restaurant_name": order.snapshot["restaurant_name"],
            "placed_at": order.created, "estimated_delivery_at": order.created + order.snapshot["eta_minutes"] * 60,
        } for order in orders]


def frame(payload):
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def stream_orders(engine, uid, authorization):
    session_digest = c.digest(auth.bearer(authorization))
    deadline = time.monotonic() + ORDER_STREAM_SECONDS
    seen = {}
    initial = True
    while time.monotonic() < deadline:
        updates = await run_in_threadpool(order_updates, engine, uid, session_digest)
        if updates is None:
            yield frame({"type": "session_ended"})
            return
        if initial:
            yield frame({"type": "ready"})
            initial = False
        current = {}
        for update in reversed(updates):
            oid, status = update["order_id"], update["status"]
            current[oid] = status
            if seen.get(oid) != status:
                yield frame(update)
        seen = current
        yield ": keep-alive\n\n"
        await asyncio.sleep(ORDER_PUSH_INTERVAL)
