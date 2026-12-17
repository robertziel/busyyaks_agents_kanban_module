// Per-project kanban (Trello-like): the lists with drag-and-drop between and within, Trello's keyboard shortcuts
// ("?" lists them), a filter (text · labels · member · due) and the view order — by default the last change on top, cut
// into day groups, with each list folding the cards nobody touched within its column's `hide_after_hours` behind
// "Load older" —, list menus (counts, collapse),
// card faces with cover, label strips and badges (due, description, comments, checklist, priority, assignee), quick-add
// per list, and the card modal (CardDialog). Data: api.board / api.card (the host's KanbanApi); the board's shape
// (columns, gates, theme) is the config the server sends with it. The viewer (`me`) is the operator.
//
// The host owns the URL: `view` says which card / panel is open and whether archived cards show, `onView` asks for a
// change (busyyaks binds both to ?card=&panel=&archived=). The root element carries .ak-root (the CSS tokens) and
// the config's theme as inline custom properties.
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { errMsg, type KanbanApi } from "../api";
import { t, tx } from "../i18n/board";
import { KanbanHostProvider, colLabel as labelOf, useFaceType, type KanbanHostValue, type PrPreview } from "../host";
import {
  dayGroups,
  dropPosition,
  dueLabel,
  dueState,
  EMPTY_FILTER,
  isFiltering,
  matches,
  ordered,
  ORDERS,
  shortcuts,
  splitStale,
  type DueFilter,
  type Filter,
  type Order,
} from "../lib/board";
import { edgeBands, edgeScroller, glideTo, nearestStart, stepRoom, stepStart, type EdgeBands } from "../lib/autoscroll";
import { approvedQueueText, cardFaceClass, carriedOnText, colClass, dictatedCard, splitCard } from "../lib/card";
import type { DictationApi } from "../lib/dictation";
import { useNowMs } from "../lib/now";
import { comboLabel, isMac, type KeyCombo } from "../lib/shortcut";
import { refreshOrThrow, useFetch } from "../lib/fetch";
import { buttonText, leadEnded } from "../lib/launch";
import { isoAgo, isoAt } from "../lib/format";
import { useGlide } from "../lib/glide";
import { foldSummary, type SumColumn } from "../lib/summary";
import {
  FOLD_MODES,
  foldStore,
  foldedKeys,
  setFolded,
  readFoldMode,
  type StoredFoldMode,
  type FoldMode,
  type FoldState,
} from "../lib/fold";
import { noListener } from "../lib/listen";
import {
  ownerStatus,
  ownerSubagents,
  workingPhase,
  workingWords,
  type OwnerStatus,
  type WorkingPhase,
} from "../lib/agentLive";
import { SubagentTags } from "./Subagents";
import { faceType, moodOf } from "../lib/face";
import { useLivePoll, useLiveRev } from "../lib/live";

import type {
  BacklogTask,
  BoardShapeData,
  HostConfig,
  BoardData,
  Card,
  CardData,
  CardFull,
  CardRelation,
  ColumnKey,
  SessionLinks,
  SubBoardRollup,
  PresentAgent,
  SubagentLive,
} from "../types";
import { Avatar, ErrorState, Loading, SubChip } from "./Bits";
import { HereNow } from "./Faces";
import { BoardEditor } from "./BoardEditor";
import { WorkflowMini } from "./WorkflowMini";
import { CardDialog, PANELS, type Panel } from "./CardDialog";
import { TileRelations } from "./CardRelations";
import { linkedIds, reasonIsChips } from "../lib/relations";
import { KbIcon, type IconName } from "./KbIcon";
import { Select } from "./Select";
import { MicButton } from "./MicButton";
import { useDictation } from "./useDictation";
import { modKeyLabel, SendKeyToggle } from "./SendKeyToggle";
import { isSendKey, useSendKey } from "../lib/sendKey";

const LIVE_POLL_MS = 3000; // the working glow's boardLive poll

// onHold: the board's ON HOLD view (the cards the operator parked, in their columns) — only with api.hold
export type BoardView = { card: number | null; panel: Panel; archived: boolean; onHold?: boolean };
export type BoardProps = {
  api: KanbanApi;
  me: string; // the operator, as the engine records them (busyyaks: the signed-in email)
  slug: string;
  view: BoardView;
  onView: (change: Partial<BoardView>) => void;
  onChanged?: () => void; // after any write (a host refreshes its own summaries)
  navigate?: (path: string) => void; // client-side navigation for same-origin links in rendered markdown
  projectHref?: string; // where the card dialog's project link goes
  cardHref?: (slug: string, id: number) => string;
  subBoardHref?: (slug: string) => string; // the URL of a sub-board: the rollup chip and the breadcrumb link (absent = none)
  dictation?: DictationApi; // speech to text for the card dialog's comment box (absent = no mic)
  cardTerminals?: (card: CardFull) => ReactNode; // the card dialog's Terminals section (absent = none)
  prPreview?: PrPreview; // the Links rail's Preview of a PR (absent = no button)
  // the header's column counts: "full" = a pill per column (the default); "folded" = "waiting for you" / "waiting for CI"
  // first, the empty columns behind one "+N empty" toggle, columns sharing a "<Group>: " label prefix as one pill
  summary?: "full" | "folded";
  className?: string;
};

// per-viewer conveniences only (collapsed lists, label names on strips): storage may be missing or throw
function readStore<T>(k: string, empty: T): T {
  try {
    const v = window.localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : empty;
  } catch {
    return empty;
  }
}
// the stored text itself (null = nothing stored, or storage refused: nothing can be read) — for a value that must be told
// apart from a broken one, which readStore's parse would turn into "nothing stored"
function readRaw(k: string): string | null {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
}
function writeStore(k: string, v: unknown) {
  try {
    window.localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* not persisted in this browser: the view still works */
  }
}

// the drop slot in a list for a pointer at height y: before the first card whose middle is below it
function slotIndex(list: HTMLElement, y: number): number {
  const cards = Array.from(list.querySelectorAll<HTMLElement>("li.kb-card:not(.ro):not(.dragging)"));
  const i = cards.findIndex((c) => {
    const r = c.getBoundingClientRect();
    return y < r.top + r.height / 2;
  });
  return i < 0 ? cards.length : i;
}

const GLIDE_MS = 280; // after a drag the lists glide to the nearest list start, then snapping is back on

type Drag = { id: number; from: ColumnKey };
type Over = { col: ColumnKey; index: number };

