// The LaunchBar over a fake LaunchApi: a pill per type with the type's launchers, the cap line, a greyed pill with
// the cap it hits, a launch through the port, and the server's refusal shown verbatim.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LaunchBar, type LaunchApi } from "../src";
import type { Concurrency, LaunchesData, LaunchResult } from "../src/types";

const conc = (running: number, types: Concurrency["types"] = {}): Concurrency => ({
  max_sessions: 3,
  running,
  free: 3 - running,
  sessions: [],
  types,
});
const data = (running = 1, runningHere = 0): LaunchesData => ({
  types: [
    {
      key: "lead",
      label: "Launch",
      launchers: [
        { key: "fullclaude", label: "fullclaude", kind: "claude_code" },
        { key: "localclaude", label: "localclaude", kind: "claude_code" },
      ],
      model: null,
      takes: ["working"],
      max: null,
      max_per_project: 1,
      prompt: true,
      running: runningHere,
      running_here: runningHere,
      under: null,
      launchable: true,
      launch_label: null,
    },
    {
      key: "plain",
      label: "Plain",
      launchers: [{ key: "fullclaude", label: "fullclaude", kind: "claude_code" }],
      model: null,
      takes: [],
      max: null,
      max_per_project: null,
      prompt: false,
      running: 0,
      running_here: 0,
      under: null,
      launchable: true,
      launch_label: null,
    },
  ],
  concurrency: conc(running),
  sessions_error: null,
});

function fakeApi(d: LaunchesData, refuse?: string): LaunchApi & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    launches: () => Promise.resolve(d),
    launch: (slug, body) => {
      calls.push([slug, body]);
      if (refuse) return Promise.reject(Object.assign(new Error(refuse), { status: 422 }));
      const r: LaunchResult = {
        session: "g_r_1",
        type: body.type,
        launcher: body.launcher,
        lead: null,
        agent: "claude-g_r_1",
        adopted: [],
        result: { remote_control: "on" },
        concurrency: conc(2),
        sessions_error: null,
      };
      return Promise.resolve(r);
    },
  };
}

const lead = () => document.querySelector<HTMLButtonElement>('[data-type="lead"] .ak-launch-main')!;

