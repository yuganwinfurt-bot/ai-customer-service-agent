"""Regression tests for support-chat state and after-sale operations."""
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from database import Base
from models import (
    EcommerceMessage,
    EcommerceTicket,
    Message,
    MessageRole,
    Ticket,
    TicketCategory,
    TicketStatus,
)
from services import ecommerce_integration as commerce
from services.agent_model_bridge import reply_blocked_reason


def test_after_sale_action_is_not_blocked_by_pending_customer_reply(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as db:
            ticket = Ticket(title="退款申请", customer_name="测试买家", customer_email="", category=TicketCategory.REFUND,
                            status=TicketStatus.PENDING)
            db.add(ticket)
            db.flush()
            link = EcommerceTicket(ticket_id=ticket.id, after_sale_id=71, snapshot={"status": "pending", "conversation_closed": False})
            message = Message(ticket_id=ticket.id, role=MessageRole.AGENT, content="待发送回复")
            db.add_all([link, message])
            db.flush()
            delivery = EcommerceMessage(message_id=message.id, client_message_id="isolated-pending-reply")
            db.add(delivery)
            db.commit()

            monkeypatch.setattr(commerce, "request", lambda path, payload: {"id": 71, "status": "approved"})
            monkeypatch.setattr(commerce, "import_record", lambda session, data: None)
            monkeypatch.setattr(commerce, "deliver_replies", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("approval must not send replies")))

            result = commerce.action(db, ticket, "approve", {"action": "approve"})

            assert result.id == ticket.id
            assert delivery.source_message_id is None
            assert delivery.source_key is None
            assert db.query(EcommerceMessage).count() == 1
    finally:
        engine.dispose()


def test_customer_ended_chat_does_not_resolve_pending_after_sale_ticket():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as db:
            ticket = commerce.import_record(db, {
                "id": 72,
                "service_type": "refund",
                "product_name": "隔离商品",
                "order_no": "ISOLATED-72",
                "user_id": 3,
                "reason": "隔离测试原因",
                "description": "隔离测试说明",
                "user_name": "隔离买家",
                "username": "isolated-buyer",
                "create_time": "2026-11-23T10:00:00",
                "status": "pending",
                "conversation_closed": True,
                "handling_mode": "ai",
                "messages": [],
            })
            assert ticket.status == TicketStatus.PENDING
            assert ticket.ecommerce_source.snapshot["status"] == "pending"
            assert ticket.ecommerce_source.snapshot["conversation_closed"] is True
            assert reply_blocked_reason(db, ticket) == "客服会话已结束，不能继续自动回复"
    finally:
        engine.dispose()


def test_after_sale_terminal_state_does_not_automatically_resolve_support_ticket():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as db:
            ticket = commerce.import_record(db, {
                "id": 73,
                "service_type": "refund",
                "product_name": "隔离商品",
                "order_no": "ISOLATED-73",
                "user_id": 4,
                "reason": "隔离测试原因",
                "description": "隔离测试说明",
                "user_name": "隔离买家",
                "username": "isolated-buyer",
                "create_time": "2026-11-23T10:00:00",
                "update_time": "2026-11-23T10:30:00",
                "status": "pending",
                "conversation_closed": False,
                "handling_mode": "human",
                "messages": [],
            })
            assert ticket.status == TicketStatus.ESCALATED
            ticket_status_before = ticket.status
            ticket.ecommerce_source.snapshot = {"status": "pending"}

            commerce.import_record(db, {
                "id": 73,
                "service_type": "refund",
                "product_name": "隔离商品",
                "order_no": "ISOLATED-73",
                "user_id": 4,
                "reason": "隔离测试原因",
                "description": "隔离测试说明",
                "user_name": "隔离买家",
                "username": "isolated-buyer",
                "create_time": "2026-11-23T10:00:00",
                "update_time": "2026-11-23T10:30:00",
                "status": "completed",
                "conversation_closed": False,
                "handling_mode": "human",
                "messages": [],
            })

            assert ticket.status == ticket_status_before
            assert ticket.ecommerce_source.snapshot["status"] == "completed"
            assert reply_blocked_reason(db, ticket) == "售后申请已结束，不能继续自动回复"
    finally:
        engine.dispose()
