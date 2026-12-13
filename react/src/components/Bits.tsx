// Small shared pieces: the avatar, loading / error states, the links an agent's session offers, server-rendered HTML.
import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useKanbanHostIfAny } from "../host";
import { usePersonAvatar } from "../lib/avatar";
import { wearsFace, type Mood } from "../lib/face";
import { hue, initials } from "../lib/format";
import { t } from "../i18n/board";
import type { Card, SessionLinks, SubBoardRollup } from "../types";
import { AgentFace } from "./AgentFace";

// Who it is, at a glance: a person (an identity that is an email address) keeps the initials; an agent wears its
// face (AgentFace: two eyes) — the disc its agent type's colour (type: the board's `agents[name]`; unknown = neutral), moving with its
// mood when the caller reads one off a live session.
export function Avatar({
  name,
  email,
  type,
  mood,
}: {
  name: string;
  email: string;
  type?: string | null;
  mood?: Mood | null;
}) {
  // the operator keeps the initials whatever form its name takes (a host with no sign-in names it e.g. "operator")
  const host = useKanbanHostIfAny();
  const me = host?.me;
  const agent = wearsFace(email) && email !== me;
  // a person's picture from the host's avatar_url (by the email's SHA-256); none on record → the initials
  const [src, failed] = usePersonAvatar(agent ? null : host?.config.avatar_url, email);
  if (agent) return <AgentFace name={email} type={type} mood={mood} />;
  if (src)
    return <img className="avatar avatar-img" src={src} alt={name} title={`${name} <${email}>`} onError={failed} />;
  return (
    <span className="avatar" style={{ "--h": hue(email) } as CSSProperties} title={`${name} <${email}>`}>
      {initials(name)}
    </span>
  );
}

// Loading / error states that say what is missing. No placeholder data, ever.
export function Loading({ what }: { what: string }) {
  return (
    <p className="state loading" role="status" aria-live="polite">
      <i className="spin" aria-hidden="true" /> {t("state.loading", { what })}
    </p>
  );
}

export function ErrorState({ error, what, retry }: { error: Error; what: string; retry?: () => void }) {
  const status = (error as { status?: unknown }).status;
  return (
    <div className="flash bad" role="alert">
      <i className="dot bad" />
      <span>
        {typeof status === "number" && status
          ? t("state.errorWithStatus", { what, status, message: error.message })
          : t("state.error", { what, message: error.message })}
      </span>
      {retry && (
        <button type="button" className="btn small" onClick={retry}>
          {t("state.retry")}
        </button>
      )}
    </div>
  );
}