describe("LaunchBar", () => {
  it("the Launch bar never offers Worker, and the lead's button says its launch label", async () => {
    const d = data();
    d.types[0] = { ...d.types[0]!, label: "Team lead", launch_label: "Launch team lead" };
    d.types.push({
      key: "worker",
      label: "Worker",
      launchers: [{ key: "fullclaude", label: "fullclaude", kind: "claude_code" }],
      model: null,
      takes: [],
      max: null,
      max_per_project: null,
      prompt: true,
      running: 2,
      running_here: 2,
      under: "lead",
      follows: { type: "lead", session: "g_r_teamlead", launcher: "fullclaude" },
      launchable: false,
      launch_label: null,
    });
    render(<LaunchBar api={fakeApi(d)} slug="g/r" refreshEvery={0} />);
    expect(await screen.findByText("Launch team lead")).toBeInTheDocument();
    expect(document.querySelector('[data-type="worker"]')).toBeNull();
    expect(screen.queryByText("Worker")).toBeNull();
    expect(document.querySelector('[data-type="plain"]')).not.toBeNull();
  });

  it("renders a pill per type, the launcher menu for a type with several, and the cap line", async () => {
    render(<LaunchBar api={fakeApi(data())} slug="g/r" refreshEvery={0} />);
    expect(await screen.findByText("1 / 3 running")).toBeInTheDocument();
    expect(lead()).toBeEnabled();
    expect(screen.getByRole("button", { name: "Plain" })).toBeEnabled();
    expect(screen.getByLabelText("Launch launcher")).toBeInTheDocument();
    expect(screen.queryByLabelText("Plain launcher")).toBeNull();
  });

  // A host whose page already holds the launches (busyyaks: they come with its projects) still got one empty frame:
  // `launches` is a promise even when it resolves at once, so the bar drew nothing, then its pills — and the table
  // row it sits in changed size under the reader (a layout shift of up to 0.17 on a phone). `initial` is that data.
  it("draws `initial` in its first render, before the port answers; then what the port answers", async () => {
    let answer!: (d: LaunchesData) => void;
    const api: LaunchApi = {
      launches: () => new Promise<LaunchesData>((resolve) => (answer = resolve)),
      launch: () => Promise.reject(new Error("not launched in this test")),
    };
    render(<LaunchBar api={api} slug="g/r" refreshEvery={0} initial={data(1)} />);
    // no wait: the port has not answered
    expect(lead()).toBeEnabled();
    expect(screen.getByText("1 / 3 running")).toBeInTheDocument();
    expect(screen.getByLabelText("Launch launcher")).toBeInTheDocument();
    await act(async () => {
      answer(data(2));
      await Promise.resolve();
    });
    expect(screen.getByText("2 / 3 running")).toBeInTheDocument();
    expect(screen.queryByText("1 / 3 running")).toBeNull();
  });

  it("without `initial` it draws nothing until the port answers", async () => {
    let answer!: (d: LaunchesData) => void;
    const api: LaunchApi = {
      launches: () => new Promise<LaunchesData>((resolve) => (answer = resolve)),
      launch: () => Promise.reject(new Error("not launched in this test")),
    };
    const { container } = render(<LaunchBar api={api} slug="g/r" refreshEvery={0} />);
    expect(container).toBeEmptyDOMElement();
    await act(async () => {
      answer(data(1));
      await Promise.resolve();
    });
    expect(screen.getByText("1 / 3 running")).toBeInTheDocument();
  });

  it("a port that fails says so in place of `initial`: the host's copy is not presented as the engine's answer", async () => {
    const api: LaunchApi = {
      launches: () => Promise.reject(new Error("launcher unreachable")),
      launch: () => Promise.reject(new Error("not launched in this test")),
    };
    render(<LaunchBar api={api} slug="g/r" refreshEvery={0} initial={data(1)} />);
    expect(await screen.findByText(/launcher unreachable/)).toBeInTheDocument();
    expect(screen.queryByText("1 / 3 running")).toBeNull();
  });

  // the host's mark for each launcher's harness — in the menu half beside each option and the
  // current choice, on the main button of a type with one launcher; decorative (the names stay the accessible names)
  it("draws the host's harness mark for each launcher's kind", async () => {
    const d = data();
    d.types[0]!.launchers[1] = { key: "pi", label: "pi", kind: "pi" };
    const kinds: string[] = [];
    const icon = (kind: string) => {
      kinds.push(kind);
      return <i data-kind={kind} />;
    };
    render(<LaunchBar api={fakeApi(d)} slug="g/r" refreshEvery={0} launcherIcon={icon} />);
    await screen.findByText("1 / 3 running");
    expect(
      document.querySelector('[data-type="lead"] .ak-launch-menu .ak-launch-icon [data-kind="claude_code"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-type="plain"] .ak-launch-main .ak-launch-icon [data-kind="claude_code"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-type="lead"] .ak-launch-main .ak-launch-icon')).toBeNull();
    expect(new Set(kinds)).toEqual(new Set(["claude_code", "pi"]));
    expect(screen.getByRole("button", { name: "Plain" })).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Launch launcher"));
    const option = await screen.findByRole("option", { name: "pi" });
    expect(option.querySelector('.item-icon [data-kind="pi"]')).not.toBeNull();
  });

  it("without a host mark, the labels alone", async () => {
    render(<LaunchBar api={fakeApi(data())} slug="g/r" refreshEvery={0} />);
    await screen.findByText("1 / 3 running");
    expect(document.querySelector(".ak-launch-icon")).toBeNull();
  });

  // the compact bar inside a host's sessions section
  it("compact: small '＋ Type' buttons, same names for a screen reader, the launcher menu kept", async () => {
    render(<LaunchBar api={fakeApi(data())} slug="g/r" refreshEvery={0} compact />);
    await screen.findByText("1 / 3 running");
    expect(document.querySelector(".ak-launchbar")!.classList.contains("compact")).toBe(true);
    expect(lead().textContent).toBe("＋ Launch");
    expect(screen.getByRole("button", { name: "Plain" })).toBeEnabled();
    expect(screen.getByLabelText("Launch launcher")).toBeInTheDocument();
  });

  it("launches through the port with the type and its default launcher and reports the result", async () => {
    const api = fakeApi(data());
    const got: LaunchResult[] = [];
    render(<LaunchBar api={api} slug="g/r" refreshEvery={0} onLaunched={(r) => got.push(r)} />);
    await screen.findByText("1 / 3 running");
    fireEvent.click(lead());
    await waitFor(() => expect(got).toHaveLength(1));
    expect(api.calls).toEqual([["g/r", { type: "lead", launcher: "fullclaude" }]]);
    expect(got[0]!.session).toBe("g_r_1");
  });

  it("greys a type at its cap with the reason, and the host's cap greys every type", async () => {
    render(<LaunchBar api={fakeApi(data(1, 1))} slug="g/r" refreshEvery={0} />);
    await screen.findByText("1 / 3 running");
    expect(lead()).toBeDisabled();
    expect(lead()).toHaveAttribute("title", "1/1 lead already runs for this project");
    expect(screen.getByRole("button", { name: "Plain" })).toBeEnabled();
    render(<LaunchBar api={fakeApi(data(3))} slug="x" refreshEvery={0} />);
    await waitFor(() => expect(screen.getAllByText("3 / 3 running")).toHaveLength(1));
    const plains = screen.getAllByRole("button", { name: "Plain" });
    expect(plains[1]).toBeDisabled();
    expect(plains[1]).toHaveAttribute("title", "3/3 sessions running — the host's cap");
  });

  it("shows the server's refusal verbatim and says when the sessions are unknown", async () => {
    const api = fakeApi(
      data(),
      "2/2 team sessions are running — this type's cap (agent_types[team].max): a (team, p), b (team, q)",
    );
    render(<LaunchBar api={api} slug="g/r" refreshEvery={0} />);
    fireEvent.click(await screen.findByRole("button", { name: "Plain" }));
    expect(await screen.findByText(/422 · 2\/2 team sessions are running/)).toBeInTheDocument();
    const down = fakeApi({ ...data(), concurrency: null, sessions_error: "launcher not reachable" });
    render(<LaunchBar api={down} slug="g/r" refreshEvery={0} />);
    expect(await screen.findByText("sessions unknown: launcher not reachable")).toBeInTheDocument();
  });

  it("a type under a lead is greyed while no lead runs: launch the lead first", async () => {
    const d = data();
    d.types.push({
      key: "team",
      label: "Sub team",
      launchers: [{ key: "fullclaude", label: "fullclaude", kind: "claude_code" }],
      model: null,
      takes: [],
      max: null,
      max_per_project: null,
      prompt: true,
      running: 0,
      running_here: 0,
      under: "lead",
      follows: null,
      launchable: true,
      launch_label: null,
    });
    render(<LaunchBar api={fakeApi(d)} slug="g/r" refreshEvery={0} />);
    const btn = await screen.findByRole("button", { name: "Sub team" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "no lead runs for this board — launch the lead first");
  });

  it("a type under the board's lead launches with the lead's launcher, its menu locked with the lead", async () => {
    const d = data();
    d.types.push({
      key: "team",
      label: "Sub team",
      launchers: [
        { key: "fullclaude", label: "fullclaude", kind: "claude_code" },
        { key: "localclaude", label: "localclaude", kind: "claude_code" },
      ],
      model: null,
      takes: [],
      max: null,
      max_per_project: null,
      prompt: true,
      running: 0,
      running_here: 0,
      under: "lead",
      follows: { type: "lead", session: "g_r_teamlead", launcher: "localclaude" },
      launchable: true,
      launch_label: null,
    });
    const api = fakeApi(d);
    render(<LaunchBar api={api} slug="g/r" refreshEvery={0} />);
    await screen.findByText("1 / 3 running");
    expect(screen.getByLabelText("Sub team launcher")).toBeDisabled();
    expect(document.querySelector('[data-type="team"] .ak-launch-menu-wrap')).toHaveAttribute(
      "title",
      "runs under the lead session g_r_teamlead (localclaude)",
    );
    expect(screen.getByLabelText("Sub team launcher")).toHaveTextContent("localclaude");
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-type="team"] .ak-launch-main')!);
    await waitFor(() => expect(api.calls).toEqual([["g/r", { type: "team", launcher: "localclaude" }]]));
  });
});
