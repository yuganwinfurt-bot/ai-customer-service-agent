"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { previousSupportPage } from "@/lib/supportNavigation";
import styles from "./BackButton.module.css";

export default function BackButton({ children, className = "" }: { children?: ReactNode; className?: string }) {
  const router = useRouter();
  return <button type="button" aria-label="返回" className={`${styles.button} ${className}`} onClick={() => {
    if (previousSupportPage()) router.back();
    else router.replace("/tickets");
  }}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m14 5-7 7 7 7" /></svg>{children}</button>;
}
