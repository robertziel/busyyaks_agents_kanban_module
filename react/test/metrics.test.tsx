// card 744: an agent comment's run metrics — one chip (model · tokens spent) that a click grows into one box,
// floating over the comment, with the detail rows; a value nobody read is "—", never 0.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MetricsChip, MetricsSummary } from "../src/components/MetricsChip";
import { byModel, count, cost, duration, metricRows, spent } from "../src/lib/metrics";
import type { CommentMetrics } from "../src/types";

const m: CommentMetrics = {
  model: "m-large",
  input_tokens: 1200,
  output_tokens: 345,
  cache_read_tokens: 2_450_000,
  cache_write_tokens: null,
  duration_ms: 125_000,
  tool_calls: 7,
  cost_usd: null,
};

describe("metrics (card 744)", () => {
  it("formats counts, durations and cost; unknown is —, never 0", () => {
    expect([count(950), count(1200), count(12_345), count(2_450_000), count(null)]).toEqual([
      "950",
      "1.2k",
      "12k",
      "2.5M",
      "—",
    ]);
    expect([duration(4100), duration(125_000), duration(3_720_000), duration(null)]).toEqual([
      "4s",
      "2m 5s",
      "1h 2m",
      "—",
    ]);
    expect([cost(0.25), cost(null)]).toEqual(["$0.25", "—"]);
    expect(count(0)).toBe("0"); // a real zero stays a zero
  });

  it("the tokens spent are input + output, unknown when either is", () => {
    expect(spent(m)).toBe(1545);
    expect(spent({ ...m, output_tokens: null })).toBeNull();
  });

  it("the detail rows name every value, — for the unread ones", () => {
    expect(metricRows(m).map((r) => `${r.key}=${r.value}`)).toEqual([
      "model=m-large",
      "input=1.2k",
      "output=345",
      "cacheRead=2.5M",
      "cacheWrite=—",
      "duration=2m 5s",
      "tools=7",
      "cost=—",
    ]);
  });

  it("the chip shows model · tokens; a click expands the same chip with the details, a second click folds it", () => {
    const { container } = render(<MetricsChip m={m} />);
    const chip = screen.getByRole("button");
    const box = container.querySelector(".kb-metrics")!;
    expect(chip.textContent).toBe("m-large · 1.5k tokens");
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(chip.getAttribute("aria-controls")).toBeNull(); // no id to point at while folded
    expect(container.querySelector(".kb-metrics-rows")).toBeNull();
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    // one element: the rows are in the chip's own box (.kb-metrics), the chip its top line
    const rows = box.querySelector(".kb-metrics-panel > .kb-metrics-rows")!;
    expect(rows.querySelectorAll("dt")).toHaveLength(8);
    expect(document.getElementById(chip.getAttribute("aria-controls")!)).toBe(rows);
    expect(box.classList.contains("open")).toBe(true);
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(box.querySelector(".kb-metrics-rows")).toBeNull();
    expect(box.classList.contains("open")).toBe(false);
  });

  it("the expanded chip's × folds it and gives the focus back to the chip", () => {
    const { container } = render(<MetricsChip m={m} />);
    const chip = screen.getByRole("button");
    expect(container.querySelector(".kb-metrics-x")).toBeNull(); // folded: no ×
    fireEvent.click(chip);
    const x = screen.getByRole("button", { name: "Close" });
    fireEvent.click(x);
    expect(container.querySelector(".kb-metrics-rows")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("Escape folds it wherever focus is, and nothing else sees that Escape", () => {
    const { container } = render(<MetricsChip m={m} />);
    const chip = screen.getByRole("button");
    fireEvent.click(chip);
    const bubbled = vi.fn(); // stopped in the capture phase: no handler below (the board's own keys) sees this Esc
    document.addEventListener("keydown", bubbled);
    // its default (the card dialog's cancel) prevented: the card stays open
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
    expect(bubbled).not.toHaveBeenCalled();
    expect(container.querySelector(".kb-metrics-rows")).toBeNull();
    expect(document.activeElement).toBe(chip); // a keyboard user keeps their place
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true); // folded: Esc is the dialog's again
    expect(bubbled).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", bubbled);
  });

  it("a click elsewhere or a resize folds it (it floats over the comment: nothing below moved), a click inside does not", () => {
    const { container } = render(<MetricsChip m={m} />);
    fireEvent.click(screen.getByRole("button"));
    fireEvent.pointerDown(container.querySelector(".kb-metrics-rows")!);
    expect(container.querySelector(".kb-metrics-rows")).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(container.querySelector(".kb-metrics-rows")).toBeNull();
    // a resize (a phone turned) moves the edge its place was measured against: it folds
    fireEvent.click(screen.getAllByRole("button")[0]!);
    fireEvent(window, new Event("resize"));
    expect(container.querySelector(".kb-metrics-rows")).toBeNull();
  });

  it("the box grows from the chip; past the viewport's right edge it moves left, never past the chip", () => {
    const rect = (left: number, width: number) =>
      ({ left, top: 0, width, height: 18, right: left + width, bottom: 18, x: left, y: 0 }) as DOMRect;
    const shifted = (chipLeft: number, chipWidth: number, boxWidth: number) => {
      const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        if (this.classList.contains("kb-metrics-panel")) return rect(chipLeft, boxWidth);
        if (this.classList.contains("kb-metrics-x")) return rect(0, 25);
        return this.classList.contains("kb-metrics-chip") ? rect(chipLeft, chipWidth) : rect(0, 0);
      });
      const { container, unmount } = render(<MetricsChip m={m} />);
      fireEvent.click(screen.getAllByRole("button")[0]!);
      const left = container.querySelector<HTMLElement>(".kb-metrics-panel")!.style.left;
      cut = screen.getAllByRole("button")[0]!.style.maxWidth;
      unmount();
      spy.mockRestore();
      return left;
    };
    let cut = "";
    const w = window.innerWidth;
    expect(shifted(100, 120, 220)).toBe(""); // room enough: its left edge on the chip's
    expect(cut).toBe(""); // and the chip whole
    expect(shifted(w - 150, 120, 220)).toBe(`-${220 - 150 + 8}px`); // 8 px inside the right edge
    expect(shifted(w - 20, 120, 220)).toBe(`-${220 - 120}px`); // at most so far that the chip stays its top line
    // ...and that chip, 20 px from the edge, is cut short so the × (25 px) fits beside it before the 8 px margin
    expect(cut).toBe("32px"); // never below 32 px: its start always shows
    expect(shifted(w - 150, 120, 220)).toBe(`-${220 - 150 + 8}px`);
    expect(cut).toBe(`${150 - 8 - 25 - 4}px`); // 113 < 120: cut by 7 px, 4 px clear of the ×
  });

  it("an ancestor that clips its overflow (the dialog's scrolling body) is the edge, not the viewport", () => {
    const rect = (left: number, width: number) =>
      ({ left, top: 0, width, height: 18, right: left + width, bottom: 18, x: left, y: 0 }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("kb-metrics-panel")) return rect(200, 220);
      if (this.classList.contains("kb-metrics-chip")) return rect(200, 120);
      if (this.classList.contains("kb-metrics-x")) return rect(0, 25);
      return this.classList.contains("clip") ? rect(0, 380) : rect(0, 0);
    });
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("clip") ? 380 : 0;
    });
    const { container } = render(
      <div className="clip" style={{ overflowY: "auto" }}>
        <MetricsChip m={m} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button"));
    // the box's right 420 → 380 - 8: 48 px left (the viewport alone would not move it)
    expect(container.querySelector<HTMLElement>(".kb-metrics-panel")!.style.left).toBe("-48px");
    // the chip (200..320) leaves the × (25 px + 4) room before 372: not cut
    expect(screen.getAllByRole("button")[0]!.style.maxWidth).toBe("");
    spy.mockRestore();
    width.mockRestore();
  });

  it("a box wider than the area that shows it is narrowed to it, and never moves past its left edge", () => {
    const rect = (left: number, width: number) =>
      ({ left, top: 0, width, height: 18, right: left + width, bottom: 18, x: left, y: 0 }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("kb-metrics-panel")) return rect(30, 400);
      if (this.classList.contains("kb-metrics-chip")) return rect(30, 150);
      if (this.classList.contains("kb-metrics-x")) return rect(0, 25);
      return this.classList.contains("clip") ? rect(20, 360) : rect(0, 0);
    });
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains("clip") ? 360 : 0;
    });
    const { container } = render(
      <div className="clip" style={{ overflowY: "auto" }}>
        <MetricsChip m={m} />
      </div>,
    );
    fireEvent.click(screen.getByRole("button"));
    const box = container.querySelector<HTMLElement>(".kb-metrics-panel")!;
    // the area is 20..380, 8 px kept free each side: 344 px wide; the chip's left (30) is 2 px from 28
    expect(box.style.maxWidth).toBe("344px");
    expect(box.style.left).toBe("-2px");
    spy.mockRestore();
    width.mockRestore();
  });

  it("a chip with nothing read is one —", () => {
    render(<MetricsChip m={{ ...m, model: null, input_tokens: null }} />);
    expect(screen.getAllByRole("button")[0]!.textContent).toBe("—");
    render(<MetricsChip m={{ ...m, input_tokens: null }} />);
    expect(screen.getAllByRole("button")[1]!.textContent).toBe("m-large · — tokens");
  });

  it("the card's runs sum per model, most tokens first; a sum with an unread run is —, never partial", () => {
    const small = { ...m, model: "m-small", input_tokens: 100, output_tokens: 50, cache_read_tokens: 1000 };
    const { rows, total } = byModel([m, small, m, { ...small, cache_read_tokens: null }, { ...m, model: null }]);
    expect(rows.map((r) => [r.model, r.runs, r.input, r.output, r.cacheRead, r.tokens])).toEqual([
      ["m-large", 2, 2400, 690, 4_900_000, 3090],
      ["—", 1, 1200, 345, 2_450_000, 1545],
      ["m-small", 2, 200, 100, null, 300],
    ]);
    expect([total.runs, total.input, total.output, total.cacheRead, total.tokens]).toEqual([5, 3800, 1135, null, 4935]);
    expect(byModel([m, { ...m, output_tokens: null }]).total.tokens).toBeNull();
  });

  it("the summary chip (Σ tokens · agent comments) grows into a table per model with the total; none without metrics", () => {
    const { container } = render(<MetricsSummary list={[m, { ...m, model: "m-small", input_tokens: 5 }]} />);
    const chip = screen.getByRole("button");
    expect(chip.textContent).toBe("Σ 1.9k tokens · 2 agent comments");
    expect(chip.getAttribute("title")).toBe("Σ = input + output tokens; cache read not counted"); // what Σ is
    expect(chip.getAttribute("aria-label")).toContain("cache read not counted");
    fireEvent.click(chip);
    const table = container.querySelector(".kb-metrics-sum .kb-metrics-panel > .kb-metrics-scroll > table")!;
    expect(document.getElementById(chip.getAttribute("aria-controls")!)).toBe(table);
    const text = (sel: string) => [...table.querySelectorAll(sel)].map((r) => r.textContent);
    expect(text("tbody tr")).toEqual(["m-large11.2k3452.5M", "m-small153452.5M"]);
    expect(text("tfoot tr")).toEqual(["total21.2k6904.9M"]);
    fireEvent.keyDown(document.body, { key: "Escape" }); // the same chip: Esc folds it
    expect(container.querySelector("table")).toBeNull();
    const empty = render(<MetricsSummary list={[]} />);
    expect(empty.container.innerHTML).toBe("");
  });
});
