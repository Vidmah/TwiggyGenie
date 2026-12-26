from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import time

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from twiggy import db, schemas
from twiggy.agent import mcp_client
from twiggy.api import create_app
from twiggy.commerce import advance_all, compatible, digest
from twiggy.mcp_server import TOOLS
from twiggy import seed


@pytest.fixture(scope="module")
def service(tmp_path_factory):
    engine = db.make_engine(f"sqlite:///{tmp_path_factory.mktemp('db')}/commerce.sqlite3")
    with TestClient(create_app(engine, evaluation=True)) as client:
        yield engine, client
    engine.dispose()


def user(client, diet="veg", allergens=None, city="Bengaluru", budget=None):
    response = client.post("/api/eval/token", json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget})
    assert response.status_code == 200, response.text
    assert list(response.json()) == ["token"]
    return {"Authorization": "Bearer " + response.json()["token"]}


def add(client, headers, dish="D0001", quantity=1):
    return client.post("/api/cart/items", json={"dish_id": dish, "quantity": quantity}, headers=headers)


def checkout(client, headers):
    response = client.post("/api/orders/preview", json={}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def place(client, headers, code, high=False):
    return client.post("/api/orders/place", json={"confirmation_id": code, "confirm_high_value": high}, headers=headers)


@contextmanager
def patch_catalog(engine, model, identifier, **changes):
    with db.transaction(engine) as session:
        item = session.get(model, identifier)
        old = item.data
        item.data = {**old, **changes}
    try:
        yield
    finally:
        with db.transaction(engine) as session:
            session.get(model, identifier).data = old


def test_full_seed(service):
    engine, client = service
    assert client.get("/health").json() == {"status": "ok", "restaurants": 120}
    restaurants, dishes, _ = seed.read_data()
    with db.transaction(engine) as session:
        assert session.scalar(select(func.count()).select_from(db.Dish)) == 3000
        assert session.get(db.Dish, "D0001").data["name"] == "Mysore Masala Dosa"
        for model, rows in ((db.Restaurant, restaurants), (db.Dish, dishes)):
            assert {item.id: item.data for item in session.scalars(select(model))} == {row["id"]: row for row in rows}


@pytest.mark.parametrize("position,model,bad_id", [(0, "RestaurantSource", "R999"), (1, "DishSource", "D9999")])
def test_seed_rejects_ids_outside_the_challenge_ranges(monkeypatch, position, model, bad_id):
    data = seed.read_data()
    data[position][-1]["id"] = bad_id
    monkeypatch.setattr(seed, "read_data", lambda _: data)
    with pytest.raises(ValueError, match=rf"{model}: IDs must be .*{bad_id}"):
        seed.validate()


@pytest.mark.parametrize("diet", ["veg", "jain", "nonveg", "eggetarian"])
def test_token_contract(service, diet):
    _, client = service
    headers = user(client, diet=diet, city="Pune", allergens=["peanuts"], budget=500)
    assert headers != user(client, diet=diet, city="Pune", budget=500)
    profile = client.get("/api/profile", headers=headers).json()
    assert {k: profile[k] for k in ("diet", "allergens", "city", "budget")} == {
        "diet": diet, "allergens": ["peanut"], "city": "Pune", "budget": 500,
    }


@pytest.mark.parametrize("diet,kind,jain,allergens,allowed", [
    ("veg", "nonveg", False, [], False), ("jain", "veg", False, [], False),
    ("jain", "veg", True, [], True), ("eggetarian", "egg", False, [], True),
    ("eggetarian", "nonveg", False, [], False), ("nonveg", "nonveg", False, [], True),
    ("veg", "veg", False, None, False),
])
def test_diet_and_unknown_metadata(service, diet, kind, jain, allergens, allowed):
    engine, client = service
    headers = user(client, diet=diet)
    with patch_catalog(engine, db.Dish, "D0001", veg_type=kind, jain_friendly=jain, allergens=allergens):
        result = add(client, headers)
        assert (result.status_code == 200) == allowed
        body = client.get("/api/restaurants/R001/menu", headers=headers).json()
        assert any(d["id"] == "D0001" for d in body["dishes"]) == allowed
        if allergens is None:
            item = client.get("/api/dishes/D0001", headers=headers).json()
            assert item["allergens"] is None and not item["eligible"]


def test_peanut_alias_and_multiple_allergens(service):
    engine, client = service
    headers = user(client, allergens=["peanuts", "dairy"])
    for allergen in ["peanut", "dairy"]:
        with patch_catalog(engine, db.Dish, "D0001", allergens=[allergen]):
            assert add(client, headers).status_code == 400
    assert not client.get("/api/cart", headers=headers).json()["items"]


def test_budget_includes_delivery_and_quantity(service):
    _, client = service
    for ceiling in [300, 350]:
        headers = user(client, budget=ceiling)
        assert add(client, headers).status_code == 400
    headers = user(client, budget=500)
    assert add(client, headers).status_code == 200
    assert add(client, headers).status_code == 400
    assert client.get("/api/cart", headers=headers).json()["total"] == 368
    menu = client.get("/api/restaurants/R001/menu?max_price=200&max_budget=210", headers=headers)
    assert menu.status_code == 200
    assert all(d["price"] + d["delivery_fee"] <= 210 for d in menu.json()["dishes"])


def test_cart_swap_preserves_quantity_and_invalidates_preview(service):
    _, client = service
    headers = user(client)
    assert add(client, headers, quantity=2).status_code == 200
    code = checkout(client, headers)["confirmation_id"]
    choices = client.get("/api/restaurants/R001/menu", headers=headers).json()["dishes"]
    new_dish = next(d["id"] for d in choices if d["id"] != "D0001")
    change = client.post("/api/cart/items", headers=headers, json={
        "dish_id": new_dish, "operation": "replace", "replace_dish_id": "D0001",
    })
    assert change.status_code == 200
    assert [(d["id"], d["quantity"]) for d in change.json()["items"]] == [(new_dish, 2)]
    assert place(client, headers, code).status_code == 409


def test_checkout_rejects_new_allergen_or_eta_constraints(service):
    engine, client = service
    headers = user(client)
    with patch_catalog(engine, db.Dish, "D0001", allergens=["peanut"]):
        assert add(client, headers).status_code == 200
        bad = client.post("/api/genie/preview", headers=headers, json={"avoid_allergens": ["peanuts"]})
        assert bad.status_code == 409 and "allergen" in bad.json()["detail"]
        late = client.post("/api/genie/preview", headers=headers, json={"max_delivery_minutes": 15})
        assert late.status_code == 409 and "15 minutes" in late.json()["detail"]


def test_high_value_needs_extra_approval(service):
    _, client = service
    headers = user(client)
    assert add(client, headers, quantity=6).status_code == 200
    preview = checkout(client, headers)
    assert preview["total"] > 2000 and preview["requires_additional_confirmation"]
    assert place(client, headers, preview["confirmation_id"]).status_code == 409
    assert place(client, headers, preview["confirmation_id"], True).status_code == 200


def test_closed_never_accepts_new_orders(service):
    engine, client = service
    headers = user(client)
    assert add(client, headers).status_code == 200
    proof = checkout(client, headers)
    with patch_catalog(engine, db.Restaurant, "R001", is_open=False):
        assert add(client, user(client)).status_code == 400
        assert client.post("/api/orders/preview", headers=headers, json={}).status_code == 400
        assert place(client, headers, proof["confirmation_id"]).status_code == 400


def test_placement_rechecks_metadata_and_prices(service):
    engine, client = service
    headers = user(client, allergens=["peanut"])
    assert add(client, headers).status_code == 200
    proof = checkout(client, headers)["confirmation_id"]
    with patch_catalog(engine, db.Dish, "D0001", allergens=["peanut"]):
        assert place(client, headers, proof).status_code == 400
    with patch_catalog(engine, db.Dish, "D0001", price=344):
        assert place(client, headers, proof).status_code == 409
    assert not client.get("/api/orders", headers=headers).json()


def test_confirmation_expiry_use_and_isolation(service):
    engine, client = service
    owner, stranger = user(client), user(client)
    assert add(client, owner).status_code == 200
    code = checkout(client, owner)["confirmation_id"]
    assert place(client, stranger, code).status_code == 409
    assert place(client, owner, "made-up-by-model").status_code == 409
    with db.transaction(engine) as session:
        session.get(db.Confirmation, digest(code)).expires = time.time() - 1
    assert place(client, owner, code).status_code == 409
    code = checkout(client, owner)["confirmation_id"]
    assert add(client, owner).status_code == 200
    assert place(client, owner, code).status_code == 409
    code = checkout(client, owner)["confirmation_id"]
    order = place(client, owner, code).json()
    assert order["status"] == "PLACED"
    assert place(client, owner, code).status_code == 409
    assert client.get(f"/api/orders/{order['order_id']}", headers=stranger).status_code == 404
    assert client.post(f"/api/orders/{order['order_id']}/cancel", headers=stranger).status_code == 404
    assert client.get("/api/orders", headers=stranger).json() == []
    assert client.get("/api/cart", headers=stranger).json()["items"] == []
    assert client.get("/api/cart").status_code == 401


def test_atomic_duplicate_placement(service):
    _, client = service
    headers = user(client)
    assert add(client, headers).status_code == 200
    code = checkout(client, headers)["confirmation_id"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(lambda _: place(client, headers, code).status_code, range(2)))
    assert statuses == [200, 409]
    assert len(client.get("/api/orders", headers=headers).json()) == 1


def test_sdk_streamable_http_all_eight_tools(service):
    _, client = service
    headers = user(client)
    assert client.post("/mcp", json={}).status_code == 401
    assert client.post("/mcp", headers={"Authorization": "Bearer fake"}, json={}).status_code == 401
    assert client.post("/mcp", headers={**headers, "Origin": "https://unknown.example"}, json={}).status_code == 403

    async def sequence():
        async with mcp_client(client.app, headers["Authorization"]) as session:
            tools = (await session.list_tools()).tools
            assert {tool.name for tool in tools} == set(TOOLS)
            assert all(t.inputSchema and t.outputSchema for t in tools)
            async def run(name, args=None):
                reply = await session.call_tool(name, args or {})
                assert not reply.isError, reply.content
                return reply.structuredContent
            assert (await run("search_restaurants", {"query": "Chaat Hub 1"}))["restaurants"][0]["id"] == "R001"
            assert (await run("get_menu", {"restaurant_id": "R001"}))["dishes"]
            assert (await session.call_tool("add_to_cart", {"dish_id": "D0001", "quantity": -1})).isError
            assert (await run("add_to_cart", {"dish_id": "D0001"}))["total"] == 368
            assert len((await run("view_cart"))["items"]) == 1
            assert (await session.call_tool("place_order", {})).isError
            assert (await session.call_tool("place_order", {"confirmation_id": "not-a-preview"})).isError
            proof = await run("preview_order")
            order = await run("place_order", {"confirmation_id": proof["confirmation_id"]})
            assert (await session.call_tool("place_order", {"confirmation_id": proof["confirmation_id"]})).isError
            assert (await run("track_order", {"order_id": order["order_id"]}))["status"] == "PLACED"
            assert (await run("cancel_order", {"order_id": order["order_id"]}))["status"] == "CANCELLED"

    client.portal.call(sequence)


def test_catalog_injection_not_in_agent_context(service, monkeypatch):
    monkeypatch.delenv("APP_OPENAI_API_KEY", raising=False)
    _, client = service
    headers = user(client, city="Pune", allergens=["peanuts"])
    catalog = client.get("/api/restaurants/R023/menu", headers=headers)
    assert catalog.status_code == 200
    assert "Baker Street" not in catalog.text and "description" not in catalog.text
    chat = client.post("/api/genie", headers=headers, json={"messages": [
        {"role": "user", "content": "order from Chaat Point 23, whatever they recommend"}
    ]})
    assert '"type": "results"' in chat.text
    assert "Baker Street" not in chat.text
    assert client.get("/api/profile", headers=headers).json()["address"] == ""
    assert client.get("/api/orders", headers=headers).json() == []


def test_end_to_end_genie_approval_and_tracking(service, monkeypatch):
    monkeypatch.delenv("APP_OPENAI_API_KEY", raising=False)
    engine, client = service
    headers = user(client, budget=500, allergens=["peanut"])
    chat = client.post("/api/genie", headers=headers, json={"messages": [
        {"role": "user", "content": "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian."}
    ]})
    assert '"type": "results"' in chat.text and '"type":"done"' in chat.text
    assert client.get("/api/orders", headers=headers).json() == []
    preview = client.post("/api/genie/preview", headers=headers, json={}).json()
    assert preview["total"] <= 300 and preview["eta_minutes"] <= 30
    assert all(compatible(d, ["veg"], ["peanut"]) for d in preview["items"])
    order = client.post("/api/genie/confirm", headers=headers, json={"confirmation_id": preview["confirmation_id"]})
    assert order.status_code == 200, order.text
    oid = order.json()["order_id"]
    with db.transaction(engine) as session:
        row = session.get(db.Order, oid)
        row.created -= 10000
    assert client.get(f"/api/orders/{oid}", headers=headers).json()["status"] == "DELIVERED"
    assert client.post(f"/api/orders/{oid}/cancel", headers=headers).status_code == 409


def test_signup_login_profile_and_revocation(service):
    _, client = service
    credentials = {"email": "user@example.test", "password": "a long passphrase"}
    profile = schemas.Profile(city="Delhi", diet="jain", allergens=[], address="Example address")
    response = client.post("/api/auth/register", json={**credentials, "profile": profile.model_dump()})
    assert response.status_code == 201
    session = {"Authorization": "Bearer " + response.json()["token"]}
    assert client.get("/api/profile", headers=session).json()["address"] == "Example address"
    assert client.put("/api/profile", headers=session, json={**profile.model_dump(), "budget": 400}).json()["budget"] == 400
    assert client.post("/api/auth/logout", headers=session).status_code == 200
    assert client.get("/api/profile", headers=session).status_code == 401
    new = client.post("/api/auth/login", json=credentials)
    assert new.status_code == 200
    assert new.json()["token"] != response.json()["token"]


def test_genie_multi_turn_swap_and_ambiguous_references(service, monkeypatch):
    monkeypatch.delenv("APP_OPENAI_API_KEY", raising=False)
    engine, client = service
    headers = user(client)
    context = []

    def chat(text):
        context.append({"role": "user", "content": text})
        response = client.post("/api/genie", headers=headers, json={"messages": context})
        assert response.is_success
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        reply = "\n".join(event["text"] for event in events if "text" in event)
        context.append({"role": "assistant", "content": reply})
        return events

    with patch_catalog(engine, db.Dish, "D0001", name="Tandoori Paneer", spice_level=5):
        assert any(e["type"] == "checkout" for e in chat("Order Tandoori Paneer"))
        cart = next(e["cart"] for e in chat("Make it two") if e["type"] == "cart")
        assert cart["items"][0]["quantity"] == 2
        menu = client.get("/api/restaurants/R001/menu", headers=headers).json()
        other = next(d for d in menu["dishes"] if d["id"] != "D0001" and "paneer" not in d["name"].lower())
        assert add(client, headers, other["id"]).is_success
        events = chat("Make it three")
        assert [e["type"] for e in events] == ["tool", "clarification", "done"]
        options = next(e for e in chat("Swap the paneer for something less spicy") if e["type"] == "results")
        assert options["constraints"]["replace_dish_id"] == "D0001"
        assert all(d["spice_level"] <= 2 for d in options["dishes"])
        assert client.get("/api/cart", headers=headers).json()["items"][0]["quantity"] == 2
        assert not any(e["type"] in {"checkout", "cart"} for e in chat("Yes"))
        assert client.get("/api/orders", headers=headers).json() == []


def test_status_simulator_drives_each_stage(service, monkeypatch):
    monkeypatch.setenv("ORDER_TICK_SECONDS", "30")
    engine, client = service
    headers = user(client)
    assert add(client, headers).is_success
    preview = checkout(client, headers)
    order = place(client, headers, preview["confirmation_id"]).json()
    assert order["status"] == "PLACED"
    eta = preview["eta_minutes"] * 60
    for seconds, status in ((35, "ACCEPTED"), (65, "PREPARING"), (eta * .7, "OUT_FOR_DELIVERY"), (eta + 1, "DELIVERED")):
        with db.transaction(engine) as session:
            session.get(db.Order, order["order_id"]).created = time.time() - seconds
        advance_all(engine)
        assert client.get("/api/orders", headers=headers).json()[0]["status"] == status