export function Board({
  api,
  me,
  slug,
  view,
  onView,
  onChanged,
  navigate,
  projectHref,
  cardHref,
  subBoardHref,
  dictation,
  cardTerminals,
  prPreview,
  summary = "full",
  className,
}: BoardProps) {
  const showArchived = view.archived;
  const showOnHold = !!view.onHold && !!api.hold;
  const openId = view.card;
  const panel = PANELS.includes(view.panel) ? view.panel : null;
  const { data, error, loading, reload } = useFetch<BoardData>(
    () => api.board(slug, { archived: showArchived, onHold: showOnHold }),
    [api, slug, showArchived, showOnHold],
  );
  const [err, setErr] = useState<string | null>(null);
  const nowMs = useNowMs();
  const [showEmpty, setShowEmpty] = useState(false); // summary="folded": the empty columns unfolded
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [ownMove, setOwnMove] = useState<{ id: number; n: number } | null>(null);
  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);
  const [order, setOrderState] = useState<Order>(() => {
    const o = readStore<string>("kb-order", "updated");
    return (ORDERS as string[]).includes(o) ? (o as Order) : "updated";
  });
  const setOrder = (o: Order) => {
    setOrderState(o);
    writeStore("kb-order", o);
  };
  const [unfolded, setUnfolded] = useState<ColumnKey[]>([]); // lists whose older cards are loaded (this visit only)
  const [addCol, setAddCol] = useState<ColumnKey | null>(null);
  const [menuCol, setMenuCol] = useState<ColumnKey | null>(null);
  const [help, setHelp] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  // which lists are strips (card 709, lib/fold.ts): the viewer's column mode (every board) + their clicks (per board)
  const [storedMode, setStoredMode] = useState<StoredFoldMode>(() => readFoldMode(readRaw("kb-fold-mode")));
  const foldMode = storedMode.mode; // null = the stored value is no mode (storedMode.bad): nothing folds until one is picked
  const setFoldMode = (m: FoldMode) => {
    setStoredMode({ mode: m, bad: null });
    writeStore("kb-fold-mode", m);
  };
  const [fold, setFold] = useState<FoldState>(() => ({
    collapsed: readStore<ColumnKey[]>(`kb-collapsed:${slug}`, []),
    fold: readStore<Record<ColumnKey, boolean>>(`kb-fold:${slug}`, {}),
    open: readStore<ColumnKey | null>(`kb-open:${slug}`, null),
  }));
  const foldCols = useMemo(() => (data ? data.columns.map((c) => ({ key: c.column, type: c.type })) : []), [data]);
  const collapsed = useMemo(
    () => (data && foldMode ? foldedKeys(foldMode, foldCols, data.board.types, fold) : []),
    [data, foldCols, foldMode, fold],
  );
  // a list that folds or opens animates for FOLD_ANIM_MS (kanban.css kb-unfold / kb-fold; none under reduced motion):
  // the keys whose state changed since the last render that had a board, kept until the animation ends
  const [foldAnim, setFoldAnim] = useState<Record<ColumnKey, "fold" | "unfold">>({});
  const [prevCollapsed, setPrevCollapsed] = useState<ColumnKey[] | null>(null);
  // the timer that ends the animation lives outside the effect: a board poll re-runs nothing here (only a new change
  // makes a new `foldAnim`) and must not cancel it — only a new change restarts it, and unmounting clears it
  const foldAnimTimer = useRef<number | null>(null);
  // adjusted DURING render, so the first painted frame of a list that opens or folds already carries its animation
  // class (a plain effect painted it once at its end state first)
  if (data) {
    if (!prevCollapsed) {
      setPrevCollapsed(collapsed); // the first load moves nothing
    } else {
      const changed: Record<ColumnKey, "fold" | "unfold"> = {};
      for (const c of data.columns) {
        const was = prevCollapsed.includes(c.column);
        const is = collapsed.includes(c.column);
        if (was !== is) changed[c.column] = is ? "fold" : "unfold";
      }
      if (Object.keys(changed).length) {
        setPrevCollapsed(collapsed);
        setFoldAnim(changed);
      }
    }
  }
  useEffect(() => {
    if (!Object.keys(foldAnim).length) return;
    if (foldAnimTimer.current != null) window.clearTimeout(foldAnimTimer.current);
    foldAnimTimer.current = window.setTimeout(() => {
      foldAnimTimer.current = null;
      setFoldAnim({});
    }, FOLD_ANIM_MS);
  }, [foldAnim]);
  useEffect(
    () => () => {
      if (foldAnimTimer.current != null) window.clearTimeout(foldAnimTimer.current);
    },
    [],
  );
  // a strip tile's click opens its list, then brings that card into view, focused and lit (card 709). Once the list
  // is open the request ends whether or not the card is there (a poll moved or archived it, a filter or the older
  // cards' fold hides it): it never fires later, somewhere else
  const [reveal, setReveal] = useState<{ id: number; column: ColumnKey } | null>(null);
  const revealed = useRef<typeof reveal>(null); // the request already carried out: it never fires again
  useEffect(() => {
    if (reveal == null || collapsed.includes(reveal.column) || revealed.current === reveal) return; // list not open yet
    revealed.current = reveal;
    const el = root.current?.querySelector<HTMLElement>(
      `.kb-col[data-col="${reveal.column}"] .kb-card[data-id="${reveal.id}"]`,
    );
    if (!el) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    el.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "nearest", inline: "nearest" });
    el.focus({ preventScroll: true });
    el.classList.add("kb-changed");
    window.setTimeout(() => el.classList.remove("kb-changed"), 2200);
  }, [reveal, collapsed]);
  const [names, setNames] = useState<boolean>(() => readStore("kb-label-names", false));
  const focusId = useRef<number | null>(null);
  const hoverId = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  // full height: the lists run from where the board starts to the bottom of the window (each list scrolls inside)
  const kbRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = kbRef.current;
    if (!el) return;
    const fit = () =>
      el.style.setProperty("--kb-top", `${Math.max(0, el.getBoundingClientRect().top + window.scrollY)}px`);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  });

  // a dragged card near the board's left / right edge scrolls the lists sideways (lib/autoscroll.ts); while they move
  // under a still pointer the drop slot follows them (no dragover comes until the pointer moves)
  // Scroll snapping is off while dragging (it would fight every frame) and while the lists then glide to the nearest
  // list start (snapping back on at once would jump there).
  const dragging = drag !== null;
  const [settling, setSettling] = useState(false);
  // raised in the render that sees the drag start, so snapping is off before the drop's render takes `drag` away
  if (dragging && !settling) setSettling(true);
  const cancelGlide = useRef<() => void>(() => {});
  // the edge bands: where a dragged card scrolls the lists, shown on each side they can still scroll toward
  const [edge, setEdge] = useState<EdgeBands | null>(null);
  useEffect(() => {
    if (!dragging) return;
    const el = kbRef.current;
    if (!el) throw new Error("kanban: a card is dragged but the board's lists are not mounted");
    cancelGlide.current();
    const s = edgeScroller(el, (x, y) => {
      const list = document.elementFromPoint(x, y)?.closest<HTMLElement>("ol.kb-list");
      const col = list?.closest<HTMLElement>("[data-col]")?.dataset.col;
      if (!list || !col) return;
      const index = slotIndex(list, y);
      setOver((o) => (o && o.col === col && o.index === index ? o : { col, index }));
    });
    const bands = () => {
      const room = { left: el.scrollLeft, right: el.scrollWidth - el.clientWidth - el.scrollLeft };
      const b = edgeBands(s.pointer(), el.getBoundingClientRect(), room);
      setEdge((e) => (e && e.zone === b.zone && e.left === b.left && e.right === b.right ? e : b));
    };
    const onOver = (e: globalThis.DragEvent) => {
      s.move(e.clientX, e.clientY);
      bands();
    };
    const onLeave = (e: globalThis.DragEvent) => {
      if (e.relatedTarget) return;
      s.leave(); // the pointer left the window
      bands();
    };
    bands();
    document.addEventListener("dragover", onOver, true);
    document.addEventListener("dragleave", onLeave, true);
    el.addEventListener("scroll", bands, { passive: true });
    return () => {
      document.removeEventListener("dragover", onOver, true);
      document.removeEventListener("dragleave", onLeave, true);
      el.removeEventListener("scroll", bands);
      setEdge((e) => e && { zone: e.zone, left: "off", right: "off" }); // fade out at the width they had
      s.stop();
      const left = nearestStart(el);
      if (Math.abs(left - el.scrollLeft) < 1) {
        setSettling(false);
        return;
      }
      cancelGlide.current = glideTo(el, left, GLIDE_MS, () => setSettling(false));
    };
  }, [dragging]);

  // the step areas: a click on the board's left / right edge glides the lists one list that way (no scroll bar
  // needed), shown on each side they can still scroll toward; hidden while a card is dragged (the edge bands drive
  // the scroll then). Room is re-read on every scroll, resize and board change.
  const [room, setRoom] = useState({ left: false, right: false });
  useEffect(() => {
    const el = kbRef.current;
    if (!el) return;
    const read = () => {
      const { left, right } = stepRoom(el);
      setRoom((r) => (r.left === left && r.right === right ? r : { left, right }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    el.addEventListener("scroll", read, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", read);
    };
  }, [data, collapsed]);
  // a focused step button that goes off (the lists reached that end) hands focus to the other one, so the keyboard
  // never sits on an invisible button
  const stepL = useRef<HTMLButtonElement>(null);
  const stepR = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const [gone, other] = !room.left
      ? [stepL.current, stepR.current]
      : !room.right
        ? [stepR.current, stepL.current]
        : [];
    if (gone && other && document.activeElement === gone && other.tabIndex === 0) other.focus();
  }, [room]);
  const step = (dir: "left" | "right") => {
    const el = kbRef.current;
    if (!el) throw new Error("kanban: a step area was clicked but the board's lists are not mounted");
    cancelGlide.current();
    setSettling(true);
    cancelGlide.current = glideTo(el, stepStart(el, dir), GLIDE_MS, () => setSettling(false));
  };

  // live: poll the board's revision; refetch when an agent, the MCP or another tab changed it. Paused only while
  // a card is being dragged or a move is in flight, so a refresh never pulls the board from under the pointer.
  // NOT while a column's "Add a card" composer is open: it stays open after each add (Trello), its draft is local
  // state a refetch never touches, and pausing on it froze the board until a page reload.
  const pause = useRef(false);
  const paused = drag !== null || busy !== null;
  useLayoutEffect(() => {
    pause.current = paused;
  });
  const live = useLiveRev(
    () => api.boardRev(slug, { archived: showArchived, onHold: showOnHold }),
    refreshOrThrow(reload),
    { paused: () => pause.current },
  );
  // what the board's agent sessions do now (the host's optional boardLive port, one answer per poll for the whole
  // board): a card whose owner session works glows blue. A failed poll → no glow anywhere (never the last answer) and
  // the error beside the live chip. Keyed on the slug (a board switch drops the old board's answer at once); an answer
  // older than 2 polls is dropped too ("live state unknown"), so a stalled poll never keeps an old glow on.
  const boardLive = api.boardLive;
  const agentsLive = useLivePoll(boardLive ? () => boardLive(slug) : null, LIVE_POLL_MS, {
    key: slug,
    staleAfter: 2 * LIVE_POLL_MS,
  });
  const working = agentsLive.error ? null : (agentsLive.value?.sessions ?? null);
  // the agents at work on each card right now (the host's optional boardPresence port): their faces on the card
  // faces. No port → none shown; a failed poll shows none either (who was here a while ago is not who is here now)
  // and says so beside the live mark.
  const boardPresence = api.boardPresence;
  const presence = useLivePoll(
    boardPresence
      ? () =>
          boardPresence(slug).then((p) => {
            // an answer without the cards map is a failed read, said as one — never "nobody is here"
            if (typeof p.cards !== "object" || p.cards === null) throw new Error("the answer has no cards");
            return p;
          })
      : null,
    5000,
  );
  // a card that changed place glides there (lib/glide.ts): an agent's move, a drop, the cards making room, a new
  // filter or order. Still while a card is dragged or a move is in flight; the dropped card settles from its slot.
  const updated = useMemo(
    () => new Map((data?.columns ?? []).flatMap((col) => col.cards.map((c) => [c.id, c.updated] as const))),
    [data],
  );
  useGlide(root, { paused: drag !== null || busy !== null, held: drag?.id ?? null, updated, own: ownMove });
  // cards that changed since the last render glow for a moment
  const seen = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const now = new Map<number, string>();
    for (const col of data.columns) for (const c of col.cards) now.set(c.id, `${c.updated}|${c.column}|${c.position}`);
    const prev = seen.current;
    seen.current = now;
    if (!prev) return;
    const changed = [...now].filter(([id, v]) => prev.get(id) !== v).map(([id]) => id);
    for (const id of changed) {
      const el = root.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);
      if (!el) continue;
      el.classList.remove("kb-changed");
      void el.offsetWidth; // restart the animation
      el.classList.add("kb-changed");
      window.setTimeout(() => el.classList.remove("kb-changed"), 2200);
    }
  }, [data]);

  useEffect(() => {
    if (focusId.current == null || !data) return;
    root.current?.querySelector<HTMLElement>(`.kb-card[data-id="${focusId.current}"]`)?.focus();
    focusId.current = null;
  }, [data]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e);
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, []);

  const openCard = (id: number, p: Panel = null) => onView({ card: id, panel: p });
  // hovering or focusing a tile with links rings the cards it points at (a class on those tiles only, no re-render)
  const lit = useRef<HTMLElement[]>([]);
  const light = (c: Card | null) => {
    for (const el of lit.current) el.classList.remove("kb-lit-waits", "kb-lit-blocks");
    lit.current = [];
    if (!c) return;
    const { waits, blocks } = linkedIds(c);
    for (const [ids, cls] of [
      [waits, "kb-lit-waits"],
      [blocks, "kb-lit-blocks"],
    ] as const)
      for (const id of ids) {
        const el = root.current?.querySelector<HTMLElement>(`.kb-card[data-id="${id}"]`);
        if (!el) continue;
        el.classList.add(cls);
        lit.current.push(el);
      }
  };
  const config: HostConfig | undefined = data?.config;
  const board: BoardShapeData | undefined = data?.board;
  const host = useMemo<KanbanHostValue | null>(
    () =>
      config && board
        ? {
            api,
            me,
            config,
            board,
            navigate: navigate ?? null,
            cardHref: cardHref ?? null,
            subBoardHref: subBoardHref ?? null,
            dictation: dictation ?? null,
            cardTerminals: cardTerminals ?? null,
            prPreview: prPreview ?? null,
          }
        : null,
    [api, me, config, board, navigate, cardHref, subBoardHref, dictation, cardTerminals, prPreview],
  );
  const columns = board?.columns ?? [];
  const colLabel = (k: ColumnKey) => (board ? labelOf(board, k) : k);

  // never rejects: a failure lands in the board's error flash (setErr), so handlers call it as `void act(...)`
  const act = async (id: number | null, fn: () => Promise<unknown>): Promise<void> => {
    setErr(null);
    setBusy(id);
    try {
      await fn();
      await reload();
      onChanged?.();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const move = (id: number, column: ColumnKey, position?: number) => {
    focusId.current = id;
    setOwnMove((m) => ({ id, n: (m?.n ?? 0) + 1 })); // the card that moves stacks on top of its glide (lib/glide.ts)
    return act(id, () => api.move(id, position == null ? { column } : { column, position }));
  };
  const toggleCollapse = (k: ColumnKey) => {
    if (!data) throw new Error("kanban: a list was folded before the board loaded");
    if (!foldMode) throw new Error("kanban: a list was folded with no column mode chosen (its Collapse is off then)");
    const next = setFolded(foldMode, foldCols, data.board.types, fold, k, !collapsed.includes(k));
    setFold(next);
    const [key, value] = foldStore(foldMode, slug, next);
    writeStore(key, value);
  };

  // ── keyboard (document-level; never while typing, in a menu (a host's or the engine's) or with the card dialog open) ─────────────────
  const onKey = (e: KeyboardEvent) => {
    if (!data || openId) return;
    const t = e.target as HTMLElement | null;
    if (
      t &&
      (t.closest(
        "input, textarea, select, [contenteditable=true], dialog, [role=listbox], [role=menu], [role=menuitem]",
      ) ||
        t.isContentEditable)
    )
      return;
    if (e.ctrlKey || e.metaKey) return;
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".kb-card[data-id]");
    const cardId = Number(focused?.dataset.id) || hoverId.current;
    const all = data.columns.flatMap((c) => c.cards);
    const card = all.find((c) => c.id === cardId) ?? null;
    const k = e.key;
    // Enter / Space on a focused control outside a card (a step button, a list menu, a link) is that control's own
    // press — never the hovered card's shortcut, which would swallow the click
    const control = (document.activeElement as HTMLElement | null)?.closest("button, a[href], summary");
    if ((k === "Enter" || k === " ") && control && (!control.closest(".kb-card") || control.closest(".kb-rel"))) return;
    const handled = () => e.preventDefault();

    if (k === "?") return (handled(), setHelp((h) => !h));
    if (k === "Escape") {
      if (help) return setHelp(false);
      if (menuCol) return setMenuCol(null);
      if (isFiltering(filter)) return setFilter(EMPTY_FILTER);
      return;
    }
    if (k === "f" || k === "/") return (handled(), filterRef.current?.focus());
    if (k === "q") return (handled(), setFilter((f) => ({ ...f, member: f.member === me ? "" : me })));
    if (k === "n") {
      const col = focused?.dataset.col ?? card?.column ?? t?.closest<HTMLElement>(".kb-col[data-col]")?.dataset.col;
      if (!col) return;
      handled();
      if (collapsed.includes(col)) toggleCollapse(col);
      if (col === board?.rules.split_column) return; // a card enters the split column only by a split
      return setAddCol(col);
    }
    if (k.startsWith("Arrow") && !e.altKey) {
      const cards = Array.from(root.current?.querySelectorAll<HTMLElement>(".kb-card[data-id]") ?? []);
      if (!cards.length) return;
      handled();
      if (!focused) return cards[0]!.focus();
      const cols = columns.map((c) => cards.filter((x) => x.dataset.col === c.key)).filter((xs) => xs.length);
      const ci = cols.findIndex((xs) => xs.includes(focused));
      const ri = cols[ci]!.indexOf(focused);
      if (k === "ArrowDown") cols[ci]![Math.min(ri + 1, cols[ci]!.length - 1)]!.focus();
      if (k === "ArrowUp") cols[ci]![Math.max(ri - 1, 0)]!.focus();
      if (k === "ArrowLeft" && ci > 0) cols[ci - 1]![Math.min(ri, cols[ci - 1]!.length - 1)]!.focus();
      if (k === "ArrowRight" && ci < cols.length - 1) cols[ci + 1]![Math.min(ri, cols[ci + 1]!.length - 1)]!.focus();
      return;
    }
    if (!card) return;
    if (e.altKey) {
      const ci = columns.findIndex((x) => x.key === card.column);
      if (k === "ArrowLeft" && ci > 0) return (handled(), void move(card.id, columns[ci - 1]!.key));
      if (k === "ArrowRight" && ci < columns.length - 1) return (handled(), void move(card.id, columns[ci + 1]!.key));
      if (k === "ArrowUp" && card.position > 0) return (handled(), void move(card.id, card.column, card.position - 1));
      if (k === "ArrowDown") return (handled(), void move(card.id, card.column, card.position + 1));
      return;
    }
    if (k === "Enter" || k === "e") return (handled(), openCard(card.id));
    if (k === "l") return (handled(), openCard(card.id, "labels"));
    if (k === "d") return (handled(), openCard(card.id, "due"));
    if (k === "m") return (handled(), openCard(card.id, "members"));
    if (k === "c") return (handled(), void act(card.id, () => api.archive(card.id, true)));
    if (k === " ") {
      handled();
      focusId.current = card.id;
      return void act(card.id, () => api.assign(card.id, card.assignee === me ? "" : me));
    }
  };
  useLayoutEffect(() => {
    keyHandler.current = onKey;
  });

  if (loading) return <Loading what={t("board.what")} />;
  if (error && !data) {
    // a stored board the host no longer fits is refused loudly (422 with the reason): the way out is the template
    return (
      <div className="ak-root kb-board">
        <ErrorState error={error} what={t("board.what")} retry={() => void reload()} />
        <p className="kb-be-recover">
          <button
            type="button"
            className="btn small"
            onClick={() =>
              void api.boardShapeReset(slug).then(
                () => reload(),
                (e) => setErr(errMsg(e)),
              )
            }
          >
            {t("board.resetToTemplate")}
          </button>
          {err && <span className="err"> {err}</span>}
        </p>
      </div>
    );
  }
  if (!data || !host || !config || !board) return null;
  const theme = config.theme as CSSProperties;

  const cols = data.columns;
  const bm = data.backlog_md;
  const bmByCol = new Map<ColumnKey | null, BacklogTask[]>();
  bm?.tasks.forEach((t) => bmByCol.set(t.column, [...(bmByCol.get(t.column) ?? []), t]));
  const total = cols.reduce((n, c) => n + c.cards.length, 0);
  const waiting = data.waiting; // the server counts: the waiting columns' cards + the flagged cards elsewhere
  const waitingTitle = t("head.waitingTitle", { columns: data.waiting_columns.map(colLabel).join(" + ") });
  const filtering = isFiltering(filter);
  const viewOf = (cards: Card[]) => ordered(filtering ? cards.filter((c) => matches(c, filter, nowMs)) : cards, order);
  // What a list shows: its view, minus the cards folded behind "Load older" — never while filtering (a search finds
  // old cards too) and never once the list was unfolded.
  const foldOf = (col: { column: ColumnKey; hide_after_hours: number; cards: Card[] }) => {
    const view = viewOf(col.cards);
    if (filtering || unfolded.includes(col.column)) return { shown: view, older: [] as Card[] };
    const { recent, older } = splitStale(view, col.hide_after_hours, nowMs);
    return { shown: recent, older };
  };
  // a link chip (card 928): the linked card is brought into view (its list unfolded when folded); a card the view does
  // not show (on hold, filtered, folded behind "Load older", archived, another board) opens its dialog instead
  const showLinked = (id: number, column: ColumnKey) => {
    const col = cols.find((x) => x.column === column);
    if (!col || !foldOf(col).shown.some((x) => x.id === id)) return openCard(id);
    if (collapsed.includes(column)) toggleCollapse(column);
    setReveal({ id, column });
  };
  const shownTotal = cols.reduce((n, c) => n + viewOf(c.cards).length, 0);
  const colorOf = new Map(data.labels.map((l) => [l.name, l.color]));
  const members = Array.from(
    new Set([
      me,
      ...(data.assignees ?? []),
      ...cols.flatMap((c) => c.cards.map((x) => x.assignee).filter((a): a is string => !!a)),
    ]),
  );
  const reviewCols = board.rules.review_columns;
  const maxRounds = data.config.review_loop?.max_rounds ?? null;

  // ── drag and drop ─────────────────────────────────────────────────────────────────────────────
  const onDragStart = (c: Card) => (e: DragEvent<HTMLLIElement>) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(c.id));
    setDrag({ id: c.id, from: c.column });
  };
  const onDragOverList = (col: ColumnKey) => (e: DragEvent<HTMLOListElement>) => {
    if (!drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const index = slotIndex(e.currentTarget, e.clientY);
    if (!over || over.col !== col || over.index !== index) setOver({ col, index });
  };
  const onDrop = (col: ColumnKey) => (e: DragEvent<HTMLOListElement>) => {
    e.preventDefault();
    if (!drag || !over) return;
    const d = drag;
    const column = cols.find((c) => c.column === col)!;
    const position = dropPosition(
      column.cards.map((c) => c.id),
      foldOf(column).shown.map((c) => c.id),
      d.id,
      over.index,
    );
    setDrag(null);
    setOver(null);
    const cur = column.cards.find((c) => c.id === d.id);
    if (cur && cur.position === position) return;
    void move(d.id, col, position);
  };
  // a collapsed list shows no cards to drop between: the whole strip is the target, the card lands at its bottom
  const onDragOverCollapsed = (col: ColumnKey) => (e: DragEvent<HTMLElement>) => {
    if (!drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (!over || over.col !== col) setOver({ col, index: 0 });
  };
  const onDropCollapsed = (col: ColumnKey) => (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    if (!drag) return;
    const d = drag;
    setDrag(null);
    setOver(null);
    if (d.from !== col) void move(d.id, col);
  };
  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };

  const dueOpts: { value: DueFilter; label: string }[] = [
    { value: "", label: t("filter.due.any") },
    { value: "overdue", label: t("filter.due.overdue") },
    { value: "soon", label: t("filter.due.soon") },
    { value: "none", label: t("filter.due.none") },
    { value: "done", label: t("filter.due.done") },
  ];

  return (
    <KanbanHostProvider value={host}>
      <div ref={root} className={`ak-root kb-board${className ? ` ${className}` : ""}`} style={theme}>
        <div className="kb-head">
          {summary === "folded" ? (
            <FoldedSummary
              cols={cols.map((c) => ({ key: c.column, label: c.label, count: c.cards.length }))}
              rules={board.rules}
              total={total}
              waiting={waiting}
              waitingTitle={waitingTitle}
              held={data.held}
              approved={data.approved}
              workerless={data.workerless ?? 0}
              showEmpty={showEmpty}
              onShowEmpty={setShowEmpty}
            />
          ) : (
            <div className="kb-sum">
              {cols.map((c) => (
                <span
                  key={c.column}
                  className={`kb-pill ${colClass(c.column, board.rules)}${c.cards.length === 0 ? " zero" : ""}`}
                  title={c.label}
                >
                  <i />
                  {c.label} <b>{c.cards.length}</b>
                </span>
              ))}
              <span className="kb-pill">{tx("head.total", { count: <b>{total}</b> })}</span>
              <span className={`kb-waiting${waiting === 0 ? " zero" : ""}`} title={waitingTitle}>
                {tx("head.waiting", { count: <b>{waiting}</b> })}
              </span>
              <HeldPills held={data.held} approved={data.approved} workerless={data.workerless ?? 0} />
            </div>
          )}
          {/* one grid (kanban.css .kb-head): the summary rows over the filter row, the tools (live · Archived ·
              Workflow · ?) at that row's end; under 760 px one column. DOM order = reading order at every width
              (summary → filter → tools), so Tab follows what the eye reads */}
          <div className="kb-filter" role="search">
            <input
              ref={filterRef}
              type="search"
              className="kb-q"
              placeholder={t("filter.placeholder")}
              aria-label={t("filter.aria")}
              value={filter.text}
              onChange={(e) => setFilter({ ...filter, text: e.target.value })}
              onKeyDown={(e) => e.key === "Escape" && (e.currentTarget.blur(), setFilter({ ...filter, text: "" }))}
            />
            <Select
              ariaLabel={t("filter.member")}
              options={[
                { value: "", label: t("filter.member.any") },
                { value: me, label: t("filter.member.me") },
                { value: "-", label: t("filter.member.none") },
                ...members.filter((m) => m !== me).map((m) => ({ value: m, label: m })),
              ]}
              value={filter.member}
              onChange={(v) => setFilter({ ...filter, member: v })}
            />
            <Select
              ariaLabel={t("filter.due")}
              options={dueOpts}
              value={filter.due}
              onChange={(v) => setFilter({ ...filter, due: v as DueFilter })}
            />
            <Select
              ariaLabel={t("filter.order")}
              options={[
                { value: "updated", label: t("filter.order.updated") },
                { value: "position", label: t("filter.order.position") },
                { value: "due", label: t("filter.order.due") },
              ]}
              value={order}
              onChange={(v) => setOrder(v as Order)}
            />
            {data.labels.length > 0 && (
              <div className="kb-flabels" role="group" aria-label={t("filter.labels")}>
                {data.labels.map((l) => (
                  <button
                    type="button"
                    key={l.id}
                    className={`kb-lchip lc-${l.color}`}
                    aria-pressed={filter.labels.includes(l.name)}
                    onClick={() =>
                      setFilter({
                        ...filter,
                        labels: filter.labels.includes(l.name)
                          ? filter.labels.filter((x) => x !== l.name)
                          : [...filter.labels, l.name],
                      })
                    }
                  >
                    {l.name}
                  </button>
                ))}
              </div>
            )}
            {filtering && (
              <span className="kb-fcount">
                <b>{shownTotal}</b>/{total}
                <button type="button" className="linklike" onClick={() => setFilter(EMPTY_FILTER)}>
                  {t("filter.clear")}
                </button>
              </span>
            )}
          </div>
          <div className="kb-tools">
            <span
              className={`kb-live${live.error ? " bad" : ""}`}
              title={live.error ? t("head.liveFailing", { error: live.error }) : t("head.liveTitle")}
            >
              <i /> {live.error ? t("head.liveError") : t("head.live")}
            </span>
            {agentsLive.error && (
              <span
                className="kb-live bad kb-agents-err"
                role="status"
                title={t("head.agentsFailing", { error: agentsLive.error })}
              >
                <i /> {t("head.agentsError", { error: agentsLive.error.slice(0, 80) })}
              </span>
            )}
            {presence.error && (
              <span className="kb-live bad" title={t("head.presenceFailing", { error: presence.error })}>
                <i /> {t("head.presenceError")}
              </span>
            )}
            {storedMode.bad !== null && (
              <span className="kb-live bad kb-foldmode-bad" role="status">
                <i /> {t("colmode.badStored", { value: storedMode.bad === "" ? '""' : storedMode.bad.slice(0, 40) })}
              </span>
            )}
            <FoldSwitch
              mode={foldMode}
              onMode={setFoldMode}
              quiet={columns.filter((c) => board.types.find((x) => x.key === c.type)?.quiet).map((c) => c.label)}
            />
            <button
              type="button"
              className="btn small"
              aria-pressed={showArchived}
              onClick={() => onView({ archived: !showArchived })}
            >
              {data.archived ? t("head.archivedN", { n: data.archived.length }) : t("head.archived")}
            </button>
            {api.hold && (
              <button
                type="button"
                className="btn small kb-hold-btn"
                aria-pressed={showOnHold}
                onClick={() => onView({ onHold: !showOnHold, card: null, panel: null })}
                title={showOnHold ? t("head.holdBack") : t("head.holdTitle")}
              >
                <KbIcon name="pause" />
                {t("head.onHold", { n: data.on_hold_count ?? 0 })}
              </button>
            )}
            <button
              type="button"
              className="btn small kb-wf-btn"
              onClick={() => setWorkflowOpen(true)}
              title={t("head.workflowTitle", { columns: board.columns.length, transitions: board.transitions.length })}
            >
              <WorkflowMini shape={board} />
              {t("head.workflow")}
            </button>
            <button
              type="button"
              className="btn small kb-help"
              aria-label={t("help.title")}
              title={t("help.button")}
              onClick={() => setHelp(true)}
            >
              ?
            </button>
          </div>
        </div>

        {err && (
          <div className="flash bad" role="alert">
            <i className="dot bad" />
            <span>{err}</span>
          </div>
        )}
        {data.lead && !data.lead.session && (
          <div className={`flash ${data.lead.error ? "bad" : "warn"}`} data-no-lead="">
            <i className={`dot ${data.lead.error ? "bad" : "warn"}`} />
            <span>
              {data.lead.error
                ? t("lead.unknown", { lead: data.lead.label, error: data.lead.error })
                : t("lead.none", { button: buttonText(data.lead) })}
              {data.lead.ended && ` · ${leadEnded(data.lead.ended)}`}
            </span>
          </div>
        )}
        {data.launcher_error && (
          <div className="flash bad">
            <i className="dot bad" />
            <span>{t("head.launcherDown", { error: data.launcher_error })}</span>
          </div>
        )}
        {bm && bm.errors.length > 0 && (
          <div className="flash bad">
            <i className="dot bad" />
            <span>
              {t("head.backlogErrors", { errors: bm.errors.slice(0, 5).join(" · ") })}
              {bm.errors.length > 5 && ` · +${bm.errors.length - 5}`}
            </span>
          </div>
        )}

        {data.epic && (
          <nav className="kb-subboard-head" aria-label={t("subs.crumbs")}>
            <ol className="kb-crumbs">
              {(data.parents ?? []).map((p) => (
                <li key={p.slug}>
                  {subBoardHref && p.epic_id !== null ? (
                    <a href={subBoardHref(p.slug)}>{p.title ?? p.slug}</a>
                  ) : (
                    <span>{p.title ?? p.slug}</span>
                  )}
                </li>
              ))}
            </ol>
            <h2>{t("subs.boardOf", { id: data.epic.id, title: data.epic.title })}</h2>
            <span className="mono muted" title={t("subs.branchTitle")}>
              {data.epic.branch}
            </span>
          </nav>
        )}
        {showOnHold && (
          <div className="flash warn kb-hold-view" role="status">
            <i className="dot warn" />
            <span>{t("head.holdView", { n: data.on_hold_count ?? 0 })}</span>
          </div>
        )}
        {showArchived && data.archived && (
          <section className="card kb-archived">
            <h2>{t("head.archivedN", { n: data.archived.length })}</h2>
            {data.archived.length === 0 && <p className="muted">{t("archived.none")}</p>}
            {data.archived.map((c) => (
              <div className="kb-arow" key={c.id}>
                <button type="button" className="linklike" onClick={() => openCard(c.id)}>
                  {c.title}
                </button>
                <span className="tag">{colLabel(c.column)}</span>
                <span className="muted">{isoAgo(c.archived)}</span>
                <button
                  type="button"
                  className="btn small kb-push"
                  disabled={busy === c.id}
                  onClick={() => void act(c.id, () => api.archive(c.id, false))}
                >
                  {t("archived.restore")}
                </button>
              </div>
            ))}
          </section>
        )}

        <div className="kb-scroll" style={edge ? ({ "--kb-edge-zone": `${edge.zone}px` } as CSSProperties) : undefined}>
          {/* before the lists in the DOM: Tab reaches the step buttons before every card (the cards' own focus
              scroll would carry the lists to the far end first, where the right one is off) */}
          <button
            type="button"
            className={`kb-step kb-step-l${room.left && !drag ? " on" : ""}`}
            aria-label={t("scroll.leftAria")}
            title={t("scroll.left")}
            tabIndex={room.left && !drag ? 0 : -1}
            ref={stepL}
            onClick={() => step("left")}
          >
            <KbIcon name="chevLeft" />
          </button>
          <button
            type="button"
            className={`kb-step kb-step-r${room.right && !drag ? " on" : ""}`}
            aria-label={t("scroll.rightAria")}
            title={t("scroll.right")}
            tabIndex={room.right && !drag ? 0 : -1}
            ref={stepR}
            onClick={() => step("right")}
          >
            <KbIcon name="chevRight" />
          </button>
          <div className={`kb${drag || settling ? " kb-snap-off" : ""}`} ref={kbRef}>
            {cols.map((col) => {
              const { shown: view, older } = foldOf(col);
              const groups = order === "updated" ? dayGroups(view, nowMs) : [{ key: "", label: "", cards: view }];
              const ghostAt = drag && over && over.col === col.column ? over.index : -1;
              const overdue = col.cards.filter((c) => dueState(c.due, c.due_done, nowMs) === "overdue").length;
              const soon = col.cards.filter((c) => dueState(c.due, c.due_done, nowMs) === "soon").length;
              const isCollapsed = collapsed.includes(col.column);
              if (isCollapsed)
                return (
                  <section
                    key={col.column}
                    className={`kb-col collapsed ${colClass(col.column, board.rules)}${over && over.col === col.column ? " over" : ""}${foldAnim[col.column] === "fold" ? " kb-fold" : ""}`}
                    data-col={col.column}
                    aria-label={t("list.collapsed", { column: col.label })}
                    onDragOver={onDragOverCollapsed(col.column)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                        setOver((o) => (o && o.col === col.column ? null : o));
                    }}
                    onDrop={onDropCollapsed(col.column)}
                  >
                    <button
                      type="button"
                      className="kb-expand"
                      onClick={() => toggleCollapse(col.column)}
                      title={t("list.expand", { column: col.label })}
                    >
                      <i />
                      <span>{col.label}</span>
                      <b>{col.cards.length}</b>
                    </button>
                    {view.length > 0 && (
                      <ol className="kb-mini-list" aria-label={col.label}>
                        {view.map((c) => (
                          <MiniCard
                            key={c.id}
                            card={c}
                            working={workingPhase(c, col.type, working)}
                            status={ownerStatus(c, col.type, working)}
                            agents={data.agents}
                            onOpen={() => {
                              toggleCollapse(col.column);
                              setReveal({ id: c.id, column: col.column });
                            }}
                          />
                        ))}
                      </ol>
                    )}
                  </section>
                );
              return (
                <section
                  key={col.column}
                  className={`kb-col ${colClass(col.column, board.rules)}${foldAnim[col.column] === "unfold" ? " kb-unfold" : ""}`}
                  data-col={col.column}
                  aria-labelledby={`kb-h-${col.column}`}
                >
                  <header>
                    <h2 id={`kb-h-${col.column}`}>
                      <i />
                      {col.label}
                    </h2>
                    <span className="n">
                      {filtering || older.length ? `${view.length}/${col.cards.length}` : col.cards.length}
                    </span>
                    <button
                      type="button"
                      className="kb-menu-btn"
                      aria-label={t("list.menu", { column: col.label })}
                      aria-expanded={menuCol === col.column}
                      onClick={() => setMenuCol(menuCol === col.column ? null : col.column)}
                    >
                      <KbIcon name="dots" />
                    </button>
                    {menuCol === col.column && (
                      <ListMenu
                        onClose={() => setMenuCol(null)}
                        stats={[
                          [col.cards.length, t("menu.cards")],
                          [overdue, t("menu.overdue")],
                          [soon, t("menu.soon")],
                          [col.cards.filter((c) => !c.assignee).length, t("menu.unassigned")],
                        ]}
                        onAdd={
                          col.column === board.rules.split_column
                            ? null // a card enters the split column only by a split
                            : () => {
                                setMenuCol(null);
                                setAddCol(col.column);
                              }
                        }
                        onCollapse={
                          foldMode
                            ? () => {
                                setMenuCol(null);
                                toggleCollapse(col.column);
                              }
                            : null
                        }
                      />
                    )}
                  </header>
                  <ol
                    className={`kb-list${over && over.col === col.column ? " over" : ""}`}
                    aria-label={col.label}
                    onDragOver={onDragOverList(col.column)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                        setOver((o) => (o && o.col === col.column ? null : o));
                    }}
                    onDrop={onDrop(col.column)}
                  >
                    {groups.map((g) => (
                      <Fragment key={`g:${g.key}`}>
                        {g.label && (
                          <li className="kb-day" aria-hidden="true">
                            <span>{g.label}</span>
                            <b>{g.cards.length}</b>
                          </li>
                        )}
                        {g.cards.map((c) => {
                          const i = view.indexOf(c);
                          return (
                            <CardItem
                              reviewCols={reviewCols}
                              maxRounds={maxRounds}
                              live={data.live_sessions ?? null}
                              working={workingPhase(c, col.type, working)}
                              status={ownerStatus(c, col.type, working)}
                              subagents={ownerSubagents(c, col.type, working)}
                              listened={data.listened_columns}
                              links={data.session_links}
                              agents={data.agents}
                              present={presence.error ? undefined : presence.value?.cards[String(c.id)]}
                              subHref={c.sub_board && subBoardHref ? subBoardHref(c.sub_board.slug) : null}
                              key={c.id}
                              card={c}
                              colorOf={colorOf}
                              names={names}
                              nowMs={nowMs}
                              ghostBefore={ghostAt === i}
                              dragging={drag?.id === c.id}
                              busy={busy === c.id}
                              onOpen={() => openCard(c.id)}
                              onLink={(r) => showLinked(r.id, r.column)}
                              onLight={(on) => light(on ? c : null)}
                              onToggleNames={() => {
                                setNames(!names);
                                writeStore("kb-label-names", !names);
                              }}
                              onHover={(on) =>
                                (hoverId.current = on ? c.id : hoverId.current === c.id ? null : hoverId.current)
                              }
                              onDragStart={onDragStart(c)}
                              onDragEnd={endDrag}
                            />
                          );
                        })}
                      </Fragment>
                    ))}
                    {ghostAt >= view.length && ghostAt >= 0 && <li className="kb-ghost" aria-hidden="true" />}
                    {older.length > 0 && (
                      <li className="kb-older">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setUnfolded((u) => [...u, col.column])}
                          title={t("list.olderTitle", { hours: col.hide_after_hours })}
                        >
                          {t("list.older", { n: older.length })}
                        </button>
                      </li>
                    )}
                    {(bmByCol.get(col.column) ?? []).map((bt) => (
                      <li key={`bm:${bt.id}`} className="kb-card ro" title={t("backlog.taskTitle", { file: bt.file })}>
                        <span className="kb-title">{bt.title}</span>
                        <div className="kb-badges">
                          <span className="tag bmd">{bt.id}</span>
                          {bt.draft && <span className="tag">{t("backlog.draft")}</span>}
                          {bt.priority && <span className={`kb-prio p-${bt.priority}`}>{bt.priority}</span>}
                          {(bt.labels ?? []).map((l) => (
                            <span className="tag" key={l}>
                              {l}
                            </span>
                          ))}
                          <span>{bt.status}</span>
                          <span className="spacer" />
                          {(Array.isArray(bt.assignee) ? bt.assignee : bt.assignee ? [bt.assignee] : [])
                            .slice(0, 2)
                            .map((a) => (
                              <Avatar
                                key={a}
                                name={a}
                                email={a}
                                type={faceType(a, data.agents, data.config.face_roles)}
                              />
                            ))}
                        </div>
                      </li>
                    ))}
                  </ol>
                  {!showOnHold && col.column !== board.rules.split_column && (
                    <QuickAdd
                      api={api}
                      slug={slug}
                      column={col.column}
                      colLabel={col.label}
                      open={addCol === col.column}
                      setOpen={(o) => setAddCol(o ? col.column : null)}
                      onAdded={() => void act(null, async () => {})}
                      onError={setErr}
                      dictation={dictation ?? null}
                      onOpen={(id) => openCard(id)}
                    />
                  )}
                </section>
              );
            })}
          </div>
          <i className={`kb-edge kb-edge-l ${edge?.left ?? "off"}`} aria-hidden="true" />
          <i className={`kb-edge kb-edge-r ${edge?.right ?? "off"}`} aria-hidden="true" />
        </div>

        {bm && (bmByCol.get(null) ?? []).length > 0 && (
          <section className="card">
            <h2>{t("backlog.noColumn", { n: bmByCol.get(null)!.length })}</h2>
            {bmByCol.get(null)!.map((bt) => (
              <div className="kb-arow" key={bt.id}>
                <span className="tag bmd">{bt.id}</span> {bt.title} <span className="muted">{bt.status}</span>
              </div>
            ))}
          </section>
        )}

        {help && <ShortcutsOverlay dictation={dictation?.shortcut ?? null} onClose={() => setHelp(false)} />}

        {workflowOpen && (
          <BoardEditor slug={slug} onClose={() => setWorkflowOpen(false)} onSaved={() => void reload()} />
        )}

        {openId && (
          <CardDialog
            id={openId}
            slug={slug}
            board={data}
            panel={panel}
            setPanel={(p) => onView({ panel: p })}
            projectHref={projectHref ?? null}
            dictationShortcut={dictation?.shortcut ?? null}
            onOpenCard={(n) => openCard(n)}
            onClose={() => {
              focusId.current = openId;
              onView({ card: null, panel: null });
            }}
            onChanged={() => {
              void reload();
              onChanged?.();
            }}
          />
        )}
      </div>
    </KanbanHostProvider>
  );
}

