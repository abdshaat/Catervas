import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AgentView, JobDetail } from "@catervas/daemon";
import { modelChoices, offered } from "../src/JobExtras";
import { draftOf, sameDraft, type DraftSource } from "../src/jobEdit";

const source: DraftSource = {
  name: "Research",
  schedule: { days: [1], time: "09:00" },
  agent: { id: "ag_1" },
  effort: "low",
  steps: [{ key: "look", kind: "task", title: "Look", instructions: "Look." }],
};

describe("a job's own model and skills on the job screen", () => {
  it("reads a job from before jobs had them as having none, and tells a change to them apart", () => {
    const draft = draftOf(source);
    expect(draft).toMatchObject({ model: null, skills: [] });
    expect(sameDraft(draft, { ...draft, model: "large" })).toBe(false);
    expect(sameDraft(draft, { ...draft, skills: ["hunting"] })).toBe(false);
    expect(draftOf({ ...source, model: "large", skills: ["hunting"] })).toMatchObject({ model: "large", skills: ["hunting"] });
  });

  it("offers the models the job heard of, or else those the agent's last conversation listed", () => {
    const agent = { id: "ag_1", options: [{ id: "model", name: "Model", category: "model", value: "small", description: null, choices: [{ value: "small", name: "Small", description: null }, { value: "large", name: "", description: null }] }] } as unknown as AgentView;
    expect(modelChoices(null, agent)).toEqual([{ value: "small", label: "Small" }, { value: "large", label: "large" }]);
    expect(modelChoices({ agent: { id: agent.id, name: "Alex" }, models: [{ value: "x", label: "X" }] } as JobDetail, agent)).toEqual([{ value: "x", label: "X" }]);
    expect(modelChoices(null, undefined)).toEqual([]);
  });

  it("uses the selected agent's models before the job is saved", () => {
    const detail = { agent: { id: "claude", name: "Claude" }, models: [{ value: "opus", label: "Opus" }] } as JobDetail;
    const codex = { id: "codex", options: [{ category: "model", choices: [{ value: "gpt", name: "GPT" }] }] } as AgentView;
    expect(modelChoices(detail, codex)).toEqual([{ value: "gpt", label: "GPT" }]);
    expect(modelChoices(detail, { ...codex, options: [] })).toEqual([]);
    expect(modelChoices(detail, { ...codex, id: "claude" })).toEqual(detail.models);
  });

  it("offers the ready-made skills too, which are not on the shelf yet", () => {
    const catalog = [{ name: "bluf", title: "Bottom line first" }, { name: "b", title: "B" }];
    const all = (offered as unknown as (...given: unknown[]) => unknown)({ skills: [{ name: "a" }, { name: "b" }] }, { skills: ["a"] }, catalog);
    expect(all).toEqual(["b", "bluf"]);
  });

  it("never says that there are no skills while the ready-made ones can be chosen", async () => {
    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    const { store } = await import("../src/store");
    Object.assign(store.snapshot(), { skills: [], skillCatalog: [{ name: "bluf", title: "Bottom line first", category: "Writing", description: "Use it", about: "Puts the answer first.", license: "MIT", source: "" }] });
    const { JobExtrasSettings } = await import("../src/JobExtras");
    const html = renderToStaticMarkup(createElement(JobExtrasSettings, { draft: draftOf(source), update: () => {}, detail: null, runner: undefined }));
    expect(html).not.toContain("Nothing is in Catervas Skills yet");
    expect(html).toContain("Add a skill");
    vi.unstubAllGlobals();
  });

  it("offers from the shelf only the skills that the job does not have", () => {
    expect(offered({ skills: [{ name: "a" }, { name: "b" }] }, { skills: ["b"] })).toEqual(["a"]);
  });
});
