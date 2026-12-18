// The Trello-style card modal (?card=<id>, &panel=labels|due|members|checklist|cover opens a sidebar panel).
// Main: title, members/labels/due, markdown description, checklists, activity with markdown comments (author edits/deletes).
// Sidebar: move, members, labels, checklist, due, cover, priority, copy link, archive. Every write is one api call and a
// reload; errors are shown. Markdown is rendered by the server only (description_html, body_html, api.markdownPreview).
// The host injects the api and the viewer (host.tsx); the board config (columns, gates) comes with the board JSON.
// Attachments: the sidebar Attach button, a file dropped anywhere on the dialog, or pasted / dropped into an editor (which
// inserts the snippet) — each upload shows its progress and, on failure, the server's reason. Pictures open in a lightbox.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { errMsg } from "../api";
import { colLabel as labelOf, useFaceType, useKanbanHost } from "../host";
import { t, tx } from "../i18n/card";
import { commentOf, dragHasFiles, eventFiles, filesOf, formatBytes, newestFirst } from "../lib/attachments";
import { dueLabel, dueState, fromLocalInput, ownerSessionAllowed, toLocalInput } from "../lib/board";
import {
  acknowledgeOffer,
  activityAnchor,
  activityAnchorId,
  BRANCH_MAX,
  branchOk,
  colClass,
  jumpNeedsDetails,
  jumpTo,
  SPOKEN,
} from "../lib/card";
import { refreshOrThrow, useFetch } from "../lib/fetch";
import { useNowMs } from "../lib/now";
import { isoAt } from "../lib/format";
import { locale } from "../lib/i18n";
import { pingLine } from "../lib/listen";
import { liveDots, liveMoods } from "../lib/agentLive";
import { faceType, moodOf } from "../lib/face";
import { useLivePoll, useLiveRev } from "../lib/live";
import type {
  Attachment,
  BoardData,
  BoardLabel,
  BoardRules,
  Card,
  CardData,
  CardFull,
  CardLink,
  Checklist,
  MentionPart,
  PresentAgent,
} from "../types";
import { AgentLinks, Avatar, ErrorState, Html, Loading, SubChip } from "./Bits";
import { AgentsAtWork } from "./Faces";
import { CardLinks } from "./CardLinkRow";
import { KbIcon, type IconName } from "./KbIcon";
import { MarkdownEditor, UploadChips, type DictateHandle } from "./MarkdownEditor";
import { MetricsChip, MetricsSummary } from "./MetricsChip";
import { MicButton } from "./MicButton";
import { useDictation } from "./useDictation";
import { isMac, matchesCombo, type KeyCombo } from "../lib/shortcut";
import { isSendKey, useSendKey } from "../lib/sendKey";
import { SendKeyToggle, sendKeyLabel } from "./SendKeyToggle";
import {
  approvedNext,
  approveLabel,
  approveTitle,
  commentActions,
  forceTitle,
  operatorMoves,
  stepAt,
  whenGreen,
} from "../lib/workflow";
import { Select } from "./Select";
import { Dependencies } from "./CardRelations";
import { HoldChainModal } from "./HoldChainModal";
import { WithdrawModal } from "./WithdrawModal";
import { holdOffer } from "../lib/relations";

export type Panel = "labels" | "due" | "members" | "checklist" | "cover" | null;
export const PANELS: Panel[] = ["labels", "due", "members", "checklist", "cover"];
type DialogProps = {
  id: number;
  slug: string;
  board: BoardData;
  panel: Panel;
  setPanel: (p: Panel) => void;
  onClose: () => void;
  onOpenCard: (id: number) => void; // a card of the Dependencies section: open its dialog (card 928)
  onChanged: () => void;
  projectHref: string | null;
  dictationShortcut: KeyCombo | null; // the host's dictation key (null: none)
};

type DictatingField = "comment" | "description" | "title";

export function CardDialog(props: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // the dictation shortcut (push-to-talk) anywhere while the card is open dictates into the comment box. Caught on the
  // WINDOW in the capture phase, before any element sees it: wherever the focus is (the dialog itself, the body, an
  // editor that keeps its keys to itself, a menu), the key reaches it — as the Settings page's recorder reads it.
  const dictateComment = useRef<DictateHandle | null>(null);
  const shortcut = useRef(props.dictationShortcut);
  useLayoutEffect(() => {
    shortcut.current = props.dictationShortcut;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = shortcut.current;
      if (!key || !matchesCombo(e, key) || !dictateComment.current) return;
      if (ref.current?.querySelector("dialog[open]")) return; // a PR preview covers the card: not its comment box
      e.preventDefault(); // ⌥M types "µ" on a Mac: never into a field
      e.stopPropagation(); // no board shortcut, no editor sees it
      if (!e.repeat) dictateComment.current.hold(key); // released = stopped
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // while an editor of the card dictates (the comment box, the description, the title), Esc and a click on the backdrop
  // stop that dictation instead of closing the card (the words spoken so far would be lost with it)
  // one slot per field (comment, description, title): a field going idle frees only its own slot, never another's
  const stopDictation = useRef(new Map<DictatingField, () => void>());
  const stopAny = () => {
    const stop = stopDictation.current.values().next().value;
    if (!stop) return false;
    stop();
    return true;
  };
  // stable: the Board re-renders the dialog on every live poll, and a field's effect keyed on it must not re-run
  // one microphone at a time: a field that starts dictating stops the one already recording (its words land as usual)
  const onDictating = useCallback((field: DictatingField, stop: (() => void) | null) => {
    if (!stop) {
      stopDictation.current.delete(field);
      return;
    }
    for (const [other, stopOther] of [...stopDictation.current]) if (other !== field) stopOther();
    stopDictation.current.set(field, stop);
  }, []);
  // The modal opens once per card id, not on every render: the host passes a new onClose closure each time, so Esc
  // reads the CURRENT one from a ref instead of re-running the effect (which would close and reopen the dialog).
  const onClose = useRef(props.onClose);
  useLayoutEffect(() => {
    onClose.current = props.onClose;
  });
  const { id } = props;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      if (d.querySelector(".kb-lightbox")) return; // Esc closes the picture first (its own key handler), not the card
      if (d.querySelector(".kb-metrics.open")) return; // … and an expanded run-metrics chip (MetricsChip's key handler)
      if (stopAny()) return;
      onClose.current();
    };
    d.addEventListener("cancel", onCancel);
    return () => {
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
    };
  }, [id]);
  return (
    <dialog
      ref={ref}
      className="kb-dialog"
      aria-label={t("dialog.label")}
      onClick={(e) => {
        if (e.target !== ref.current) return;
        if (!stopAny()) props.onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <CardDetail key={props.id} {...props} dictateComment={dictateComment} onDictating={onDictating} />
    </dialog>
  );
}

// A plain text with the cards it mentions marked for CardPeek (data-card-id). parts = the server's split of this text
// (the same card row); a host that sends none shows the text as written.
function Mentions({ text, parts }: { text: string; parts?: MentionPart[] | null }) {
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.card ? (
          <span key={i} className="kb-mention" data-card-id={p.card}>
            {p.text}
          </span>
        ) : (
          p.text // a bare text node: an accessible name keeps the spaces around a mention ("Hold #5 first")
        ),
      )}
    </>
  );
}

function Section({
  icon,
  title,
  children,
  extra,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <section className="kb-sec">
      <h3>
        <span className="kb-sec-ico" aria-hidden="true">
          {icon}
        </span>
        {title}
        {extra}
      </h3>
      {children}
    </section>
  );
}

// The host's terminals for this card's agent sessions (KanbanHostValue.cardTerminals): no renderer, or nothing to show
// for this card (null) → no section
function CardTerminals({ render, card }: { render: ((card: CardFull) => ReactNode) | null; card: CardFull }) {
  const body = render ? render(card) : null;
  if (body == null || body === false) return null;
  return (
    <Section icon={<KbIcon name="terminal" />} title={t("dialog.terminals")}>
      {body}
    </Section>
  );
}