type CardItemProps = {
  card: Card;
  reviewCols: ColumnKey[]; // the review columns: a card there shows its review round
  maxRounds: number | null; // config.review_loop.max_rounds (null = no limit)
  live: string[] | null; // live agent session names; null = launcher down (no "gone" claims)
  working: WorkingPhase | null; // what its owner session does now (the blue glow); null = no evidence / not working
  status: OwnerStatus | null; // the tag beside the assignee's face (lib/agentLive.ts ownerStatus); null = none
  subagents: SubagentLive[]; // its owner session's running subagents (lib/agentLive.ts ownerSubagents): the stack
  listened: string[]; // columns where an assignee without an owner session is flagged "no listener"
  links: Record<string, SessionLinks> | undefined;
  agents: Record<string, string> | undefined; // agent name → agent type key (the faces' colours)
  present: PresentAgent[] | undefined; // the agents at work on this card now; undefined = none read
  subHref: string | null; // where the rollup chip of a split card goes (the host's subBoardHref); null = a plain chip
  colorOf: Map<string, string>;
  names: boolean;
  nowMs: number;
  ghostBefore: boolean;
  dragging: boolean;
  busy: boolean;
  onOpen: () => void;
  onLink: (r: CardRelation) => void; // a link chip: bring that card into view (or open it)
  onLight: (on: boolean) => void; // hover / focus: the linked cards on the board are ringed (card 928)
  onToggleNames: () => void;
  onHover: (on: boolean) => void;
  onDragStart: (e: DragEvent<HTMLLIElement>) => void;
  onDragEnd: () => void;
};

