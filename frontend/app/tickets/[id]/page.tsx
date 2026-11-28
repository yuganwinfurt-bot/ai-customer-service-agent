"use client";

import { use } from "react";
import BackButton from "@/components/BackButton";
import TicketConversation from "@/components/TicketConversation";

export default function TicketDetailPage({params}:{params:Promise<{id:string}>}) {
  const {id} = use(params);
  const ticketId = Number(id);
  if (!Number.isInteger(ticketId) || ticketId < 1) return <div className="p-6"><p>工单编号无效</p><BackButton>返回</BackButton></div>;
  return <TicketConversation key={ticketId} ticketId={ticketId} />;
}
