"""Notification receipts and replay regression; isolated SQLite only."""
from datetime import datetime
from types import SimpleNamespace
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from database import Base
from models import Message, MessageRole, Ticket, TicketStatus
from services.support_notifications import (SupportNotification, SupportNotificationRead, capture_ticket, inbox, mark_read, mark_all_read)
from services.ecommerce_integration import import_record, import_conversation

@pytest.fixture
def db(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'notifications.sqlite3'}")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()

def user(key):
    return SimpleNamespace(state=SimpleNamespace(staff_user={"id": key}))

def listing(db, key=1):
    return inbox(user(key), after=None, before=None, limit=100, db=db)

def sale(kind="refund"):
    return {"id": 10, "user_id": 7, "user_name": "隔离买家", "product_name": "隔离商品", "order_no": "QA-NOTIFICATION",
            "service_type": kind, "reason": "隔离申请原因", "create_time": "2026-11-26T10:00:00",
            "update_time": "2026-11-26T10:00:00", "status": "pending", "handling_mode": "ai", "messages": []}

@pytest.mark.parametrize("kind", ["refund", "return", "exchange"])
def test_after_sale_reminds_even_when_ai_received(db, kind):
    source = sale(kind)
    ticket = import_record(db, source)
    ticket.status = TicketStatus.WAITING_USER
    db.commit()
    import_record(db, source); db.commit()
    rows = listing(db)
    assert rows["unread_count"] == 1
    assert rows["items"][0]["kind"] == "after_sale"
    assert rows["items"][0]["product"] == "隔离商品"
    assert rows["items"][0]["reason"] == "隔离申请原因"
    assert db.query(SupportNotification).count() == 1
    assert ticket.status == TicketStatus.WAITING_USER

def test_human_and_buyer_messages_replay_once(db):
    source = sale()
    ticket = import_record(db, source); db.commit()
    source.update(handling_mode="human_requested", human_reason="请人工检查", human_requested_at="2026-11-26T10:01:00")
    source["messages"] = [
        {"id": 100, "sender_role": "system", "content": "已申请人工客服，AI自动回复已停止，请等待客服接待。", "create_time": "2026-11-26T10:01:00"},
        {"id": 101, "sender_role": "customer", "content": "请确认处理", "create_time": "2026-11-26T10:02:00"}]
    import_record(db, source); db.commit()
    import_record(db, source); db.commit()
    assert sorted(n.kind for n in db.query(SupportNotification)) == ["after_sale", "buyer_message", "human_request"]
    assert listing(db)["human_requests"][0]["ticket_id"] == ticket.id

def test_consultation_first_message_after_empty_creation_is_not_lost(db):
    source = {"id": 9, "user_name": "买家", "title": "售后咨询", "create_time": "2026-11-26T10:00:00", "update_time": "2026-11-26T10:00:00", "messages": [], "conversation_closed": False, "handling_mode": "ai"}
    ticket = import_conversation(db, source); db.commit()
    source["messages"] = [{"id": 99, "sender_role": "customer", "content": "咨询新问题", "create_time": "2026-11-26T10:01:00"}]
    import_conversation(db, source); db.commit()
    assert db.query(SupportNotification).filter_by(kind="consultation").count() == 1
    assert db.query(SupportNotification).filter_by(kind="buyer_message").count() == 1

def test_receipts_are_staff_scoped_idempotent_and_do_not_resolve(db):
    ticket = import_record(db, sale()); db.commit()
    event = listing(db)["items"][0]
    status = ticket.status
    mark_read(event["id"], user(1), db); mark_read(event["id"], user(1), db)
    assert listing(db, 1)["unread_count"] == 0
    assert listing(db, 2)["unread_count"] == 1
    assert ticket.status == status and ticket.ecommerce_source.snapshot["status"] == "pending"
    assert db.query(SupportNotificationRead).count() == 1

def test_read_all_watermark_preserves_inflight_new_events(db):
    ticket = import_record(db, sale()); db.commit()
    cursor = listing(db)["cursor"]
    db.add(Message(ticket_id=ticket.id, role=MessageRole.USER, content="更新", created_at=datetime.utcnow()))
    capture_ticket(db, ticket); db.commit()
    mark_all_read(user(1), through=cursor, db=db)
    assert listing(db)["unread_count"] == 1
    new = inbox(user(1), after=cursor, before=None, limit=100, db=db)
    assert len(new["new_items"]) == 1 and new["new_items"][0]["kind"] == "buyer_message"

def test_capture_rolls_back_with_business_event(db):
    ticket = Ticket(title="隔离咨询", customer_name="买家", customer_email="test@example.invalid")
    db.add(ticket); capture_ticket(db, ticket); db.rollback()
    assert db.query(Ticket).count() == db.query(SupportNotification).count() == 0


def test_history_backfill_orders_by_real_time_and_pages_stably(db):
    recent = Ticket(title="较新事件", customer_name="买家", customer_email="test@example.invalid", created_at=datetime(2026,11,26))
    old = Ticket(title="较早事件", customer_name="买家", customer_email="test@example.invalid", created_at=datetime(2026,10,23))
    db.add(recent); capture_ticket(db, recent); db.commit()
    db.add(old); capture_ticket(db, old); db.commit()
    first = inbox(user(1), after=None, before=None, limit=1, db=db)
    assert first["items"][0]["ticket_id"] == recent.id
    assert first["next_before"] == first["items"][0]["id"]
    second = inbox(user(1), after=None, before=first["next_before"], limit=1, db=db)
    assert second["items"][0]["ticket_id"] == old.id
    assert second["next_before"] is None
