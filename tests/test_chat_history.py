import asyncio
from contextlib import asynccontextmanager
import json
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest

from twiggy import agent, auth, chat_history, db
from twiggy.api import create_app


@pytest.fixture(scope="module")
def service(tmp_path_factory):
    engine = db.make_engine(f"sqlite:///{tmp_path_factory.mktemp('chat')}/chat.sqlite3")
    with TestClient(create_app(engine, evaluation=True)) as client:
        yield client, engine
    engine.dispose()


def account(client):
    result = client.post("/api/eval/token", json={"city": "Bengaluru", "diet": "veg", "allergens": []})
    assert result.is_success
    return {"Authorization": "Bearer " + result.json()["token"]}


def order(client, headers, dish="D0001"):
    assert client.post("/api/cart/items", headers=headers, json={"dish_id": dish}).is_success
    proof = client.post("/api/genie/preview", headers=headers, json={}).json()
    result = client.post("/api/genie/confirm", headers=headers, json={"confirmation_id": proof["confirmation_id"]})
    assert result.is_success, result.text
    return result.json()


def events(response):
    assert response.is_success
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def chat(client, headers, prompt):
    return events(client.post("/api/genie", headers=headers, json={"messages": [{"role": "user", "content": prompt}]}))


def test_past_orders_are_private_and_verified_against_current_profile(service, monkeypatch):
    client, _ = service
    monkeypatch.delenv("APP_OPENAI_API_KEY", raising=False)
    owner, stranger = account(client), account(client)
    order(client, owner)
    valid = order(client, owner)
    cancelled = order(client, owner)
    cancel = client.post(f"/api/orders/{cancelled['order_id']}/cancel", headers=owner)
    assert cancel.is_success
    venue = valid["cart"]["restaurant_name"]
    memory = client.get("/api/genie/usual", headers=owner).json()
    assert memory["id"] == "D0001" and memory["times_ordered"] == 2
    assert client.get("/api/genie/usual", headers=stranger).json() is None
    assert client.get("/api/genie/usual").status_code == 401
    response = chat(client, owner, f"My usual from {venue}?")
    trace, = [e for e in response if e["type"] == "tool"]
    assert trace["label"] == "Check your past orders" and trace["detail"]
    assert next(e for e in response if e["type"] == "results")["dishes"][0]["id"] == memory["id"]
    assert client.get("/api/cart", headers=owner).json()["items"] == []
    assert len(client.get("/api/orders", headers=owner).json()) == 3
    assert not any(e["type"] == "results" for e in chat(client, owner, "My usual from a restaurant I never used?"))
    assert not any(e["type"] == "results" for e in chat(client, owner, "My usual under ₹100?"))
    profile = client.get("/api/profile", headers=owner).json()
    assert client.put("/api/profile", headers=owner, json={**profile, "budget": 100}).is_success
    assert client.get("/api/genie/usual", headers=owner).json() is None


def test_chat_trace_has_readable_tool_results(service, monkeypatch):
    client, _ = service
    monkeypatch.delenv("APP_OPENAI_API_KEY", raising=False)
    response = chat(client, account(client), "Find vegetarian food under ₹400")
    traces = [e for e in response if e["type"] == "tool"]
    assert traces[0]["label"] == "Find matching restaurants"
    assert "matching" in traces[0]["detail"]
    assert any(step["label"] == "Check restaurant menu" and "eligible" in step["detail"] for step in traces)
    assert response[-1] == {"type": "done"}


def test_sse_pushes_owner_status_changes_and_stops_after_revocation(service, monkeypatch):
    client, engine = service
    owner, stranger = account(client), account(client)
    monkeypatch.setenv("ORDER_TICK_SECONDS", "300")
    mine, theirs = order(client, owner), order(client, stranger)
    monkeypatch.setattr(chat_history, "ORDER_STREAM_SECONDS", 2)
    monkeypatch.setattr(chat_history, "ORDER_PUSH_INTERVAL", 0.03)
    original = chat_history.order_updates
    calls = 0

    def update(engine, uid, session_digest):
        nonlocal calls
        calls += 1
        if calls == 2:
            with db.transaction(engine, uid, lock=True) as session:
                session.get(db.Order, mine["order_id"]).status = "PREPARING"
        if calls == 4:
            auth.logout(engine, owner["Authorization"])
        return original(engine, uid, session_digest)

    monkeypatch.setattr(chat_history, "order_updates", update)
    assert client.get("/api/genie/order-events").status_code == 401
    response = client.get("/api/genie/order-events", headers=owner)
    assert response.headers["content-type"].startswith("text/event-stream")
    assert "no-store" in response.headers["cache-control"]
    stream = events(response)
    assert stream[0] == {"type": "ready"} and stream[-1] == {"type": "session_ended"}
    updates = [e for e in stream if e["type"] == "order_update"]
    assert [(e["order_id"], e["status"]) for e in updates] == [(mine["order_id"], "PLACED"), (mine["order_id"], "PREPARING")]
    assert theirs["order_id"] not in response.text and "delivery_address" not in response.text


def test_model_stream_sends_final_deltas_not_planner_drafts(monkeypatch):
    requests = []
    final_consumed = False

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            pass

        @asynccontextmanager
        async def stream(self, method, url, **kwargs):
            body = kwargs["json"]
            requests.append(body)
            planning = "tools" in body

            async def lines():
                nonlocal final_consumed
                for text in ["internal draft"] if planning else ["The menu ", "is ready."]:
                    yield "data: " + json.dumps({"choices": [{"delta": {"content": text}}]})
                if not planning:
                    final_consumed = True
                yield "data: [DONE]"

            yield SimpleNamespace(raise_for_status=lambda: None, aiter_lines=lines)

    class FakeSession:
        async def list_tools(self):
            return SimpleNamespace(tools=[])

    async def verify():
        stream = agent.provider(FakeSession(), [agent.Turn(role="user", content="Hello")],
                                {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": None}, "test-only")
        first = await anext(stream)
        assert first == {"type": "delta", "text": "The menu "}
        assert not final_consumed
        assert [item async for item in stream] == [{"type": "delta", "text": "is ready."}]
        assert len(requests) == 2 and final_consumed

    monkeypatch.setattr(agent.httpx, "AsyncClient", FakeClient)
    asyncio.run(verify())
