// Card 928: putting a card on hold (or releasing it) when others wait for it or it waits for them: a modal lists the
// cards of its chain with a checkbox each, so one confirmation holds (or releases) them all. The cards that wait for
// this one are ticked, the cards this one waits for are not. A refused call stays here with the server's reason.
import { useEffect, useRef, useState } from "react";
import { errMsg } from "../api";
import { t } from "../i18n/card";
import type { HoldOffer } from "../lib/relations";
import type { ChainEntry } from "../types";

type Props = {
  id: number;
  title: string;
  column: string;
  columnLabel: string;
  release: boolean;
  offer: HoldOffer;
  // the call: resolves when it went through, rejects with the server's reason
  onConfirm: (also: number[]) => Promise<void>;
  onClose: () => void;
};

export function HoldChainModal({ id, title, column, columnLabel, release, offer, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [ticked, setTicked] = useState<Set<number>>(() => new Set(offer.dependents.map((e) => e.id)));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // who had the focus when the modal opened gets it back, however the modal ends (Esc, Cancel, the backdrop, a confirmed
    // hold): the dialog is already out of the document when this cleanup runs, so close() restores nothing by itself
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!d.open) d.showModal(); // above the card dialog (top layer: the last one opened is on top)
    const onCancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    d.addEventListener("cancel", onCancel);
    return () => {
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const go = async (also: number[]) => {
    setErr(null);
    setBusy(true);
    try {
      await onConfirm(also);
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  };
  const toggle = (n: number) =>
    setTicked((s) => {
      const next = new Set(s);
      if (!next.delete(n)) next.add(n);
      return next;
    });
  // one button per group: ticks every card of it, or unticks them all when all are ticked
  const setAll = (entries: ChainEntry[], on: boolean) =>
    setTicked((s) => {
      const next = new Set(s);
      for (const e of entries) {
        if (on) next.add(e.id);
        else next.delete(e.id);
      }
      return next;
    });
  const group = (label: string, entries: ChainEntry[]) => {
    if (entries.length === 0) return null;
    const count = entries.filter((e) => ticked.has(e.id)).length;
    const all = count === entries.length;
    return (
      <fieldset className="kb-hold-group">
        <legend>
          {label} · {t("hold.count", { ticked: count, total: entries.length })}
          {entries.length > 1 && (
            <button
              type="button"
              className="kb-hold-all"
              disabled={busy}
              aria-label={t(all ? "hold.noneIn" : "hold.allIn", { group: label })}
              onClick={() => setAll(entries, !all)}
            >
              {t(all ? "hold.none" : "hold.all")}
            </button>
          )}
        </legend>
        <ul>
          {entries.map((e) => (
            <li key={e.id}>
              <label>
                <input type="checkbox" checked={ticked.has(e.id)} disabled={busy} onChange={() => toggle(e.id)} />
                <b className="mono">#{e.id}</b>
                <span className="kb-hold-title">{e.title}</span>
                <span className={`kb-pill kb-c-${e.column}`}>
                  <i />
                  {e.column_label}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    );
  };
  const n = 1 + ticked.size;
  return (
    <dialog
      ref={ref}
      className="kb-dialog kb-hold-modal"
      aria-labelledby={`kb-hold-h-${id}`}
      // the dialog has no padding of its own: only the backdrop is the dialog element, so a click inside the box never closes
      onClick={(e) => e.target === ref.current && !busy && onClose()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="kb-hold-box">
        <h3 id={`kb-hold-h-${id}`}>{t(release ? "hold.releaseTitle" : "hold.title", { id })}</h3>
        <div className="kb-hold-body">
          <fieldset className="kb-hold-group">
            <legend>{t("hold.thisCard")}</legend>
            <ul>
              <li>
                <label>
                  <input type="checkbox" checked disabled />
                  <b className="mono">#{id}</b>
                  <span className="kb-hold-title">{title}</span>
                  <span className={`kb-pill kb-c-${column}`}>
                    <i />
                    {columnLabel}
                  </span>
                </label>
              </li>
            </ul>
          </fieldset>
          {group(t("hold.dependents"), offer.dependents)}
          {group(t("hold.blockers"), offer.blockers)}
        </div>
        <div className="kb-hold-foot">
          {err && (
            <p className="kb-hold-err err" role="alert">
              {err}
            </p>
          )}
          <div className="kb-hold-actions">
            <button type="button" className="btn" onClick={onClose} disabled={busy}>
              {t("hold.cancel")}
            </button>
            <button
              type="button"
              className={`btn${ticked.size === 0 ? " primary" : ""}`}
              onClick={() => void go([])}
              disabled={busy}
            >
              {t(release ? "hold.releaseOnly" : "hold.only", { id })}
            </button>
            {ticked.size > 0 && ( // nothing else ticked: "only" is the action, "Hold 1 cards" would say the same
              <button
                type="button"
                className="btn primary"
                onClick={() => void go([...ticked].sort((a, b) => a - b))}
                disabled={busy}
              >
                {t(release ? "hold.releaseN" : "hold.n", { n })}
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
