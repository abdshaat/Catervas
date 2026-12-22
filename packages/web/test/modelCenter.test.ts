import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCenterView } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ModelCenterSection } from "../src/ModelCenter";
import { store } from "../src/store";

// The agent's seal reads the live store in a way that only a browser renders; a plain stand-in takes its place here.
vi.mock("../src/ui", async (original) => ({ ...(await original<typeof import("../src/ui")>()), Seal: () => null }));

const group = { id: "demo", name: "Demo" } as GroupView;
const agent = { id: "codex-1", name: "Coder", state: "stopped", group: { id: group.id }, harness: { id: "codex" } } as unknown as AgentView;
const page = "https://auth.openai.com/codex/device";

/** The Model center of one Codex agent, on its own tab (owner, 20 December 2026). */
function render(signingIn: ModelCenterView["signingIn"]) {
  const view: ModelCenterView = {
    sources: [],
    order: [],
    atLimit: "fallback",
    continueAfterLimit: false,
    agent: { id: agent.id, name: agent.name, program: "Codex", kinds: ["chatgpt"], sourceId: null, why: "No key yet. Add one here." },
    signingIn,
  };
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), agents: [agent], modelCenters: { [agent.id]: view } });
  return renderToStaticMarkup(createElement(ModelCenterSection, { group }));
}

describe("Model center ChatGPT sign-in", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the Codex device code beside the OpenAI link until sign-in ends", () => {
    const html = render({ page, code: "TEST-1234" });
    expect(html).toContain(`href="${page}"`);
    expect(html).toContain("TEST-1234");
    expect(html).toContain("only on the OpenAI page");
    expect(html).not.toContain("The page comes back");
    const done = render(null);
    expect(done).not.toContain("TEST-1234");
    expect(done).not.toContain("Open the ChatGPT sign-in page");
  });

  it("keeps the Cato browser flow without a device code", () => {
    const html = render({ page: "https://auth.openai.com/authorize" });
    expect(html).toContain('href="https://auth.openai.com/authorize"');
    expect(html).toContain("ChatGPT asks in your browser if your agent can use your plan");
    expect(html).not.toContain("<code");
  });

  it("waits for the sign-in page before it shows a code", () => {
    const html = render({ page: null, code: "TEST-1234" });
    expect(html).toContain("Getting the sign-in page");
    expect(html).not.toContain("TEST-1234");
  });
});
