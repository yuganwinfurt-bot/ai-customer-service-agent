"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useStaffAuth } from "@/components/AuthProvider";
import { supportFetch, SUPPORT_API_BASE } from "@/lib/auth";
import styles from "./HumanNotifications.module.css";

type Notice = { id: number; ticket_id: number; kind: string; title: string; ticket_title: string; buyer: string; product: string; application_type: string; reason: string; created_at: string; is_read: boolean };
type Inbox = { unread_count: number; cursor: number; items: Notice[]; new_items: Notice[]; next_before: number | null; human_requests: {ticket_id: number; buyer: string; reason: string}[] };
const empty: Inbox = {unread_count: 0, cursor: 0, items: [], new_items: [], next_before: null, human_requests: []};
async function request<T = Inbox>(path: string, post = false): Promise<T> {
  const res = await supportFetch(`${SUPPORT_API_BASE}/api/notifications${path}`, {method: post ? "POST" : "GET", cache: "no-store"});
  if (!res.ok) throw new Error("通知暂时无法同步，请稍后重试");
  return res.json();
}
function time(value: string) { return new Date(value).toLocaleString("zh-CN", {hour12: false}); }

export default function HumanNotifications() {
  const {user} = useStaffAuth();
  const router = useRouter();
  const [data, setData] = useState<Inbox>(empty);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState<Notice[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const visibleLimit = useRef(50);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id)); timers.current.delete(id);
    setToasts(items => items.filter(item => item.id !== id));
  }, []);
  useEffect(() => {
    if (!user) return;
    let active = true, inFlight = false;
    let cursor: number | undefined;
    const popupKey = `support-notification-popup:${user.id}`;
    const timerMap = timers.current;
    const announce = async (items: Notice[]) => {
      const claim = () => {
        if (!active) return;
        let last = 0;
        try { last = Number(localStorage.getItem(popupKey)) || 0; } catch {}
        const fresh = items.filter(item => !item.is_read && item.id > last);
        if (!fresh.length) return;
        try { localStorage.setItem(popupKey, String(Math.max(...items.map(item => item.id), last))); } catch {}
        setToasts(previous => [...previous, ...fresh].slice(-3));
        for (const item of fresh) timerMap.set(item.id, setTimeout(() => dismiss(item.id), 8000));
      };
      // One popup owner across same-origin tabs; receipts remain server-side.
      if (navigator.locks) await navigator.locks.request(popupKey, claim);
      else claim();
    };
    const load = async () => {
      if (inFlight || !active) return;
      inFlight = true;
      try {
        const params = new URLSearchParams({limit: String(Math.min(100, visibleLimit.current))});
        if (cursor !== undefined) params.set("after", String(cursor));
        const value = await request(`?${params}`);
        // Keep explicitly loaded history visible when the next poll refreshes receipts.
        while (value.next_before && value.items.length < visibleLimit.current) {
          const next = await request(`?before=${value.next_before}&limit=${Math.min(100, visibleLimit.current - value.items.length)}`);
          if (!active) return;
          value.items.push(...next.items);
          value.next_before = next.next_before;
        }
        if (!active) return;
        if (cursor !== undefined) await announce(value.new_items);
        cursor = value.cursor;
        setData(value); setError("");
      } catch (cause) { if (active) setError((cause as Error).message); }
      finally { inFlight = false; }
    };
    refresh.current = load;
    void load();
    const tick = () => { if (!document.hidden) void load(); };
    const interval = setInterval(tick, 4000);
    const outside = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const changed = (event: StorageEvent) => { if (event.key === `support-notification-read:${user.id}`) void load(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    window.addEventListener("storage", changed);
    return () => {
      active = false; clearInterval(interval);
      timerMap.forEach(clearTimeout); timerMap.clear();
      document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape);
      document.removeEventListener("visibilitychange", tick); window.removeEventListener("focus", tick); window.removeEventListener("storage", changed);
    };
  }, [user, dismiss]);
  async function readNotice(item?: Notice) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request<Pick<Inbox, "unread_count">>(item ? `/${item.id}/read` : `/read-all?through=${data.cursor}`, true);
      setData(previous => ({...previous, unread_count: result.unread_count, items: previous.items.map(row => (!item || row.id === item.id) ? {...row, is_read: true} : row)}));
      try { localStorage.setItem(`support-notification-read:${user?.id}`, JSON.stringify({id: item?.id ?? 0, through: data.cursor, unread: result.unread_count})); } catch {}
      await refresh.current();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function visit(item: Notice) {
    void readNotice(item); dismiss(item.id); setOpen(false); router.push(`/tickets/${item.ticket_id}`);
  }
  async function more() {
    if (!data.next_before || busy) return;
    setBusy(true);
    try { const next = await request(`?before=${data.next_before}`); visibleLimit.current += next.items.length; setData(previous => ({...previous, next_before: next.next_before, items: [...previous.items, ...next.items.filter(item => !previous.items.some(old => old.id === item.id))]})); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <div ref={ref} className={styles.root}>
    <button type="button" className={styles.bell} aria-label={`客服消息通知：${data.unread_count} 条未读`} aria-expanded={open} onClick={() => {setOpen(!open); void refresh.current();}}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
      {data.unread_count > 0 && <span className={styles.badge}>{data.unread_count > 99 ? "99+" : data.unread_count}</span>}
    </button>
    {open && <section className={styles.dropdown} aria-label="客服通知列表">
      <header><strong>消息通知 <small>{data.unread_count} 条未读</small></strong><button type="button" disabled={!data.unread_count || busy} onClick={() => void readNotice()}>全部已读</button></header>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.list}>
        {data.human_requests.length > 0 && <div className={styles.human}><b>待人工接待 · {data.human_requests.length}</b>{data.human_requests.map(item => <button key={item.ticket_id} type="button" onClick={() => {setOpen(false);router.push(`/tickets/${item.ticket_id}`);}}>{item.buyer} · 工单 #{item.ticket_id}<span>{item.reason}</span></button>)}</div>}
        {!data.items.length && <p className={styles.empty}>暂无消息通知</p>}
        {data.items.map(item => <article key={item.id} className={`${styles.notice} ${item.is_read ? styles.read : ""}`}>
          <button type="button" className={styles.noticeLink} onClick={() => visit(item)}><strong>{!item.is_read && <i />}{item.title} · #{item.ticket_id}</strong><span>{item.buyer}{item.product ? ` · ${item.product}` : ""}</span><p>{item.reason}</p><time>{time(item.created_at)}</time></button>
          {!item.is_read && <button className={styles.mark} type="button" disabled={busy} onClick={() => void readNotice(item)}>标记已读</button>}
        </article>)}
        {data.next_before && <button type="button" className={styles.more} disabled={busy} onClick={() => void more()}>加载更早通知</button>}
      </div>
    </section>}
    <div className={styles.toasts} aria-live="polite">{toasts.map(item => <article key={item.id} className={styles.toast}>
      <span className={styles.toastIcon} aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m5 12 4 4 10-10" /></svg></span><button type="button" className={styles.toastClose} aria-label={`关闭通知 ${item.id}`} onClick={() => dismiss(item.id)}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      <button type="button" className={styles.toastLink} onClick={() => visit(item)}><strong>{item.title}</strong><span>工单：#{item.ticket_id}</span><span>买家：{item.buyer}</span><span>商品：{item.product || item.ticket_title}</span><span>类型：{item.application_type}</span><span className={styles.reason}>原因：{item.reason}</span><time>{time(item.created_at)}</time></button>
    </article>)}</div>
  </div>;
}