const NOBODY: PresentAgent[] = [];

// One segment per column that holds sub-cards, as wide as its count, in the column's own colour
function SubBar({ sub }: { sub: SubBoardRollup }) {
  return (
    <div className="kb-subbar" aria-hidden="true">
      {sub.columns.map((p) => (
        <span
          key={p.key}
          className={`kb-subseg kb-c-${p.key}`}
          style={{ flexGrow: p.count }}
          title={t("subs.seg", { column: p.label, count: p.count })}
        />
      ))}
    </div>
  );
}

function CardItem({
  card: c,
  reviewCols,
  maxRounds,
  live,
  working,
  status,
  subagents,
  listened,
  links,
  agents,
  present,
  subHref,
  colorOf,
  names,
  nowMs,
  ghostBefore,
  dragging,
  busy,
  onOpen,
  onLink,
  onLight,
  onToggleNames,
  onHover,
  onDragStart,
  onDragEnd,
}: CardItemProps) {
  const ds = dueState(c.due, c.due_done, nowMs);
  const full = c.checklist_total > 0 && c.checklist_done === c.checklist_total;
  const queue = approvedQueueText(c.approved_queue);
  // the agents at work on the card now (the host's boardPresence): the assignee's own face wears its mood, the others
  // stand beside it and leave when they are gone
  const here = present ?? NOBODY;
  const typeOf = useFaceType(agents);
  const assigneeHere = here.find((p) => p.agent === c.assignee);
  const others = assigneeHere ? here.filter((p) => p !== assigneeHere) : here;
  return (
    <>
      {ghostBefore && <li className="kb-ghost" aria-hidden="true" />}
      <li
        className={cardFaceClass(c, { dragging, busy, working: working !== null })}
        draggable
        tabIndex={0}
        data-id={c.id}
        data-col={c.column}
        aria-label={
          c.waiting
            ? t("card.ariaNeedsYou", { title: c.title, id: c.id })
            : working
              ? t("card.ariaWorking", { title: c.title, id: c.id, what: workingWords(working) })
              : t("card.aria", { title: c.title, id: c.id })
        }
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onMouseEnter={() => {
          onHover(true);
          onLight(true);
        }}
        onMouseLeave={() => {
          onHover(false);
          onLight(false);
        }}
        onFocus={() => onLight(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) onLight(false);
        }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a, .kb-strips, .kb-rel")) return;
          onOpen();
        }}
      >
        {c.cover && <div className={`kb-cardcover lc-${c.cover}`} aria-hidden="true" />}
        {c.media && (
          <img
            className={c.media.content_type === "image/svg+xml" ? "kb-cardmedia kb-svg" : "kb-cardmedia"}
            src={c.media.url}
            alt={c.media.filename}
            loading="lazy"
            draggable={false}
          />
        )}
        {c.labels.length > 0 && (
          <button
            type="button"
            tabIndex={-1}
            className={`kb-strips${names ? " names" : ""}`}
            title={names ? t("card.hideLabelNames") : c.labels.join(", ")}
            onClick={onToggleNames}
          >
            {c.labels.map((l) => (
              <span key={l} className={`kb-strip lc-${colorOf.get(l) ?? "missing"}`}>
                {names ? l : ""}
              </span>
            ))}
          </button>
        )}
        <span className="kb-title">{c.title}</span>
        <TileRelations card={c} onLink={onLink} onOpen={onOpen} />
        <div className="kb-badges">
          {c.waiting && (
            <span className="kb-needsyou" title={t("card.needsYouTitle")}>
              {t("live.needsYou")}
            </span>
          )}
          {c.acknowledged && !c.waiting && (
            <span
              className="kb-acked"
              title={t("card.acknowledgedTitle", { by: c.acknowledged.by, at: isoAt(c.acknowledged.at) })}
            >
              {t("card.acknowledged")}
            </span>
          )}
          {c.needs_operator && (
            <span
              className="kb-asked"
              title={t("card.askedTitle", { by: c.asked_by ?? "?", question: (c.question ?? "").slice(0, 300) })}
            >
              ?{" "}
              {c.dialog
                ? t("card.dialogOn", { session: c.dialog.session })
                : c.question_options?.length
                  ? t("card.choices", { n: c.question_options.length })
                  : t("card.question")}
            </span>
          )}
          {c.blocked && (
            <span
              className="kb-extblocked"
              title={
                c.blocked.url
                  ? t("card.blockedTitleUrl", {
                      by: c.blocked.by ?? "?",
                      reason: c.blocked.reason ?? "",
                      url: c.blocked.url,
                    })
                  : t("card.blockedTitle", { by: c.blocked.by ?? "?", reason: c.blocked.reason ?? "" })
              }
            >
              {reasonIsChips(c)
                ? t("card.blockedShort")
                : t("card.blocked", { reason: (c.blocked.reason ?? "").slice(0, 60) })}
            </span>
          )}
          {c.gate_hold && (
            <span className="kb-held" title={t("card.ciTitle", { why: c.gate_hold })}>
              ⏳ {c.gate_hold.slice(0, 60)}
            </span>
          )}
          {c.approve_when_green && (
            <span className="kb-held kb-stored" title={t("card.storedTitle", { by: c.approve_when_green.by })}>
              ✓ {t("card.stored")}
            </span>
          )}
          {c.progress_stale && (
            <span className="kb-stale" title={t("card.staleTitle", { why: c.progress_stale })}>
              ⌛ {c.progress_stale.slice(0, 60)}
            </span>
          )}
          {c.waiting_for_worker &&
            (c.waiting_for_worker.stale ? (
              <span className="kb-stale" title={t("card.workerStaleTitle", { why: c.waiting_for_worker.stale })}>
                ⌛ {c.waiting_for_worker.stale.slice(0, 60)}
              </span>
            ) : (
              <span
                className="kb-held kb-workerless"
                title={
                  c.waiting_for_worker.since
                    ? t("card.workerlessSince", { since: c.waiting_for_worker.since })
                    : t("card.workerless")
                }
              >
                {t("card.waitingForWorker")}
              </span>
            ))}
          {c.review_round != null && reviewCols.includes(c.column) && (
            <span
              className="kb-round"
              title={
                maxRounds
                  ? t("card.roundOfTitle", { round: c.review_round, max: maxRounds })
                  : t("card.roundTitle", { round: c.review_round })
              }
            >
              {maxRounds
                ? t("card.roundOf", { round: c.review_round, max: maxRounds })
                : t("card.round", { round: c.review_round })}
            </span>
          )}
          {noListener(c, listened) && (
            <span className="kb-nolisten" title={t("card.noListenerTitle", { assignee: c.assignee ?? "" })}>
              {t("card.noListener")}
            </span>
          )}
          {c.approved && (
            <span
              className="kb-approved"
              title={t(c.carried_on ? "card.approvedCarriedTitle" : "card.approvedTitle", { by: c.approved_by ?? "?" })}
            >
              ✓ {c.carried_on ? carriedOnText(c, c.carried_on) : t("card.approved")}
            </span>
          )}
          {queue && (
            <span className="kb-queue" title={queue.title} aria-label={queue.title}>
              ⇅ {queue.text}
            </span>
          )}
          {c.owner_session && (
            <span
              className={`kb-owner${live && !live.includes(c.owner_session) ? " gone" : ""}`}
              title={
                live && !live.includes(c.owner_session)
                  ? t("card.ownerGoneTitle", { session: c.owner_session })
                  : t("card.ownerTitle", { session: c.owner_session })
              }
            >
              ⌁ {c.owner_session}
              {live && !live.includes(c.owner_session) ? ` · ${t("card.ownerGone")}` : ""}
              {links?.[c.owner_session]?.claude_url && (
                <a
                  className="kb-owner-claude"
                  href={links[c.owner_session]!.claude_url!}
                  target="_blank"
                  rel="noopener"
                  title={t("agentLinks.openClaude", { session: c.owner_session })}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {t("agentLinks.claude")}
                </a>
              )}
              {links?.[c.owner_session]?.model && (
                <span className="kb-owner-model" title={t("agentLinks.model", { session: c.owner_session })}>
                  {links[c.owner_session]!.model}
                </span>
              )}
            </span>
          )}
          {c.owner_session && links?.[c.owner_session]?.model && (
            <span className="kb-owner-model" title={t("agentLinks.model", { session: c.owner_session })}>
              {links[c.owner_session]!.model}
            </span>
          )}
          {c.due && (
            <span
              className={`kb-due d-${ds}`}
              title={t(c.due_done ? "card.dueDone" : "card.due", { at: isoAt(c.due) })}
            >
              <KbIcon name="clock" />
              {dueLabel(c.due, nowMs)}
            </span>
          )}
          {c.has_description && (
            <span title={t("card.hasDescription")}>
              <KbIcon name="desc" />
            </span>
          )}
          {c.comments > 0 && (
            <span title={t("card.comments", { n: c.comments })}>
              <KbIcon name="comment" />
              {c.comments}
            </span>
          )}
          {c.attachments > 0 && (
            <span className="kb-att-badge" title={t("card.attachments", { n: c.attachments })}>
              <KbIcon name="clip" />
              {c.attachments}
            </span>
          )}
          {c.checklist_total > 0 && (
            <span className={full ? "kb-cl full" : "kb-cl"} title={t("card.checklist")}>
              <KbIcon name="check" />
              {c.checklist_done}/{c.checklist_total}
            </span>
          )}
          {c.sub_board && <SubChip sub={c.sub_board} href={subHref} />}
          {c.priority && <span className={`kb-prio p-${c.priority}`}>{c.priority}</span>}
          <span className="mono kb-id" title={t("card.updated", { at: isoAt(c.updated) })}>
            #{c.id}
          </span>
          <span className="spacer" />
          <span className="kb-who">
            <HereNow present={others} agents={agents} label={t("faces.atWork", { card: c.id })} />
            {status && (
              <span className={`kb-owner-status t-${status.tone}`} title={status.title}>
                {status.text}
              </span>
            )}
            {c.assignee && (
              <Avatar
                name={c.assignee}
                email={c.assignee}
                type={assigneeHere?.type ?? typeOf(c.assignee)}
                mood={assigneeHere ? moodOf(assigneeHere.live) : null}
              />
            )}
          </span>
        </div>
        {c.sub_board && <SubBar sub={c.sub_board} />}
        {/* one tag per subagent its owner session runs, under the owner's tag */}
        <SubagentTags agents={subagents} types={agents} />
      </li>
    </>
  );
}

