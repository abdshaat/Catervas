import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ModelCenterView, ModelSourceKind } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { afterEach, expect, it, vi } from "vitest";
import { ModelCenterSection } from "../src/ModelCenter";
import { store } from "../src/store";

// The agent's seal reads the live store in a way that only a browser renders; a plain stand-in takes its place here.
vi.mock("../src/ui", async (original) => ({ ...(await original<typeof import("../src/ui")>()), Seal: () => null }));

afterEach(() => { vi.restoreAllMocks(); });

// Each agent has a Model center of its own (owner, 20 December 2026), on its own tab of the workspace's Settings.
const agent = { id: "a", name: "Builder", state: "stopped", group: { id: "g" }, harness: { id: "fake" } } as unknown as AgentView;
const view = (on: boolean, kinds: ModelSourceKind[] = ["anthropic", "claude"]): ModelCenterView => ({
  sources: [],
  order: [],
  atLimit: "stop",
  continueAfterLimit: on,
  agent: { id: "a", name: "Builder", program: "Claude Code", kinds, otherKinds: ["chatgpt"], sourceId: null, why: "No key yet. Add one here." },
  signingIn: null,
});

it.each([true, false])("shows the agent's continuation switch as %s beside its limit policy", (on) => {
  const group = { id: "g", name: "Team" } as GroupView;
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { a: view(on) } });
  const html = renderToStaticMarkup(createElement(ModelCenterSection, { group }));
  expect(html).toContain('role="radiogroup" aria-label="At a limit"');
  expect(html).toContain('aria-label="Continue open requests"');
  expect(html).toContain('aria-label="Continue after reset"');
  expect(html).toContain(`role="switch" aria-checked="${on}" aria-label="Continue after a limit"`);
});

it("shows a tab for the agent, names what its program can use, and the kinds it cannot use", () => {
  const group = { id: "g", name: "Team" } as GroupView;
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { a: view(true) } });
  const html = renderToStaticMarkup(createElement(ModelCenterSection, { group }));
  expect(html).toContain('role="tab"');
  expect(html).toContain('aria-selected="true"');
  expect(html).toContain("Builder runs on Claude Code, which can use an Anthropic key and a Claude subscription.");
  expect(html).toContain("Claude Code cannot use:");
  expect(html).toContain("ChatGPT plan");
  // Kinds that no agent program here can use are not named at all.
  expect(html).not.toContain("OpenRouter");
  // Only the kinds it can use have a place to add one.
  expect(html).toContain('aria-label="Add a key for Anthropic"');
  expect(html).not.toContain('aria-label="Add a key for OpenAI"');
});

it("says so when the agent's program cannot use the Model center at all", () => {
  const group = { id: "g", name: "Team" } as GroupView;
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { a: { ...view(true, []), agent: { ...view(true, []).agent, program: "Codex" } } } });
  const html = renderToStaticMarkup(createElement(ModelCenterSection, { group }));
  expect(html).toContain("Builder runs on Codex, which cannot use the Model center yet.");
  expect(html).not.toContain('aria-label="At a limit"');
});

it("says why an agent whose program left Catervas has no place for a key", () => {
  const group = { id: "g", name: "Team" } as GroupView;
  const why = "Catervas no longer runs Cato.";
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { a: { ...view(true, []), agent: { ...view(true, []).agent, program: "Cato", retired: true, why } } } });
  const html = renderToStaticMarkup(createElement(ModelCenterSection, { group }));
  expect(html).toContain(why);
  expect(html).not.toContain("a setup of its own");
});
