"""Durable bounded retries. Per-ticket FIFO; independent tickets may progress.

Existing unacknowledged deliveries are held on upgrade. No automatic legacy replay.
The existing stable client_message_id is used for every attempt, including lost ACKs.
"""
from datetime import datetime, timedelta
import logging
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from models import EcommerceMessage, EcommerceTicket, EcommerceConversation, EcommerceOutboxState, Message, TicketStatus

MAX_ATTEMPTS = 6
MAX_SENDS_PER_CYCLE = 5
BASE_DELAY = 8
MAX_DELAY = 300
TERMINAL = {"held", "blocked", "failed"}
logger = logging.getLogger(__name__)


def event(state, now, status, code=None):
    state.status, state.error_code = status, code
    state.history = [*(state.history or []), {"at": now.isoformat()+"Z", "attempt": state.attempts,
                                             "status": status, "code": code}]


def pending(db, ticket_id=None):
    q = db.query(EcommerceMessage).join(Message).filter(EcommerceMessage.source_message_id.is_(None), EcommerceMessage.source_key.is_(None))
    return q.filter(Message.ticket_id == ticket_id) if ticket_id is not None else q


def summary(db, ticket_id=None):
    rows = pending(db, ticket_id).all()
    counts = {}
    actionable = 0
    for row in rows:
        status = row.retry_state.status if row.retry_state else "pending"
        counts[status] = counts.get(status, 0) + 1
        if status not in TERMINAL:
            actionable += 1
    # Terminal rows remain visible in "states" for audit, but must not make the
    # ticket permanently unready or block newer messages behind them.
    return {"pending": actionable, "states": counts}


def run(db, queue, request, ticket_id=None, now=None):
    now = now or datetime.utcnow()
    # Import may have recovered a lost ACK before this cycle. Close the retry
    # audit state as well; do not leave a confirmed message marked 'sending'.
    for state in db.query(EcommerceOutboxState).all():
        delivery = state.delivery
        if (delivery.source_message_id or delivery.source_key) and state.status not in {"sent", "cancelled"}:
            event(state, now, "cancelled" if (delivery.source_key or "").startswith("cancelled:") else "sent", "ack_reconciled")
            state.next_retry_at = None
    before = {r.id for r in pending(db, ticket_id).all()}
    queue(db, ticket_id)
    rows = pending(db, ticket_id).order_by(EcommerceMessage.id).all()
    for row in rows:
        if row.retry_state is None:
            state = EcommerceOutboxState(delivery=row, attempts=0, history=[])
            event(state, now, "held" if row.id in before else "pending", "legacy_review_required" if row.id in before else None)
            db.add(state)
    db.commit()  # The decision to hold old messages survives restarts.
    # Persisted window budget also covers repeated publish() calls and restarts;
    # limiting only each loop would let rapid manual submissions bypass the cap.
    recent = db.query(EcommerceOutboxState).filter(EcommerceOutboxState.last_attempt_at > now - timedelta(seconds=BASE_DELAY)).count()
    budget = max(0, MAX_SENDS_PER_CYCLE - recent)
    blocked_tickets, sends = set(), 0
    for row in rows:
        ticket = row.message.ticket
        if ticket.id in blocked_tickets:
            continue
        state = row.retry_state
        # Terminal rows are audit records only. They must not consume the
        # per-ticket slot, otherwise one held/blocked/failed message would
        # permanently block every newer message on the same ticket.
        if state.status in TERMINAL:
            continue
        if state.next_retry_at and state.next_retry_at > now:
            # A message awaiting retry still holds the ticket to preserve order.
            blocked_tickets.add(ticket.id)
            continue
        if state.attempts >= MAX_ATTEMPTS:
            event(state, now, "failed", "retry_exhausted")
            state.next_retry_at = None
            row.error = row.error or "已达到重试上限，需人工核对送达状态"
            db.commit()
            continue
        if sends >= budget:
            continue
        blocked_tickets.add(ticket.id)  # Release only after a confirmed ACK.
        link = db.query(EcommerceTicket).filter_by(ticket_id=ticket.id).first()
        chat = None if link else db.query(EcommerceConversation).filter_by(ticket_id=ticket.id).one()
        path = f"/after-sales/{link.after_sale_id}/messages" if link else f"/conversations/{chat.conversation_id}/messages"
        state.attempts += 1
        state.last_attempt_at = now
        # Persist intent before sending. A crash or ACK commit failure must wait,
        # then retry the SAME idempotency key, never invent a new message ID.
        state.next_retry_at = now + timedelta(seconds=min(MAX_DELAY, BASE_DELAY * 2**(state.attempts-1)))
        event(state, now, "sending")
        db.commit()
        sends += 1
        try:
            result = request(path, {"content": row.message.content, "client_message_id": row.client_message_id,
                                    "ai_generated": bool(row.message.ai_model)})
            if not isinstance(result, dict) or type(result.get("id")) is not int or result["id"] <= 0:
                raise HTTPException(502, "电商返回的发送确认缺少有效消息编号")
            if link:
                row.source_message_id = result["id"]
            else:
                row.source_key = f"conversation:{chat.conversation_id}:message:{result['id']}"
            row.error = None
            state.next_retry_at = None
            event(state, now, "sent")
            if ticket.status != TicketStatus.ESCALATED:
                ticket.status = TicketStatus.WAITING_USER
            ticket_id_value, row_id = ticket.id, row.id
            try:
                db.commit()
            except IntegrityError:
                # A remote acknowledgement must never collide with another local
                # outbox row. Keep the audit record, surface it for manual review,
                # and let newer messages on this ticket proceed.
                db.rollback()
                conflict = db.get(EcommerceMessage, row_id)
                if conflict and conflict.retry_state:
                    event(conflict.retry_state, now, "failed", "ack_conflict")
                    conflict.retry_state.next_retry_at = None
                    conflict.error = "送达确认与已有记录冲突，需人工核对"
                    db.commit()
                blocked_tickets.discard(ticket_id_value)
                continue
            blocked_tickets.remove(ticket.id)
        except HTTPException as exc:
            code = (exc.headers or {}).get("X-Support-Error-Code")
            # Recognize the old server's config error as well during rolling updates.
            bad_operator = code == "operator_invalid" or "请配置有效的客服集成操作账号" in str(exc.detail)
            transient = exc.status_code in {408, 425, 429} or exc.status_code >= 500
            status = "blocked" if bad_operator or exc.status_code in {401, 403} else "retrying" if transient and state.attempts < MAX_ATTEMPTS else "failed"
            code = code or ("authorization_failed" if exc.status_code in {401, 403} else "retry_exhausted" if transient and state.attempts >= MAX_ATTEMPTS else f"http_{exc.status_code}")
            if bad_operator:
                code = "operator_invalid"
            row.error = str(exc.detail)[:2000]
            event(state, now, status, code)
            if status in TERMINAL:
                state.next_retry_at = None
                blocked_tickets.discard(ticket.id)
            db.commit()
            logger.warning("Support delivery ticket=%s outbox=%s attempt=%s state=%s code=%s http=%s", ticket.id, row.id, state.attempts, status, code, exc.status_code)
        except Exception:
            # ACK may have reached commerce. Roll back only this ACK transaction;
            # durable 'sending' intent and the stable key allow safe reconciliation.
            db.rollback()
            logger.error("Support delivery acknowledgement persistence failed; reconcile by stable client ID", exc_info=False)
            raise
    return summary(db, ticket_id)