// a card on a folded list's strip (card 709): its status colour, number, assignee's face and the owner's status in a
// few words; a click opens its list and brings the card into view. The title says everything the strip has no room for.
const FOLD_ANIM_MS = 240; // = kanban.css kb-unfold / kb-fold

function MiniCard({
  card: c,
  working,
  status,
  agents,
  onOpen,
}: {
  card: Card;
  working: WorkingPhase | null;
  status: OwnerStatus | null;
  agents: Record<string, string> | undefined;
  onOpen: () => void;
}) {
  const typeOf = useFaceType(agents);
  const what = c.waiting ? t("live.needsYou") : (status?.text ?? null);
  return (
    <li
      className={cardFaceClass(c, { dragging: false, busy: false, working: working !== null }).replace(
        "kb-card",
        "kb-mini",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        title={[`#${c.id} ${c.title}`, status?.title].filter(Boolean).join(" — ")}
        aria-label={
          c.waiting
            ? t("card.ariaNeedsYou", { title: c.title, id: c.id })
            : working
              ? t("card.ariaWorking", { title: c.title, id: c.id, what: workingWords(working) })
              : t("card.aria", { title: c.title, id: c.id })
        }
      >
        <span className="mono kb-mini-id">#{c.id}</span>
        {c.assignee && <Avatar name={c.assignee} email={c.assignee} type={typeOf(c.assignee)} />}
        {what && <span className={`kb-mini-s t-${c.waiting ? "blocked" : (status?.tone ?? "idle")}`}>{what}</span>}
      </button>
    </li>
  );
}

// the column modes (card 709): three icon buttons, one pressed; each names its mode (label) and explains it on hover
// (title) and to a screen reader or keyboard user (aria-describedby: a title shows on neither focus nor touch)
const FOLD_ICONS: Record<FoldMode, IconName> = { open: "colsOpen", click: "colsClick", accordion: "colsAccordion" };
function FoldSwitch({
  mode,
  onMode,
  quiet,
}: {
  mode: FoldMode | null;
  onMode: (m: FoldMode) => void;
  quiet: string[];
}) {
  const words: Record<FoldMode, [string, string]> = {
    open: [t("colmode.open"), t("colmode.openTitle")],
    click: [
      t("colmode.click"),
      quiet.length ? t("colmode.clickTitle", { columns: quiet.join(", ") }) : t("colmode.clickTitleNone"),
    ],
    accordion: [t("colmode.accordion"), t("colmode.accordionTitle")],
  };
  return (
    <span className="kb-foldmode" role="group" aria-label={t("colmode.label")}>
      {FOLD_MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          aria-label={words[m][0]}
          aria-describedby={`kb-foldmode-${m}`}
          title={`${words[m][0]} — ${words[m][1]}`}
          onClick={() => onMode(m)}
        >
          <KbIcon name={FOLD_ICONS[m]} />
          <span id={`kb-foldmode-${m}`} className="kb-sr-only">
            {words[m][1]}
          </span>
        </button>
      ))}
    </span>
  );
}

