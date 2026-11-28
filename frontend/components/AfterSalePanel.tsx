"use client";

import { useState } from "react";
import { processAfterSale, shipExchange } from "@/lib/api";
import { AFTER_SALE_STATUSES, AFTER_SALE_TYPES } from "@/lib/after-sales";
import { TicketDetail } from "@/lib/types";

export default function AfterSalePanel({ ticket, onChange }: { ticket: TicketDetail; onChange: (value: TicketDetail) => void }) {
  const [note, setNote] = useState("");
  const [tracking, setTracking] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const data = ticket.ecommerce;
  if (!data || data.record_type === "consultation") return null;
  const closed = ["completed", "rejected"].includes(data.status);
  const disconnected = !ticket.integration?.connected;
  const canShip = data.service_type === "exchange" && data.status === "approved" && !data.exchange_tracking_no;
  const pendingReply = ticket.messages.some((m) => m.delivery_status && !["sent", "cancelled"].includes(m.delivery_status));
  const execute = async (action: string) => {
    if (action === "reject" && !note.trim()) { setError("请填写拒绝原因"); return; }
    setBusy(true); setError("");
    try {
      const updated = action === "ship" ? await shipExchange(ticket.id, tracking.trim()) : await processAfterSale(ticket.id, { action, ...(note.trim() ? { admin_note: note.trim() } : {}) });
      onChange(updated); setNote(""); setTracking("");
      if (action === "complete") setCompleteModalOpen(false);
    } catch (e) { setError(e instanceof Error ? e.message : "售后操作失败"); }
    finally { setBusy(false); }
  };
  const run = (action: string) => {
    if (action === "complete") { setError(""); setCompleteModalOpen(true); return; }
    void execute(action);
  };
  const button = "px-4 py-2 rounded-lg text-sm border disabled:opacity-40 disabled:cursor-not-allowed";
  return (
    <section className="bg-white border border-cyan-200 rounded-xl p-6 mb-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-semibold text-gray-900">电商售后 · {AFTER_SALE_TYPES[data.service_type]}</h2>
        <span className="rounded-full bg-cyan-50 text-cyan-800 px-3 py-1 text-sm">{AFTER_SALE_STATUSES[data.status]}</span>
      </div>
      {disconnected && <p className="text-sm text-amber-800 bg-amber-50 p-3 rounded mb-4">{ticket.integration?.error || "正在连接电商服务"}。恢复连接后可处理售后。</p>}
      <dl className="grid sm:grid-cols-2 gap-3 text-sm text-gray-800 mb-4">
        <div><dt className="text-gray-500">订单号 / 售后编号</dt><dd>{data.order_no} / #{data.id}</dd></div>
        <div><dt className="text-gray-500">商品 / 规格</dt><dd>{data.product_name}{data.order?.variant_name ? ` · ${data.order.variant_name}` : ""}</dd></div>
        <div><dt className="text-gray-500">实付 / 数量</dt><dd>¥{data.order?.amount ?? "—"} / {data.order?.quantity ?? "—"} 件</dd></div>
        <div><dt className="text-gray-500">申请时间</dt><dd>{data.create_time}</dd></div>
        <div className="sm:col-span-2"><dt className="text-gray-500">申请原因与说明</dt><dd className="whitespace-pre-wrap">{data.reason}{data.description ? `\n${data.description}` : ""}</dd></div>
        <div><dt className="text-gray-500">买家退回物流</dt><dd>{data.return_tracking_no || (data.return_shipped ? "已寄出，待补单号" : "未寄回")}</dd></div>
        <div><dt className="text-gray-500">换货发货物流</dt><dd>{data.exchange_tracking_no || "暂无"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-gray-500">收货地址</dt><dd>{data.exchange_shipping_address || data.order?.shipping_address || "未填写"}</dd></div>
        {data.admin_note && <div className="sm:col-span-2"><dt className="text-gray-500">处理说明</dt><dd className="whitespace-pre-wrap">{data.admin_note}</dd></div>}
        {data.service_rating != null && <div className="sm:col-span-2"><dt className="text-gray-500">买家服务评价</dt><dd>{data.service_rating} 分 · {data.service_feedback || "无文字评价"}</dd></div>}
      </dl>
      {!closed && <div className="border-t border-gray-100 pt-4 space-y-3">
        <label className="block text-sm text-gray-600">处理说明（拒绝时必填，买家可见）
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} className="mt-1 w-full border border-gray-300 rounded-lg p-2" />
        </label>
        {pendingReply && <p className="text-sm text-amber-700">存在未确认送达的回复，请查看各条消息的原因和重试状态。历史暂停或已停止重试的消息需人工核对，不会自动补发。</p>}
        <div className="flex gap-2 flex-wrap">
          {data.status === "pending" && <>
            <button className={`${button} bg-blue-600 text-white`} disabled={busy || disconnected} onClick={() => run("approve")}>同意申请</button>
            <button className={`${button} border-red-200 text-red-600`} disabled={busy || disconnected} onClick={() => run("reject")}>拒绝申请</button>
          </>}
          {data.status === "approved" && <button className={`${button} bg-green-600 text-white`} disabled={busy || disconnected || !!data.completion_blocked_reason} onClick={() => run("complete")}>{data.service_type === "exchange" ? "登记换货处理完成" : "记录退款处理完成"}</button>}
        </div>
        {canShip && <div className="flex gap-2 flex-wrap">
          <input aria-label="换货物流单号" value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={100} placeholder="填写换货发货物流单号" className="border border-gray-300 rounded-lg p-2 text-sm flex-1" />
          <button className={`${button} text-blue-700`} disabled={busy || disconnected || !tracking.trim() || !data.return_tracking_no || !data.return_shipped} onClick={() => run("ship")}>提交换货发货</button>
        </div>}
        {data.completion_blocked_reason && <p className="text-sm text-gray-500">当前进度：{data.completion_blocked_reason}</p>}
      </div>}
      {closed && <p className="text-sm text-gray-500 border-t border-gray-100 pt-3">售后已结束，申请与聊天记录已保留。</p>}
      {busy && <p className="text-sm text-blue-600 mt-3">正在提交…</p>}
      {error && <p role="alert" className="text-sm text-red-600 mt-3">{error}</p>}
      {completeModalOpen && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setCompleteModalOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="after-sale-complete-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
          <div className="mb-4 flex items-start gap-3">
            <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-amber-50 text-xl text-amber-700">!</span>
            <div><h3 id="after-sale-complete-title" className="text-lg font-semibold text-slate-900">{data.service_type === "exchange" ? "登记换货处理完成" : "记录退款处理完成"}</h3><p className="mt-1 text-sm text-slate-500">请核对当前售后申请后再继续。</p></div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
            {data.service_type === "exchange"
              ? "确认买家已按实际流程收到换货商品。本操作只登记售后业务状态。"
              : "当前系统未接入真实支付退款渠道。本操作只登记后台售后处理状态，不会发起划款，也不能证明钱款已到账。请先在实际支付渠道核实退款结果。"}
          </div>
          {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50" disabled={busy} onClick={() => setCompleteModalOpen(false)}>取消</button>
            <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-wait disabled:opacity-60" disabled={busy || disconnected} onClick={() => void execute("complete")}>{busy ? "提交中…" : "确认登记"}</button>
          </div>
        </section>
      </div>}
    </section>
  );
}
