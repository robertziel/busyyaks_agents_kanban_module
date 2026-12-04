// A card's agent links (AgentLinks): the host's session links for a live session. A host that has no terminal URL or
// attach command set sends null for it — that button is left out, never rendered with an empty target.
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgentLinks } from "../src";
import type { SessionLinks } from "../src/types";

const card = { owner_session: "s1", assignee: "worker-1" };
const links = (l: Partial<SessionLinks>): Record<string, SessionLinks> => ({
  s1: { claude_url: null, ssh_attach: "ssh box tmux attach -t s1", terminal_url: "https://term.example/#s=s1", ...l },
});

describe("AgentLinks", () => {
  it("shows the iTerm and Terminal buttons when the host set both", () => {
    const { container } = render(<AgentLinks who="s1" card={card} links={links({})} />);
    expect(container.querySelector(".itermcopy")).not.toBeNull();
    expect(container.querySelector('a.termlink[href="https://term.example/#s=s1"]')).not.toBeNull();
  });

  it("leaves out each button the host sent as null", () => {
    const { container } = render(
      <AgentLinks who="s1" card={card} links={links({ ssh_attach: null, terminal_url: null })} />,
    );
    expect(container.querySelector(".agent-links")).not.toBeNull();
    expect(container.querySelector(".itermcopy")).toBeNull();
    expect(container.querySelector("a.termlink:not(.claudelink)")).toBeNull();
  });
});