function ListMenu({
  stats,
  onAdd,
  onCollapse,
  onClose,
}: {
  stats: [number, string][];
  onAdd: (() => void) | null; // null = the column takes no new card (the split column)
  onCollapse: (() => void) | null; // null = off: no column mode is chosen (a stored value that is no mode)
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest(".kb-menu-btn")) onClose();
    };
    document.addEventListener("pointerdown", away);
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div className="kb-menu" ref={ref} role="menu" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <dl className="kb-menu-stats">
        {stats.map(([n, l]) => (
          <div key={l} className={n === 0 ? "zero" : ""}>
            <dt>{l}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>
      {onAdd && (
        <button type="button" role="menuitem" onClick={onAdd}>
          {tx("menu.add", { key: <kbd>n</kbd> })}
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={onCollapse ?? undefined}
        disabled={!onCollapse}
        title={onCollapse ? undefined : t("colmode.pickFirst")}
      >
        {t("menu.collapse")}
      </button>
    </div>
  );
}

function ShortcutsOverlay({ onClose, dictation }: { onClose: () => void; dictation: KeyCombo | null }) {
  const [sendKey] = useSendKey();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    d.addEventListener("cancel", onCancel);
    return () => {
      d.removeEventListener("cancel", onCancel);
      if (d.open) d.close();
    };
  }, [onClose]);
  return (
    <dialog
      ref={ref}
      className="kb-dialog kb-help"
      aria-label={t("help.title")}
      onClick={(e) => e.target === ref.current && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "?") onClose();
      }}
    >
      <header className="kb-dhead">
        <h3>{t("help.title")}</h3>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={onClose} aria-label={t("help.close")}>
          ✕
        </button>
      </header>
      <dl className="kb-keys-list">
        {shortcuts().map(([k, d]) => (
          <div key={k}>
            <dt>
              {k.split(" · ").map((x) => (
                <kbd key={x}>{x}</kbd>
              ))}
            </dt>
            <dd>{d}</dd>
          </div>
        ))}
      </dl>
      <p className="muted kb-help-foot">
        {tx("help.editors", {
          format: (
            <>
              <kbd>Ctrl</kbd>+<kbd>B</kbd> <kbd>I</kbd> <kbd>E</kbd> <kbd>K</kbd>
            </>
          ),
          save:
            sendKey === "enter" ? ( // the viewer's send key (lib/sendKey.ts)
              <kbd>Enter</kbd>
            ) : (
              <>
                <kbd>{modKeyLabel(isMac(navigator.platform))}</kbd>+<kbd>Enter</kbd>
              </>
            ),
          cancel: <kbd>Esc</kbd>,
        })}
        {dictation ? (
          <>
            {" · "}
            {tx("help.dictate", { key: <kbd>{comboLabel(dictation, isMac(navigator.platform))}</kbd> })}
          </>
        ) : null}
      </p>
    </dialog>
  );
}

