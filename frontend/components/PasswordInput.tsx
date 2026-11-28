"use client";

import { useEffect, useRef, type InputHTMLAttributes } from "react";

/** React owns the input/container before the shared decorator adds presentation. */
export default function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!input.current) return;
    input.current.dataset.passwordReady = "";
    const shared = (window as Window & {SharedPasswordInput?: {scan: () => void}}).SharedPasswordInput;
    shared?.scan();
  }, []);
  return <span className="shared-password-wrapper" data-password-host=""><input {...props} ref={input} type="password" data-password-react="" /></span>;
}
