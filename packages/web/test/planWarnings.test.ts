import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAN_WARNINGS, type ChatGptConnectorsView, type ModelCenterView, type ModelSource, type ModelSourceKind } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ChatGptConnectors } from "../src/ChatGptConnectors";
import { ConnectModel } from "../src/ConnectModel";
import { WakesUp } from "../src/JobsView";
import { AddPlanAsk, ModelCenterSection, PasteBox } from "../src/ModelCenter";
import { startWarning } from "../src/quickStartLogic";
import { store } from "../src/store";

// The agent's seal reads the live store in a way that only a browser renders; a plain stand-in takes its place here.
vi.mock("../src/ui", async (original) => ({ ...(await original<typeof import("../src/ui")>()), Seal: () => null }));

const group = { id: "demo", name: "Demo" } as GroupView;
const agent = { id: "agt-1", name: "Coder", state: "stopped", group: { id: group.id }, harness: { id: "codex" } } as unknown as AgentView;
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
  const signIn = written(PLAN_WARNINGS.chatgptSignIn.text);

  it("is asked about before the Model center adds one, and the second one says more", () => {
    const ask = (second: boolean) => renderToStaticMarkup(createElement(AddPlanAsk, { second, onContinue: () => undefined, onCancel: () => undefined }));
    expect(ask(false)).toContain(signIn);
    expect(ask(false)).toContain("Continue");
    expect(ask(false)).toContain("Cancel");
    expect(ask(false)).not.toContain(written(PLAN_WARNINGS.secondPlan.chatgpt.text));
    expect(ask(true)).toContain(written(PLAN_WARNINGS.secondPlan.chatgpt.text));
  });

  it("is warned about above the button in a new agent's chat", () => {
    show(center(["chatgpt"], []));
    const html = renderToStaticMarkup(createElement(ConnectModel, { agent, onBusy: () => undefined, onClose: () => undefined }));
    expect(html).toContain(signIn);
    expect(html.indexOf(signIn)).toBeLessThan(html.indexOf("Sign in with ChatGPT"));
  });

  it("is warned about above the button of the ChatGPT Connectors tab", () => {
    const none: ChatGptConnectorsView = { account: null, items: [], checkedAt: null, checking: false, problem: null, justAdded: [], otherKey: false, limitedUntil: null };
    vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), modelCenters: {}, chatgptConnectors: { [agent.id]: none } });
    const html = renderToStaticMarkup(createElement(ChatGptConnectors, { agent }));
    expect(html).toContain(signIn);
    expect(html.indexOf(signIn)).toBeLessThan(html.indexOf("Sign in with ChatGPT"));
  });

  it("is warned about on the start page, and Claude's own sign-in is not", () => {
    expect(startWarning({ plan: "chatgpt" })).toBe(PLAN_WARNINGS.chatgptSignIn);
    expect(startWarning({ plan: "claude" })).toBeNull();
    expect(startWarning({ plan: "google" })).toBeNull();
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
