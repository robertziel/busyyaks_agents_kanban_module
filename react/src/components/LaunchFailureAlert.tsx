// The failed-start alert: a modal over the whole page the moment a session the board started (a launch from the bar,
// a lead's kanban_spawn) never came up — claude refused to start, so the host killed it and the engine released its
// cards — or a board's LEAD ended on its own (killed, crashed, closed: nothing relaunches it, the operator presses
// Launch; lead-first boards). The rows are the engine's (Api#waiting `launch_failures` + `lead_ends`, the host
// polls it everywhere); this only remembers, per viewer, the ids dismissed (pruned to the rows the engine still lists),
// so the next failure opens it again.
// A native <dialog> opened with showModal(): the top layer, above any other modal (the card dialog is one too) and every
// host overlay — a modal opened AFTER it (a card dialog from the URL) would stack above it, so it re-raises itself
// (close + showModal = the top of the top layer) whenever another <dialog> opens; the page beneath is inert, so focus stays inside; Esc = the dialog's cancel = Dismiss; on close the
// browser returns focus to where it was. Its .ak-root would reset the --ak-* tokens to the engine's defaults (and their
// prefers-color-scheme dark set): it takes the values the host resolves on <html> instead (lib/theme.ts), so a host
// theme on :root (busyyaks' skins) applies; a host with no tokens there keeps the defaults.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t, tx } from "../i18n/board";
import { isoAt } from "../lib/format";
import { unseenFailures } from "../lib/launch";
import { akTokens } from "../lib/theme";
import type { LaunchFailure, LeadEnd } from "../types";

export type LaunchFailureAlertProps = {
  failures: LaunchFailure[];
  leadEnds?: LeadEnd[]; // the boards whose lead ended on its own (Api#waiting `lead_ends`)
  storageKey?: string; // localStorage key of the dismissed ids (a JSON array)
  projectHref?: (slug: string) => string; // the host's URL of the project's board: each row links there
};

function readSeen(k: string): Set<number> {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(k) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  } catch {
    return new Set();
  }
}

export function LaunchFailureAlert({
  failures,
  leadEnds = [],
  storageKey = "ak-launch-failure-seen",
  projectHref,
}: LaunchFailureAlertProps) {
  const [seen, setSeen] = useState<Set<number>>(() => readSeen(storageKey));
  const shown = unseenFailures(failures, seen);
  const leads = leadEnds.filter((l) => !seen.has(l.id)); // registration ids: a lead end is never a failed start
  const ok = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const open = shown.length + leads.length > 0;
  const dismiss = () => {
    // the ids the engine still lists, so the set stays as small as its lists (≤ LAUNCH_FAILURES_SHOWN each)
    const next = new Set([...failures.map((f) => f.id), ...leadEnds.map((l) => l.id)]);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify([...next]));
    } catch {
      /* per-viewer convenience: without storage it is dismissed for this page only */
    }
    setSeen(next);
  };
  const onDismiss = useRef(dismiss);
  useLayoutEffect(() => {
    onDismiss.current = dismiss;
  });
  useEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    for (const [name, value] of akTokens(getComputedStyle(document.documentElement))) d.style.setProperty(name, value);
    if (!d.open) d.showModal();
    ok.current?.focus();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onDismiss.current();
    };
    d.addEventListener("cancel", onCancel);
    const raise = new MutationObserver((changes) => {
      if (!changes.some((c) => c.target !== d && c.target instanceof HTMLDialogElement && c.target.open)) return;
      if (d.open) d.close();
      d.showModal();
      ok.current?.focus();
    });
    raise.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => {
      raise.disconnect();
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
      if (back?.isConnected) back.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className="ak-root ak-alert" role="alertdialog" aria-labelledby="ak-alert-title">
      <h2 id="ak-alert-title">
        {[
          shown.length > 0 ? t("alert.notStarted", { n: shown.length }) : null,
          leads.length > 0 ? t("alert.lostLead", { n: leads.length }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </h2>
      <ul>
        {leads.map((l) => (
          <li key={`lead-${l.id}`} data-lead-end={l.id}>
            <div className="ak-alert-head">
              <code>{l.session}</code>
              <span className="muted">
                {tx(l.launcher ? "alert.leadHeadLauncher" : "alert.leadHead", {
                  project: projectHref ? <a href={projectHref(l.project)}>{l.project}</a> : l.project,
                  type: l.type,
                  launcher: l.launcher ?? "",
                  at: isoAt(l.ended),
                })}
              </span>
            </div>
            <pre className="ak-alert-reason">{t("alert.leadReason", { reason: l.reason, type: l.type })}</pre>
          </li>
        ))}
        {shown.map((f) => (
          <li key={f.id} data-failure={f.id}>
            <div className="ak-alert-head">
              <code>{f.session}</code>
              <span className="muted">
                {tx(f.launcher ? "alert.failHeadLauncher" : "alert.failHead", {
                  project: projectHref ? <a href={projectHref(f.project)}>{f.project}</a> : f.project,
                  type: f.type,
                  launcher: f.launcher ?? "",
                  by: f.launched_by,
                  at: isoAt(f.ended),
                })}
              </span>
            </div>
            <pre className="ak-alert-reason">{f.reason}</pre>
          </li>
        ))}
      </ul>
      <div className="ak-alert-actions">
        <button ref={ok} type="button" className="btn primary" onClick={dismiss}>
          {t("alert.dismiss")}
        </button>
      </div>
    </dialog>
  );
}
