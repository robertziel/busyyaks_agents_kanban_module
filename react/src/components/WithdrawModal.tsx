// Withdrawing an approval sends the card back and stops its agent, so the button only opens this modal; the
// confirm button here is the one thing that sends it. Focus starts on "Keep approval", so a stray Enter or a second click
// keeps the approval. A refused call stays here with the server's reason.
import { useEffect, useRef, useState } from "react";
import { errMsg } from "../api";
import { t } from "../i18n/card";

type Props = {
  id: number;
  columnLabel: string; // the column the card goes back to
  // the call: resolves when it went through, rejects with the server's reason
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

export function WithdrawModal({ id, columnLabel, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // who had the focus when the modal opened gets it back, however the modal ends
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!d.open) d.showModal(); // above the card dialog (top layer)
    keep.current?.focus();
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
  const go = async () => {
    setErr(null);
    setBusy(true);
    try {
      await onConfirm();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={ref}
      className="kb-dialog kb-hold-modal kb-withdraw-modal"
      aria-labelledby={`kb-withdraw-h-${id}`}
      aria-describedby={`kb-withdraw-b-${id}`}
      // only the backdrop is the dialog element itself: a click inside the box never closes
      onClick={(e) => e.target === ref.current && !busy && onClose()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="kb-withdraw-box">
        <h3 id={`kb-withdraw-h-${id}`}>{t("move.withdrawConfirmTitle", { id })}</h3>
        <p id={`kb-withdraw-b-${id}`} className="kb-withdraw-body">
          {t("move.withdrawConfirmBody", { column: columnLabel })}
        </p>
        {err && (
          <p className="kb-hold-err err" role="alert">
            {err}
          </p>
        )}
        <div className="kb-hold-actions">
          <button ref={keep} type="button" className="btn primary" onClick={onClose} disabled={busy}>
            {t("move.withdrawKeep")}
          </button>
          <button type="button" className="btn" onClick={() => void go()} disabled={busy}>
            {t("move.withdrawConfirm")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
