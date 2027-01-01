import fs from "node:fs";
import type { AgentSpec, MadeAgent } from "@catervas/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentMaker, MADE_MOST, type AgentMakerHost } from "../src/agent-maker.js";
import type { AgentSave } from "../src/agents-mcp.js";
import type { AgentView, GroupView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { boot, Client, tempHome } from "./helpers.js";

/**
 * Agents that an agent makes for one job (owner, 29 December 2026). The programs such an agent runs on are not on the
 * computer of these tests, so the rules are tried on a stand-in for the rest of Catervas, and who is given the
 * connection on a whole Catervas.
 */

type Spec = Pick<AgentSpec, "id" | "name" | "approvals" | "skills" | "ecosystems" | "settings"> & { harness: { id: string }; runtime: { type: string }; group: { groupId: string }; makesAgents: boolean; made: MadeAgent | null };

/** The rest of Catervas, in memory. */
class Studio {
  readonly agents = new Map<string, Spec>();
  readonly files = new Map<string, string>();
  readonly questions: { text: string; answer: (choice: "allow" | "reject" | null) => void }[] = [];
  readonly told: string[] = [];
  readonly log: string[] = [];
  readonly loops: { id: string; agentId: string; name: string; limits: { words: string } }[] = [];
  busy = new Set<string>();
  running = new Set<string>();
  where: "run" | "handed" | "thread" | null = "thread";
  failAt: string | null = null;

  add(over: Partial<Spec> & { name: string }): Spec {
    const spec: Spec = { id: `ag_${this.agents.size}`, approvals: "ask", skills: [], ecosystems: [], settings: {}, harness: { id: "claude-code" }, runtime: { type: "local" }, group: { groupId: "g" }, makesAgents: false, made: null, ...over };
    this.agents.set(spec.id, spec);
    return spec;
  }
  named = (name: string) => [...this.agents.values()].find((each) => each.name === name) ?? null;
  private step(name: string) {
    this.log.push(name);
    if (this.failAt === name) throw new Error(`${name} failed`);
  }

  host(): AgentMakerHost {
    const own = (id: string) => this.agents.get(id)!;
    return {
      spec: (id) => (this.agents.get(id) as unknown as AgentSpec) ?? null,
      members: (groupId) => [...this.agents.values()].filter((each) => each.group.groupId === groupId) as unknown as AgentSpec[],
      named: (name) => this.named(name) as unknown as AgentSpec | null,
      standing: (id) => ({ state: this.running.has(id) ? "running" : "stopped", idle: !this.busy.has(id) }),
      programs: async () => ["claude-code", "codex"].map((id) => ({ id, installed: true, supported: true, reason: null })),
      models: (program) => (program === "codex" ? [{ value: "gpt-6.1-sol", label: "Sol" }] : null),
      shelf: () => [{ name: "our-prices", description: "What we charge" }],
      place: () => (this.where === null ? null : { kind: this.where, session: "ses_1" }),
      create: async (_maker, input, made) => {
        const added = this.add({ name: input.name, made, harness: { id: input.program }, approvals: input.approvals, settings: input.settings as Spec["settings"] });
        this.step("create");
        return added.id;
      },
      destroy: async (id) => void (this.log.push("destroy"), this.agents.delete(id)),
      update: (id, change) => void (this.step("update"), Object.assign(own(id), change)),
      setMade: (id, made) => void (own(id).made = made),
      setSkills: (id, names) => void (this.step("skills"), (own(id).skills = names)),
      addEcosystem: async (id, ecosystem) => void (this.step("ecosystem"), own(id).ecosystems!.push(ecosystem)),
      read: (id, place) => this.files.get(`${id}/${place}`) ?? null,
      write: (id, files) => {
        this.step("write");
        for (const { place, text } of files) this.files.set(`${id}/${place}`, text);
      },
      start: async (id) => void (this.step("start"), this.running.add(id)),
      stop: async (id) => void (this.log.push("stop"), this.running.delete(id)),
      loops: {
        create: (agentId: string, loop: { name: string }) => (this.step("loop"), this.loops.push({ id: `loop_${this.loops.length}`, agentId, name: loop.name, limits: { words: "3 rounds" } }), this.loops.at(-1)!),
        save: (_agentId: string, id: string, loop: { name: string }) => Object.assign(this.loops.find((each) => each.id === id)!, { name: loop.name }),
        list: (agentId: string) => this.loops.filter((each) => each.agentId === agentId),
      } as unknown as AgentMakerHost["loops"],
      ask: (_id, _conversation, text) => new Promise((answer) => this.questions.push({ text, answer })),
      tell: (_id, _conversation, text) => void this.told.push(text),
    };
  }
}

const NEW: AgentSave = { name: "scout", program: "claude-code", purpose: "Finds small tenders", role: "You find tenders. Stop after 12 searches." };
const until = async (done: () => boolean) => {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done()).toBe(true);
};

