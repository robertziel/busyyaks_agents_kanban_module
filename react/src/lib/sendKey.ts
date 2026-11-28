// Which key sends what is typed (a comment, a description, a checklist item, a new card): the viewer's choice, as in
// Slack — "enter": Enter sends, Shift+Enter is a new line; "mod": Enter is a new line, Ctrl+Enter (⌘+Enter on a Mac)
// sends. Ctrl/⌘+Enter sends in both. Nothing chosen = "enter", except on a touch-only device (no hover, a coarse
// pointer: a phone, a tablet), whose on-screen keyboard has no Shift+Enter — there Enter stays a new line and the
// button sends. One choice per browser (localStorage), shared by every editor on the page and
// every tab: a per-viewer convenience — storage missing or refused keeps the default and still lets the choice apply
// until the page reloads.
import { useSyncExternalStore } from "react";

export type SendKey = "enter" | "mod";
export const SEND_KEYS: readonly SendKey[] = ["enter", "mod"];
// the choice when none is stored: "mod" on a touch-only device, else "enter". An environment with no media queries
// (jsdom, a server render) has no touch keyboard either: "enter".
export const TOUCH_ONLY = "(hover: none) and (pointer: coarse)";
export function defaultSendKey(): SendKey {
  return typeof window.matchMedia === "function" && window.matchMedia(TOUCH_ONLY).matches ? "mod" : "enter";
}
export const SEND_KEY_STORAGE = "ak-send-key";

type KeyLike = {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

// does this keydown send? Never while an input method composes (Japanese, Korean, Chinese: Enter there picks the
// candidate; Safari reports it as keyCode 229 with isComposing false)
export function isSendKey(e: KeyLike, mode: SendKey): boolean {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return false;
  if (e.ctrlKey || e.metaKey) return !e.altKey && !e.shiftKey;
  return mode === "enter" && !e.shiftKey && !e.altKey;
}

const parse = (v: string | null): SendKey | null => (v === "enter" || v === "mod" ? v : null);

let memory: SendKey | null = null; // the choice when storage refuses it
const listeners = new Set<() => void>();

export function readSendKey(): SendKey {
  try {
    return parse(window.localStorage.getItem(SEND_KEY_STORAGE)) ?? memory ?? defaultSendKey();
  } catch {
    return memory ?? defaultSendKey();
  }
}

export function writeSendKey(mode: SendKey): void {
  memory = mode;
  try {
    window.localStorage.setItem(SEND_KEY_STORAGE, mode);
  } catch {
    /* not kept in this browser: it applies until the page reloads */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  const other = (e: StorageEvent) => {
    if (e.key === SEND_KEY_STORAGE) l(); // another tab chose
  };
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", other);
  };
}

const serverSnapshot = (): SendKey => "enter"; // a server render has no device to ask

export function useSendKey(): [SendKey, (m: SendKey) => void] {
  const mode = useSyncExternalStore(subscribe, readSendKey, serverSnapshot);
  return [mode, writeSendKey];
}
