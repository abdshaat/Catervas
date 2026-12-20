import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath, getAdapter } from "@catervas/adapters";
import { agentPaths } from "@catervas/core";
import { startDaemon } from "../src/index.js";
import { CATO_GUIDE_SKILL } from "../src/manager.js";
import { REMOVED_TOOLS } from "../src/workspace-mcp.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * Cato, Catervas's own agent (the built-in Goose, whose adapter says `cato`): its agents call themselves Cato and get
 * the skill catervas-guide. The stand-in for Cato is a harness added with a manifest that says `cato`, which runs the
 * stand-in program with an instructions file and a skills folder in the agent's profile, as Goose has them.
 */

let home: string;
let client: Client;
const originalPath = process.env.PATH;
const guideFile = path.join(import.meta.dirname, "..", "assets", "skills", CATO_GUIDE_SKILL, "SKILL.md");

beforeAll(async () => {
  home = tempHome();
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "cato-standin"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "cato-standin 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "manifests", "cato-standin.json"),
    JSON.stringify({
      id: "cato-standin",
      displayName: "Cato stand-in",
      binaries: ["cato-standin"],
      launch: { kind: "binary", args: [] },
      cato: true,
      skillsDir: "{{profile}}/.fake/skills",
      files: [{ path: "{{profile}}/.fake/INSTRUCTIONS.md", label: "Instructions", description: "What the agent is told." }],
    }),
  );
  // A second Cato that is not installed yet: its fixed install command writes the program into the folder on PATH.
  const later = path.join(bin, "cato-later");
  const program = `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "cato-later 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`;
  fs.writeFileSync(
    path.join(home, "manifests", "cato-later.json"),
    JSON.stringify({
      id: "cato-later",
      displayName: "Cato not installed",
      binaries: ["cato-later"],
      launch: { kind: "binary", args: [] },
      cato: true,
      install: { command: `printf '%s' '${program.replaceAll("'", "'\\''")}' > '${later}' && chmod +x '${later}'`, docs: "https://example.com/cato" },
    }),
  );
  // The same, for a program that is not Cato: Catervas only offers its install button.
  const plain = path.join(bin, "plain-later");
  fs.writeFileSync(
    path.join(home, "manifests", "plain-later.json"),
    JSON.stringify({
      id: "plain-later",
      displayName: "Another program",
      binaries: ["plain-later"],
      launch: { kind: "binary", args: [] },
      install: { command: `printf '%s' '${program.replaceAll("'", "'\\''")}' > '${plain}' && chmod +x '${plain}'`, docs: "https://example.com/other" },
    }),
  );
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

const ask = async (agentId: string, text: string) => client.ask(agentId, (await client.newSession(agentId)).id, text);

async function catoAgent() {
  const agent = await client.createAgent({ harness: { id: "cato-standin" } });
  return client.waitForAgent(agent.id, (each) => each.state === "running");
}

describe("the built-in Cato", () => {
  it("is the program goose, marked as Cato, with an instructions file for the name line", () => {
    const goose = getAdapter("goose");
    expect(goose?.cato).toBe(true);
    expect(goose?.briefing).not.toBe("session");
    const paths = agentPaths("agt_example", home);
    expect(goose?.files?.(paths).some((file) => file.id === "instructions")).toBe(true);
    expect(goose?.skillsDir?.(paths)).toBeTruthy();
  });
});

describe("Cato on a computer that does not have it yet", () => {
  it("is installed by Catervas when a workspace's agent first needs it, so no terminal is needed", async () => {
    const before = (await client.call<{ id: string; installed: boolean; cato?: true }[]>("GET", "/api/harnesses?refresh=true")).find((each) => each.id === "cato-later");
    expect(before).toMatchObject({ installed: false, cato: true });
    const group = await client.call<{ id: string; members: string[] }>("POST", "/api/groups", { name: "Fresh", firstAgent: true, agentHarness: "cato-later" });
    expect(group.members).toHaveLength(1);
    const agent = await client.waitForAgent(group.members[0]!, (each) => each.state === "running");
    expect(agent.harness.id).toBe("cato-later");
    const after = (await client.call<{ id: string; installed: boolean }[]>("GET", "/api/harnesses")).find((each) => each.id === "cato-later");
    expect(after?.installed).toBe(true);
  });

  it("is the only program Catervas installs without the person's press", async () => {
    await expect(client.createAgent({ harness: { id: "plain-later" } })).rejects.toThrow(/not installed/);
    expect(fs.existsSync(path.join(home, "host-bin", "plain-later"))).toBe(false);
  });
});

describe("Cato's name", () => {
  it("is Cato when an agent on Cato is asked what it is", async () => {
    const agent = await catoAgent();
    expect(await ask(agent.id, "What are you?")).toBe("I am Cato.");
    // The name line sits in the note at the top of its instructions file, which Catervas writes at each start.
    const instructions = fs.readFileSync(path.join(agentPaths(agent.id, home).home, ".fake", "INSTRUCTIONS.md"), "utf8");
    expect(instructions).toContain("Your name is Cato.");
    expect(instructions).toContain(`"${agent.name}" is only the name of this agent in Catervas.`);
  });

  it("is not given to an agent on another program", async () => {
    const agent = await client.createAgent();
    expect(await ask(agent.id, "What are you?")).toBe("I am the stand-in harness.");
    expect(await ask(agent.id, "system-prompt")).not.toContain("Your name is Cato.");
  });
});

describe("the skill catervas-guide", () => {
  it("is given to a new agent on Cato, and its program finds it", async () => {
    const agent = await catoAgent();
    expect(agent.skills).toContain(CATO_GUIDE_SKILL);
    expect((await ask(agent.id, "skills")).split(",")).toContain(CATO_GUIDE_SKILL);
    const given = fs.readFileSync(path.join(agentPaths(agent.id, home).skills, CATO_GUIDE_SKILL, "SKILL.md"), "utf8");
    expect(given).toBe(fs.readFileSync(guideFile, "utf8"));
  });

  it("is never given to an agent on another program", async () => {
    const agent = await client.createAgent();
    expect(agent.skills).not.toContain(CATO_GUIDE_SKILL);
    expect(await ask(agent.id, "skills")).not.toContain(CATO_GUIDE_SKILL);
  });

  it("is not given back after a person removed it, at the agent's next start or Catervas's", async () => {
    const agent = await catoAgent();
    await client.call("DELETE", `/api/agents/${agent.id}/skills/${CATO_GUIDE_SKILL}`);
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect((await client.agent(agent.id)).skills).not.toContain(CATO_GUIDE_SKILL);
    await client.daemon.close();
    client = new Client(await startDaemon({ home, port: 0 }));
    expect((await client.agent(agent.id)).skills).not.toContain(CATO_GUIDE_SKILL);
  });

  it("is given once to an agent on Cato made before the guide, and kept to Catervas's text at each start", async () => {
    const agent = await catoAgent();
    const skills = agentPaths(agent.id, home).skills;
    // As an agent from before: no guide, and no mark that it was given.
    await client.call("DELETE", `/api/agents/${agent.id}/skills/${CATO_GUIDE_SKILL}`);
    fs.rmSync(path.join(skills, ".catervas-guide"));
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect((await client.agent(agent.id)).skills).toContain(CATO_GUIDE_SKILL);
    // An old text of the guide is replaced by Catervas's current one when the agent starts.
    fs.writeFileSync(path.join(skills, CATO_GUIDE_SKILL, "SKILL.md"), "old text");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(fs.readFileSync(path.join(skills, CATO_GUIDE_SKILL, "SKILL.md"), "utf8")).toBe(fs.readFileSync(guideFile, "utf8"));
  });
});

describe("the text of catervas-guide", () => {
  const text = fs.readFileSync(guideFile, "utf8");

  it("has the name and the description that a program lists skills by", () => {
    expect(text).toMatch(/^---\nname: catervas-guide\ndescription: .{40,}\n---\n/);
  });

  it("names only tools that Catervas has", () => {
    const sources = ["src", path.join("..", "..", "packages", "adapters", "src")]
      .flatMap((dir) => {
        const root = path.join(import.meta.dirname, "..", dir);
        return fs.existsSync(root) ? (fs.readdirSync(root, { recursive: true }) as string[]).filter((file) => file.endsWith(".ts")).map((file) => path.join(root, file)) : [];
      })
      .map((file) => fs.readFileSync(file, "utf8"))
      .join("\n");
    const tools = [...new Set([...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]!))];
    // 30 on 18 December 2026, after the tools of spreadsheets and whiteboards left the guide.
    expect(tools.length).toBeGreaterThan(25);
    expect(tools.filter((tool) => !sources.includes(`"${tool}"`))).toEqual([]);
  });

  it("covers each kind of request the Cato build names", () => {
    // Since the plan "Artifacts" (owner, 19 December 2026) documents and design systems go through one set of nine tools,
    // and the older page and design system tools are named only as still working.
    const artifactTools = ["list_artifacts", "create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "rename_artifact", "move_artifact", "delete_artifact", "artifact_versions"];
    for (const tool of [...artifactTools, "search_pages", "export_page", "show_in_chat", "add_request", "settle_request", "create_job", "give_file", "ask_the_person", "add_knowledge"]) {
      expect(text, tool).toContain(`\`${tool}\``);
    }
    expect(text).toContain("The older page tools, such as `create_page`,\n`edit_page` and `read_page`, and the older design system tools, such as `read_design_system` and\n`write_design_system`, still work, but use the artifact tools.");
    expect(text).toContain("| A website, an app, a screen or anything else people will see | A design system artifact: read it with `read_artifact` before you design");
    // Spreadsheets, folders and whiteboards left Catervas: the guide names none of their tools, nor any other tool
    // that is gone, and no whiteboard connection. (A gone tool's name is still in the source, as its answer.)
    const named = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]!);
    expect(named.filter((tool) => Object.hasOwn(REMOVED_TOOLS, tool))).toEqual([]);
    expect(text).not.toMatch(/spreadsheet|whiteboard/i);
    // Email left Catervas on 16 December 2026: the guide names no email tool, and says that there is none.
    expect(text).not.toMatch(/`(list_emails|read_email|write_email|reply_to_email|send_email)`/);
    expect(text).toContain("Catervas has no email tools");
  });
});
