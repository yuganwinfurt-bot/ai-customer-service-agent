"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type Dispatch, type SetStateAction } from "react";
import { useStaffAuth } from "@/components/AuthProvider";
import { supportHistoryEntry } from "./supportNavigation";

function read<T>(key: string, fallback: T): T {
  try { const value = sessionStorage.getItem(key); return value == null ? fallback : JSON.parse(value) as T; }
  catch { return fallback; }
}
function save(key: string, value: unknown) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Navigation still works when storage is unavailable. */ }
}

export function useSupportViewState<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>, boolean] {
  const { user } = useStaffAuth();
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const initialValue = useRef(initial);
  const key = useRef("");
  useEffect(() => {
    const entry = supportHistoryEntry();
    key.current = `support.view:${user?.id}:${entry.id}:${name}`;
    setValue(read(key.current, initialValue.current));
    setReady(true);
  }, [name, user?.id]);
  // Persist committed state, never initial defaults in an unmount cleanup. React
  // Strict Mode replays effects before a restored value has committed.
  useLayoutEffect(() => { if (ready) save(key.current, value); }, [ready, value]);
  return [value, setValue, ready];
}

export function useSupportScroll(name: string, ref: RefObject<HTMLElement | null>, ready: boolean, main = false) {
  const { user } = useStaffAuth();
  const restoredKey = useRef("");
  useLayoutEffect(() => {
    if (!ready) return;
    const element = main ? ref.current?.closest("main") : ref.current;
    if (!element) return;
    const key = `support.scroll:${user?.id}:${supportHistoryEntry().id}:${name}`;
    if (restoredKey.current !== key) {
      const top = read(key, 0);
      element.scrollTo({ top: typeof top === "number" && Number.isFinite(top) ? top : 0 });
      restoredKey.current = key;
    }
    const capture = () => save(key, element.scrollTop);
    element.addEventListener("scroll", capture, { passive: true });
    return () => { element.removeEventListener("scroll", capture); };
  }, [name, ref, ready, main, user?.id]);
}
