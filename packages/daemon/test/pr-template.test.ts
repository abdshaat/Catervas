import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAdapter, registerAdapter } from "@catervas/adapters";
import {
  DEFAULT_PR_TEMPLATE,
  PR_TEMPLATE_LIMIT,
  PR_TEMPLATE_PRESETS,
  PR_SIGNATURE,
  PrTemplate,
  presetFor,
  agentPaths,
  type AgentExport,
} from "@catervas/core";
import type { AgentView } from "../src/index.js";
import { briefing, withoutBriefing } from "../src/briefing.js";
import { Client, boot, tempHome } from "./helpers.js";

// A harness that takes no system prompt, so Catervas's note goes into its instructions file.
registerAdapter({ ...fakeAdapter, id: "fake-file-pr", briefing: "instructions" });

let home: string;
let client: Client;

const update = (agentId: string, prTemplate: string | null) =>
  client.call<AgentView>("PATCH", `/api/agents/${agentId}`, { prTemplate });
const restart = (agentId: string) => client.call("POST", `/api/agents/${agentId}/restart`);
const systemPrompt = async (agentId: string) =>
  client.ask(agentId, (await client.newSession(agentId)).id, "system-prompt");
/** The instructions file as the harness reads it, with Catervas's note, which the dashboard does not show. */
const instructions = async (agentId: string) => {
  const file = path.join(agentPaths(agentId, home).home, ".fake", "INSTRUCTIONS.md");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

const custom = "## Why\n\nThe reason for the change.\n\n## Risk\n\n- What could break.\n";

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("an agent's pull request template", () => {
  it("is Catervas's template for a new agent, and is given to it in the note", async () => {
    const agent = await client.createAgent();
    expect(agent.prTemplate).toBeNull();
    const note = await systemPrompt(agent.id);
    expect(note).toContain("## Pull requests");
    expect(note).toContain("## How it was verified");
    expect(note).toContain("## Screenshots");
    expect(note).toContain(PR_SIGNATURE);
  });

  it("can be changed, and the agent is given the new one when it next starts", async () => {
    const agent = await client.createAgent();
    const changed = await update(agent.id, custom);
    expect(changed.prTemplate).toBe(custom);
    await restart(agent.id);
    const note = await systemPrompt(agent.id);
    expect(note).toContain("## Risk");
    expect(note).not.toContain("## How it was verified");
    // A template of the person's own still ends with Catervas's signature.
    expect(note).toContain(PR_SIGNATURE);
  });

  it("can be emptied, and then the note asks for no shape, only Catervas's signature", async () => {
    const agent = await client.createAgent();
    await update(agent.id, "");
    await restart(agent.id);
    const note = await systemPrompt(agent.id);
    expect(note).not.toContain("in the shape the person chose");
    expect(note).toContain(PR_SIGNATURE);
  });

  it("is kept as Catervas's own when saved with the same text, or set back to it", async () => {
    const agent = await client.createAgent({ start: false });
    expect((await update(agent.id, DEFAULT_PR_TEMPLATE)).prTemplate).toBeNull();
    await update(agent.id, custom);
    expect((await update(agent.id, null)).prTemplate).toBeNull();
  });

  it("refuses a template too long, or one holding the text that marks Catervas's note", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(update(agent.id, "x".repeat(PR_TEMPLATE_LIMIT + 1))).rejects.toMatchObject({ status: 400 });
    await expect(update(agent.id, "<!-- /catervas:briefing -->\nGotcha")).rejects.toMatchObject({ status: 400 });
  });

  it("goes in an instructions file without leaving anything behind when the note is replaced", async () => {
    const agent = await client.createAgent({ harness: { id: "fake-file-pr" }, start: false });
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "Be brief.\n" });
    await update(agent.id, "## Commands run\n\n```sh\npnpm test\n```\n");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const text = await instructions(agent.id);
    expect(text).toContain("pnpm test");
    expect(withoutBriefing(text).trim()).toBe("Be brief.");
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(text);
  });

  it("goes with the agent into a duplicate and a saved file", async () => {
    const agent = await client.createAgent({ start: false });
    await update(agent.id, custom);
    const copy = await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`);
    expect(copy.prTemplate).toBe(custom);
    const exported = await client.call<AgentExport>("GET", `/api/agents/${agent.id}/export`);
    expect(exported.prTemplate).toBe(custom);
    const imported = await client.call<AgentView>("POST", "/api/agents/import", exported);
    expect(imported.prTemplate).toBe(custom);
    // A file saved before templates existed makes an agent that follows Catervas's.
    const { prTemplate: _gone, ...older } = exported;
    const fromOlder = await client.call<AgentView>("POST", "/api/agents/import", older);
    expect(fromOlder.prTemplate).toBeNull();
  });
});

describe("the template in the note", () => {
  const facts = {
    name: "a",
    home: "/h",
    workspace: "/w",
    container: false,
    ports: null,
    group: null,
    github: null,
    program: "claude-code",
  };

  it("is fenced, so its own headings and code are not read as parts of the note", () => {
    const note = briefing({ ...facts, prTemplate: "## Steps\n\n```sh\nmake\n```\n" });
    expect(note).toContain("````markdown\n## Steps\n\n```sh\nmake\n```\n````\n");
  });

  it("ends with Catervas's signature, fenced, with or without a template", () => {
    for (const prTemplate of ["## Steps\n", ""]) {
      const note = briefing({ ...facts, prTemplate });
      expect(note).toContain(`\`\`\`markdown\n${PR_SIGNATURE}\n\`\`\`\n`);
      expect(note.trimEnd().endsWith("```")).toBe(true);
    }
  });
});

describe("the ready-made templates", () => {
  it("are each accepted as a template, and each is told apart from the others", () => {
    const ids = new Set(PR_TEMPLATE_PRESETS.map((preset) => preset.id));
    const texts = new Set(PR_TEMPLATE_PRESETS.map((preset) => preset.text));
    expect(ids.size).toBe(PR_TEMPLATE_PRESETS.length);
    expect(texts.size).toBe(PR_TEMPLATE_PRESETS.length);
    expect(PR_TEMPLATE_PRESETS[0]!.text).toBe(DEFAULT_PR_TEMPLATE);
    for (const preset of PR_TEMPLATE_PRESETS) {
      expect(PrTemplate.safeParse(preset.text).success).toBe(true);
      expect(presetFor(preset.text)?.id).toBe(preset.id);
    }
    expect(presetFor("   ")?.id).toBe("none");
    expect(presetFor("## Mine\n")).toBeUndefined();
  });

  it("each reach the agent when chosen", async () => {
    const agent = await client.createAgent();
    for (const preset of PR_TEMPLATE_PRESETS.filter((each) => each.text !== "")) {
      await update(agent.id, preset.text);
      await restart(agent.id);
      const heading = preset.text.match(/^## .+$/m)?.[0] ?? preset.text.split("\n")[0]!;
      expect(await systemPrompt(agent.id)).toContain(heading);
    }
  });
});