type QuickAddProps = {
  api: KanbanApi;
  slug: string;
  column: ColumnKey;
  colLabel: string;
  open: boolean;
  setOpen: (o: boolean) => void;
  onAdded: () => void;
  onError: (m: string) => void;
  dictation: DictationApi | null; // the host's speech to text: a mic beside Add (null = none)
  onOpen: (id: number) => void; // open a card's dialog (a dictated card opens once it is created)
};

// The quick-add at the bottom of a list. With the host's dictation (card 662) a mic sits beside Add: the words land in the
// box while you speak, and once the recording stops the card is created at once — its title cut as typed text is, its
// description the whole spoken text (lib/card.ts dictatedCard) — and its dialog opens. A failed transcription keeps the
// words heard so far in the box and creates nothing.
function QuickAdd({ api, slug, column, colLabel, open, setOpen, onAdded, onError, dictation, onOpen }: QuickAddProps) {
  const [sendKey] = useSendKey();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async (card: { title: string; description: string }): Promise<CardData | null> => {
    if (!card.title) return null;
    setBusy(true);
    try {
      const made = await api.createCard(slug, { title: card.title, description: card.description, column });
      setTitle("");
      voice.clearError();
      onAdded();
      return made;
    } catch (err) {
      onError(errMsg(err));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const voice = useDictation({
    dictation,
    text: title,
    setText: setTitle,
    onDone: async (text, current) => {
      const made = await add(dictatedCard(text));
      if (made && current()) {
        setOpen(false);
        onOpen(made.card.id);
      }
    },
  });
  const mic = voice.phase;
  const micErr = voice.error;
  // the box closed another way (another list's "+ Add a card", the n key, a list menu's Add): the mic stops with it
  const abortRef = useRef(voice.abort);
  useLayoutEffect(() => {
    abortRef.current = voice.abort;
  });
  useEffect(() => {
    if (!open) abortRef.current();
  }, [open]);
  // never rejects: a failed create goes to onError (the board's error flash)
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (mic !== "idle") return; // the text is not final while dictating
    await add(splitCard(title));
  };
  const toggleMic = () => (busy ? Promise.resolve() : voice.toggle());
  const cancel = () => {
    voice.abort();
    voice.clearError();
    setOpen(false);
  };
  const dictating = mic !== "idle";
  if (!open)
    return (
      <div className="kb-add">
        <button type="button" className="kb-add-btn" onClick={() => setOpen(true)}>
          {t("add.open")}
        </button>
      </div>
    );
  return (
    <form className="kb-add" onSubmit={(e) => void submit(e)}>
      <textarea
        autoFocus
        rows={3}
        required
        readOnly={dictating}
        className="kb-add-text"
        placeholder={t("add.placeholder")}
        aria-label={t("add.aria", { column: colLabel })}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          voice.clearError();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancel();
          if (isSendKey(e.nativeEvent, sendKey)) {
            e.preventDefault();
            void submit(e);
          }
        }}
      />
      {(() => {
        const c = splitCard(title);
        return c.description && !dictating ? (
          <p className="kb-add-split" aria-live="polite">
            <b>{c.title}</b> <span>{t("add.split", { n: c.description.length })}</span>
          </p>
        ) : null;
      })()}
      {micErr && (
        <p className="kb-add-err" role="alert">
          {micErr}
        </p>
      )}
      <div className="kb-add-row">
        <button className="btn primary small" disabled={busy || dictating}>
          {t("add.submit")}
        </button>
        <button type="button" className="btn small" onClick={cancel}>
          {t("add.cancel")}
        </button>
        {dictation && (
          <span className="kb-add-mic">
            <MicButton
              phase={mic}
              mic={voice.capture}
              warn={voice.warn}
              keyHint={null}
              onToggle={() => void toggleMic()}
            />
          </span>
        )}
        <SendKeyToggle />
      </div>
    </form>
  );
}