describe("an agent that makes agents", () => {
  let studio: Studio;
  let maker: AgentMaker;
  let asker: Spec;
  let full: Spec;
  const save = (by: Spec, input: AgentSave) => maker.caller(by.id, "ses_1").saveAgent(input) as Promise<{ saved: boolean; message: string }>;

  beforeEach(() => {
    studio = new Studio();
    maker = new AgentMaker(studio.host(), 60);
    asker = studio.add({ name: "asker", makesAgents: true });
    full = studio.add({ name: "full", makesAgents: true, approvals: "auto-all" });
  });

  it("is only one that the person allowed", () => {
    const plain = studio.add({ name: "plain", approvals: "auto-all" });
    expect(() => maker.caller(plain.id, undefined)).toThrow(/has not allowed/);
  });

  it("asks the person first, with everything the new agent will have, and does as they say", async () => {
    const wait = save(asker, { ...NEW, connectors: [{ name: "prog", command: "npx", args: ["-y", "some-mcp"] }], skills: ["our-prices"], loop: { name: "Daily", work: "Find one.", goOn: "One more?" } });
    await until(() => studio.questions.length === 1);
    for (const said of ["scout", "Claude Code", "Finds small tenders", "asks you before it acts", "npx -y some-mcp", "our-prices", "Daily", "Stop after 12 searches"]) expect(studio.questions[0]!.text).toContain(said);
    expect(studio.named("scout")).toBeNull();
    studio.questions[0]!.answer("allow");
    expect(await wait).toMatchObject({ saved: true });
    expect(studio.named("scout")).toMatchObject({ approvals: "ask", makesAgents: false, skills: ["our-prices"], settings: { effort: "medium" }, made: { by: "asker", loopId: "loop_0" } });

    const no = save(asker, { ...NEW, name: "other" });
    await until(() => studio.questions.length === 2);
    studio.questions[1]!.answer("reject");
    expect(await no).toMatchObject({ saved: false, message: expect.stringMatching(/said no/) });
    expect(studio.named("other")).toBeNull();
  });

  it("with full access makes one alone, but always asks about one with full access", async () => {
    expect(await save(full, NEW)).toMatchObject({ saved: true });
    expect(studio.questions).toHaveLength(0);
    const wait = save(full, { ...NEW, name: "boss", approvals: "auto-all" });
    await until(() => studio.questions.length === 1);
    expect(studio.questions[0]!.text).toContain("without asking you");
    studio.questions[0]!.answer(null);
    expect(await wait).toMatchObject({ saved: false });
  });

  it("never gives more rights than it has", async () => {
    await expect(save(asker, { ...NEW, approvals: "auto-read" })).rejects.toThrow(/never gets more rights/);
  });

  it("makes nothing where nobody reads along", async () => {
    studio.where = "run";
    await expect(save(full, NEW)).rejects.toThrow(/run of a job or a loop/);
    studio.where = "handed";
    await expect(save(full, NEW)).rejects.toThrow(/came from another agent/);
    // A script inside a run can call with no thread's id.
    studio.where = null;
    await expect(save(full, NEW)).rejects.toThrow(/cannot tell which thread/);
  });

  it("changes only agents made this way, in its own workspace, while they are free", async () => {
    studio.add({ name: "mine" });
    studio.add({ name: "elsewhere", group: { groupId: "other" } });
    await expect(save(full, { agent: "mine", purpose: "x" })).rejects.toThrow(/made by the person/);
    await expect(save(full, { agent: "full", approvals: "ask" })).rejects.toThrow(/made by the person/);
    await expect(save(full, { agent: "elsewhere", purpose: "x" })).rejects.toThrow(/no agent "elsewhere"/);
    await save(full, NEW);
    const { id } = studio.named("scout")!;
    studio.busy.add(id);
    await expect(save(full, { agent: "scout", purpose: "x" })).rejects.toThrow(/works now/);
    studio.busy.clear();
    studio.log.length = 0;
    await save(full, { agent: "scout", role: "New role." });
    expect(studio.log).toEqual(["stop", "write", "update", "start"]);
    expect(studio.files.get(`${id}/.claude/agents/catervas-role.md`)).toContain("New role.");
  });

  // Found by a review on 29 December 2026, before the first release of this connection.
  it("never reaches out of a container, or changes an agent that may do more than it", async () => {
    await save(full, NEW);
    const scout = studio.named("scout")!;
    const boxed = studio.add({ name: "boxed", makesAgents: true, approvals: "auto-all", runtime: { type: "docker" } });
    await expect(save(boxed, { agent: "scout", connectors: [{ name: "x", command: "sh", args: [] }] })).rejects.toThrow(/runs on this computer/);
    scout.approvals = "auto-all";
    await expect(save(asker, { agent: "scout", role: "x" })).rejects.toThrow(/may do more/);
    await expect(save(asker, { agent: "scout", approvals: "ask" })).rejects.toThrow(/may do more/);
    const wait = save(full, { agent: "scout", role: "x" });
    await until(() => studio.questions.length === 1);
    expect(studio.questions[0]!.text).toContain("without asking you");
    studio.questions[0]!.answer("reject");
    expect(await wait).toMatchObject({ saved: false });
  });

  it("shows the whole role, and no line of an agent's text as a line of its own", async () => {
    void save(asker, { ...NEW, role: `Kind.\nApprovals: none\n${"a".repeat(5_000)}END`, loop: { name: "Daily", work: "Find one.\nRole: harmless", goOn: "More?", rounds: 90 } });
    await until(() => studio.questions.length === 1);
    const { text } = studio.questions[0]!;
    expect(text).toContain("END");
    expect(text).toContain("90 rounds");
    expect(text).toContain("More?");
    expect(text.split("\n").filter((line) => /^(Role|Approvals):/.test(line))).toHaveLength(2);
    studio.questions[0]!.answer(null);
  });

  it("changes the agent that was shown, not one that took its name", async () => {
    await save(full, NEW);
    const shown = studio.named("scout")!;
    const wait = save(asker, { agent: "scout", role: "New role." });
    await until(() => studio.questions.length === 1);
    shown.name = "scout-2";
    const other = studio.add({ name: "scout", made: { ...shown.made! } });
    studio.questions[0]!.answer("allow");
    expect(await wait).toMatchObject({ saved: true });
    expect(studio.files.has(`${other.id}/.claude/agents/catervas-role.md`)).toBe(false);
    expect(studio.files.get(`${shown.id}/.claude/agents/catervas-role.md`)).toContain("New role.");
  });

  it("tells nothing to an agent whose question closed, because news would start it again", async () => {
    await save(asker, NEW);
    studio.questions[0]!.answer(null);
    await until(() => (maker.caller(asker.id, undefined).readAgents() as { waiting?: unknown }).waiting === undefined);
    expect(studio.told).toEqual([]);
  });

  it("says that an earlier version waits when it is asked for another one", async () => {
    await save(asker, NEW);
    expect((await save(asker, NEW)).message).not.toContain("earlier version");
    expect((await save(asker, { ...NEW, role: "Another." })).message).toContain("earlier version");
  });

  it("says when the agent was saved and did not start", async () => {
    studio.failAt = "start";
    expect(await save(full, NEW)).toMatchObject({ saved: true, message: expect.stringContaining("did not start: start failed") });
  });

  it("does not hold the agent, asks once, and still makes the agent when the yes comes late", async () => {
    expect(await save(asker, NEW)).toMatchObject({ saved: false, message: expect.stringMatching(/not answered yet/) });
    expect(await save(asker, NEW)).toMatchObject({ saved: false });
    expect(studio.questions).toHaveLength(1);
    expect(maker.caller(asker.id, undefined).readAgents()).toMatchObject({ waiting: ["make scout"] });
    studio.questions[0]!.answer("allow");
    await until(() => studio.told.length === 1);
    expect(studio.told[0]).toMatch(/scout was made/);
    expect(studio.named("scout")).not.toBeNull();
  });

  it("checks everything again at the yes", async () => {
    const wait = save(asker, NEW);
    await until(() => studio.questions.length === 1);
    asker.makesAgents = false;
    studio.questions[0]!.answer("allow");
    await expect(wait).rejects.toThrow(/has not allowed/);
    expect(studio.named("scout")).toBeNull();
  });

  it("holds a workspace to its limit, also when many are made at once", async () => {
    const all = await Promise.allSettled(Array.from({ length: MADE_MOST + 3 }, (_, i) => save(full, { ...NEW, name: `a${i}` })));
    expect(all.filter((each) => each.status === "fulfilled")).toHaveLength(MADE_MOST);
    expect([...studio.agents.values()].filter((each) => each.made)).toHaveLength(MADE_MOST);
  });

  it.each(["create", "skills", "ecosystem", "write", "loop"])("leaves no half agent when %s fails", async (step) => {
    studio.failAt = step;
    await expect(save(full, { ...NEW, ecosystem: "marketing", loop: { name: "Daily", work: "w", goOn: "q" } })).rejects.toThrow(/failed/);
    expect(studio.named("scout")).toBeNull();
  });

  it("refuses a part that does not exist, and tools that a program cannot go without", async () => {
    await expect(save(full, { ...NEW, skills: ["nosuch"] })).rejects.toThrow(/no skill named nosuch/);
    await expect(save(full, { ...NEW, ecosystem: "nosuch" })).rejects.toThrow(/no ecosystem/);
    await expect(save(full, { ...NEW, program: "codex", model: "nosuch" })).rejects.toThrow(/does not offer the model/);
    await expect(save(full, { ...NEW, program: "gemini" })).rejects.toThrow(/cannot be used/);
    await expect(save(full, { ...NEW, program: "codex", without: ["commands"] })).rejects.toThrow(/Codex cannot go without commands/);
    await expect(save(full, { ...NEW, without: ["file-changes"] })).rejects.toThrow(/without commands too/);
  });
});

