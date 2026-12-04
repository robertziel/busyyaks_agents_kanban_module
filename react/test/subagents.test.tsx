// The owner session's running subagents on a card face: one tag per subagent under the owner's,
// drawn like it — what it was sent to do and for how long — beside its face, coloured by its role.
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SubagentTags } from "../src/components/Subagents";
import { KanbanHostProvider, type KanbanHostValue } from "../src/host";
import type { SubagentLive } from "../src/types";

const host = { me: "op@example.com", config: { face_roles: { qa: ["qa-*"], reviewer: ["reviewer-*"] } } };
const qa: SubagentLive = { name: "qa-1", description: "QA agent for card 1", elapsed_s: 290, tokens: "↓ 77.4k" };
const rev: SubagentLive = { name: "reviewer-1", description: null, elapsed_s: null, tokens: null };
const show = (agents: SubagentLive[]) =>
  render(
    <KanbanHostProvider value={host as unknown as KanbanHostValue}>
      <SubagentTags agents={agents} />
    </KanbanHostProvider>,
  );

describe("the subagent tags on a card face", () => {
  it("one tag per subagent: what it does and for how long, its face coloured by its role, eyes at work", () => {
    const { container } = show([qa, rev]);
    const tags = [...container.querySelectorAll("li.kb-subtag")];
    expect(
      tags.map((t) => [
        t.querySelector(".kb-subtag-what")?.textContent,
        t.querySelector(".kb-subtag-time")?.textContent ?? null,
      ]),
    ).toEqual([
      ["QA agent for card 1", "4m"],
      ["reviewer-1", null], // no description read: its name; no time read: none drawn
    ]);
    expect(
      tags.map((t) => [
        t.querySelector(".ak-face")?.getAttribute("data-type"),
        t.querySelector(".ak-face")?.getAttribute("data-mood"),
      ]),
    ).toEqual([
      ["qa", "working"],
      ["reviewer", "working"],
    ]);
    // the tag's title says it whole
    expect(tags[0]).toHaveAttribute("title", "qa-1 · QA agent for card 1 · 4m 50s · ↓ 77.4k tokens");
    expect(container.querySelector("ul.kb-subtags")).toHaveAttribute("aria-label", "2 subagents");
  });

  it("at most 4 tags, the rest as +N", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...rev, name: `critic-${i}` }));
    const { container } = show(six);
    expect(container.querySelectorAll("li.kb-subtag:not(.kb-subtag-more)")).toHaveLength(4);
    expect(container.querySelector(".kb-subtag-more")).toHaveTextContent("+2");
    // the hidden ones are named in its title
    expect(container.querySelector(".kb-subtag-more")).toHaveAttribute("title", "critic-4\ncritic-5");
  });

  it("draws nothing without subagents", () => {
    const { container } = show([]);
    expect(container.querySelector(".kb-subtags")).toBeNull();
  });
});
