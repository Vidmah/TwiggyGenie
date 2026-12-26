from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import time

from fastapi.testclient import TestClient
import httpx
import pytest

from twiggy import commerce, db, suggestions
from twiggy.api import create_app


@pytest.fixture(scope="module")
def service(tmp_path_factory):
    path = tmp_path_factory.mktemp("sharing") / "sharing.sqlite3"
    engine = db.make_engine(f"sqlite:///{path}")
    with TestClient(create_app(engine, evaluation=True)) as client:
        yield engine, client
    engine.dispose()


def account(client, **overrides):
    reply = client.post("/api/eval/token", json={"city": "Bengaluru", "diet": "veg", "allergens": [], **overrides})
    assert reply.is_success, reply.text
    return {"Authorization": f"Bearer {reply.json()['token']}"}


def share(client, host):
    reply = client.post("/api/group", headers=host)
    assert reply.status_code == 201, reply.text
    return {"X-Twiggy-Invite": reply.json()["code"]}


def add(client, headers, dish="D0001", *, group=False, quantity=1):
    return client.post("/api/group/items" if group else "/api/cart/items", headers=headers,
                       json={"dish_id": dish, "quantity": quantity})


def test_shared_cart_is_owner_scoped_and_updates_atomically(service):
    _, client = service
    host, first, second = (account(client) for _ in range(3))
    assert client.post("/api/group", headers=host).status_code == 409
    assert add(client, host).is_success
    invite = share(client, host)
    assert client.get("/api/group", headers=invite).status_code == 401
    joined = client.get("/api/group", headers={**first, **invite}).json()
    assert not joined["is_host"] and joined["accepting_items"]
    assert set(joined["cart"]) == {"items", "subtotal", "delivery_fee", "total", "eta_minutes"}
    assert client.delete("/api/group", headers={**first, **invite}).status_code == 404
    preview = client.post("/api/orders/preview", headers=host, json={}).json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda guest: add(client, {**guest, **invite}, group=True), [first, second]))
    assert all(response.is_success for response in responses), [r.text for r in responses]
    assert client.get("/api/cart", headers=first).json()["items"] == []
    assert client.get("/api/cart", headers=host).json()["items"][0]["quantity"] == 3
    previous = {"confirmation_id": preview["confirmation_id"]}
    assert client.post("/api/orders/place", headers=first, json=previous).status_code == 409
    assert client.post("/api/orders/place", headers=host, json=previous).status_code == 409
    approved = client.post("/api/orders/preview", headers=host, json={}).json()
    result = client.post("/api/orders/place", headers=host, json={"confirmation_id": approved["confirmation_id"]})
    assert result.is_success
    assert client.get("/api/group", headers={**first, **invite}).status_code == 404


def test_group_respects_both_profiles_and_cart_limits(service):
    _, client = service
    host, guest = account(client, budget=750, allergens=["tree_nut"]), account(client, allergens=["peanut"])
    assert add(client, host).is_success
    invite = share(client, host)
    restricted = client.get("/api/group", headers={**guest, **invite}).json()
    assert "D0010" not in {dish["id"] for dish in restricted["dishes"]}
    assert add(client, {**guest, **invite}, dish="D0010", group=True).status_code == 409
    unrestricted = account(client)
    assert add(client, {**unrestricted, **invite}, dish="D0003", group=True).status_code == 409
    assert add(client, {**unrestricted, **invite}, dish="D0026", group=True).status_code == 409
    assert add(client, {**unrestricted, **invite}, group=True, quantity=2).status_code == 409
    assert add(client, {**unrestricted, **invite}, group=True).is_success
    assert client.get("/api/cart", headers=host).json()["items"][0]["quantity"] == 2


def test_group_link_rotation_expiry_and_revocation(service):
    engine, client = service
    host, guest = account(client), account(client)
    assert add(client, host).is_success
    old, active = share(client, host), share(client, host)
    assert client.get("/api/group", headers={**guest, **old}).status_code == 404
    assert client.delete("/api/group", headers={**host, **active}).is_success
    assert add(client, {**guest, **active}, group=True).status_code == 404
    expired = share(client, host)
    with db.transaction(engine) as session:
        group = session.query(db.CartShare).filter_by(invite_digest=commerce.digest(expired["X-Twiggy-Invite"])).one()
        group.expires = time.time() - 1
    assert add(client, {**guest, **expired}, group=True).status_code == 404


def test_suggestions_use_city_time_weather_and_cart_preferences(service, monkeypatch):
    engine, client = service
    calls = []

    def current_weather(url, *, params, timeout):
        calls.append(params)
        return httpx.Response(200, request=httpx.Request("GET", url),
                              json={"current": {"temperature_2m": 23.5, "weather_code": 61}})

    suggestions.city_weather.cache_clear()
    monkeypatch.setattr(suggestions.httpx, "get", current_weather)
    headers = account(client, diet="jain", allergens=["peanut"], budget=500)
    reply = client.get("/api/suggestions?city=Delhi", headers=headers)
    assert reply.is_success, reply.text
    result = reply.json()
    assert result["city"] == "Bengaluru" and result["weather"] == {"temperature": 24, "condition": "Rain"}
    assert result["dishes"] and any(dish["reason"] == "Rainy-day comfort" for dish in result["dishes"])
    assert all(dish["jain_friendly"] and dish["veg_type"] == "veg" and "peanut" not in dish["allergens"]
               and dish["price"] + dish["delivery_fee"] <= 500 for dish in result["dishes"])
    assert calls == [{"latitude": 12.9716, "longitude": 77.5946, "current": "temperature_2m,weather_code"}]

    def unavailable(*args, **kwargs):
        raise httpx.ConnectTimeout("Weather unavailable")

    suggestions.city_weather.cache_clear()
    monkeypatch.setattr(suggestions.httpx, "get", unavailable)
    breakfast = suggestions.recommend(engine, None, "Bengaluru", datetime(2026, 1, 1, 8, tzinfo=suggestions.INDIA))
    dinner = suggestions.recommend(engine, None, "Bengaluru", datetime(2026, 1, 1, 20, tzinfo=suggestions.INDIA))
    assert breakfast.weather is None and dinner.weather is None
    assert (breakfast.meal, dinner.meal) == ("Breakfast", "Dinner")
    assert [dish.id for dish in breakfast.dishes] != [dish.id for dish in dinner.dishes]
    suggestions.city_weather.cache_clear()
