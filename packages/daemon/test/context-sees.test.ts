import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type StoredEvent } from "@catervas/core";
import { fakeAgentPath } from "@catervas/adapters";
import { startDaemon, type AgentView, type Daemon, type GroupView } from "../src/index.js";
import { StandInPeople } from "../src/sockets.js";
import { catoSeesReport, NO_REPORT, PROVIDER_KEEPS_CONTEXT, type CatoSeesConversation, type CatoSeesReport } from "../src/context/sees.js";
import { CONTEXT_HOME, CONTEXT_TITLES } from "../src/context/delivery.js";
import { Client, tempHome } from "./helpers.js";

/*
 * "What Cato sees" (epic kcard_00f632befa, task kcard_ec7984829a): for a conversation that runs now, the parts of
 * Cato's context and their tokens, from Goose's report over ACP. The stand-in answers `_goose/unstable/context/report`
 * as goose-acp 1.62.0 does. The first part reads a report that the real goose-acp 1.62.0 gave.
 */

/** Files as Catervas delivers them (`contextHomeFiles`). */
const delivered = (project: string, memory: string, codemap: string) => ({
  write: [
    { path: CONTEXT_HOME.project, content: `# ${CONTEXT_TITLES.project}\n\n${project}\n` },
    { path: CONTEXT_HOME.memory, content: `# ${CONTEXT_TITLES.memory}\n\n${memory}\n` },
    { path: CONTEXT_HOME.codemap, content: `# ${CONTEXT_TITLES.codemap}\n\n${codemap}\n` },
  ].filter((file) => !file.content.endsWith("\n\n\n")),
});

describe("Goose's report turned into the rows of the view", () => {
  // The real goose-acp 1.62.0 with a made-up key, 15 December 2026: AGENTS.md, then the three files, each as Catervas
  // writes it. Only the previews of the other segments are left out.
  const project = "The product is a todo app for small shops. Base branch: main.";
  const memory = "- ctx_aaaaaaaa: Always run pnpm test before a pull request.";
  const codemap = "## catervas/todo\n- web: packages/web, entry src/main.tsx, test pnpm test, note ~/.catervas/context/codemap/catervas/todo/web.md";
  const files = delivered(project, memory, codemap);
  const hints = `\n### Global Hints\nThese are my global goose hints.\nYou are Cato.\n\n${files.write.map((file) => file.content).join("\n")}`;
  const real = {
    model: { provider: "anthropic", modelName: "claude-haiku-5-5", contextLimit: 1000000 },
    totalTokens: 2039,
    segments: [
      { category: "system_prompt", label: "Base system prompt", source: "prompts/system.md", tokenCount: 180 },
      { category: "additional_instructions", label: "skills", tokenCount: 141 },
      { category: "extension_instructions", label: "Extensions", tokenCount: 71 },
      { category: "extension_instructions", label: "developer", tokenCount: 162 },
      { category: "extension_instructions", label: "extensionmanager", tokenCount: 122 },
      { category: "extension_instructions", label: "summon", tokenCount: 2 },
      { category: "extension_instructions", label: "tom", tokenCount: 2 },
      { category: "additional_instructions", label: "Hint files", tokenCount: 98, contentPreview: hints },
      { category: "tool_definitions", label: "summon", source: "2 tools", tokenCount: 582 },
      { category: "tool_definitions", label: "developer", source: "5 tools", tokenCount: 379 },
      { category: "tool_definitions", label: "extensionmanager", source: "2 tools", tokenCount: 149 },
      { category: "tool_definitions", label: "ungrouped", source: "1 tools", tokenCount: 89 },
      { category: "turn_context", label: "Turn context", tokenCount: 49 },
      { category: "system_prompt", label: "Prompt overhead", tokenCount: 13 },
    ],
    providerManagesContext: false,
    autoCompactionPending: false,
  };

  it("gives the three files their share of Goose's count for all instruction files, and the rows add up to Goose's total", () => {
    const view = catoSeesReport(real, files);
    if (view.state !== "report") throw new Error(view.state);
    expect(view.model).toBe("claude-haiku-5-5");
    expect(view.contextLimit).toBe(1000000);
    expect(view.totalTokens).toBe(2039);
    const row = (key: string) => view.parts.find((part) => part.key === key)!;
    expect(view.parts.slice(0, 3).map((part) => part.label)).toEqual(["Project description", "Memory", "Code map"]);
    for (const key of ["project", "memory", "codemap"]) {
      expect(row(key).tokens).toBeGreaterThan(0);
      expect(row(key).estimate).toBe(true);
    }
    // The three files and the other instruction files share exactly Goose's 98 tokens.
    expect(row("project").tokens + row("memory").tokens + row("codemap").tokens + row("instructions").tokens).toBe(98);
    expect(row("codemap").tokens).toBeGreaterThan(row("memory").tokens);
    expect(row("skills").tokens).toBe(141);
    expect(row("extensions").tokens).toBe(71 + 162 + 122 + 2 + 2);
    expect(row("tools").tokens).toBe(582 + 379 + 149 + 89);
    expect(row("base").tokens).toBe(180 + 13);
    expect(view.parts.reduce((sum, part) => sum + part.tokens, 0)).toBe(2039);
  });

  it("marks a file that Goose did not read as empty, with no tokens", () => {
    const view = catoSeesReport(real, delivered(project, "", codemap));
    if (view.state !== "report") throw new Error(view.state);
    expect(view.parts.find((part) => part.key === "memory")).toMatchObject({ tokens: 0, empty: true });
    // A file the store holds now but Goose's text does not show (it changed after the conversation opened) is not counted either.
    const changed = catoSeesReport(real, delivered("Another description.", memory, codemap));
    if (changed.state !== "report") throw new Error(changed.state);
    expect(changed.parts.find((part) => part.key === "project")).toMatchObject({ tokens: 0, empty: true });
  });

  it("reads the length of a preview that Goose cut at 2,000 characters", () => {
    const long = "word ".repeat(1200).trim();
    const big = delivered(long, memory, codemap);
    const text = `\n### Global Hints\nThese are my global goose hints.\n${big.write.map((file) => file.content).join("\n")}`;
    const cut = `${text.slice(0, 2000)}… (+${text.length - 2000} more chars)`;
    const report = { ...real, segments: [{ category: "additional_instructions", label: "Hint files", tokenCount: 1300, contentPreview: cut }], totalTokens: 1300 };
    const view = catoSeesReport(report, big);
    if (view.state !== "report") throw new Error(view.state);
    const project = view.parts.find((part) => part.key === "project")!;
    expect(project.tokens).toBe(Math.round((1300 * big.write[0]!.content.length) / text.length));
    expect(view.parts.reduce((sum, part) => sum + part.tokens, 0)).toBe(1300);
  });

  it("says why when there is nothing to count", () => {
    expect(catoSeesReport({ ...real, providerManagesContext: true, segments: [], totalTokens: 0 }, files)).toEqual({ state: "cannot", reason: PROVIDER_KEEPS_CONTEXT });
    expect(catoSeesReport(undefined, files)).toEqual({ state: "cannot", reason: NO_REPORT });
  });
});

