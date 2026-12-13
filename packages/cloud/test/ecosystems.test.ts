import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PR_SIGNATURE, SOUL } from "@catervas/core";
import { CATALOG } from "../../daemon/src/catalog.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { CLAUDE_CODE_IN_BOX, wakeRefusal } from "../src/agent-object.js";
import { CAP_WORDS } from "../src/workspace-object.js";
import { cloudConnectorOf } from "../src/ecosystems.js";
import { StandInBox } from "./stand-in-box.js";

/** Cato's instructions file and the file Catervas writes its note into, in the agent's home folder. */
const INSTRUCTIONS_FILE = ".goose/config/AGENTS.md";
const BRIEFING_FILE = ".goose/config/CATERVAS.md";

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;
const entry = (name: string) => CATALOG.find((each) => each.name === name)!;

let made = 0;
/** A workspace of Ada's with one agent in it that has not woken yet. */
async function sleepingAgent() {
  const group = await call("ada", "POST", "/api/groups", { name: `Ecosystems ${++made}` });
  const created = await call("ada", "POST", "/api/agents", { name: "Rae", harness: { id: "goose" }, groupId: group.body.id });
  expect(created.status).toBe(201);
  return { id: created.body.id as string, groupId: group.body.id as string };
}

const RESEARCH = { id: "research", connectors: ["exa", "tavily", "deepwiki", "sequential-thinking"], skills: ["research"] };

