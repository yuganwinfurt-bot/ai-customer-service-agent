"""Durable inbox from committed support events; receipts never modify tickets."""
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String, func, select, and_, or_
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session
from database import Base, get_db
from models import Message, MessageRole, Ticket, TicketStatus

router = APIRouter(prefix="/api/notifications", tags=["客服消息"])
KINDS = {"refund": "退款", "return": "退货退款", "exchange": "换货"}

class SupportNotification(Base):
    __tablename__ = "support_notifications"
    id = Column(Integer, primary_key=True, autoincrement=True)
    event_key = Column(String(180), unique=True, nullable=False)
    ticket_id = Column(Integer, ForeignKey("tickets.id"), nullable=False, index=True)
    kind = Column(String(32), nullable=False)
    payload = Column(JSON, nullable=False)
    created_at = Column(DateTime, nullable=False)

class SupportNotificationRead(Base):
    __tablename__ = "support_notification_reads"
    notification_id = Column(Integer, ForeignKey("support_notifications.id"), primary_key=True)
    staff_id = Column(Integer, primary_key=True)
    read_at = Column(DateTime, nullable=False, default=datetime.utcnow)

def event_time(value, fallback):
    if not value:
        return fallback
    stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone(timedelta(hours=8)))
    return stamp.astimezone(timezone.utc).replace(tzinfo=None)

def capture_ticket(db, ticket, source=None):
    """Called in the existing import/create transaction; unique keys deduplicate replay."""
    db.flush()
    if source is None:
        link = ticket.ecommerce_source or ticket.ecommerce_conversation
        source = link.snapshot if link else {}
    source = source or {}
    base = {"ticket_title": ticket.title, "buyer": ticket.customer_name,
            "product": source.get("product_name") or "",
            "application_type": KINDS.get(source.get("service_type"), "咨询"),
            "reason": source.get("reason") or ""}
    messages = db.query(Message).filter_by(ticket_id=ticket.id).order_by(Message.id).all()
    first_buyer = next((m for m in messages if m.role == MessageRole.USER), None)
    if not base["reason"] and first_buyer:
        base["reason"] = first_buyer.content

    creation = db.query(SupportNotification).filter_by(event_key=f"ticket:{ticket.id}").first()
    initial_buyer_id = creation.payload.get("initial_buyer_message_id") if creation else (first_buyer.id if first_buyer else None)
    base["initial_buyer_message_id"] = initial_buyer_id

    def emit(key, kind, title, reason, stamp):
        payload = {**base, "title": title, "reason": reason}
        # SQLite's conflict clause avoids failed imports when concurrent syncs replay an event.
        db.execute(insert(SupportNotification).values(event_key=key, ticket_id=ticket.id,
                   kind=kind, payload=payload, created_at=stamp).on_conflict_do_nothing(index_elements=["event_key"]))

    is_after_sale = source.get("service_type") in KINDS
    emit(f"ticket:{ticket.id}", "after_sale" if is_after_sale else "consultation",
         f"新{base['application_type']}申请" if is_after_sale else "新咨询工单",
         base["reason"], ticket.created_at)
    for message in messages:
        if message.role == MessageRole.SYSTEM and "已申请人工客服" in message.content:
            emit(f"human-message:{message.id}", "human_request", "买家申请人工接待",
                 source.get("human_reason") or message.content, message.created_at)
        elif message.role == MessageRole.USER and message.id != initial_buyer_id:
            emit(f"buyer-message:{message.id}", "buyer_message", "买家发来新消息", message.content, message.created_at)
    # Older snapshots may have a human request but no imported system message.
    if source.get("human_requested_at") and not any(m.role == MessageRole.SYSTEM and "已申请人工客服" in m.content for m in messages):
        emit(f"human:{ticket.id}:{source['human_requested_at']}", "human_request", "买家申请人工接待",
             source.get("human_reason") or "买家申请人工接待", event_time(source["human_requested_at"], ticket.updated_at))

def backfill(db):
    for ticket in db.query(Ticket).order_by(Ticket.id).all():
        capture_ticket(db, ticket)
    db.commit()

def staff_id(request):
    user = getattr(request.state, "staff_user", None)
    if not user or not isinstance(user.get("id"), int):
        raise HTTPException(401, "请登录客服工单系统")
    return user["id"]

def unread_query(db, user_id):
    seen = select(SupportNotificationRead.notification_id).where(SupportNotificationRead.staff_id == user_id)
    return db.query(SupportNotification).filter(~SupportNotification.id.in_(seen))

def serialize(row, read_ids):
    return {"id": row.id, "ticket_id": row.ticket_id, "kind": row.kind,
            **row.payload, "created_at": row.created_at.isoformat() + "Z", "is_read": row.id in read_ids}

@router.get("")
def inbox(request: Request, after: int | None = Query(None, ge=0), before: int | None = Query(None, ge=1),
          limit: int = Query(50, ge=1, le=100), db: Session = Depends(get_db)):
    user_id = staff_id(request)
    read_ids = {r[0] for r in db.query(SupportNotificationRead.notification_id).filter_by(staff_id=user_id)}
    query = db.query(SupportNotification)
    if before:
        anchor = db.get(SupportNotification, before)
        if anchor is None:
            raise HTTPException(400, "通知分页位置无效")
        query = query.filter(or_(SupportNotification.created_at < anchor.created_at,
            and_(SupportNotification.created_at == anchor.created_at, SupportNotification.id < anchor.id)))
    rows = query.order_by(SupportNotification.created_at.desc(), SupportNotification.id.desc()).limit(limit + 1).all()
    latest = db.query(func.max(SupportNotification.id)).scalar() or 0
    new = [] if after is None else db.query(SupportNotification).filter(SupportNotification.id > after).order_by(SupportNotification.id).limit(100).all()
    cursor = new[-1].id if len(new) == 100 else latest
    human = []
    for ticket in db.query(Ticket).filter(Ticket.status != TicketStatus.RESOLVED):
        link = ticket.ecommerce_source or ticket.ecommerce_conversation
        source = link.snapshot if link else {}
        if source and not source.get("conversation_closed") and source.get("handling_mode") == "human_requested":
            human.append({"ticket_id": ticket.id, "buyer": ticket.customer_name, "reason": source.get("human_reason")})
    return {"unread_count": unread_query(db, user_id).count(), "cursor": cursor,
            "items": [serialize(r, read_ids) for r in rows[:limit]],
            "next_before": rows[limit-1].id if len(rows) > limit else None,
            "new_items": [serialize(r, read_ids) for r in new], "human_requests": human}

@router.post("/{notification_id}/read")
def mark_read(notification_id: int, request: Request, db: Session = Depends(get_db)):
    user_id = staff_id(request)
    if not db.get(SupportNotification, notification_id):
        raise HTTPException(404, "通知不存在")
    db.execute(insert(SupportNotificationRead).values(notification_id=notification_id, staff_id=user_id,
               read_at=datetime.utcnow()).on_conflict_do_nothing())
    db.commit()
    return {"unread_count": unread_query(db, user_id).count()}

@router.post("/read-all")
def mark_all_read(request: Request, through: int = Query(..., ge=0), db: Session = Depends(get_db)):
    user_id = staff_id(request)
    ids = [row.id for row in unread_query(db, user_id).filter(SupportNotification.id <= through)]
    if ids:
        db.execute(insert(SupportNotificationRead).values([
            {"notification_id": key, "staff_id": user_id, "read_at": datetime.utcnow()} for key in ids
        ]).on_conflict_do_nothing())
        db.commit()
    return {"unread_count": unread_query(db, user_id).count()}
