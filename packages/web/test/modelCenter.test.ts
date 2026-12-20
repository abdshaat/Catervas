import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCenterView } from "@catervas/core";
import type { GroupView } from "@catervas/daemon";
import { ModelCenterSection } from "../src/ModelCenter";
import { store } from "../src/store";

const group = { id: "demo", name: "Demo" } as GroupView;
const page = "https://auth.openai.com/codex/device";

function render(signingIn: ModelCenterView["signingIn"]) {
  const view: ModelCenterView = { sources: [], order: [], agents: [], atLimit: "fallback", continueAfterLimit: false, signingIn };
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), modelCenters: { [group.id]: view } });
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
    expect(html).toContain("Open the ChatGPT sign-in page");
    expect(html).toContain("The page comes back");
    expect(html).not.toContain("<code");
  });

  it("waits for the sign-in page before it shows a code", () => {
    const html = render({ page: null, code: "TEST-1234" });
    expect(html).toContain("Getting the sign-in page");
    expect(html).not.toContain("TEST-1234");
  });
});
