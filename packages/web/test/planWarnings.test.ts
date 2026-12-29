import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAN_WARNINGS, type ModelCenterView, type ModelSource, type ModelSourceKind } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ConnectModel } from "../src/ConnectModel";
import { WakesUp } from "../src/JobsView";
import { AddPlanAsk, ModelCenterSection, PasteBox } from "../src/ModelCenter";
import { store } from "../src/store";

// The agent's seal reads the live store in a way that only a browser renders; a plain stand-in takes its place here.
vi.mock("../src/ui", async (original) => ({ ...(await original<typeof import("../src/ui")>()), Seal: () => null }));

const group = { id: "demo", name: "Demo" } as GroupView;
const agent = { id: "agt-1", name: "Coder", state: "stopped", group: { id: group.id }, harness: { id: "codex" }, runtime: { type: "local" } } as unknown as AgentView;
/** Text as the markup writes it, where an apostrophe is a code. */
const written = (text: string) => renderToStaticMarkup(createElement("i", null, text)).slice(3, -4);
const source = (id: string, kind: ModelSourceKind, more: Partial<ModelSource> = {}): ModelSource => ({ id, kind, label: id, end: "HHHH", addedAt: 0, limitedUntil: null, lastProblem: null, ...more });

function center(kinds: ModelSourceKind[], sources: ModelSource[], change: Partial<ModelCenterView> = {}): ModelCenterView {
  return {
    sources,
    order: sources.map((each) => each.id),
    atLimit: "fallback",
    continueAfterLimit: false,
    agent: { id: agent.id, name: agent.name, program: "Program", kinds, sourceId: null, why: null, ...(kinds.includes("claude") && { claudeSignIn: true as const }) },
    signingIn: null,
    ...change,
  };
}
function show(view: ModelCenterView): void {
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { [agent.id]: view } });
}
const section = (view: ModelCenterView) => {
  show(view);
  return renderToStaticMarkup(createElement(ModelCenterSection, { group }));
};

afterEach(() => vi.restoreAllMocks());

describe("a pasted Claude token", () => {
  const box = (preset: ModelSourceKind | null) =>
    renderToStaticMarkup(
      createElement(PasteBox, { agentId: agent.id, view: center(["anthropic", "claude"], []), inputRef: { current: null }, preset, onPreset: () => undefined }),
    );

  it("is warned about above the box, which still takes it", () => {
    const html = box("claude");
    expect(html).toContain(written(PLAN_WARNINGS.claudeToken.text));
    expect(html.indexOf(written(PLAN_WARNINGS.claudeToken.text))).toBeLessThan(html.indexOf("<input"));
    expect(html).toContain("Sign in to Claude</button>");
  });

  it("names no sign-in for an agent whose program cannot sign in to Claude", () => {
    const view = center(["anthropic", "claude"], [source("token", "claude")]);
    delete view.agent.claudeSignIn;
    const html = section(view);
    expect(html).toContain(written(PLAN_WARNINGS.claudeTokenOnly.text));
    expect(html).not.toContain("Sign in to Claude");
  });

  it("is not mentioned for an API key", () => {
    expect(box("anthropic")).not.toContain(written(PLAN_WARNINGS.claudeToken.text));
    expect(box(null)).not.toContain(written(PLAN_WARNINGS.claudeToken.text));
  });

  it("is warned about while a saved one is in use, but a sign-in of Claude Code itself is not", () => {
    expect(section(center(["anthropic", "claude"], [source("token", "claude")]))).toContain(written(PLAN_WARNINGS.claudeToken.text));
    expect(section(center(["anthropic", "claude"], [source("own", "claude", { signIn: true, end: null })]))).not.toContain(written(PLAN_WARNINGS.claudeToken.text));
  });
});

describe("a move to a second subscription at a limit", () => {
  const two = [source("one", "chatgpt"), source("two", "chatgpt")];
  const words = written(PLAN_WARNINGS.secondPlan.chatgpt.text);

  it("is warned about above the order", () => {
    const html = section(center(["chatgpt"], two));
    expect(html).toContain(words);
    expect(html.indexOf(words)).toBeLessThan(html.indexOf('aria-label="Order of use"'));
  });

  it("is not warned about when the agent stops at a limit, or has one plan", () => {
    expect(section(center(["chatgpt"], two, { atLimit: "stop" }))).not.toContain(words);
    expect(section(center(["chatgpt"], two.slice(0, 1)))).not.toContain(words);
  });
});

describe("a ChatGPT plan", () => {
  it("is asked about before the Model center adds one more", () => {
    const html = renderToStaticMarkup(createElement(AddPlanAsk, { onContinue: () => undefined, onCancel: () => undefined }));
    for (const words of [written(PLAN_WARNINGS.secondPlan.chatgpt.text), "Continue", "Cancel"]) expect(html).toContain(words);
  });

  it("has no warning while it is the only one (owner, 25 December 2026)", () => {
    show(center(["chatgpt"], []));
    const chat = renderToStaticMarkup(createElement(ConnectModel, { agent, onBusy: () => undefined, onClose: () => undefined }));
    expect(chat).toContain("Sign in with ChatGPT");
    expect(chat).not.toContain('role="note"');
    expect(section(center(["chatgpt"], []))).not.toContain('role="note"');
    expect(section(center(["chatgpt"], [source("one", "chatgpt")]))).not.toContain('role="note"');
  });
});

describe("a job that wakes for the comments of other people", () => {
  const wakes = (pullRequestComment: { repository: string | null; perHour: number } | null) =>
    renderToStaticMarkup(
      createElement(WakesUp, {
        draft: { days: ["mon"], time: "09:00", everyMinutes: null, cardColumn: null, pullRequestComment, steps: [] } as never,
        onChange: () => undefined,
        problems: [],
        inWorkspace: true,
      }),
    );

  it("says that their comments use the person's own plan", () => {
    expect(wakes({ repository: null, perHour: 20 })).toContain(written(PLAN_WARNINGS.otherPeople.text));
    expect(wakes(null)).not.toContain(written(PLAN_WARNINGS.otherPeople.text));
  });
});
