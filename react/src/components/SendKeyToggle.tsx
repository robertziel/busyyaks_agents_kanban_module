// The small square beside a Send / Save button: which key sends (lib/sendKey.ts) — Enter, or Ctrl/⌘+Enter. One
// choice for every editor; the menu names both, the current one checked.
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { t } from "../i18n/card";
import { isMac } from "../lib/shortcut";
import { SEND_KEYS, useSendKey, type SendKey } from "../lib/sendKey";
import { KbIcon } from "./KbIcon";

export const modKeyLabel = (mac: boolean): string => (mac ? "⌘" : t("keys.ctrl"));

export function sendKeyLabel(mode: SendKey, mac: boolean): string {
  return mode === "enter" ? t("sendKey.enter") : t("sendKey.mod", { mod: modKeyLabel(mac) });
}

export function SendKeyToggle({ className }: { className?: string }) {
  const [mode, setMode] = useSendKey();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<CSSProperties>({});
  const root = useRef<HTMLSpanElement>(null);
  const menuId = useId();
  const mac = isMac(navigator.platform);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const shut = () => setOpen(false); // the menu sits where the button was: a scroll or resize moves the button
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", shut);
    document.addEventListener("scroll", shut, true);
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", shut);
      document.removeEventListener("scroll", shut, true);
    };
  }, [open]);
  // fixed to the viewport (a list or the dialog body scrolls and would clip it): above the button, or below when the
  // room above is short; its right edge on the button's
  const place = () => {
    const r = root.current?.getBoundingClientRect();
    if (!r) return;
    const right = Math.max(8, window.innerWidth - r.right);
    setAt(r.top < 120 ? { right, top: r.bottom + 6 } : { right, bottom: window.innerHeight - r.top + 6 });
  };
  const pick = (m: SendKey) => {
    setMode(m);
    setOpen(false);
    root.current?.querySelector<HTMLElement>(".kb-sendkey-btn")?.focus();
  };
  const now = sendKeyLabel(mode, mac);
  return (
    <span
      className={`kb-sendkey${className ? ` ${className}` : ""}`}
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation(); // closes the menu, never the dialog or the editor around it
          setOpen(false);
          root.current?.querySelector<HTMLElement>(".kb-sendkey-btn")?.focus();
        }
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && open) {
          e.preventDefault();
          const items = [...(root.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
          const at = items.indexOf(document.activeElement as HTMLElement);
          items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        }
      }}
    >
      <button
        type="button"
        className="kb-sendkey-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("sendKey.button", { now })}
        title={t("sendKey.button", { now })}
        onClick={() => {
          if (!open) place();
          setOpen((o) => !o);
        }}
      >
        <KbIcon name="enter" />
      </button>
      {open && (
        <span className="kb-sendkey-menu" role="menu" id={menuId} aria-label={t("sendKey.menu")} style={at}>
          {SEND_KEYS.map((m) => (
            <button key={m} type="button" role="menuitemradio" aria-checked={m === mode} onClick={() => pick(m)}>
              <span className="kb-sendkey-mark" aria-hidden="true">
                {m === mode ? "✓" : ""}
              </span>
              {sendKeyLabel(m, mac)}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
