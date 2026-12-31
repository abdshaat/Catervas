import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentView, Ecosystem, SkillCatalogEntry } from "@catervas/daemon";

// What the user test of December 2026 found in the ready-made sets of skills and in the form for a skill of one's own.

const agent = { id: "a", name: "Alex", state: "running", harness: { id: "fake" }, skills: [], inheritedSkills: [], options: [], commands: [], pendingPermissions: [], waitingMessages: [], group: { id: "g", name: "West" } } as unknown as AgentView;
const entry = (name: string, title: string, about: string) => ({ name, title, category: "Writing", description: `Use when your human partner asks for ${name}`, about, license: "MIT", source: "https://example.com" }) as unknown as SkillCatalogEntry;
const catalog = [entry("bluf", "Bottom line first", "Puts the answer in the first sentence."), entry("teach", "Teach", "Explains a subject step by step.")];
const set = {
  id: "writing", title: "Writing", description: "Drafts and edits.", instructions: "You are a writer.",
  uses: [{ skill: "bluf", when: "for a short piece" }, { skill: "teach", when: "for a lesson" }],
  skills: { core: ["bluf"], optional: ["teach"] },
} as unknown as Ecosystem;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
});
afterEach(() => vi.unstubAllGlobals());
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the window of a ready-made set", () => {
  const dialog = async () => {
    const { AddEcosystem } = await import("../src/Ecosystems");
    return renderToStaticMarkup(createElement(AddEcosystem, { ecosystem: set, agents: [agent], skillCatalog: catalog, onClose: () => {} }));
  };

  it("says what each skill does, in words for the person", async () => {
    const words = plain(await dialog());
    expect(words).toContain("Puts the answer in the first sentence.");
    expect(words).not.toContain("your human partner");
  });

  it("clears all ticks with one press", async () => {
    expect(await dialog()).toMatch(/<button[^>]*>(<[^>]+>)*Select none/);
  });

  it("shows the lines for the agent with only the ticked skills", async () => {
    const lines = /<pre[^>]*>([^]*?)<\/pre>/.exec(await dialog())![1]!;
    expect(lines).toContain("You are a writer.");
    expect(lines).toContain("bluf for a short piece");
    expect(lines).not.toContain("teach");
  });

  it("says after the add that the agent uses it without a restart, and when its new lines apply", async () => {
    const sets = (await import("../src/Ecosystems")) as Record<string, unknown>;
    const show = (more: object, instructions = "written") =>
      renderToStaticMarkup(createElement(sets.SetAdded as never, { agent: { ...agent, ...more }, title: "Writing", instructions, onClose: () => {} } as never));
    expect(plain(show({ state: "running" }))).toMatch(/uses the skills from its next message.*lines.*new thread/);
    expect(plain(show({ state: "running" }, "already"))).not.toMatch(/new thread/);
    expect(plain(show({ state: "stopped" }))).not.toMatch(/next message/);
    // Where a change waits for a restart, the notice above the page says so.
    expect(plain(show({ state: "running", restartWaiting: { itself: false } }))).not.toMatch(/next message/);
    for (const state of ["running", "stopped"]) expect(show({ state })).not.toMatch(/restart/i);
  });
});

describe("the ready-made skills in the lists", () => {
  it("show what they do, and are still found by the words for the agent", async () => {
    const { directoryItems, searchDirectory } = await import("../src/directoryLogic");
    const { skillLibrary } = await import("../src/skillLibrary");
    const items = directoryItems({ skillCatalog: catalog, skills: [] });
    expect(items.map((item) => item.description)).toEqual(["Puts the answer in the first sentence.", "Explains a subject step by step."]);
    expect(searchDirectory(items, "human partner bluf").map((item) => item.name)).toEqual(["bluf"]);
    expect(skillLibrary({ catalog, shelf: [], own: ["bluf"] })[0]!.description).toBe("Puts the answer in the first sentence.");
  });

  it("show the same line for one that the person put on the shelf", async () => {
    const { directoryItems } = await import("../src/directoryLogic");
    const items = directoryItems({ skillCatalog: catalog, skills: [{ name: "bluf", description: "Use when your human partner asks for bluf" }] });
    expect(items.find((item) => item.name === "bluf")!.description).toBe("Puts the answer in the first sentence.");
  });
});

describe("a skill of one's own", () => {
  it("can be written from the Skills tab of an agent", async () => {
    const { SkillsPage } = await import("../src/Skills");
    const html = renderToStaticMarkup(createElement(SkillsPage, { agent, shelf: [], catalog, restartWaiting: false }));
    expect(html).toMatch(/<button[^>]*>(<[^>]+>|\s)*(<\/svg>)?Write your own skill/);
  });

  it("gets its name in the form that Catervas needs, from the words that the person wrote", async () => {
    const logic = (await import("../src/skillLibrary")) as unknown as Record<string, ((words: string) => string) | undefined>;
    expect(logic.skillNameFrom?.("Dog App Check")).toBe("dog-app-check");
    expect(logic.skillNameFrom?.("  Répondre à l’e-mail! ")).toBe("repondre-a-l-e-mail");
    expect(logic.skillNameFrom?.("x".repeat(80))).toHaveLength(64);
    expect(logic.skillNameFrom?.("!!!")).toBe("");
  });

  it("gives a refusal to the window that asked, not to the page behind it", async () => {
    const { store } = await import("../src/store");
    vi.stubGlobal("fetch", async () => Response.json({ error: 'A skill named "bluf" already exists.' }, { status: 409 }));
    expect(await store.addSkill({ name: "bluf", description: "d", body: "b" })).toEqual({ problem: 'A skill named "bluf" already exists.' });
    expect(store.snapshot().problem).toBeNull();
  });
});
