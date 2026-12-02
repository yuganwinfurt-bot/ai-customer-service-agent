"""Retain reviewed production fixes without touching production services/data."""
import hashlib
import time
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from database import Base, get_db
from models import EcommerceMessage, Message, MessageRole
from services import ecommerce_integration as commerce
from services import rag_integration as rag
from services import staff_auth


def sale(closed=False):
    return {"id": 801, "service_type": "refund", "product_name": "隔离商品", "order_no": "MERGE-801",
            "user_id": 3, "user_name": "隔离买家", "reason": "隔离测试", "create_time": "2026-11-26T10:00:00",
            "status": "pending", "handling_mode": "ai", "conversation_closed": closed, "messages": []}


def test_closed_chat_cancels_new_unflushed_reply_with_autoflush_disabled():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine, autoflush=False) as db:
            ticket = commerce.import_record(db, sale())
            db.commit()
            reply = Message(ticket_id=ticket.id, role=MessageRole.AGENT, content="尚未发送的隔离回复")
            db.add(reply)
            assert reply.id is None
            commerce.import_record(db, sale(closed=True))
            delivery = db.query(EcommerceMessage).filter_by(message_id=reply.id).one()
            assert delivery.source_key == f"cancelled:closed:{reply.id}"
            assert delivery.error == "会话已结束，本条未送达的回复已取消"
    finally:
        engine.dispose()


def test_join_duplicate_messages_are_queued_once(monkeypatch):
    messages = [SimpleNamespace(id=30), SimpleNamespace(id=30), SimpleNamespace(id=31)]

    class Query:
        distinct_requested = False
        def outerjoin(self, *args): return self
        def filter(self, *args): return self
        def distinct(self):
            self.distinct_requested = True
            return self
        def all(self): return messages

    query = Query()
    added = []
    db = SimpleNamespace(query=lambda *args: query, add=added.append, flush=lambda: None,
                         commit=lambda: pytest.fail("commit=False must not commit"))
    monkeypatch.setenv("ECOMMERCE_BRIDGE_TOKEN", "isolated-merge-fixture")
    commerce.queue_replies(db, commit=False)
    assert query.distinct_requested
    assert [message.message_id for message in added] == [30, 31]
    assert len({message.client_message_id for message in added}) == 2


@pytest.fixture
def sync_client(monkeypatch):
    app = FastAPI()
    staff_auth.install_auth(app)
    @app.middleware("http")
    async def forwarded_client(request, call_next):
        request.scope["client"] = ("203.0.113.15", 32100)
        return await call_next(request)
    app.include_router(rag.router)
    app.dependency_overrides[get_db] = lambda: None
    calls = []
    def request(path, payload=None):
        calls.append(path)
        return None if path == "jobs/latest" else {"id": "isolated-job", "status": "queued"}
    monkeypatch.setattr(rag, "request_rag", request)
    monkeypatch.setattr(rag, "export_records", lambda db: [])
    monkeypatch.setattr(staff_auth, "sessions", {})
    with TestClient(app) as client:
        yield client, calls


@pytest.mark.parametrize("role", ["admin", "user"])
def test_authenticated_staff_can_sync_behind_public_proxy(sync_client, role):
    client, calls = sync_client
    cookie = "isolated-staff-cookie"
    key = hashlib.sha256(cookie.encode()).hexdigest()
    staff_auth.sessions[key] = staff_auth.StaffSession("isolated-jwt", {"id": 8, "role": role, "status": 1},
                                                    time.time() + 60, time.monotonic())
    client.cookies.set(staff_auth.COOKIE, cookie, path="/api")
    result = client.post("/api/integrations/rag/sync", headers={"Origin": "http://testserver"})
    assert result.status_code == 202
    assert result.json()["id"] == "isolated-job"
    assert calls == ["jobs/latest", "jobs"]


def test_guest_sync_is_rejected_before_rag_call(sync_client):
    client, calls = sync_client
    assert client.post("/api/integrations/rag/sync").status_code == 401
    assert calls == []


def test_untrusted_origin_is_rejected_before_rag_call(sync_client):
    client, calls = sync_client
    assert client.post("/api/integrations/rag/sync", headers={"Origin": "https://untrusted.example.invalid"}).status_code == 403
    assert calls == []
