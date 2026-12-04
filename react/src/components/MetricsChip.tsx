// card 744: the chip beside an agent comment's author — the model and the tokens its run spent. A click / tap / Enter
// grows the SAME chip downward into one box with the rest (input, output, cache, duration, tool calls, cost): the chip
// stays its top line, the box floats over the comment (nothing below moves). It folds by a click on the chip again,
// its ×, Escape, a click anywhere else or a resize. Only a comment the host set metrics on shows one (an operator's
// never does); a value nobody could read is "—". MetricsSummary: the same chip above the activity, the runs of
// the card's agent comments summed per model (work that wrote no comment is in none of them).
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { t } from "../i18n/card";
import { byModel, count, metricRows, type ModelSum, spent, UNKNOWN } from "../lib/metrics";
import type { CommentMetrics } from "../types";

const EDGE = 8; // px kept free between the box and the right edge of what shows it
const GAP = 4; // px between a cut-short chip and the ×
const MIN_CHIP = 32; // px of a cut-short chip that always show (its start and the ellipsis)

const CLIPS = new Set(["auto", "scroll", "hidden", "clip"]);

// the left and right edges of the area that shows `el`: the viewport, cut by every ancestor that clips its overflow
function visibleSpan(el: HTMLElement | null): { left: number; right: number } {
  let left = 0;
  let right = window.innerWidth;
  for (let a = el?.parentElement; a; a = a.parentElement) {
    const o = getComputedStyle(a);
    if (CLIPS.has(o.overflowX) || CLIPS.has(o.overflowY)) {
      const r = a.getBoundingClientRect();
      left = Math.max(left, r.left + a.clientLeft);
      right = Math.min(right, r.left + a.clientLeft + a.clientWidth);
    }
  }
  return { left, right };
}

// the expanding chip itself: a chip (`line`) that a click grows downward into one box with `children`, floating over
// what is below it. Shared by a comment's run chip and the card's per-model summary.
export function ExpandChip({
  line,
  label,
  title,
  className,
  children,
}: {
  line: string;
  label: string;
  title?: string;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const [chipMax, setChipMax] = useState<number | null>(null);
  const [boxMax, setBoxMax] = useState<number | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const rowsId = useId();

  // a closed chip carries no measurement: dropped in the render that sees it close, so the next open measures it bare
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setShift(0);
      setBoxMax(null);
      setChipMax(null);
    }
  }
  const close = () => {
    setOpen(false);
    chip.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    // Esc folds the chip, not the card around it: its default (the dialog's cancel) is prevented, wherever focus is
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      chip.current?.focus(); // a keyboard user keeps their place
    };
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const shut = () => setOpen(false); // its place was measured at the open: a resize (a phone turned) moves the edge
    document.addEventListener("keydown", esc, true);
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("keydown", esc, true);
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", shut);
    };
  }, [open]);
  // the box grows right from the chip; past the right edge of what shows it (the viewport, or a scrolling / clipping
  // ancestor: the dialog's body) it moves left, never so far that the chip leaves its top line. A chip too near that
  // edge for the × beside it is cut short (an ellipsis; its model is in the rows) while the box is open.
  useLayoutEffect(() => {
    if (!open) return;
    const p = panel.current?.getBoundingClientRect();
    const c = chip.current?.getBoundingClientRect();
    const x = panel.current?.querySelector(".kb-metrics-x")?.getBoundingClientRect();
    if (!p || !c || !x) return;
    const span = visibleSpan(root.current);
    const edge = span.right - EDGE;
    const floor = span.left + EDGE;
    // a box wider than that area is narrowed to it (its rows scroll sideways); then it moves left as far as its right
    // edge needs, never past the area's left edge nor so far that the chip leaves its top line
    const width = Math.min(p.width, edge - floor);
    setBoxMax(width < p.width ? width : null);
    const over = p.left + width - edge;
    setShift(over > 0 ? Math.max(0, Math.min(over, width - c.width, p.left - floor)) : 0);
    const room = edge - x.width - GAP - c.left;
    setChipMax(c.width > room ? Math.max(room, MIN_CHIP) : null);
  }, [open]);
  return (
    <span ref={root} className={`kb-metrics${className ? ` ${className}` : ""}${open ? " open" : ""}`}>
      <button
        ref={chip}
        type="button"
        className="kb-metrics-chip"
        aria-expanded={open}
        aria-controls={open ? rowsId : undefined}
        aria-label={label}
        title={title}
        style={chipMax === null ? undefined : { maxWidth: chipMax }}
        onClick={() => setOpen(!open)}
      >
        <span className="kb-metrics-line">{line}</span>
      </button>
      {open && (
        <span
          ref={panel}
          className="kb-metrics-panel"
          style={{ ...(shift ? { left: -shift } : {}), ...(boxMax === null ? {} : { maxWidth: boxMax }) }}
        >
          <button type="button" className="kb-metrics-x" aria-label={t("dialog.close")} onClick={close}>
            ×
          </button>
          {children(rowsId)}
        </span>
      )}
    </span>
  );
}

export function MetricsChip({ m }: { m: CommentMetrics }) {
  const tokens = spent(m);
  // nothing read for the chip's line → one "—", never a unit with no number
  const line =
    m.model === null && tokens === null
      ? UNKNOWN
      : t("metrics.chip", { model: m.model ?? UNKNOWN, tokens: count(tokens) });
  return (
    <ExpandChip line={line} label={t("metrics.label", { line })}>
      {(id) => (
        <dl id={id} className="kb-metrics-rows">
          {metricRows(m).map((r) => (
            <div key={r.key} className="kb-metrics-row">
              <dt>{t(`metrics.${r.key}`)}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </ExpandChip>
  );
}

// the runs of the card's agent comments summed per model, above the activity: one chip (Σ tokens · agent comments) that grows into a
// table (model, runs, input, output, cache read) with the card's total. None when no comment has metrics.
export function MetricsSummary({ list }: { list: CommentMetrics[] }) {
  if (list.length === 0) return null;
  const { rows, total } = byModel(list);
  const line = t("metrics.sum.chip", {
    tokens: count(total.tokens),
    comments: t("metrics.sum.comments", { n: total.runs }),
  });
  const cells = (s: ModelSum) => [String(s.runs), count(s.input), count(s.output), count(s.cacheRead)];
  return (
    <ExpandChip
      line={line}
      label={`${t("metrics.sum.label", { line })} — ${t("metrics.sum.counts")}`}
      title={t("metrics.sum.counts")}
      className="kb-metrics-sum"
    >
      {(id) => (
        <div className="kb-metrics-scroll">
          <table id={id} className="kb-metrics-table">
            <thead>
              <tr>
                <th scope="col">{t("metrics.model")}</th>
                <th scope="col">{t("metrics.sum.runs")}</th>
                <th scope="col">{t("metrics.sum.input")}</th>
                <th scope="col">{t("metrics.sum.output")}</th>
                <th scope="col">{t("metrics.sum.cache")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.model}>
                  <th scope="row">{s.model}</th>
                  {cells(s).map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t("metrics.sum.total")}</th>
                {cells(total).map((v, i) => (
                  <td key={i}>{v}</td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </ExpandChip>
  );
}
