import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GroupView } from "@catervas/daemon";
import { afterEach, expect, it, vi } from "vitest";
import { ModelCenterSection } from "../src/ModelCenter";
import { store } from "../src/store";

afterEach(() => { vi.restoreAllMocks(); });

it.each([true, false])("shows the workspace's continuation switch as %s beside its limit policy", (on) => {
  const group = { id: "g", name: "Team" } as GroupView;
  vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), modelCenters: {
    g: { sources: [], order: [], atLimit: "stop", continueAfterLimit: on, agents: [], signingIn: null },
  } });
  const html = renderToStaticMarkup(createElement(ModelCenterSection, { group }));
  expect(html).toContain('role="radiogroup" aria-label="At a limit"');
  expect(html).toContain(`role="switch" aria-checked="${on}" aria-label="Continue after a limit"`);
});