describe("the routes of What Cato sees on the installed version", () => {
  let home: string;
  let daemon: Daemon;
  let owner: Client;
  let mallory: Client;
  let shop: GroupView;
  let other: GroupView;
  const originalPath = process.env.PATH;

  beforeAll(async () => {
    home = tempHome();
    const bin = path.join(home, "host-bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "cato-standin"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "cato-standin 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
    fs.writeFileSync(
      path.join(home, "manifests", "cato-standin.json"),
      JSON.stringify({ id: "cato-standin", displayName: "Cato stand-in", binaries: ["cato-standin"], launch: { kind: "binary", args: [] }, cato: true }),
    );
    daemon = await startDaemon({ home, port: 0, keyStore: null, sockets: { identity: new StandInPeople({ mallory: { email: "mallory@example.com", name: "Mallory" } }) } });
    owner = new Client(daemon);
    mallory = owner.as("mallory");
    await mallory.call("GET", "/api/health");
    shop = await owner.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    other = await owner.call<GroupView>("POST", "/api/groups", { name: "Other" });
  }, 30_000);

  afterAll(async () => {
    await owner.destroyAll();
    await daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const conversations = async (groupId: string) => (await owner.call<{ conversations: CatoSeesConversation[] }>("GET", `/api/workspaces/${groupId}/context/sees`)).conversations;
  const report = (groupId: string, agentId: string, sessionId: string) => owner.call<CatoSeesReport & { ok?: true }>("GET", `/api/workspaces/${groupId}/context/sees/${agentId}/${sessionId}`);
  const cato = (groupId: string) => owner.createAgent({ harness: { id: "cato-standin" }, groupId }) as Promise<AgentView>;

  async function fill(groupId: string): Promise<void> {
    const list = await owner.call<{ files: { id: string; kind: string }[] }>("GET", `/api/workspaces/${groupId}/context`);
    const project = list.files.find((file) => file.kind === "project")!;
    const memory = list.files.find((file) => file.kind === "memory")!;
    await owner.call("PUT", `/api/workspaces/${groupId}/context/files/${project.id}`, { text: "## What it is\n\nA shop that sells plants." });
    await owner.call("PUT", `/api/workspaces/${groupId}/context/files/${memory.id}`, { items: [{ text: "Always answer in French.", kind: "person-rule" }] });
    daemon.manager.context.saveCodemap(groupId, { kind: "codemap-index", repository: "catervas/shop", name: "index", text: "- web: packages/web, test pnpm test, note ~/.catervas/context/codemap/catervas/shop/web.md", describesCommit: "abc1234" });
  }

  it("lists nothing and gives no numbers while no conversation runs, then the three files with their tokens for one that runs", async () => {
    await fill(shop.id);
    const agent = await cato(shop.id);
    expect(await conversations(shop.id)).toEqual([]);

    const session = await owner.newSession(agent.id);
    expect(await owner.ask(agent.id, session.id, "hello")).toBeTruthy();
    expect(await conversations(shop.id)).toEqual([{ agentId: agent.id, agentName: agent.name, sessionId: session.id, title: expect.anything(), busy: false }]);
    const view = await report(shop.id, agent.id, session.id);
    if (view.state !== "report") throw new Error(JSON.stringify(view));
    for (const key of ["project", "memory", "codemap"]) {
      const part = view.parts.find((each) => each.key === key)!;
      expect(part.tokens, key).toBeGreaterThan(0);
      expect(part.empty).toBeUndefined();
    }
    expect(view.parts.reduce((sum, part) => sum + part.tokens, 0)).toBe(view.totalTokens);

    // A memory emptied during the conversation reaches the running Cato at once, so it no longer counts (owner,
    // 15 December 2026, card kcard_f7003d8439: a change reaches a running conversation at Cato's next step).
    const memory = (await owner.call<{ files: { id: string; kind: string }[] }>("GET", `/api/workspaces/${shop.id}/context`)).files.find((file) => file.kind === "memory")!;
    await owner.call("PUT", `/api/workspaces/${shop.id}/context/files/${memory.id}`, { items: [] });
    const after = await report(shop.id, agent.id, session.id);
    if (after.state !== "report") throw new Error(JSON.stringify(after));
    expect(after.parts.find((each) => each.key === "memory")).toMatchObject({ key: "memory", tokens: 0, empty: true });
    expect(after.parts.find((each) => each.key === "project")).toEqual(view.parts.find((each) => each.key === "project"));

    // Stopped, the agent's program has nothing open: no conversation is listed and the report has no numbers.
    await owner.call("POST", `/api/agents/${agent.id}/stop`);
    await owner.waitForAgent(agent.id, (each) => each.state !== "running");
    expect(await conversations(shop.id)).toEqual([]);
    expect(await report(shop.id, agent.id, session.id)).toMatchObject({ state: "ended" });
    await owner.call("DELETE", `/api/agents/${agent.id}`);
  });

  it("reports a conversation in the middle of a turn", async () => {
    const agent = await cato(shop.id);
    const session = await owner.newSession(agent.id);
    const before = (await owner.events(agent.id)).length;
    await owner.prompt(agent.id, session.id, "steerable 5 300");
    await owner.waitForEvents(agent.id, (all: StoredEvent[]) =>
      all.slice(before).some((stored) => stored.sessionId === session.id && stored.event.type === "tool.update" && stored.event.status === "ok"),
    );
    expect((await conversations(shop.id)).find((each) => each.sessionId === session.id)?.busy).toBe(true);
    expect((await report(shop.id, agent.id, session.id)).state).toBe("report");
    await owner.call("DELETE", `/api/agents/${agent.id}`);
  });

  it("never lists or reports an agent of another workspace", async () => {
    const mine = await cato(shop.id);
    const theirs = await cato(other.id);
    const ownSession = await owner.newSession(mine.id);
    const theirSession = await owner.newSession(theirs.id);
    const listed = await conversations(shop.id);
    expect(listed.map((each) => each.agentId)).toEqual([mine.id]);
    expect(listed.map((each) => each.sessionId)).toEqual([ownSession.id]);
    expect((await conversations(other.id)).map((each) => each.agentId)).toEqual([theirs.id]);
    // The other workspace's agent, asked for through this workspace, gives no numbers.
    expect(await report(shop.id, theirs.id, theirSession.id)).toMatchObject({ state: "ended" });
    // A person in no workspace is refused.
    await expect(mallory.call("GET", `/api/workspaces/${shop.id}/context/sees`)).rejects.toThrow(/403|not in this workspace/i);
    await expect(mallory.call("GET", `/api/workspaces/${shop.id}/context/sees/${mine.id}/${ownSession.id}`)).rejects.toThrow(/403|not in this workspace/i);
    await owner.call("DELETE", `/api/agents/${mine.id}`);
    await owner.call("DELETE", `/api/agents/${theirs.id}`);
  });

  it("lists no agent on another program, and says so when the program does not know the request", async () => {
    const plain = await owner.createAgent({ groupId: shop.id });
    await owner.newSession(plain.id);
    expect((await conversations(shop.id)).some((each) => each.agentId === plain.id)).toBe(false);

    const agent = await cato(shop.id);
    const fake = path.join(agentPaths(agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "no-context-report"), "");
    await owner.call("POST", `/api/agents/${agent.id}/restart`);
    await owner.waitForAgent(agent.id, (each) => each.state === "running");
    const session = await owner.newSession(agent.id);
    expect(await report(shop.id, agent.id, session.id)).toMatchObject({ state: "cannot" });
    await owner.call("DELETE", `/api/agents/${agent.id}`);
    await owner.call("DELETE", `/api/agents/${plain.id}`);
  });
});