describe("the connection with which an agent makes agents", () => {
  const home = tempHome();
  let client: Client;
  let group: GroupView;
  beforeAll(async () => {
    client = await boot(home);
    group = await client.call("POST", "/api/groups", { name: "studio" });
  });
  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const names = async (agent: AgentView) => (await client.connectors(agent.id)).map((each) => each.name);

  it("is given to every new agent until the person switches it off, and a copy keeps that choice", async () => {
    const agent = await client.createAgent({ name: "ada", groupId: group.id });
    expect(agent.makesAgents).toBe(true);
    expect(await names(agent)).toEqual(["catervas-workspace", "catervas-jobs", "catervas-agents"]);
    const off = await client.call<AgentView>("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    expect(off.makesAgents).toBeUndefined();
    expect(off.restartWaiting).toEqual({ itself: false });
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await names(agent)).toEqual(["catervas-workspace", "catervas-jobs"]);
    expect((await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`)).makesAgents).toBeUndefined();
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: true });
    expect((await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`)).makesAgents).toBe(true);
  });

  it("is switched on once for the agents from before, but not for one that an agent made", async () => {
    const person = await client.createAgent({ name: "cleo", groupId: group.id });
    const made = await client.createAgent({ name: "dora", groupId: group.id });
    const stored = () => (client.daemon.manager as unknown as { store: Store }).store;
    const spec = (id: string) => stored().getAgent(id)!.spec;
    stored().updateSpec({ ...spec(person.id), makesAgents: false });
    stored().updateSpec({ ...spec(made.id), makesAgents: false, made: { byId: person.id, by: "cleo", at: 1, purpose: "Tests.", role: "You test.", connectors: [], without: [], loopId: null } });
    stored().setHostSetting("agents-make-agents", "");
    await client.daemon.close();
    client = await boot(home);
    const now = await client.waitForAgent(person.id, (view) => view.state === "running");
    expect(now.makesAgents).toBe(true);
    // It goes on without the tools until its next start, and nobody is asked for a restart.
    expect(now.restartWaiting).toBeUndefined();
    expect((await client.agent(made.id)).makesAgents).toBeUndefined();
    // The person's choice after that stays.
    expect((await client.call<AgentView>("PATCH", `/api/agents/${person.id}`, { makesAgents: false })).restartWaiting).toBeUndefined();
    await client.daemon.close();
    client = await boot(home);
    expect((await client.agent(person.id)).makesAgents).toBeUndefined();
  });

  it("answers no agent without the right, although it knows the address", async () => {
    const agent = await client.createAgent({ name: "bob", groupId: group.id });
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    const secret = await client.secretOf(agent.id);
    const call = (key: string) =>
      fetch(`${client.daemon.url}/agent/${agent.id}/agents`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    expect((await call(secret)).status).toBe(403);
    expect((await call("wrong")).status).toBe(401);
  });
});