// "N waiting for CI" (gate cards whose Approve would not pass now), "N approved · agent on it" (gate cards the operator
// approved that their agent carries on), "N waiting for a worker" (the lead hands them out): none waits for you.
// Blocked-external cards get no pill (nothing in them is the operator's to do); each carries its badge on its face
function HeldPills({ held, approved, workerless }: { held: number; approved: number; workerless: number }) {
  return (
    <>
      {workerless > 0 && (
        <span className="kb-held kb-workerless" title={t("held.workerlessTitle")}>
          {tx("held.workerless", { count: <b>{workerless}</b> })}
        </span>
      )}
      {approved > 0 && (
        <span className="kb-held kb-carried" title={t("held.approvedTitle")}>
          {tx("held.approved", { count: <b>{approved}</b> })}
        </span>
      )}
      {held > 0 && (
        <span className="kb-held" title={t("held.ciTitle")}>
          {tx("held.ci", { count: <b>{held}</b> })}
        </span>
      )}
    </>
  );
}

// summary="folded": what waits first, then the non-empty columns (a "<Group>: " prefix shared by several columns = one
// pill naming its members), the empty ones behind "+N empty" (a toggle: unfolded, they show in board order), the total
function FoldedSummary({
  cols,
  rules,
  total,
  waiting,
  waitingTitle,
  held,
  approved,
  workerless,
  showEmpty,
  onShowEmpty,
}: {
  cols: SumColumn[];
  rules: { split_column: string | null };
  total: number;
  waiting: number;
  waitingTitle: string;
  held: number;
  approved: number;
  workerless: number;
  showEmpty: boolean;
  onShowEmpty: (v: boolean) => void;
}) {
  const { items, empty } = foldSummary(cols);
  return (
    <div className="kb-sum folded">
      <span className={`kb-waiting${waiting === 0 ? " zero" : ""}`} title={waitingTitle}>
        {tx("head.waiting", { count: <b>{waiting}</b> })}
      </span>
      <HeldPills held={held} approved={approved} workerless={workerless} />
      {showEmpty
        ? cols.map((c) => (
            <span
              key={c.key}
              className={`kb-pill ${colClass(c.key, rules)}${c.count === 0 ? " zero" : ""}`}
              title={c.label}
            >
              <i />
              {c.label} <b>{c.count}</b>
            </span>
          ))
        : items.map((it) =>
            it.kind === "column" ? (
              <span key={it.key} className={`kb-pill ${colClass(it.key, rules)}`} title={it.label}>
                <i />
                {it.label} <b>{it.count}</b>
              </span>
            ) : (
              <span
                key={`g-${it.prefix}-${it.members.map((m) => m.key).join("-")}`}
                className="kb-pill kb-grp"
                title={it.members.map((m) => `${it.prefix}: ${m.label} ${m.count}`).join(" · ")}
              >
                {it.prefix} <b>{it.count}</b>
                <small>{it.members.map((m) => `${m.label} ${m.count}`).join(" · ")}</small>
              </span>
            ),
          )}
      {empty.length > 0 && (
        <button
          type="button"
          className="kb-pill kb-fold"
          aria-expanded={showEmpty}
          title={
            showEmpty ? t("fold.hideTitle") : t("fold.showTitle", { columns: empty.map((c) => c.label).join(", ") })
          }
          onClick={() => onShowEmpty(!showEmpty)}
        >
          {showEmpty ? t("fold.hide") : t("fold.show", { n: empty.length })}
        </button>
      )}
      <span className="kb-pill">{tx("head.total", { count: <b>{total}</b> })}</span>
    </div>
  );
}
