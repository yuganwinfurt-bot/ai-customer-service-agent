"use client";

import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import styles from "./SupportWorkspace.module.css";

export function SupportWorkspace({ children, notice }: { children: ReactNode; notice?: ReactNode }) {
  return <div className={styles.workspace}>{notice}<div className={styles.columns}>{children}</div></div>;
}

export function WorkspacePanel({ header, children, as: Element = "section", className = "", ...props }: HTMLAttributes<HTMLElement> & { header: ReactNode; as?: "section" | "aside" }) {
  return <Element {...props} className={`${styles.panel} ${className}`}><header className={styles.header}>{header}</header>{children}</Element>;
}

export const WorkspaceScroll = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function WorkspaceScroll({ className = "", ...props }, ref) {
  return <div {...props} ref={ref} className={`${styles.scroll} ${className}`} />;
});

export function WorkspaceComposer({ children }: { children: ReactNode }) {
  return <div className={styles.composer}><div className={styles.composerFrame}>{children}</div></div>;
}

export function WorkspaceToolbar({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`${styles.toolbar} ${className}`} />;
}

export const WorkspaceInput = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function WorkspaceInput({ value, className = "", ...props }, ref) {
  const local = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const input = local.current;
    if (!input) return;
    input.style.height = "0px";
    input.style.height = `${Math.min(96, Math.max(64, input.scrollHeight))}px`;
  }, [value]);
  return <textarea {...props} value={value} ref={node => {
    local.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }} className={`${styles.input} ${className}`} />;
});