function CardDetail({
  id,
  slug,
  board,
  panel,
  setPanel,
  onClose,
  onOpenCard,
  onChanged,
  projectHref,
  dictateComment,
  onDictating,
}: DialogProps & {
  dictateComment: MutableRefObject<DictateHandle | null>;
  onDictating: (field: DictatingField, stop: (() => void) | null) => void; // a field dictates: how to stop it (null: none)
}) {
  const {
    api,
    me,
    config,
    board: shape,
    cardTerminals,
    prPreview,
    dictation,
    subBoardHref,
    cardHref,
  } = useKanbanHost();
  const colLabel = (k: string) => labelOf(shape, k);
  const [sendKey] = useSendKey();
  const mac = isMac(navigator.platform);
  const gates = shape.rules.gates;
  const { data, error, loading, reload } = useFetch<CardData>(() => api.card(id), [id]);
  const [preview, setPreview] = useState<CardLink | null>(null); // the PR the host shows over the card (prPreview)
  const [title, setTitle] = useState<string | null>(null);
  const [desc, setDesc] = useState<string | null>(null); // null = not editing
  const [comment, setComment] = useState("");
  const [commentDictating, setCommentDictating] = useState(false); // Comment (and each comment action) waits for the final text
  const dictatingChanged = useCallback(
    (on: boolean) => {
      setCommentDictating(on);
      onDictating("comment", on ? () => dictateComment.current?.toggle() : null);
    },
    [onDictating, dictateComment],
  );
  // card 662: the description editor dictates too (its mic, or the shortcut while its text has the focus)
  const dictateDesc = useRef<DictateHandle | null>(null);
  const [descDictating, setDescDictating] = useState(false); // its Save waits for the final text
  const descDictatingChanged = useCallback(
    (on: boolean) => {
      setDescDictating(on);
      onDictating("description", on ? () => dictateDesc.current?.toggle() : null);
    },
    [onDictating],
  );
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  // the epic card this sub-board was split from, on the board that holds it (the last ancestor): the host's card-link port
  const parentBoard = board.parents?.[board.parents.length - 1];
  const epicHref = parentBoard && board.epic && cardHref ? cardHref(parentBoard.slug, board.epic.id) : null;
  const [splitBranch, setSplitBranch] = useState<string | null>(null); // the Split form: null = closed, else the branch typed
  const [delivered, setDelivered] = useState<string | null>(null); // the last comment's `delivered`: who it pinged, or why nobody
  // live: comments, checklist ticks and moves by agents appear while the card is open, also while you type a
  // comment (drafts are local state, a refresh never touches them). Paused only while a save is in flight.
  // (The title input is always seeded, so `title !== null` must never pause: it froze polling for good.)
  const pause = useRef(false);
  useLayoutEffect(() => {
    pause.current = busy;
  });
  const nowMs = useNowMs();
  const seenTitle = useRef<string | null>(null);
  useLiveRev(() => api.cardRev(id), refreshOrThrow(reload), { paused: () => pause.current });
  // what the card's agent sessions do now (the host's optional sessionsLive port): the owner's line above the newest
  // comment, a dot on each running session's newest comment
  const sessionsLive = api.sessionsLive;
  const live = useLivePoll(
    sessionsLive
      ? () =>
          sessionsLive(id).then((l) => {
            // an answer without the present list is a failed read, said as one — never "nobody is here"
            if (!Array.isArray(l.present)) throw new Error("the answer has no present list");
            return l;
          })
      : null,
  );
  // the agents at work on the card now: the host's `present` (owner first), only from a poll that answered — a failed
  // poll shows nobody here (its error says why), never the last answer; ownership alone is never presence. One small
  // label each (AgentsAtWork); one that left stays through its exit animation.
  const present: PresentAgent[] = live.error || !live.value ? [] : live.value.present;
  const [details, setDetails] = useState(true);
  const [holding, setHolding] = useState(false); // the hold modal (card 928)
  // the withdraw confirm, armed for ONE approval (its timestamp): once the card is no longer approved, or is
  // approved again, it is not shown, so it is never left armed
  const [withdrawFor, setWithdrawFor] = useState<string | null>(null);
  const [uploads, setUploads] = useState<{ key: number; name: string; pct: number; error?: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; name: string; a?: Attachment; video?: boolean } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // the Attachments list: the handoff's screenshot count jumps to it (the pictures are shown there only, card 646)
  const attachmentsRef = useRef<HTMLUListElement>(null);
  // the sticky blocks' heights, as the dialog's scroll-padding-bottom (kanban.css): a field focused or scrolled into view
  // is placed above the action bar and the comment box, never under them
  const [acts, setActs] = useState<HTMLDivElement | null>(null);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const port = (acts ?? dock)?.closest<HTMLElement>(".kb-dialog");
    if (!port) return;
    const sticky = [
      ["--kb-acts-h", acts],
      ["--kb-dock-h", dock],
    ] as const;
    const ro = new ResizeObserver(() => {
      for (const [name, el] of sticky) if (el) port.style.setProperty(name, `${el.offsetHeight}px`);
    });
    for (const [, el] of sticky) if (el) ro.observe(el);
    return () => {
      ro.disconnect();
      for (const [name] of sticky) port.style.removeProperty(name);
    };
  }, [acts, dock]);
  const seq = useRef(0);
  // a comment-reference chip (href "#a-<id>") was clicked: scroll that activity entry into view and glow it. Runs
  // after the render that switched details on, so a hidden event is in the DOM by then.
  const [jump, setJump] = useState<{ id: number; seq: number } | null>(null);
  useEffect(() => {
    if (!jump) return;
    const el = document.getElementById(activityAnchorId(jump.id));
    if (!el) return;
    const stop = jumpTo(el);
    el.classList.remove("kb-glow");
    void el.offsetWidth; // restart the animation on a second click
    el.classList.add("kb-glow");
    const t = window.setTimeout(() => el.classList.remove("kb-glow"), 2200);
    return () => {
      stop();
      window.clearTimeout(t);
      el.classList.remove("kb-glow");
    };
  }, [jump]);

  // One file → api.attach; the card (and the board face) reload after it lands.
  const uploadFile = async (file: File, onProgress: (f: number) => void) => {
    const a = await api.attach(id, file, onProgress);
    void reload();
    onChanged();
    return a;
  };
  const attachFiles = (files: File[]) => {
    for (const f of files) {
      const key = ++seq.current;
      setUploads((u) => [...u, { key, name: f.name, pct: 0 }]);
      uploadFile(f, (pct) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x)))).then(
        () => setUploads((u) => u.filter((x) => x.key !== key)),
        (e: unknown) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: errMsg(e) } : x))),
      );
    }
  };

  useEffect(() => {
    if (!data) return;
    // seed once; afterwards follow a title changed elsewhere unless you have edited it here
    if (title == null || (title === seenTitle.current && data.card.title !== seenTitle.current))
      setTitle(data.card.title);
    seenTitle.current = data.card.title;
  }, [data, title]);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
      await reload();
      onChanged();
      return true;
    } catch (e) {
      setErr(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const patch = (body: Parameters<typeof api.update>[1]) => run(() => api.update(id, body));
  // card 662: the title dictates too — the words go after the title's text, and once the recording stops it is saved
  const titleVoice = useDictation({
    dictation,
    text: title ?? "",
    setText: setTitle,
    onDone: async (t, current) => {
      const v = t.trim();
      if (current() && v && v !== data?.card.title) await patch({ title: v });
    },
  });
  const titleDictating = titleVoice.phase !== "idle";
  const titleStop = useRef(titleVoice.toggle);
  useLayoutEffect(() => {
    titleStop.current = titleVoice.toggle;
  });
  useEffect(
    () => onDictating("title", titleDictating ? () => void titleStop.current() : null),
    [titleDictating, onDictating],
  );
  // the description editor closed while it dictated (its Cancel): nothing is left to stop
  if (desc == null && descDictating) setDescDictating(false);
  useEffect(() => {
    if (desc == null) onDictating("description", null);
  }, [desc, onDictating]);
  // the operator takes an assigned PR off the card, with the reason typed into the rail row's form (logged on the
  // card) → null, or the refusal's text for the form to show
  const unassignPr = async (l: CardLink, reason: string): Promise<string | null> => {
    try {
      await api.prUnassign!(id, l.url, reason);
    } catch (e) {
      return errMsg(e);
    }
    await reload();
    onChanged();
    return null;
  };
  // a comment (or an answer option): the server says who it pings — shown under the box, never silent
  // move: a comment action — the comment posted and the card moved along that transition in one request
  const sendComment = (body: string, clear: boolean, move?: { transition: string; column: string }) =>
    run(async () => {
      const r = move
        ? await api.comment(id, body, { ...move, when_green: whenGreen(step, stepAsksCi, move.transition) })
        : await api.comment(id, body);
      setDelivered(r.delivered ?? null);
      if (clear) setComment("");
    });

  if (loading || title == null) return <Loading what={t("dialog.what", { id })} />;
  if (error && !data) return <ErrorState error={error} what={t("dialog.what", { id })} retry={() => void reload()} />;
  if (!data) return null;
  const c = data.card;
  // The Transition list: the card's own column + the OPERATOR's transitions out of it ("Start work → In progress"),
  // each sent as {transition, column} — the board's workflow decides, never a column list of this file.
  // the approval step this card is at: waiting in its `from` (a gate), approved in its `to`, or unapproved in a `to`
  // that is a gate (dragged there: approved in place)
  // in a chained gate (a step leads in AND the next step leaves) a stored approval is the step that led in,
  // never the next one's. The server already nulls it (Store#decorate); this guard is the same rule on this side, on
  // purpose, so the dialog stays right with an older server's JSON: it counts only where the step shown is INTO this column
  const approvedHere = c.approved && !gates.approvals.some((a) => a.from === c.column) ? c.approved : null;
  const at = stepAt(gates.approvals, gates.handoff?.columns ?? [], c.column, !!approvedHere);
  const step = at?.step ?? null;
  // does this step's gate wait for green CI? The board's own choice per gate column (rules.green_ci)
  const stepAsksCi = !!step && shape.rules.green_ci.includes(step.from);
  // the hold is a CI run an approval can wait out (the server says so: gate_waits_ci) / an approval is stored
  const once = stepAsksCi && !!c.gate_waits_ci;
  const stored = c.approve_when_green ?? null;
  const transitionMoves = operatorMoves(
    c.transitions ?? [],
    gates.approvals.find((a) => a.from === c.column) ?? null,
    shape.rules.green_ci.includes(c.column),
  );
  // the comment box's actions: the board's `comment: true` transitions out of this column
  const actions = commentActions(c.transitions ?? []);
  const moveOptions = [
    { value: c.column, label: colLabel(c.column) },
    ...transitionMoves.map(({ value, label }) => ({ value, label })),
  ];
  const moveTo = (v: string) => {
    if (v === c.column) return;
    const m = transitionMoves.find((x) => x.value === v);
    if (m) void run(() => api.move(id, { ...m.move, when_green: whenGreen(step, stepAsksCi, m.move.transition) }));
  };
  const colorOf = new Map(board.labels.map((l) => [l.name, l.color]));
  const ds = dueState(c.due, c.due_done, nowMs);

  const saveTitle = () => {
    const v = title.trim();
    if (v && v !== c.title) void patch({ title: v });
    else setTitle(c.title);
  };
  const copyLink = () => {
    if (!navigator.clipboard) return setCopied(t("dialog.copyNeedsHttps"));
    navigator.clipboard.writeText(window.location.href).then(
      () => setCopied(t("dialog.copied")),
      () => setCopied(t("dialog.copyRefused")),
    );
  };
  const files = c.attachments;
  // the handoff's screenshot proof: what the engine counts (Store SCREENSHOT_TYPES) — a picture, but an SVG is none
  const screenshots = files.filter((a) => a.image && !isSvg(a));
  // one row of miniatures, the latest first; each file shown in the timeline where it was added: in its comment, or
  // (in no comment) on its "attached" event, which is then always shown. Declared before `comments`, which reads them.
  const strip = newestFirst(files);
  // the server renders a picture in a description / comment as a bare <img>: the card's SVGs get their class here
  const svgIds = new Set(files.filter(isSvg).map((a) => a.id));
  const marked = (html: string) => markSvgImages(html, svgIds);
  // the lightbox steps through the card's pictures and videos in the strip's order (newest first): ← newer, → older
  const media = strip.filter((a) => a.image || a.video);
  const mediaAt = lightbox?.a ? media.findIndex((x) => x.id === lightbox.a?.id) : -1;
  const stepMedia =
    mediaAt < 0 || media.length < 2
      ? undefined
      : (by: -1 | 1) => {
          const a = media[mediaAt + by];
          if (a) setLightbox({ url: a.url, name: a.filename, a, video: a.video });
        };
  const inComment = commentOf(files, data.activity);
  const evFiles = eventFiles(files, data.activity, inComment);
  const comments = [...data.activity].reverse().filter((e) => details || SPOKEN.has(e.kind) || evFiles.has(e.id));
  const liveSessions = live.value?.sessions;
  const dots = liveDots(
    comments.filter((e) => e.kind === "comment"),
    c,
    liveSessions,
    c.id,
  );
  // the face on a session's newest word (comment, question, answer) wears its mood; its older ones stay still
  const moods = liveMoods(
    comments.filter((e) => SPOKEN.has(e.kind)),
    c,
    liveSessions,
  );
  const agents = data.agents ?? board.agents;
  const typeOf = (who: string) => faceType(who, agents, config.face_roles);
  const assigneeHere = present.find((p) => p.agent === c.assignee);
  const press = (key: string) => void run(() => api.dialogAnswer(id, key));
  const options = c.question_options ?? [];
  const del = (a: Attachment) => void run(() => api.attachmentDelete(a.id));
  // the gate the card sits in (the handoff box is named after it); elsewhere a past handoff is shown as "Check"
  const handoffCol = gates.handoff?.columns.includes(c.column) ? c.column : null;
  const handoffTitle = t("handoff.title", { column: handoffCol ? colLabel(handoffCol) : t("handoff.check") });
  const offer = holdOffer(data.chain, !!c.on_hold);
  const prNum = c.pr_url?.match(/\/pull\/(\d+)/)?.[1] ?? null;

  return (
    <article
      className={`kb-detail${dragging ? " dragging" : ""}`}
      data-card={id}
      onClick={(e) => {
        if (e.defaultPrevented) return;
        const n = activityAnchor((e.target as HTMLElement).closest?.("a")?.getAttribute("href"));
        if (n == null) return;
        e.preventDefault();
        const need = jumpNeedsDetails(data.activity, n, details);
        if (need === null) return;
        if (need) setDetails(true);
        setJump({ id: n, seq: ++seq.current });
      }}
      onDragOver={(e) => {
        if (!dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      // capture: a nested drop target (the markdown editor) stops propagation, and the overlay must still go
      onDropCapture={() => setDragging(false)}
      onDrop={(e) => {
        if (!dragHasFiles(e.dataTransfer)) return;
        e.preventDefault();
        attachFiles(filesOf(e.dataTransfer));
      }}
      onClickCapture={(e) => {
        // an attachment picture inside a description / comment opens the lightbox instead of navigating
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        // the file chip of a video or a picture (an SVG linked as a download) opens it in the lightbox
        const chip = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.kb-file-chip");
        const chipFile = chip && files.find((x) => (x.video || x.image) && String(x.id) === chip.dataset.attachment);
        if (chipFile) {
          e.preventDefault();
          setLightbox({ url: chipFile.url, name: chipFile.filename, a: chipFile, video: chipFile.video });
          return;
        }
        const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.kb-att-img");
        if (!a) return;
        e.preventDefault();
        const att = files.find((x) => String(x.id) === a.dataset.attachment);
        setLightbox({
          url: a.getAttribute("href") ?? "",
          name: att?.filename ?? a.querySelector("img")?.alt ?? t("dialog.attachmentFallback"),
          a: att,
        });
      }}
    >
      {dragging && (
        <div className="kb-dropzone" aria-hidden="true">
          <KbIcon name="clip" />
          {t("dialog.dropzone", { id })}
        </div>
      )}
      {c.cover && <div className={`kb-cover lc-${c.cover}`} aria-hidden="true" />}
      <header className="kb-dhead">
        <span className={`kb-pill ${colClass(c.column, shape.rules)}`}>
          <i />
          {colLabel(c.column)}
        </span>
        <span className="mono muted">#{id}</span>
        {board.epic ? (
          // a sub-board's card: the parent card it was split from, not the raw "<parent>~<id>" slug
          epicHref ? (
            <a href={epicHref} className="muted kb-dhead-epic" onClick={onClose}>
              {t("dialog.subOf", { id: board.epic.id, title: board.epic.title })}
            </a>
          ) : (
            <span className="muted kb-dhead-epic">
              {t("dialog.subOf", { id: board.epic.id, title: board.epic.title })}
            </span>
          )
        ) : projectHref ? (
          <a href={projectHref} className="muted" onClick={onClose}>
            {slug}
          </a>
        ) : (
          <span className="muted">{slug}</span>
        )}
        {c.archived && <span className="tag">{t("dialog.archivedAt", { at: isoAt(c.archived) })}</span>}
        {c.on_hold && (
          <span className="tag kb-hold-tag" title={t("dialog.holdBy", { by: c.on_hold.by })}>
            {t("dialog.holdAt", { at: isoAt(c.on_hold.at) })}
          </span>
        )}
        {c.sub_board && <SubChip sub={c.sub_board} href={subBoardHref ? subBoardHref(c.sub_board.slug) : null} />}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={onClose} aria-label={t("dialog.close")}>
          ✕
        </button>
      </header>
      {err && (
        <div className="flash bad" role="alert">
          <i className="dot bad" />
          <span>{err}</span>
        </div>
      )}
      <div className="kb-ttl-row">
        <textarea
          className="kb-ttl"
          rows={1}
          maxLength={200}
          aria-label={t("dialog.titleLabel")}
          value={title}
          readOnly={titleDictating}
          onChange={(e) => {
            setTitle(e.target.value);
            titleVoice.clearError();
          }}
          onBlur={() => {
            if (!titleDictating) saveTitle(); // the words are not final yet: saved once the recording stops
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (titleDictating) void titleVoice.toggle();
              else (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
        {dictation && (
          <MicButton
            phase={titleVoice.phase}
            mic={titleVoice.capture}
            warn={titleVoice.warn}
            keyHint={null}
            label={t("dialog.titleField")}
            onToggle={() => void titleVoice.toggle()}
          />
        )}
      </div>
      {titleVoice.error && (
        <p className="kb-ttl-err" role="alert">
          {titleVoice.error}
        </p>
      )}

      <div className="kb-dbody">
        <div className="kb-main">
          {/* the box comes after the activity in the tab order: one key from the top of the card to it */}
          <button
            type="button"
            className="btn small kb-skip-comment"
            onClick={() => dock?.querySelector("textarea")?.focus()}
          >
            {t("dialog.skipToComment")}
          </button>
          <div className="kb-facts">
            {c.assignee && (
              <div>
                <span className="kb-fact-h">{t("facts.member")}</span>
                <button type="button" className="kb-member" onClick={() => setPanel("members")}>
                  <Avatar
                    name={c.assignee}
                    email={c.assignee}
                    type={assigneeHere?.type ?? typeOf(c.assignee)}
                    mood={assigneeHere ? moodOf(assigneeHere.live) : null}
                  />
                  <span>{c.assignee}</span>
                </button>
              </div>
            )}
            {c.labels.length > 0 && (
              <div>
                <span className="kb-fact-h">{t("facts.labels")}</span>
                <div className="kb-lchips">
                  {c.labels.map((l) => (
                    <button
                      type="button"
                      key={l}
                      className={`kb-lchip lc-${colorOf.get(l) ?? "missing"}`}
                      onClick={() => setPanel("labels")}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {c.due && (
              <div>
                <span className="kb-fact-h">{t("facts.due")}</span>
                <label className={`kb-due-chip d-${ds}`}>
                  <input
                    type="checkbox"
                    checked={c.due_done}
                    disabled={busy}
                    onChange={(e) => void patch({ due_done: e.target.checked })}
                    aria-label={t("facts.dueComplete")}
                  />
                  <button type="button" onClick={() => setPanel("due")}>
                    {dueLabel(c.due, nowMs)}
                  </button>
                  {ds === "overdue" && <b>{t("facts.overdue")}</b>}
                  {ds === "soon" && <b>{t("facts.dueSoon")}</b>}
                  {ds === "done" && <b>{t("facts.complete")}</b>}
                </label>
              </div>
            )}
            {c.priority && (
              <div>
                <span className="kb-fact-h">{t("facts.priority")}</span>
                <span className={`kb-prio p-${c.priority}`}>{c.priority}</span>
              </div>
            )}
          </div>

          {(c.handoff || (handoffCol && c.column === handoffCol) || !!step) && (
            <section className={`kb-handoff${c.handoff ? "" : " missing"}`} aria-label={handoffTitle}>
              <header>
                <b>{handoffTitle}</b>
                {c.handoff ? (
                  <span className="muted">{t("handoff.by", { who: c.handoff_by ?? "", at: isoAt(c.handoff) })}</span>
                ) : (
                  <span className="kb-handoff-warn">{t("handoff.missing")}</span>
                )}
              </header>
              {c.handoff && (
                <>
                  <div className="kb-handoff-links">
                    {c.pr_url && (
                      <a className="gh-ref gh-pr" href={c.pr_url} target="_blank" rel="noopener">
                        {prNum ? t("handoff.prNumber", { num: prNum }) : t("handoff.pr")}
                      </a>
                    )}
                    {c.ci_url && (
                      <a className="gh-ref gh-ci" href={c.ci_url} target="_blank" rel="noopener">
                        {t("handoff.ci")}
                      </a>
                    )}
                    {c.ui_change && screenshots.length > 0 ? (
                      // the screenshots are the card's attachments: shown once, in Attachments — this jumps there
                      <button
                        type="button"
                        className="kb-ui-flag"
                        onClick={() => attachmentsRef.current?.scrollIntoView({ block: "center", behavior: "smooth" })}
                      >
                        {t("handoff.uiShots", { n: screenshots.length })}
                      </button>
                    ) : c.ui_change ? (
                      <span className="kb-ui-flag">{t("handoff.uiNoShots")}</span>
                    ) : (
                      <span className="muted">{t("handoff.noUi")}</span>
                    )}
                  </div>
                  <div className="kb-handoff-qa">
                    <span className="kb-fact-h">{t("handoff.howToQa")}</span>
                    <Html className="md" html={c.qa_html ?? ""} />
                  </div>
                  {c.ui_change && screenshots.length === 0 && (
                    <p className="kb-handoff-warn">{t("handoff.uiWithoutShots")}</p>
                  )}
                </>
              )}
            </section>
          )}

          {c.needs_operator && (
            <section className={`kb-question${c.question ? "" : " missing"}`} aria-label={t("question.title")}>
              <header>
                <b>{t("question.title")}</b>
                {c.question ? (
                  <span className="muted">
                    {t("question.meta", { who: c.asked_by ?? "", at: isoAt(c.asked), column: colLabel(c.column) })}
                  </span>
                ) : (
                  <span className="kb-handoff-warn">{t("question.none")}</span>
                )}
              </header>
              {c.question && <Html className="md" html={marked(c.question_html ?? "")} />}
              {c.dialog && (
                <div className="kb-q-opts" role="group" aria-label={t("question.dialogOptions")}>
                  {c.dialog.options.map((o) => (
                    <button
                      type="button"
                      key={o.key}
                      className="btn kb-q-opt"
                      disabled={busy || o.free}
                      onClick={() => press(o.key)}
                      title={
                        o.free
                          ? t("question.freeText", { author: config.system_author })
                          : t("question.press", { key: o.key, session: c.dialog!.session })
                      }
                    >
                      <kbd>{o.key}</kbd> {o.label}
                    </button>
                  ))}
                  {c.dialog.escape && (
                    <button
                      type="button"
                      className="btn kb-q-opt"
                      disabled={busy}
                      onClick={() => press("esc")}
                      title={t("question.pressEsc", { session: c.dialog.session })}
                    >
                      <kbd>Esc</kbd> {t("question.cancel")}
                    </button>
                  )}
                </div>
              )}
              {!c.dialog && options.length > 0 && (
                <div className="kb-q-opts" role="group" aria-label={t("question.answerOptions")}>
                  {options.map((o, i) => (
                    <button
                      type="button"
                      key={o}
                      className="btn kb-q-opt"
                      disabled={busy}
                      onClick={() => void sendComment(o, false)}
                      title={t("question.postAnswer")}
                    >
                      <Mentions text={o} parts={c.question_option_parts?.[i]} />
                    </button>
                  ))}
                </div>
              )}
              <p className="kb-q-foot muted">
                {c.dialog ? (
                  <>
                    {tx("question.footDialog", {
                      session: <b className="mono">{c.dialog.session}</b>,
                      column: colLabel(c.column),
                    })}
                    {c.dialog.free_text ? t("question.footFreeText") : null}
                  </>
                ) : (
                  <>
                    {t(options.length > 0 ? "question.footChoice" : "question.footComment", {
                      column: colLabel(c.column),
                    })}
                    {" · "}
                  </>
                )}
                {c.dialog ? null : c.owner_session ? (
                  tx("question.typedInto", { session: <b className="mono">{c.owner_session}</b> })
                ) : (
                  <b className="err">{t("question.nobodyHears")}</b>
                )}
              </p>
            </section>
          )}

          {c.blocked && (
            <section className="kb-blocked-ext" aria-label={t("blocked.title")}>
              <header>
                <b>{t("blocked.title")}</b>
                <span className="muted">
                  {t("question.meta", { who: c.blocked.by ?? "", at: isoAt(c.blocked.at), column: colLabel(c.column) })}
                </span>
              </header>
              <p className="kb-blocked-reason">{c.blocked.reason}</p>
              {c.blocked.url && (
                <a className="gh-ref" href={c.blocked.url} target="_blank" rel="noopener">
                  {c.blocked.url} ↗
                </a>
              )}
              <p className="kb-q-foot muted">{t("blocked.explain")}</p>
            </section>
          )}

          {((c.waits_for?.length ?? 0) > 0 || (c.blocks?.length ?? 0) > 0) && (
            <Section icon={<KbIcon name="link" />} title={t("deps.title")}>
              <Dependencies card={c} onOpen={(n) => onOpenCard(n)} />
            </Section>
          )}

          <Section
            icon={<KbIcon name="desc" />}
            title={t("desc.title")}
            extra={
              desc == null && c.description?.trim() ? (
                <button type="button" className="btn small kb-sec-act" onClick={() => setDesc(c.description ?? "")}>
                  {t("btn.edit")}
                </button>
              ) : null
            }
          >
            {desc != null ? (
              <form
                className="kb-edit"
                onSubmit={(e) => {
                  e.preventDefault();
                  void patch({ description: desc }).then((ok) => ok && setDesc(null));
                }}
              >
                <MarkdownEditor
                  value={desc}
                  onChange={setDesc}
                  onUpload={uploadFile}
                  dictate
                  dictateToggle={dictateDesc}
                  onDictatingChange={descDictatingChanged}
                  ariaLabel={t("desc.title")}
                  rows={8}
                  autoFocus
                  onSubmit={() => void patch({ description: desc }).then((ok) => ok && setDesc(null))}
                  onCancel={() => setDesc(null)}
                  placeholder={t("desc.placeholder")}
                />
                <div className="kb-row">
                  <button
                    className="btn primary small"
                    disabled={busy || descDictating}
                    title={descDictating ? t("dialog.stopDictationFirst") : undefined}
                  >
                    {t("btn.save")}
                  </button>
                  <button type="button" className="btn small" onClick={() => setDesc(null)}>
                    {t("btn.cancel")}
                  </button>
                  <span className="muted kb-hint">
                    {sendKeyLabel(sendKey, mac)} · {t("desc.hint")}
                  </span>
                  <SendKeyToggle />
                </div>
              </form>
            ) : c.description?.trim() ? (
              <div className="kb-md" onDoubleClick={() => setDesc(c.description ?? "")}>
                <Html html={marked(c.description_html ?? "")} className="md kb-md-body" />
              </div>
            ) : (
              <button type="button" className="kb-placeholder" onClick={() => setDesc("")}>
                {t("desc.add")}
              </button>
            )}
          </Section>

          <CardTerminals render={cardTerminals} card={c} />

          {(files.length > 0 || uploads.length > 0) && (
            <Section
              icon={<KbIcon name="clip" />}
              title={t("att.title", { count: files.length.toLocaleString(locale()) })}
              extra={
                <button type="button" className="btn small kb-sec-act" onClick={() => picker.current?.click()}>
                  {t("btn.add")}
                </button>
              }
            >
              <UploadChips uploads={uploads} dismiss={(k) => setUploads((u) => u.filter((x) => x.key !== k))} />
              <ul ref={attachmentsRef} className="kb-att-row" aria-label={t("att.listLabel")}>
                {strip.map((a, i) => (
                  <AttachmentTile
                    key={a.id}
                    a={a}
                    latest={i === 0}
                    comment={inComment.get(a.id)}
                    open={() => setLightbox({ url: a.url, name: a.filename, a, video: a.video })}
                    del={() => del(a)}
                  />
                ))}
              </ul>
            </Section>
          )}

          {(c.checklists ?? []).map((cl) => (
            <ChecklistView key={cl.id} cl={cl} busy={busy} run={run} />
          ))}

          <Section
            icon={<KbIcon name="activity" />}
            title={t("activity.title")}
            extra={
              <button
                type="button"
                className="btn small kb-sec-act"
                aria-pressed={!details}
                onClick={() => setDetails(!details)}
              >
                {details ? t("activity.hideDetails") : t("activity.showDetails")}
              </button>
            }
          >
            {/* card 744: the runs of this card's agent comments summed per model (all of the activity, shown or not) */}
            <MetricsSummary list={data.activity.flatMap((e) => (e.metrics ? [e.metrics] : []))} />
            <ol className="kb-activity">
              {/* unmounted on a failed poll: nobody lingers through it */}
              {sessionsLive && !live.error && (
                <AgentsAtWork present={present} cardId={c.id} project={c.project} agents={agents} />
              )}
              {live.error && (
                <li className="kb-live-err">
                  <span className="ag-err">{t("activity.liveError", { error: live.error })}</span>
                </li>
              )}
              {comments.map((e) =>
                e.kind === "question" || e.kind === "answer" ? (
                  <li
                    className={`c q${e.kind === "answer" ? " a" : ""}`}
                    key={e.id}
                    id={activityAnchorId(e.id)}
                    tabIndex={-1}
                    data-question={e.id}
                  >
                    <Avatar name={e.author} email={e.author} type={typeOf(e.author)} mood={moods.get(e.id)} />
                    <div className="kb-cbody">
                      <div className="kb-ameta">
                        <b>{e.author}</b>{" "}
                        <span className="kb-q-tag">
                          {t(e.kind === "answer" ? "activity.answer" : "activity.question")}
                        </span>{" "}
                        <span className="muted" title={e.at}>
                          {isoAt(e.at)}
                        </span>
                      </div>
                      <div className="kb-cbubble kb-qbubble">
                        {e.body_html ? (
                          <Html html={marked(e.body_html)} className="md kb-md-body" />
                        ) : (
                          <span>{e.body}</span>
                        )}
                      </div>
                    </div>
                  </li>
                ) : e.kind === "comment" ? (
                  <li className="c" key={e.id} id={activityAnchorId(e.id)} tabIndex={-1} data-comment={e.id}>
                    <Avatar name={e.author} email={e.author} type={typeOf(e.author)} mood={moods.get(e.id)} />
                    <div className="kb-cbody">
                      <div className="kb-ameta">
                        <b>{e.author}</b>{" "}
                        {dots.has(e.id) && (
                          <span
                            className={`kb-live-dot on t-${dots.get(e.id)?.tone}`}
                            title={`${dots.get(e.id)?.session} · ${dots.get(e.id)?.text}`}
                            aria-label={t("activity.liveDot", {
                              session: dots.get(e.id)?.session ?? "",
                              state: dots.get(e.id)?.text ?? "",
                            })}
                          />
                        )}
                        <AgentLinks who={e.author} card={c} links={data.session_links} />
                        <span className="muted" title={e.at}>
                          {isoAt(e.at)}
                        </span>
                        {e.edited && (
                          <span className="muted kb-edited" title={t("activity.editedAt", { at: isoAt(e.edited) })}>
                            {t("activity.edited")}
                          </span>
                        )}
                        {e.metrics && <MetricsChip m={e.metrics} />}
                      </div>
                      {editing?.id === e.id ? (
                        <form
                          className="kb-edit"
                          onSubmit={(ev) => {
                            ev.preventDefault();
                            void run(() => api.commentUpdate(e.id, editing.body)).then((ok) => ok && setEditing(null));
                          }}
                        >
                          <MarkdownEditor
                            value={editing.body}
                            onChange={(b) => setEditing({ id: e.id, body: b })}
                            onUpload={uploadFile}
                            ariaLabel={t("activity.editComment")}
                            rows={3}
                            autoFocus
                            onCancel={() => setEditing(null)}
                            onSubmit={() => {
                              // the send key on an emptied comment saves nothing (as the new-comment box)
                              if (editing.body.trim())
                                void run(() => api.commentUpdate(e.id, editing.body)).then(
                                  (ok) => ok && setEditing(null),
                                );
                            }}
                          />
                          <div className="kb-row">
                            <button className="btn primary small" disabled={busy}>
                              {t("btn.save")}
                            </button>
                            <button type="button" className="btn small" onClick={() => setEditing(null)}>
                              {t("btn.cancel")}
                            </button>
                            <SendKeyToggle />
                          </div>
                        </form>
                      ) : (
                        <div className="kb-cbubble">
                          <Html html={marked(e.body_html ?? "")} className="md kb-md-body" />
                        </div>
                      )}
                      {e.author === me && editing?.id !== e.id && (
                        <div className="kb-cacts">
                          <button
                            type="button"
                            className="linklike"
                            onClick={() => setEditing({ id: e.id, body: e.body })}
                          >
                            {t("btn.edit")}
                          </button>
                          <span aria-hidden="true">·</span>
                          <ConfirmButton
                            label={t("btn.delete")}
                            confirm={t("activity.deleteComment")}
                            onConfirm={() => void run(() => api.commentDelete(e.id))}
                          />
                        </div>
                      )}
                    </div>
                  </li>
                ) : evFiles.has(e.id) ? (
                  <li className="ev" key={e.id} id={activityAnchorId(e.id)} tabIndex={-1} data-attachment-event={e.id}>
                    <Avatar name={e.author} email={e.author} type={typeOf(e.author)} />
                    <span>
                      <b>{e.author}</b> <span className="kb-ev">{e.kind}</span> {e.body}{" "}
                      <span className="muted">{isoAt(e.at)}</span>
                    </span>
                    <ul className="kb-att-row kb-att-row-ev">
                      <AttachmentTile
                        a={evFiles.get(e.id)!}
                        open={() => {
                          const a = evFiles.get(e.id)!;
                          setLightbox({ url: a.url, name: a.filename, a, video: a.video });
                        }}
                        del={() => del(evFiles.get(e.id)!)}
                      />
                    </ul>
                  </li>
                ) : (
                  <li className="ev" key={e.id} id={activityAnchorId(e.id)} tabIndex={-1}>
                    <Avatar name={e.author} email={e.author} type={typeOf(e.author)} />
                    <span>
                      <b>{e.author}</b> <span className="kb-ev">{e.kind}</span> {e.body}{" "}
                      <span className="muted">{isoAt(e.at)}</span>
                    </span>
                  </li>
                ),
              )}
            </ol>
          </Section>
          {/* the comment box: pinned to the bottom of the dialog's visible area at every scroll position (kanban.css) */}
          <div ref={setDock} className="kb-comment-dock">
            {!c.owner_session && (
              <div className="kb-nolisten-warn" role="status">
                <b>{t("comment.nobodyListening")}</b>
                <span>
                  {c.assignee ? t("comment.reachNoAgentAssigned", { who: c.assignee }) : t("comment.reachNoAgent")}
                </span>
                <OwnerSelect card={c} data={data} busy={busy} run={run} id={id} />
                {data.sessions_error && (
                  <span className="ag-err">{t("comment.sessionsError", { error: data.sessions_error })}</span>
                )}
              </div>
            )}
            <form
              className="kb-comment"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (!comment.trim() || commentDictating) return;
                void sendComment(comment, true);
              }}
            >
              <Avatar name={me} email={me} type={typeOf(me)} />
              <div className="kb-comment-box">
                <MarkdownEditor
                  value={comment}
                  onChange={setComment}
                  onUpload={uploadFile}
                  dictate
                  dictateToggle={dictateComment}
                  ariaLabel={t("comment.label")}
                  rows={2}
                  placeholder={t("comment.placeholder")}
                  onSubmit={() => {
                    if (comment.trim()) void sendComment(comment, true);
                  }}
                  onDictatingChange={dictatingChanged}
                />
                <div className="kb-row">
                  {comment.trim() && (
                    <>
                      <button
                        className="btn primary small"
                        disabled={busy || commentDictating}
                        title={commentDictating ? t("dialog.stopDictationFirst") : t("comment.postTitle")}
                      >
                        {t("comment.post")}
                      </button>
                      {actions.map((a) => (
                        <button
                          key={a.key}
                          type="button"
                          className="btn small kb-comment-action"
                          disabled={busy || commentDictating}
                          title={commentDictating ? t("dialog.stopDictationFirst") : a.title}
                          onClick={() => void sendComment(comment, true, a.move)}
                        >
                          {a.label}
                        </button>
                      ))}
                      <span className="muted kb-hint">
                        {commentDictating ? t("comment.stopToSend") : sendKeyLabel(sendKey, mac)}
                      </span>
                    </>
                  )}
                  <SendKeyToggle />
                </div>
              </div>
            </form>
            {delivered && (
              <p className={`kb-delivered${delivered.startsWith("none") ? " none" : ""}`} role="status">
                {t("comment.delivered", { delivered })}
              </p>
            )}
          </div>
        </div>

        <aside className="kb-side" aria-label={t("side.label")}>
          <div className="kb-side-main">
            {data.links && data.links.length > 0 && (
              <>
                <h4>{t("side.links", { count: data.links.length.toLocaleString(locale()) })}</h4>
                <CardLinks
                  links={data.links}
                  onUnassign={api.prUnassign ? unassignPr : undefined}
                  onPreview={prPreview ? setPreview : undefined}
                  typeOf={typeOf}
                />
              </>
            )}
            <h4>{t("side.ownerSession")}</h4>
            <OwnerPanel card={c} data={data} busy={busy} run={run} id={id} />
            <h4>{t("side.addToCard")}</h4>
            <SideBtn
              icon="user"
              label={t("side.members")}
              on={panel === "members"}
              onClick={() => setPanel(panel === "members" ? null : "members")}
            />
            {panel === "members" && (
              <MembersPanel
                current={c.assignee}
                candidates={board.assignees ?? []}
                me={me}
                agents={agents}
                busy={busy}
                onPick={(a) => void run(() => api.assign(id, a ?? ""))}
              />
            )}
            <SideBtn
              icon="tag"
              label={t("side.labels")}
              on={panel === "labels"}
              onClick={() => setPanel(panel === "labels" ? null : "labels")}
            />
            {panel === "labels" && (
              <LabelsPanel
                slug={slug}
                board={board}
                chosen={c.labels}
                busy={busy}
                run={run}
                onToggle={(ls) => void patch({ labels: ls })}
              />
            )}
            <SideBtn
              icon="check"
              label={t("side.checklist")}
              on={panel === "checklist"}
              onClick={() => setPanel(panel === "checklist" ? null : "checklist")}
            />
            <SideBtn icon="clip" label={t("side.attach")} onClick={() => picker.current?.click()} />
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label={t("side.attachFiles")}
              data-testid="attach-input"
              onChange={(e) => {
                attachFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            {panel === "checklist" && (
              <ChecklistPanel
                busy={busy}
                onAdd={(t) => void run(() => api.checklistCreate(id, t)).then((ok) => ok && setPanel(null))}
              />
            )}
            <SideBtn
              icon="clock"
              label={t("side.dueDate")}
              on={panel === "due"}
              onClick={() => setPanel(panel === "due" ? null : "due")}
            />
            {panel === "due" && (
              <DuePanel
                due={c.due}
                done={c.due_done}
                busy={busy}
                onSave={(due, done) => void patch({ due, due_done: done }).then((ok) => ok && setPanel(null))}
                onClear={() => void patch({ due: "", due_done: false }).then((ok) => ok && setPanel(null))}
              />
            )}
            <SideBtn
              icon="cover"
              label={t("side.cover")}
              on={panel === "cover"}
              onClick={() => setPanel(panel === "cover" ? null : "cover")}
            />
            {panel === "cover" && (
              <div className="kb-panel">
                <div className="kb-swatches">
                  {board.label_colors.map((col) => (
                    <button
                      type="button"
                      key={col}
                      className={`kb-swatch lc-${col}`}
                      aria-pressed={c.cover === col}
                      title={col}
                      aria-label={t("side.coverColor", { color: col })}
                      onClick={() => void patch({ cover: col })}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="btn small"
                  disabled={!c.cover}
                  onClick={() => void patch({ cover: "" })}
                >
                  {t("side.removeCover")}
                </button>
              </div>
            )}

            <h4>{t("side.actions")}</h4>
            <label className="kb-side-field">
              <span id={`kb-prio-${id}`}>{t("side.priority")}</span>
              <Select
                options={[{ value: "", label: "—" }, ...board.priorities.map((p) => ({ value: p, label: p }))]}
                value={c.priority ?? ""}
                onChange={(v) => void patch({ priority: v })}
                ariaLabelledBy={`kb-prio-${id}`}
                disabled={busy}
              />
            </label>
            <SideBtn icon="link" label={copied ?? t("side.copyLink")} onClick={copyLink} />
            <SideBtn
              icon="archive"
              label={c.archived ? t("side.restore") : t("side.archive")}
              onClick={() => void run(() => api.archive(id, !c.archived))}
            />
            {api.hold && !c.archived && (c.on_hold || !shape.rules.terminal.includes(c.column)) && (
              <SideBtn
                icon="pause"
                label={c.on_hold ? t("side.releaseHold") : t("side.putOnHold")}
                on={!!c.on_hold}
                onClick={() => {
                  const hold = api.hold;
                  if (!hold) return;
                  // others wait for this card or it waits for them (its chain): the modal asks which to hold with it
                  if (holdOffer(data.chain, !!c.on_hold)) setHolding(true);
                  else void run(() => hold(id, !c.on_hold));
                }}
              />
            )}
            {(() => {
              const offer = acknowledgeOffer(c, shape.rules.waiting, !!api.acknowledge);
              const ack = api.acknowledge;
              if (!offer || !ack) return null;
              return (
                <SideBtn
                  icon="check"
                  label={offer === "undo" ? t("side.undoAcknowledge") : t("side.acknowledge")}
                  title={offer === "undo" ? t("side.undoAcknowledgeTitle") : t("side.acknowledgeTitle")}
                  on={offer === "undo"}
                  onClick={() => void run(() => ack(id, offer === "acknowledge"))}
                />
              );
            })()}
            {api.split && shape.rules.split_column && canSplit(c, shape.rules) && (
              <>
                <SideBtn
                  icon="split"
                  label={t("side.split")}
                  on={splitBranch !== null}
                  onClick={() => setSplitBranch(splitBranch === null ? "" : null)}
                />
                {splitBranch !== null && (
                  <form
                    className="kb-side-field kb-split-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const split = api.split;
                      if (split) void run(() => split(id, splitBranch.trim())).then((ok) => ok && setSplitBranch(null));
                    }}
                  >
                    <label htmlFor={`kb-split-${id}`}>{t("side.splitBranch")}</label>
                    <div className="kb-split-row">
                      <input
                        id={`kb-split-${id}`}
                        className="kb-split-input"
                        value={splitBranch}
                        placeholder={t("side.splitPlaceholder")}
                        disabled={busy}
                        autoComplete="off"
                        aria-invalid={splitBranch.trim() !== "" && !branchOk(splitBranch)}
                        aria-describedby={`kb-split-rule-${id}`}
                        onChange={(e) => setSplitBranch(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="btn small"
                        disabled={busy || !branchOk(splitBranch)}
                        title={branchOk(splitBranch) ? undefined : t("side.splitRule", { max: BRANCH_MAX })}
                      >
                        {t("side.splitGo")}
                      </button>
                    </div>
                    <p
                      id={`kb-split-rule-${id}`}
                      className={`kb-split-rule${splitBranch.trim() !== "" && !branchOk(splitBranch) ? " bad" : ""}`}
                    >
                      {t("side.splitRule", { max: BRANCH_MAX })}
                    </p>
                  </form>
                )}
              </>
            )}
            <p className="kb-side-meta muted">
              {t("side.created", { at: isoAt(c.created), by: c.created_by })}
              <br />
              {t("side.updated", { at: isoAt(c.updated) })}
            </p>
          </div>
          {/* the actions that move the card: pinned to the bottom of the dialog's visible area at every scroll position
              (position: sticky in kanban.css), so the Approve step and the transitions never need looking for */}
          <div ref={setActs} className="kb-side-acts" role="group" aria-label={t("move.label")}>
            {step && (
              <div className="kb-approve">
                {approvedHere ? (
                  <>
                    <p className="kb-approved-now">
                      {tx("move.approvedBy", {
                        who: <b>{c.approved_by}</b>,
                        at: isoAt(approvedHere),
                        next: approvedNext(step, colLabel),
                      })}
                    </p>
                    {/* opens a confirm, never withdraws by itself; small and apart from where Approve sits */}
                    <button
                      type="button"
                      className="btn small kb-withdraw-btn"
                      disabled={busy}
                      onClick={() => setWithdrawFor(approvedHere)}
                      title={t("move.withdrawTitle", { column: colLabel(step.from) })}
                    >
                      {t("move.withdraw")}
                    </button>
                  </>
                ) : (
                  // no Force (no green-CI gate): `display: contents` — the Approve button is the block's own grid item as before
                  <div className={stepAsksCi ? "kb-approve-row" : "kb-approve-solo"}>
                    {stored ? (
                      <div className="kb-approve-stored">
                        <p className="kb-approved-now">
                          {tx("move.storedBy", { who: <b>{stored.by}</b>, at: isoAt(stored.at) })}
                          <br />
                          {t("move.storedWaits")}
                        </p>
                        {c.gate_hold && <p className="muted">{c.gate_hold}</p>}
                        <button
                          type="button"
                          className="btn small kb-stored-cancel"
                          disabled={busy}
                          onClick={() => void run(() => api.approve(id, false))}
                          title={t("move.storedCancelTitle", { column: colLabel(step.from) })}
                        >
                          {t("move.storedCancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn kb-approve-btn"
                        disabled={busy}
                        // the view can be a minute old: at a gate that asks CI the click always asks to be stored — the
                        // server answers a green CI with the approval itself, so no refusal for a running CI reaches here
                        onClick={() => void run(() => api.approve(id, true, false, whenGreen(step, stepAsksCi)))}
                        title={approveTitle(step, colLabel, at?.inPlace, once)}
                      >
                        {approveLabel(step, colLabel, at?.inPlace, once)}
                      </button>
                    )}
                    {/* the same approval without the green-CI gate — only where the gate asks CI; the approval
                        can be withdrawn (Withdraw approval, after a confirm) and the agent is told to read CI first */}
                    {stepAsksCi && (
                      <button
                        type="button"
                        className="btn kb-force-btn"
                        disabled={busy}
                        onClick={() => void run(() => api.approve(id, true, true))}
                        title={forceTitle(step, colLabel)}
                      >
                        <KbIcon name="skip" />
                        <span className="kb-force-txt">
                          <b>{t("move.force")}</b> <small>{t("move.skipCi")}</small>
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {!c.owner_session && !approvedHere && <p className="muted">{t("move.nobodyPinged")}</p>}
              </div>
            )}
            <label className="kb-side-field" title={transitionMoves.length === 0 ? t("move.noTransition") : undefined}>
              <span id={`kb-list-${id}`}>{t("move.transition")}</span>
              <Select
                options={moveOptions}
                value={c.column}
                onChange={moveTo}
                ariaLabelledBy={`kb-list-${id}`}
                disabled={!!c.archived || busy || transitionMoves.length === 0}
              />
            </label>
          </div>
        </aside>
      </div>
      {preview && prPreview?.({ card: c, link: preview, typeOf, onClose: () => setPreview(null) })}
      {holding && api.hold && offer && (
        <HoldChainModal
          id={id}
          title={c.title}
          column={c.column}
          columnLabel={c.column_label ?? colLabel(c.column)}
          release={!!c.on_hold}
          offer={offer}
          onClose={() => setHolding(false)}
          onConfirm={async (also) => {
            await api.hold?.(id, !c.on_hold, also);
            setHolding(false);
            await reload();
            onChanged();
          }}
        />
      )}
      {withdrawFor !== null && withdrawFor === approvedHere && step && (
        <WithdrawModal
          id={id}
          columnLabel={colLabel(step.from)}
          onClose={() => setWithdrawFor(null)}
          onConfirm={async () => {
            await api.approve(id, false); // a refusal rejects into the modal, which shows it
            setWithdrawFor(null);
            // the withdrawal went through: a failed reload is the dialog's own error, shown there (the modal is gone)
            const e = await reload();
            if (e) setErr(errMsg(e));
            onChanged();
          }}
        />
      )}
      {lightbox && (
        <Lightbox
          {...lightbox}
          step={stepMedia}
          at={mediaAt + 1}
          total={media.length}
          onClose={() => setLightbox(null)}
          deleteConfirm={deleteConfirm(lightbox.a && inComment.get(lightbox.a.id))}
          onDelete={
            lightbox.a && files.some((x) => x.id === lightbox.a?.id)
              ? () => {
                  const a = lightbox.a;
                  setLightbox(null);
                  if (a) del(a);
                }
              : undefined
          }
        />
      )}
    </article>
  );
}

// One miniature of the attachments strip: a picture or a video opens the lightbox (a video plays there; Download /
// Delete there), a file downloads.
// The caption names the file (cut to the tile's width; the whole name in the hover and the accessible names), says when
// it came and links the comment that shows it (a jump in this dialog).
function AttachmentTile({
  a,
  latest,
  comment,
  open,
  del,
}: {
  a: Attachment;
  latest?: boolean;
  comment?: number;
  open: () => void;
  del: () => void;
}) {
  const meta = `${a.filename} · ${formatBytes(a.size)} · ${a.uploaded_by} · ${isoAt(a.created)}`;
  return (
    <li className={`kb-tile${latest ? " latest" : ""}`} data-attachment={a.id} title={meta}>
      {a.image ? (
        <button type="button" className="kb-tile-img" onClick={open} aria-label={t("att.open", { name: a.filename })}>
          <img src={a.url} alt={a.filename} loading="lazy" className={isSvg(a) ? SVG_CLASS : undefined} />
        </button>
      ) : a.video ? (
        <button
          type="button"
          className="kb-tile-img kb-tile-video"
          onClick={open}
          aria-label={t("att.play", { name: a.filename })}
        >
          <VideoThumb url={a.url} />
          <span className="kb-tile-play" aria-hidden="true">
            <KbIcon name="play" />
          </span>
        </button>
      ) : (
        <a
          href={a.download_url}
          download
          className="kb-tile-img kb-tile-file"
          aria-label={t("att.download", { name: a.filename })}
        >
          <KbIcon name="file" />
          <b>{a.filename.split(".").pop()?.slice(0, 4)}</b>
        </a>
      )}
      <span className="kb-tile-cap">
        <span className="kb-tile-name">{a.filename}</span>
        <span className="mono">{isoAt(a.created).slice(5)}</span>
        <span className="kb-tile-acts">
          {latest && <span className="kb-tile-new">{t("att.latest")}</span>}
          {comment != null && (
            <a
              href={`#${activityAnchorId(comment)}`}
              className="linklike"
              title={t("att.commentTitle", { id: comment })}
              aria-label={t("att.showComment", { id: comment, name: a.filename })}
            >
              {t("att.comment")}
            </a>
          )}
          {!a.image && !a.video && (
            <ConfirmButton
              label="✕"
              ariaLabel={t("att.delete", { name: a.filename })}
              confirm={deleteConfirm(comment)}
              onConfirm={del}
            />
          )}
        </span>
      </span>
    </li>
  );
}

// A video's thumbnail = its own first frame, fetched only once the thumbnail nears the viewport (a picture's
// loading="lazy" for <video>, which has none): until then an empty box, so a card with several videos fetches none of
// them on open. `#t=0.1` asks for the frame at 0.1 s, which browsers that paint no frame on preload="metadata" (Safari,
// iOS) then show instead of a blank box.
function VideoThumb({ url }: { url: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return (
    <span ref={box} className="kb-tile-frame">
      {near && <video src={`${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden="true" />}
    </span>
  );
}

// The delete confirm: a comment that shows the file keeps its markdown, so it shows a broken picture / link after — say so.
function deleteConfirm(comment: number | undefined): string {
  return comment == null ? t("att.deleteConfirm") : t("att.deleteBroken", { id: comment });
}

function Lightbox({
  url,
  name,
  a,
  video,
  onClose,
  onDelete,
  deleteConfirm: confirmText,
  step,
  at = 0,
  total = 0,
}: {
  url: string;
  name: string;
  a?: Attachment;
  video?: boolean;
  onClose: () => void;
  onDelete?: () => void;
  deleteConfirm?: string;
  /** another picture / video of the card: -1 the newer one, 1 the older one; absent = this one alone */
  step?: (by: -1 | 1) => void;
  /** this one's place among them, 1-based, and how many there are */
  at?: number;
  total?: number;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => close.current?.focus(), []);
  const hasPrev = !!step && at > 1;
  const hasNext = !!step && at < total;
  // ← / → step while the lightbox is open, wherever the focus is (an arrow button that turned disabled drops it);
  // not inside the video's own controls (← / → seek there) or a field
  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("video, input, textarea, select, [contenteditable='true']")) return;
      const by = e.key === "ArrowLeft" ? -1 : 1;
      if (by < 0 ? at <= 1 : at >= total) return;
      e.preventDefault();
      e.stopPropagation();
      step(by);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step, at, total]);
  // an arrow button that turned disabled (the first / last one reached) hands the focus to Close, so Esc still works
  useEffect(() => {
    const f = document.activeElement as HTMLButtonElement | null;
    if (f?.disabled && root.current?.contains(f)) close.current?.focus();
  }, [at]);
  // a swipe across the picture steps too (a phone has no arrow keys)
  const touchX = useRef<number | null>(null);
  return (
    <div
      ref={root}
      className={step ? "kb-lightbox kb-lb-steps" : "kb-lightbox"}
      role="dialog"
      aria-label={name}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      onTouchStart={(e) => {
        touchX.current = e.touches.length === 1 ? (e.touches[0]?.clientX ?? null) : null;
      }}
      onTouchEnd={(e) => {
        const x0 = touchX.current;
        touchX.current = null;
        const x1 = e.changedTouches[0]?.clientX;
        if (x0 == null || x1 == null || !step || (e.target as HTMLElement).closest("video, figcaption")) return;
        const dx = x1 - x0;
        if (Math.abs(dx) < SWIPE_PX) return;
        if (dx > 0 && hasPrev) step(-1);
        if (dx < 0 && hasNext) step(1);
      }}
    >
      {step && (
        <button
          type="button"
          className="kb-lb-nav kb-lb-prev"
          disabled={!hasPrev}
          onClick={() => step(-1)}
          aria-label={t("att.prev")}
          title={t("att.prev")}
        >
          <KbIcon name="chevLeft" />
        </button>
      )}
      <figure>
        {video ? (
          // the browser's own player; Esc still closes the lightbox (the figure's key handler)
          <video key={url} src={url} controls autoPlay playsInline aria-label={name} />
        ) : (
          <img key={url} src={url} alt={name} className={a && isSvg(a) ? SVG_CLASS : undefined} />
        )}
        <figcaption>
          {step && (
            <span className="kb-lb-at mono" aria-live="polite">
              {t("att.position", { at, total })}
            </span>
          )}
          <span className="kb-att-name">{name}</span>
          {a && (
            <span className="muted">
              {formatBytes(a.size)} · {a.uploaded_by} · {isoAt(a.created)}
            </span>
          )}
          <span className="spacer" />
          <a className="btn small" href={a ? a.download_url : `${url}/download`} download>
            <KbIcon name="download" /> {t("btn.download")}
          </a>
          {onDelete && (
            <ConfirmButton
              label={t("btn.delete")}
              confirm={confirmText ?? t("att.deleteConfirm")}
              onConfirm={onDelete}
            />
          )}
          <button
            ref={close}
            type="button"
            className="btn small"
            onClick={onClose}
            aria-label={video ? t("att.closeVideo") : t("att.closePicture")}
          >
            ✕
          </button>
        </figcaption>
      </figure>
      {step && (
        <button
          type="button"
          className="kb-lb-nav kb-lb-next"
          disabled={!hasNext}
          onClick={() => step(1)}
          aria-label={t("att.next")}
          title={t("att.next")}
        >
          <KbIcon name="chevRight" />
        </button>
      )}
    </div>
  );
}

/** an SVG may have a viewBox only, or no size at all, and a transparent one is drawn for a light page: CSS sizes it
 * to its box and puts a plate behind it (`.kb-svg`) */
const SVG_TYPE = "image/svg+xml";
const SVG_CLASS = "kb-svg";
const isSvg = (a: Attachment) => a.content_type === SVG_TYPE;
/** the server's `<a class="kb-att-img" … data-attachment="ID"><img …>` of an SVG attachment, its <img> given the class */
const markSvgImages = (html: string, ids: Set<number>) =>
  ids.size === 0
    ? html
    : html.replace(
        /(<a class="kb-att-img"[^>]*? data-attachment="(\d+)"[^>]*><img )/g,
        (m, head: string, id: string) => (ids.has(Number(id)) ? `${head}class="${SVG_CLASS}" ` : m),
      );

/** how far a finger travels across the lightbox before it counts as a swipe to the next / previous one */
const SWIPE_PX = 48;

// The operator may split a live card that is not waiting in the split column and not finished (a card whose sub-board
// came back splits again = reopens it; the engine refuses the rest)
function canSplit(c: Pick<Card, "archived" | "on_hold" | "column">, rules: BoardRules): boolean {
  return !c.archived && !c.on_hold && !rules.terminal.includes(c.column) && c.column !== rules.split_column;
}

function SideBtn({
  icon,
  label,
  title,
  on,
  onClick,
}: {
  icon: IconName;
  label: string;
  title?: string;
  on?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="kb-sbtn" title={title} aria-expanded={on} onClick={onClick}>
      <KbIcon name={icon} />
      {label}
    </button>
  );
}

function ConfirmButton({
  label,
  ariaLabel,
  confirm,
  onConfirm,
}: {
  label: string;
  ariaLabel?: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const [ask, setAsk] = useState(false);
  if (!ask)
    return (
      <button type="button" className="linklike" aria-label={ariaLabel} onClick={() => setAsk(true)}>
        {label}
      </button>
    );
  return (
    <span className="kb-confirm">
      {confirm}{" "}
      <button
        type="button"
        className="linklike err"
        onClick={() => {
          setAsk(false);
          onConfirm();
        }}
      >
        {t("btn.yes")}
      </button>{" "}
      <button type="button" className="linklike" onClick={() => setAsk(false)}>
        {t("btn.no")}
      </button>
    </span>
  );
}

type OwnerProps = {
  card: CardFull;
  data: CardData;
  busy: boolean;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  id: number;
};

// The owner-session picker: this project's live sessions, narrowed to the board's own (config.owner_sessions — a
// session of another project's host would receive this board's pings; the engine refuses it too). The web user is
// the operator — no live check beyond the list.
function OwnerSelect({ card, data, busy, run, id }: OwnerProps) {
  const { api, config } = useKanbanHost();
  const set = (session: string) => void run(() => api.setOwner(id, session));
  const sessions = (data.project_sessions ?? []).filter((s) => ownerSessionAllowed(config.owner_sessions, s.name));
  return (
    <select
      aria-label={t("owner.label")}
      disabled={busy || !data.project_sessions}
      value={card.owner_session ?? ""}
      onChange={(e) => set(e.target.value)}
    >
      <option value="">{t("owner.none")}</option>
      {card.owner_session && !sessions.some((s) => s.name === card.owner_session) && (
        <option value={card.owner_session}>{t("owner.notInProject", { session: card.owner_session })}</option>
      )}
      {sessions.map((s) => (
        <option key={`${s.socket}/${s.name}`} value={s.name}>
          {s.name} · {s.engines.join("·")} · {s.state}
        </option>
      ))}
    </select>
  );
}

function OwnerPanel({ card, data, busy, run, id }: OwnerProps) {
  const live = data.live_sessions;
  const gone = !!card.owner_session && !!live && !live.includes(card.owner_session);
  const last = data.pings?.[0];
  const line = last ? pingLine(last) : null;
  return (
    <div className="kb-owner-panel">
      {card.owner_session ? (
        <p className={`kb-owner-now${gone ? " gone" : ""}`}>
          <b>{card.owner_session}</b> {gone ? t("owner.gone") : t("owner.typedInto")}
        </p>
      ) : null}
      {card.owner_session && !gone ? (
        <AgentLinks who={card.owner_session} card={card} links={data.session_links} />
      ) : null}
      {card.owner_session ? null : <p className="muted">{t("owner.nobody")}</p>}
      {data.sessions_error && <p className="ag-err">{t("comment.sessionsError", { error: data.sessions_error })}</p>}
      <OwnerSelect card={card} data={data} busy={busy} run={run} id={id} />
      {last && line && (
        <div className={`kb-ping p-${last.status}`}>
          <span>{t("owner.lastPing", { reason: last.reason, line: line.text })}</span>
          <span className="muted">
            {isoAt(last.at)}
            {last.done_at ? ` → ${isoAt(last.done_at)}` : ""}
          </span>
          {line.hint && <span className="kb-ping-hint">{line.hint}</span>}
        </div>
      )}
    </div>
  );
}

function MembersPanel({
  current,
  candidates,
  me,
  agents,
  busy,
  onPick,
}: {
  current: string | null;
  candidates: string[];
  me: string;
  agents: Record<string, string> | undefined;
  busy: boolean;
  onPick: (a: string | null) => void;
}) {
  const [other, setOther] = useState("");
  const typeOf = useFaceType(agents);
  const list = [me, ...candidates.filter((x) => x !== me)];
  return (
    <div className="kb-panel" role="group" aria-label={t("members.label")}>
      <ul className="kb-pick">
        {list.map((m) => (
          <li key={m}>
            <button
              type="button"
              disabled={busy}
              aria-pressed={current === m}
              onClick={() => onPick(current === m ? null : m)}
            >
              <Avatar name={m} email={m} type={typeOf(m)} />
              <span>{m}</span>
              {current === m && <b aria-hidden="true">✓</b>}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="kb-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (other.trim()) onPick(other.trim());
          setOther("");
        }}
      >
        <input
          value={other}
          maxLength={80}
          placeholder={t("members.otherPlaceholder")}
          aria-label={t("members.otherLabel")}
          onChange={(e) => setOther(e.target.value)}
        />
        <button className="btn small" disabled={busy || !other.trim()}>
          {t("members.assign")}
        </button>
      </form>
      {current && (
        <button type="button" className="btn small" disabled={busy} onClick={() => onPick(null)}>
          {t("members.unassign")}
        </button>
      )}
    </div>
  );
}

function LabelsPanel({
  slug,
  board,
  chosen,
  busy,
  run,
  onToggle,
}: {
  slug: string;
  board: BoardData;
  chosen: string[];
  busy: boolean;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  onToggle: (labels: string[]) => void;
}) {
  const { api } = useKanbanHost();
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [edit, setEdit] = useState<BoardLabel | null>(null);
  return (
    <div className="kb-panel" role="group" aria-label={t("labels.label")}>
      {board.labels.length === 0 && <p className="muted">{t("labels.none")}</p>}
      <ul className="kb-pick">
        {board.labels.map((l) =>
          edit?.id === l.id ? (
            <li key={l.id} className="kb-ledit">
              <input
                value={edit.name}
                maxLength={40}
                aria-label={t("labels.name")}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
              <div className="kb-swatches">
                {board.label_colors.map((col) => (
                  <button
                    type="button"
                    key={col}
                    className={`kb-swatch lc-${col}`}
                    aria-pressed={edit.color === col}
                    title={col}
                    aria-label={col}
                    onClick={() => setEdit({ ...edit, color: col })}
                  />
                ))}
              </div>
              <div className="kb-row">
                <button
                  type="button"
                  className="btn primary small"
                  disabled={busy}
                  onClick={() =>
                    void run(() => api.labelUpdate(l.id, { name: edit.name, color: edit.color })).then(
                      (ok) => ok && setEdit(null),
                    )
                  }
                >
                  {t("btn.save")}
                </button>
                <button type="button" className="btn small" onClick={() => setEdit(null)}>
                  {t("btn.cancel")}
                </button>
                <ConfirmButton
                  label={t("btn.delete")}
                  confirm={t("labels.deleteConfirm")}
                  onConfirm={() => void run(() => api.labelDelete(l.id)).then(() => setEdit(null))}
                />
              </div>
            </li>
          ) : (
            <li key={l.id} className="kb-lrow">
              <button
                type="button"
                className={`kb-lchip wide lc-${l.color}`}
                disabled={busy}
                aria-pressed={chosen.includes(l.name)}
                onClick={() =>
                  onToggle(chosen.includes(l.name) ? chosen.filter((x) => x !== l.name) : [...chosen, l.name])
                }
              >
                <span>{l.name}</span>
                {chosen.includes(l.name) && <b aria-hidden="true">✓</b>}
              </button>
              <button
                type="button"
                className="btn small kb-ico-btn"
                aria-label={t("labels.edit", { name: l.name })}
                onClick={() => setEdit(l)}
              >
                ✎
              </button>
            </li>
          ),
        )}
      </ul>
      <form
        className="kb-newlabel"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || !color) return;
          void run(() => api.labelCreate(slug, name.trim(), color)).then((ok) => {
            if (ok) {
              setName("");
              setColor(null);
            }
          });
        }}
      >
        <input
          value={name}
          maxLength={40}
          placeholder={t("labels.newPlaceholder")}
          aria-label={t("labels.newLabel")}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="kb-swatches">
          {board.label_colors.map((col) => (
            <button
              type="button"
              key={col}
              className={`kb-swatch lc-${col}`}
              aria-pressed={color === col}
              title={col}
              aria-label={col}
              onClick={() => setColor(col)}
            />
          ))}
        </div>
        <button className="btn small" disabled={busy || !name.trim() || !color}>
          {t("labels.create")}
        </button>
      </form>
    </div>
  );
}

function ChecklistPanel({ busy, onAdd }: { busy: boolean; onAdd: (title: string) => void }) {
  const [name, setName] = useState(() => t("checklist.defaultTitle"));
  return (
    <form
      className="kb-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAdd(name.trim());
      }}
    >
      <input
        autoFocus
        value={name}
        maxLength={200}
        aria-label={t("checklist.titleLabel")}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
      />
      <button className="btn primary small" disabled={busy || !name.trim()}>
        {t("btn.add")}
      </button>
    </form>
  );
}

function DuePanel({
  due,
  done,
  busy,
  onSave,
  onClear,
}: {
  due: string | null;
  done: boolean;
  busy: boolean;
  onSave: (due: string, done: boolean) => void;
  onClear: () => void;
}) {
  const [v, setV] = useState(toLocalInput(due));
  const [d, setD] = useState(done);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="kb-panel"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          onSave(fromLocalInput(v), d);
        } catch (x) {
          setErr(errMsg(x));
        }
      }}
    >
      <input
        type="datetime-local"
        required
        value={v}
        aria-label={t("due.label")}
        autoFocus
        onChange={(e) => setV(e.target.value)}
      />
      <label className="kb-check">
        <input type="checkbox" checked={d} onChange={(e) => setD(e.target.checked)} /> {t("due.complete")}
      </label>
      {err && <span className="err">{err}</span>}
      <div className="kb-row">
        <button className="btn primary small" disabled={busy || !v}>
          {t("btn.save")}
        </button>
        <button type="button" className="btn small" disabled={busy || !due} onClick={onClear}>
          {t("btn.remove")}
        </button>
      </div>
    </form>
  );
}

function ChecklistView({
  cl,
  busy,
  run,
}: {
  cl: Checklist;
  busy: boolean;
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { api } = useKanbanHost();
  const [adding, setAdding] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: number; body: string } | null>(null);
  const [sendKey] = useSendKey();
  const [rename, setRename] = useState<string | null>(null);
  const done = cl.items.filter((i) => i.done).length;
  const pct = cl.items.length ? Math.round((done / cl.items.length) * 100) : 0;
  const add = () => {
    if (!adding?.trim()) return;
    void run(() => api.itemCreate(cl.id, adding)).then((ok) => ok && setAdding(""));
  };
  return (
    <Section
      icon={<KbIcon name="check" />}
      title={cl.title}
      extra={
        <span className="kb-sec-acts">
          <button type="button" className="btn small kb-sec-act" onClick={() => setRename(cl.title)}>
            {t("checklist.rename")}
          </button>
          <ConfirmButton
            label={t("btn.delete")}
            confirm={t("checklist.deleteConfirm")}
            onConfirm={() => void run(() => api.checklistDelete(cl.id))}
          />
        </span>
      }
    >
      {rename != null && (
        <form
          className="kb-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api.checklistUpdate(cl.id, rename)).then((ok) => ok && setRename(null));
          }}
        >
          <input
            autoFocus
            value={rename}
            maxLength={200}
            aria-label={t("checklist.titleLabel")}
            onChange={(e) => setRename(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setRename(null)}
          />
          <button className="btn primary small" disabled={busy}>
            {t("btn.save")}
          </button>
        </form>
      )}
      <div className="kb-progress" aria-label={t("checklist.progress", { done, total: cl.items.length })}>
        <span className="mono">{pct}%</span>
        <meter
          min={0}
          max={Math.max(cl.items.length, 1)}
          value={done}
          className={done === cl.items.length && done > 0 ? "full" : ""}
        />
      </div>
      <ul className="kb-items">
        {cl.items.map((i) => (
          <li key={i.id} className={i.done ? "done" : ""}>
            <input
              type="checkbox"
              checked={i.done}
              disabled={busy}
              aria-label={t("checklist.itemDone", { item: i.body })}
              onChange={(e) => void run(() => api.itemUpdate(i.id, { done: e.target.checked }))}
            />
            {edit?.id === i.id ? (
              <form
                className="kb-edit"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => api.itemUpdate(i.id, { body: edit.body })).then((ok) => ok && setEdit(null));
                }}
              >
                <MarkdownEditor
                  value={edit.body}
                  onChange={(b) => setEdit({ id: i.id, body: b })}
                  ariaLabel={t("checklist.item")}
                  rows={2}
                  inline
                  autoFocus
                  onCancel={() => setEdit(null)}
                  onSubmit={() => {
                    // the send key on an emptied item saves nothing (Delete removes one)
                    if (edit.body.trim())
                      void run(() => api.itemUpdate(i.id, { body: edit.body })).then((ok) => ok && setEdit(null));
                  }}
                />
                <div className="kb-row">
                  <button className="btn primary small" disabled={busy}>
                    {t("btn.save")}
                  </button>
                  <button type="button" className="btn small" onClick={() => setEdit(null)}>
                    {t("btn.cancel")}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={() => void run(() => api.itemConvert(i.id))}
                  >
                    {t("checklist.convert")}
                  </button>
                  <ConfirmButton
                    label={t("btn.delete")}
                    confirm={t("checklist.deleteItem")}
                    onConfirm={() => void run(() => api.itemDelete(i.id))}
                  />
                  <SendKeyToggle />
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="kb-item-body"
                onClick={() => setEdit({ id: i.id, body: i.body })}
                title={
                  i.done_by ? t("checklist.doneBy", { who: i.done_by, at: isoAt(i.done_at) }) : t("checklist.edit")
                }
              >
                <Html html={i.body_html} className="md kb-inline" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding == null ? (
        <button type="button" className="btn small" onClick={() => setAdding("")}>
          {t("checklist.addItem")}
        </button>
      ) : (
        <form
          className="kb-edit"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <textarea
            autoFocus
            rows={2}
            value={adding}
            placeholder={t("checklist.newPlaceholder")}
            aria-label={t("checklist.newLabel")}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (isSendKey(e.nativeEvent, sendKey)) {
                e.preventDefault();
                add();
              } else if (e.key === "Escape") setAdding(null);
            }}
          />
          <div className="kb-row">
            <button className="btn primary small" disabled={busy || !adding.trim()}>
              {t("btn.add")}
            </button>
            <button type="button" className="btn small" onClick={() => setAdding(null)}>
              {t("btn.cancel")}
            </button>
            <SendKeyToggle />
          </div>
        </form>
      )}
    </Section>
  );
}
