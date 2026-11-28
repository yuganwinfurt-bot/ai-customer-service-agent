"use client";

import { safeBackTarget } from "./navigationGuard.mjs";

type HistoryEntry = { id: string; url: string; back?: { id?: string; url: string } };
const META = "__supportNavigation";
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
declare global { interface Window { __supportHistoryInstalled?: boolean } }

const currentUrl = () => window.location.pathname + window.location.search + window.location.hash;
const entryId = () => globalThis.crypto.randomUUID();
const stateObject = (state: unknown) => state && typeof state === "object" ? state as Record<string, unknown> : {};
function readEntry(): HistoryEntry | null {
  const entry = window.history.state?.[META] as HistoryEntry | undefined;
  return entry && typeof entry.id === "string" && typeof entry.url === "string" ? entry : null;
}

export function safeSupportBack(candidate: unknown) {
  return safeBackTarget(candidate, {
    origin: window.location.origin,
    currentPath: currentUrl(),
    allowsPath: pathname => {
      if (basePath && !pathname.startsWith(`${basePath}/`)) return false;
      const path = basePath ? pathname.slice(basePath.length) : pathname;
      return /^\/(?:agent|tickets(?:\/[1-9]\d*)?|knowledge|analytics|profile)\/?$/.test(path);
    },
  });
}

export function installSupportHistory() {
  if (typeof window === "undefined" || window.__supportHistoryInstalled) return;
  window.__supportHistoryInstalled = true;
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  let initial = readEntry();
  if (!initial) {
    let back: HistoryEntry["back"];
    if (document.referrer && window.history.length > 1) {
      const referrer = new URL(document.referrer);
      const path = referrer.pathname + referrer.search + referrer.hash;
      if (referrer.origin === window.location.origin && safeSupportBack(path)) back = { url: path };
    }
    initial = { id: entryId(), url: currentUrl(), back };
    replace({ ...stateObject(window.history.state), [META]: initial }, "", window.location.href);
  }
  window.history.pushState = (state, unused, url) => {
    const previous = readEntry();
    const target = new URL(url == null ? window.location.href : String(url), window.location.href);
    const next: HistoryEntry = { id: entryId(), url: target.pathname + target.search + target.hash };
    if (previous) next.back = { id: previous.id, url: currentUrl() };
    push({ ...stateObject(state), [META]: next }, unused, url);
  };
  window.history.replaceState = (state, unused, url) => {
    const target = new URL(url == null ? window.location.href : String(url), window.location.href);
    const entry = readEntry() || { id: entryId(), url: currentUrl() };
    replace({ ...stateObject(state), [META]: { ...entry, url: target.pathname + target.search + target.hash } }, unused, url);
  };
}

export function supportHistoryEntry(): HistoryEntry {
  installSupportHistory();
  const entry = readEntry();
  if (entry) return entry;
  // Older browser entries may predate the tracker. They have no verified back target.
  const created = { id: entryId(), url: currentUrl() };
  window.history.replaceState({ ...stateObject(window.history.state), [META]: created }, "");
  return created;
}

export function previousSupportPage() {
  return safeSupportBack(supportHistoryEntry().back?.url);
}
