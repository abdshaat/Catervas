import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath, getAdapter } from "@catervas/adapters";
import { agentPaths } from "@catervas/core";
import { startDaemon } from "../src/index.js";
import { CATO_GUIDE_SKILL } from "../src/manager.js";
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
    expect(tools.length).toBeGreaterThan(30);
    expect(tools.filter((tool) => !sources.includes(`"${tool}"`))).toEqual([]);
  });

  it("covers each kind of request the Cato build names", () => {
    for (const tool of ["create_page", "create_spreadsheet", "create_design", "create_board_card", "create_job", "list_emails", "read_visibility", "read_design_system", "give_file", "ask_the_person", "add_knowledge"]) {
      expect(text, tool).toContain(`\`${tool}\``);
    }
  });
});