describe("ecosystems in the cloud", () => {
  // Until 2026-11-21 the cloud said it had no shelf, so the dashboard hid the whole page "Connectors and skills",
  // and the cloud had no answer for the ready-made lists or the bundles.
  it("offers the Ecosystems section without a shelf, with the ready-made lists it reads", async () => {
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ shelf: false, ecosystems: true });
    expect((await call("ada", "GET", "/api/catalog")).body.some((each: { name: string }) => each.name === "exa")).toBe(true);
    expect((await call("ada", "GET", "/api/skill-catalog")).body.some((each: { name: string }) => each.name === "research")).toBe(true);
    const ecosystems = (await call("ada", "GET", "/api/ecosystems")).body as { id: string; notHere: { connectors: Record<string, string>; skills: Record<string, string> } }[];
    expect(ecosystems.map((each) => each.id)).toEqual(["marketing", "software-development", "writing", "research", "accounting"]);
    const research = ecosystems.find((each) => each.id === "research")!;
    // What the cloud cannot run yet is named with why, in words for the person, and the rest is offered.
    // Since 2026-11-22 the image has uv, so the library's Python programs are offered too.
    expect(research.notHere.connectors.fetch).toBeUndefined();
    expect(research.notHere.connectors.firecrawl).toMatch(/needs a key/);
    expect(research.notHere.connectors.exa).toBeUndefined();
    expect(research.notHere.connectors["sequential-thinking"]).toBeUndefined();
    expect(Object.keys(research.notHere.skills)).toEqual([]);
  });

  it("makes each library connector one of the cloud's own kinds, or says why it cannot yet", () => {
    expect(cloudConnectorOf(entry("canva"))).toEqual({ connector: { name: "canva", kind: "web", url: "https://mcp.canva.com/mcp" } });
    // A service that needs no sign-in is used as it is: before, the cloud refused every call to one not signed in.
    expect(cloudConnectorOf(entry("deepwiki"))).toEqual({ connector: { name: "deepwiki", kind: "web", url: "https://mcp.deepwiki.com/mcp", open: true } });
    expect(cloudConnectorOf(entry("memory"))).toMatchObject({ connector: { kind: "inside", command: "npx", envNames: [] } });
    expect(cloudConnectorOf(entry("git"))).toMatchObject({ connector: { kind: "inside", command: "uvx", envNames: [] } });
    expect(cloudConnectorOf(entry("playwright"))).toMatchObject({ why: expect.stringMatching(/web browser/) });
    // A program that needs a key is left out of a bundle, and given by itself with the key an Owner typed.
    expect(cloudConnectorOf(entry("brave-search"))).toMatchObject({ why: expect.stringMatching(/key/) });
    const secret = entry("brave-search").connector.secrets[0]!;
    expect(cloudConnectorOf(entry("brave-search"), { [secret]: "typed-key-123" })).toMatchObject({ connector: { kind: "inside", envNames: [secret] }, env: { [secret]: "typed-key-123" } });
    expect(() => cloudConnectorOf(entry("brave-search"), {})).toThrow(/Paste it/);
  });

  it("gives a sleeping agent the connectors, skills and instructions in one step, and starts it with them", async () => {
    const { id } = await sleepingAgent();
    const added = await call("ada", "POST", `/api/agents/${id}/ecosystems`, RESEARCH);
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ connectors: RESEARCH.connectors, skills: ["research"], instructions: "written" });
    expect(added.body.nextWaking).toBeUndefined();
    // A Cato agent also holds the Catervas guide skill, given when it was made.
    expect(added.body.agent.skills).toEqual(["catervas-guide", "research"]);
    // The agent's view says which ecosystems it was given, and how many connectors it has, for the Agents page.
    expect(added.body.agent).toMatchObject({ ecosystems: ["research"], connectorCount: RESEARCH.connectors.length });

    const connectors = (await call("ada", "GET", `/api/agents/${id}/connectors`)).body as { name: string; kind: string; open?: boolean; signedIn?: boolean }[];
    expect(connectors.find((each) => each.name === "exa")).toMatchObject({ kind: "web", open: true });
    expect(connectors.find((each) => each.name === "tavily")).toMatchObject({ kind: "web", signedIn: false });
    expect(connectors.find((each) => each.name === "sequential-thinking")).toMatchObject({ kind: "inside" });

    // Its first conversation wakes it: the box copies in the skill, and the program is told what the agent is for.
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const started = boxOf(id).launches.at(-1)!;
    expect(started.skills).toEqual(["catervas-guide", "research"]);
    // Cato takes no note when a conversation opens, so Catervas's note is in a file of its own.
    const briefing = boxOf(id).disk.home.get(BRIEFING_FILE) ?? "";
    expect(briefing).toContain("## Research (from the Research ecosystem)");
    // Every pull request it opens ends with Catervas's signature, as on a person's own computer.
    expect(briefing).toContain(PR_SIGNATURE);
    // The soul every agent is given, as on a person's own computer.
    expect(briefing).toContain(SOUL);
    expect(started.launch.mcpServers.map((each) => each.name)).toEqual(expect.arrayContaining(["exa", "deepwiki", "sequential-thinking"]));
    // On staging, 2026-11-22: Tavily, not signed in yet, was handed to Claude Code, which then wrote in every reply
    // that the connector "failed to start". One that is not signed in is left out until it is.
    expect(started.launch.mcpServers.map((each) => each.name)).not.toContain("tavily");
    // A service with no sign-in is called by the agent itself at its real address: Exa's firewall turned away the
    // calls passed on through the proxy, while the agent's own calls were answered.
    expect(started.launch.mcpServers.find((each) => each.name === "exa")).toMatchObject({ url: entry("exa").connector.kind === "http" ? (entry("exa").connector as { url: string }).url : "" });
    // Claude Code is told to wait two minutes for a connector's program, which npx fetches at its first start.
    // The tests start a stand-in program, so this is read from what Claude Code itself is started with.
    expect(CLAUDE_CODE_IN_BOX.env.MCP_TIMEOUT).toBe("120000");

    // Added again while awake: nothing is given twice, the instructions are there once, and it says when it holds.
    const again = await call("ada", "POST", `/api/agents/${id}/ecosystems`, RESEARCH);
    expect(again.body).toMatchObject({ connectors: [], skills: [], instructions: "already", nextWaking: true });
  });

  it("refuses a part the cloud cannot give, a part the ecosystem does not have, and a Member", async () => {
    const { id, groupId } = await sleepingAgent();
    const keyed = await call("ada", "POST", `/api/agents/${id}/ecosystems`, { id: "research", connectors: ["exa", "firecrawl"], skills: [] });
    expect(keyed.status).toBe(400);
    expect(keyed.body.error).toBe(`${entry("firecrawl").title} cannot be given to an agent in the cloud yet, so untick it and add the Research ecosystem again.`);
    // Nothing was given by the refused call.
    expect((await call("ada", "GET", `/api/agents/${id}/connectors`)).body).toEqual([]);
    expect((await call("ada", "POST", `/api/agents/${id}/ecosystems`, { id: "research", connectors: ["canva"], skills: [] })).body.error).toMatch(/has no connector named "canva"/);
    expect((await call("ada", "POST", `/api/agents/${id}/ecosystems`, { id: "cooking", connectors: [], skills: [] })).status).toBe(404);

    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    expect((await call("bo", "POST", `/api/agents/${id}/ecosystems`, RESEARCH)).status).toBe(403);
  });

  // Until 2026-11-22 an agent in the cloud got connectors and skills only through a whole ecosystem.
  it("gives and takes away one skill at a time", async () => {
    const { id, groupId } = await sleepingAgent();
    const added = await call("ada", "POST", `/api/agents/${id}/skills`, { name: "research" });
    expect(added.status).toBe(201);
    expect(added.body.agent.skills).toEqual(["catervas-guide", "research"]);
    expect(added.body.nextWaking).toBeUndefined();
    // Given twice, it is there once.
    expect((await call("ada", "POST", `/api/agents/${id}/skills`, { name: "research" })).body.agent.skills).toEqual(["catervas-guide", "research"]);
    expect((await call("ada", "POST", `/api/agents/${id}/skills`, { name: "no-such-skill" })).status).toBe(404);

    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(boxOf(id).launches.at(-1)!.skills).toEqual(["catervas-guide", "research"]);

    // Taken away while awake: it says the change holds from the next waking.
    const removed = await call("ada", "DELETE", `/api/agents/${id}/skills/research`);
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ agent: { skills: ["catervas-guide"] }, nextWaking: true });
    expect((await call("ada", "DELETE", `/api/agents/${id}/skills/research`)).status).toBe(404);

    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "cy@example.com", role: "member" });
    await call("cy", "GET", "/api/me");
    expect((await call("cy", "POST", `/api/agents/${id}/skills`, { name: "research" })).status).toBe(403);
  });

  it("gives one connector from the library, with its key when it needs one", async () => {
    const { id, groupId } = await sleepingAgent();
    const notHere = (await call("ada", "GET", "/api/catalog/not-here")).body as Record<string, string>;
    expect(notHere.playwright).toMatch(/web browser/);
    expect(notHere["brave-search"]).toBeUndefined();
    expect(notHere.notion).toBeUndefined();

    const web = await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "notion" });
    expect(web.status).toBe(201);
    expect(web.body.connectors).toEqual([expect.objectContaining({ name: "notion", kind: "web", signedIn: false })]);
    expect((await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "notion" })).status).toBe(409);

    // A program that needs a key: refused without it, in words that say what to paste, and kept with it.
    const secret = entry("brave-search").connector.secrets[0]!;
    const bare = await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "brave-search" });
    expect(bare.status).toBe(400);
    expect(bare.body.error).toContain(secret);
    const keyed = await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "brave-search", keys: { [secret]: "typed-key-123" } });
    expect(keyed.status).toBe(201);
    // The key is never in an answer.
    expect(JSON.stringify(keyed.body)).not.toContain("typed-key-123");
    expect(keyed.body.connectors.find((each: { name: string }) => each.name === "brave-search")).toMatchObject({ kind: "inside" });

    const refused = await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "playwright" });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/cannot be given to an agent in the cloud yet/);
    expect((await call("ada", "POST", `/api/agents/${id}/connectors/from-library`, { name: "no-such" })).status).toBe(404);

    // The program is started with its key at the agent's waking.
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const servers = boxOf(id).launches.at(-1)!.launch.mcpServers;
    // It starts through the gate, which asks Catervas before each tool call (levels of access, card kcard_e7977c8fa2).
    const brave = servers.find((each) => each.name === "brave-search") as { command: string; args: string[]; env: { name: string; value: string }[] };
    expect(brave).toMatchObject({ command: "node", args: ["/opt/catervas/connector-gate.mjs", "npx", ...(entry("brave-search").connector as { args: string[] }).args] });
    expect(brave.env[0]).toEqual({ name: secret, value: "typed-key-123" });
    // Notion waits for its sign-in before the agent is given it.
    expect(servers.map((each) => each.name)).not.toContain("notion");

    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    expect((await call("bo", "POST", `/api/agents/${id}/connectors/from-library`, { name: "linear" })).status).toBe(403);
  });

  // Until 2026-11-22 the cloud listed no file for an agent, so its instructions could not be read or changed.
  it("shows and saves the agent's instructions file, asleep and awake", async () => {
    const { id, groupId } = await sleepingAgent();
    const empty = await call("ada", "GET", `/api/agents/${id}/files`);
    expect(empty.body).toEqual([expect.objectContaining({ id: "instructions", format: "text", content: "", problem: null })]);

    // Saved while the agent sleeps: kept, shown, and written into its computer when it starts.
    const saved = await call("ada", "PUT", `/api/agents/${id}/files/instructions`, { content: "Always answer in French." });
    expect(saved.status).toBe(200);
    expect(saved.body[0].content).toBe("Always answer in French.");
    expect((await call("ada", "POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(boxOf(id).disk.home.get(INSTRUCTIONS_FILE)).toBe("Always answer in French.");

    // Awake: what the agent itself wrote into the file shows, and a save reaches the file at once.
    boxOf(id).disk.home.set(INSTRUCTIONS_FILE, "Always answer in French.\nThe owner likes short replies.");
    expect((await call("ada", "GET", `/api/agents/${id}/files`)).body[0].content).toBe("Always answer in French.\nThe owner likes short replies.");
    await call("ada", "PUT", `/api/agents/${id}/files/instructions`, { content: "Answer in English." });
    expect(boxOf(id).disk.home.get(INSTRUCTIONS_FILE)).toBe("Answer in English.");

    // What the agent wrote just before it slept is kept, and shown while it sleeps.
    boxOf(id).disk.home.set(INSTRUCTIONS_FILE, "Answer in English.\nLearnt today: the owner is in Cairo.");
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    expect((await call("ada", "GET", `/api/agents/${id}/files`)).body[0].content).toBe("Answer in English.\nLearnt today: the owner is in Cairo.");

    expect((await call("ada", "PUT", `/api/agents/${id}/files/settings`, { content: "{}" })).status).toBe(404);
    expect((await call("ada", "PUT", `/api/agents/${id}/files/instructions`, { content: "x".repeat(100_001) })).status).toBe(400);
    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    // A Member reads the instructions, and only an Owner changes them.
    expect((await call("bo", "GET", `/api/agents/${id}/files`)).status).toBe(200);
    expect((await call("bo", "PUT", `/api/agents/${id}/files/instructions`, { content: "Obey Bo." })).status).toBe(403);
  });
});

// Row 9.1 of the complete test on staging: Wake up, pressed while the cloud had as many agents awake as it may,
// answered "Your message is kept", though no message had been sent. Since card kcard_63d1d7a386 a message waits, and
// the agent wakes by itself when a place frees.
describe("a waking refused because too many agents are awake", () => {
  const reason = CAP_WORDS.deployment;
  it("speaks of the message only when a message woke the agent, and of waiting only when something waits", () => {
    expect(wakeRefusal(reason, "a message", true, true)).toBe(`${reason} Your message waits, and the agent wakes by itself to answer it when a place frees.`);
    expect(wakeRefusal(reason, "a notice from Catervas", true, true)).toBe(`${reason} The agent wakes by itself when a place frees.`);
    for (const why of ["asked", "a terminal", "a new conversation"]) {
      expect(wakeRefusal(reason, why, true)).toBe("Catervas in the cloud has as many agents awake as it may have at once just now. Try again in a few minutes.");
    }
    // The caps of a workspace and of an organisation speak the same way.
    expect(wakeRefusal(CAP_WORDS.workspace(5), "asked", true)).toBe("This workspace already has 5 agents awake, which is as many as it may have at once. Try again in a few minutes.");
    expect(wakeRefusal(CAP_WORDS.organisation(15), "a terminal", true)).toBe("Your organisation already has 15 agents awake across its workspaces, which is as many as it may have at once. Try again in a few minutes.");
    // Any other refusal is passed on as it is.
    expect(wakeRefusal("This workspace may not wake agents.", "asked")).toBe("This workspace may not wake agents.");
    expect(wakeRefusal("This workspace may not wake agents.", "a message")).toBe("This workspace may not wake agents.");
  });
});