// Click to copy: the text is the button. "copied ✓" for a moment; a refused clipboard (no HTTPS, denied) says so.
export function CopyChip({
  text,
  children,
  title,
  className = "",
}: {
  text: string;
  children?: ReactNode;
  title?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  const copy = () => {
    if (!navigator.clipboard) {
      setState("fail");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => setState("done"),
      () => setState("fail"),
    );
    window.setTimeout(() => setState("idle"), 1500);
  };
  return (
    <button
      type="button"
      className={`copychip ${state} ${className}`}
      onClick={copy}
      title={title ?? t("copy.title", { text })}
      aria-label={t("copy.aria", { text })}
    >
      {children ?? <code>{text}</code>}
      <span className="copystate" aria-live="polite">
        {state === "done" ? t("copy.done") : state === "fail" ? t("copy.refused") : ""}
      </span>
    </button>
  );
}

// An agent on a card → its live session: Claude ↗ (the Remote Control page), iTerm ⧉ (copies ssh + tmux attach),
// Terminal ↗ (the team terminal view). Resolved from the card's owner session: the agent named as assignee, or an
// author that IS a session name. A session that is not live gets no buttons (nothing to open).
export function sessionFor(
  who: string,
  card: Pick<Card, "owner_session" | "assignee">,
  links: Record<string, SessionLinks> | undefined,
): [string, SessionLinks] | null {
  if (!links) return null;
  if (links[who]) return [who, links[who]];
  if (card.owner_session && who === card.assignee && links[card.owner_session])
    return [card.owner_session, links[card.owner_session]!];
  return null;
}

export function AgentLinks({
  who,
  card,
  links,
}: {
  who: string;
  card: Pick<Card, "owner_session" | "assignee">;
  links: Record<string, SessionLinks> | undefined;
}) {
  const s = sessionFor(who, card, links);
  if (!s) return null;
  const [name, l] = s;
  return (
    <span className="agent-links" title={t("agentLinks.runsIn", { who, session: name })}>
      {l.model && (
        <span className="kb-owner-model" title={t("agentLinks.model", { session: name })}>
          {l.model}
        </span>
      )}
      {l.claude_url && (
        <a
          className="termlink claudelink"
          href={l.claude_url}
          target="_blank"
          rel="noopener"
          title={t("agentLinks.openClaude", { session: name })}
        >
          {t("agentLinks.claude")}
        </a>
      )}
      {l.ssh_attach && (
        <CopyChip
          text={l.ssh_attach}
          className="itermcopy"
          title={t("agentLinks.copyIterm", { command: l.ssh_attach })}
        >
          <span className="termlink">{t("agentLinks.iterm")}</span>
        </CopyChip>
      )}
      {l.terminal_url && (
        <a
          className="termlink"
          href={l.terminal_url}
          target="_blank"
          rel="noopener"
          title={t("agentLinks.openTerminal", { session: name })}
        >
          {t("agentLinks.terminal")}
        </a>
      )}
    </span>
  );
}

// Server-rendered HTML (descriptions, comments, checklist items — sanitized by the engine's markdown port) injected
// as-is. A link to another server (GitHub, CI, any other origin) opens in a new tab; same-origin links stay in this
// tab and navigate client-side through the host's `navigate` when it gave one; an attachment picture (.kb-att-img)
// and a download are left to the dialog / the browser.
type HtmlProps = { html: string; className?: string };

export function newTabForOtherOrigins(root: HTMLElement, origin: string) {
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    let url: URL;
    try {
      url = new URL(a.getAttribute("href")!, origin + "/");
    } catch {
      continue; // an href the browser cannot parse goes nowhere: it is left as written
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin === origin) continue;
    a.target = "_blank";
    const rel = new Set(a.rel.split(/\s+/).filter(Boolean));
    rel.add("noopener");
    a.rel = Array.from(rel).join(" ");
  }
}

export const Html = forwardRef<HTMLDivElement, HtmlProps>(function Html({ html, className = "md" }, ref) {
  const navigate = useKanbanHostIfAny()?.navigate ?? null; // outside a Board (the CardPeek): ordinary links
  const box = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  useLayoutEffect(() => {
    if (box.current) newTabForOtherOrigins(box.current, window.location.origin);
  }, [html]);
  const onClick = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (!navigate || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest("a");
      if (!a || !e.currentTarget.contains(a)) return;
      if (a.target && a.target !== "_self") return;
      if (a.hasAttribute("download") || a.classList.contains("kb-att-img")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.hash) return; // in-page anchor
      e.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    },
    [navigate],
  );
  return <div ref={setRef} className={className} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
});

// A split card's sub-board: "Subtickets done/total", a link to the sub-board when the host has a page for it
export function SubChip({ sub, href }: { sub: SubBoardRollup; href: string | null }) {
  const label = t("subs.chip", { done: sub.done + sub.cancelled, total: sub.total });
  const base = t("subs.chipTitle", { branch: sub.branch });
  const title = sub.held > 0 ? `${base} · ${t("subs.held", { held: sub.held })}` : base;
  if (!href)
    return (
      <span className="kb-subchip" title={title}>
        {label}
      </span>
    );
  return (
    <a
      className="kb-subchip"
      href={href}
      title={`${t("subs.open")} · ${title}`}
      aria-label={`${t("subs.open")}: ${label}`}
      draggable={false}
      onClick={(e) => e.stopPropagation()}
    >
      {label}
      <span className="kb-subchip-go" aria-hidden="true">
        ›
      </span>
    </a>
  );
}
