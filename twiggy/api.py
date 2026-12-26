import asyncio
from collections import OrderedDict
from contextlib import asynccontextmanager, suppress
import logging
import os
from threading import Lock
import time
from typing import Annotated

from fastapi import Depends, FastAPI, Query, Request, Security
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from starlette.concurrency import run_in_threadpool
from starlette.routing import Route

from . import auth, commerce as c, db, schemas as s
from .delivery import detect_city, serves
from .groups import register_groups
from .mcp_server import build_mcp
from .payments import gateway_from_env, register_payments
from .seed import seed
from .suggestions import register_suggestions

LOG = logging.getLogger("twiggy")


def create_app(engine=db.engine, *, bootstrap=None, evaluation=None, stripe_gateway=None):
    bootstrap = engine.dialect.name == "sqlite" if bootstrap is None else bootstrap
    evaluation = os.getenv("ENABLE_EVAL_TOKEN", "1" if bootstrap else "0") == "1" if evaluation is None else evaluation
    origins = {o.strip().rstrip("/") for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:3000,http://localhost:8443,http://localhost:6274").split(",") if o.strip()}
    gateway = gateway_from_env() if stripe_gateway is None else stripe_gateway
    simulation_setting = os.getenv("ENABLE_SIMULATED_CHECKOUT")
    allow_demo = gateway is None and (simulation_setting == "1" or (simulation_setting is None and bootstrap))
    allow_simulation = gateway is None and (simulation_setting == "1" or evaluation)
    buckets, guard = OrderedDict(), Lock()

    def rate_limit(request, scope, limit):
        key = (request.client.host if request.client else "unknown", scope)
        current = int(time.monotonic()) // 60
        with guard:
            window, count = buckets.get(key, (current, 0))
            count = count if window == current else 0
            if count >= limit:
                raise c.Problem("Too many requests; try again shortly", 429)
            buckets[key] = (current, count + 1)
            buckets.move_to_end(key)
            if len(buckets) > 10000:
                buckets.popitem(last=False)

    manager, endpoint = build_mcp(engine, rate_limit, origins, allow_simulation=allow_simulation)

    async def simulator():
        while True:
            await asyncio.sleep(4)
            try:
                await run_in_threadpool(c.advance_all, engine)
            except Exception:
                LOG.exception("order_simulator_failure")

    @asynccontextmanager
    async def lifespan(app):
        if bootstrap:
            await run_in_threadpool(db.Base.metadata.create_all, engine)
            with db.transaction(engine) as session:
                import_needed = not session.scalar(select(func.count()).select_from(db.Restaurant))
            if import_needed:
                await run_in_threadpool(seed, engine)
        async with manager.run():
            worker = asyncio.create_task(simulator())
            try:
                yield
            finally:
                worker.cancel()
                with suppress(asyncio.CancelledError):
                    await worker

    app = FastAPI(title="Twiggy Commerce", version="1.0.0", lifespan=lifespan)
    app.router.routes.append(Route("/mcp", endpoint, methods=["GET", "POST", "DELETE"]))
    app.add_middleware(CORSMiddleware, allow_origins=list(origins),
                       allow_methods=["GET", "POST", "PUT", "DELETE"],
                       allow_headers=["Authorization", "Content-Type", "MCP-Protocol-Version", "Mcp-Session-Id", "Last-Event-ID", "X-Twiggy-Invite"],
                       expose_headers=["Mcp-Session-Id"])

    @app.exception_handler(c.Problem)
    async def problem_handler(_, exc):
        headers = {"WWW-Authenticate": "Bearer"} if exc.status == 401 else {}
        return JSONResponse({"detail": str(exc)}, exc.status, headers)

    @app.exception_handler(RequestValidationError)
    async def invalid_handler(_, exc):
        return JSONResponse({"detail": [{"loc": issue["loc"], "msg": issue["msg"]} for issue in exc.errors()]}, 422)

    security = HTTPBearer(auto_error=False)

    def current(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Security(security)]):
        rate_limit(request, "api", 300)
        return auth.authenticate(engine, request.headers.get("authorization"))

    def optional(request: Request, credentials: Annotated[HTTPAuthorizationCredentials | None, Security(security)]):
        return current(request, credentials) if request.headers.get("authorization") else None

    @app.get("/health")
    def health():
        with db.transaction(engine) as session:
            count = session.scalar(select(func.count()).select_from(db.Restaurant))
        return JSONResponse({"status": "ok" if count else "not_ready", "restaurants": count}, 200 if count else 503)

    @app.post("/api/eval/token")
    def eval_token(profile: s.EvalProfile, request: Request):
        if not evaluation:
            raise c.Problem("Evaluation token issuance is disabled", 404)
        rate_limit(request, "eval", 65)
        return auth.create_user(engine, s.Profile(**profile.model_dump()))

    @app.post("/api/auth/register", status_code=201)
    def register(body: s.Signup, request: Request):
        rate_limit(request, "auth", 12)
        return auth.create_user(engine, body.profile, credentials=body)

    @app.post("/api/auth/login")
    def login(body: s.Credentials, request: Request):
        rate_limit(request, "auth", 12)
        return auth.login(engine, body)

    @app.post("/api/auth/logout")
    def logout(request: Request, uid=Depends(current)):
        auth.logout(engine, request.headers.get("authorization"))
        return {"ok": True}

    @app.get("/api/profile", response_model=s.Profile)
    def get_profile(uid=Depends(current)):
        with db.transaction(engine) as session:
            return s.Profile.model_validate(session.get(db.User, uid).profile)

    @app.put("/api/profile", response_model=s.Profile)
    def put_profile(profile: s.Profile, uid=Depends(current)):
        with db.transaction(engine, uid, lock=True) as session:
            c.ensure_checkout_idle(session, uid)
            user = session.get(db.User, uid)
            user.profile = profile.model_dump()
            user.cart_version += 1
        return profile

    @app.post("/api/delivery/detect")
    def detect_delivery(location: s.LocationInput, uid=Depends(current)):
        city = detect_city(location.lat, location.lng)
        return {"city": city, "serviceable": city is not None}

    @app.put("/api/delivery/address", response_model=s.Profile)
    def save_delivery(body: s.DeliveryInput, uid=Depends(current)):
        location = body.location
        if location and detect_city(location.lat, location.lng) != body.city:
            raise c.Problem("The detected location is outside the selected city. Choose the detected city or enter the address manually.")
        with db.transaction(engine, uid, lock=True) as session:
            c.ensure_checkout_idle(session, uid)
            user = session.get(db.User, uid)
            cart = c.read_cart(session, user)
            profile = {**user.profile, "city": body.city, "address": body.address,
                       "lat": location.lat if location else None, "lng": location.lng if location else None}
            if cart.restaurant_id:
                restaurant = session.get(db.Restaurant, cart.restaurant_id)
                if restaurant.city != body.city or not serves(restaurant.data, profile):
                    raise c.Problem("The restaurant in your cart does not deliver here. Remove its dishes before changing this address.", 409)
            user.profile = profile
            user.cart_version += 1
            return s.Profile.model_validate(profile)

    @app.get("/api/restaurants", response_model=s.SearchResult)
    def restaurants(request: Request, filters: Annotated[s.Search, Query()], uid=Depends(optional)):
        if uid is None:
            rate_limit(request, "browse", 180)
        public = s.Profile(city=filters.city or "Bengaluru", diet="nonveg", allergens=[]).model_dump()
        return c.search(engine, uid, filters, public_profile=public)

    @app.get("/api/restaurants/{restaurant_id}/menu", response_model=s.MenuResult)
    def menu(restaurant_id: str, request: Request, filters: Annotated[s.Filters, Query()], uid=Depends(optional)):
        if uid is None:
            rate_limit(request, "browse", 180)
        public = s.Profile(city="Bengaluru", diet="nonveg", allergens=[]).model_dump()
        return c.menu(engine, uid, s.Menu(restaurant_id=restaurant_id, **filters.model_dump()), public_profile=public)

    @app.get("/api/dishes/{dish_id}", response_model=s.DishView)
    def dish(dish_id: str, uid=Depends(current)):
        return c.details(engine, uid, dish_id)

    @app.get("/api/cart", response_model=s.Cart)
    def cart(uid=Depends(current)):
        return c.view_cart(engine, uid)

    @app.post("/api/cart/items", response_model=s.Cart)
    def change_cart(body: s.ChangeCart, uid=Depends(current)):
        return c.change_cart(engine, uid, body)

    @app.post("/api/orders/preview", response_model=s.Preview)
    def preview(body: s.PreviewInput, uid=Depends(current)):
        return c.preview(engine, uid, body)

    @app.post("/api/orders/place", response_model=s.OrderView)
    def place(body: s.PlaceInput, uid=Depends(current)):
        if not allow_simulation:
            raise c.Problem("Direct placement is disabled. Review and pay through Stripe checkout.", 409)
        return c.place(engine, uid, body)

    @app.get("/api/orders", response_model=list[s.OrderView])
    def orders(uid=Depends(current)):
        return c.history(engine, uid)

    @app.get("/api/orders/{order_id}", response_model=s.OrderView)
    def track(order_id: str, uid=Depends(current)):
        return c.lookup(engine, uid, order_id)

    @app.post("/api/orders/{order_id}/cancel", response_model=s.OrderView)
    def cancel(order_id: str, uid=Depends(current)):
        return c.lookup(engine, uid, order_id, cancel=True)

    from .agent import register_agent
    register_payments(app, engine, current, rate_limit, origins, gateway, allow_demo)
    register_agent(app, engine, current, rate_limit, allow_simulated_checkout=allow_simulation)
    register_groups(app, engine, current)
    register_suggestions(app, engine, optional, rate_limit)
    return app


app = create_app()
