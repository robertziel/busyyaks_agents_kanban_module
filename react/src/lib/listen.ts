// Who is listening on a card and what happened to its last ping (the waiting count is the server's: BoardData.waiting).
// Column sets come from the board config (listened / waiting) — one definition, never repeated here.
import { t } from "../i18n/card";
import type { Card, Ping } from "../types";

// An assignee but no owner session, in a column where somebody should be working: comments would reach nobody.
export function noListener(
  c: Pick<Card, "assignee" | "owner_session" | "column">,
  listened: readonly string[],
): boolean {
  return !!c.assignee && !c.owner_session && listened.includes(c.column);
}

export type PingLine = { tone: "ok" | "warn" | "bad"; text: string; hint: string | null };

// The latest ping as one line: sent / failed + reason / pending + why it is not delivered yet. "a question is on its
// screen" / "a dialog is on its screen" = the session is blocked on a permission or question dialog: answer it there.
export function pingLine(p: Ping): PingLine {
  const tries = p.attempts > 1 ? t("ping.tries", { n: p.attempts }) : "";
  if (p.status === "sent") return { tone: "ok", text: t("ping.sent", { session: p.session }), hint: null };
  if (p.status === "failed")
    return { tone: "bad", text: t("ping.failed", { error: p.error ?? t("ping.noReason"), tries }), hint: null };
  if (p.queued_behind) return { tone: "warn", text: t("ping.queued", { n: p.queued_behind }), hint: null };
  const blocked = /question is on its screen|dialog is on its screen/i.test(p.error ?? "");
  return {
    tone: "warn",
    text: p.error ? t("ping.pending", { error: p.error, tries }) : t("ping.notTried", { tries }),
    hint: blocked ? t("ping.blockedHint", { session: p.session }) : null,
  };
}
