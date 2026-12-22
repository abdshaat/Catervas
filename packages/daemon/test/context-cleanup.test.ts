import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanupNeeds, CONTEXT_LIMITS, type ContextFile, type ContextProposal } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { ContextCenter, MOST_WAITING_FOR_ROOM, type ContextFaults, type ContextList, type ContextSettings } from "../src/context/context-center.js";
import { CLEANUP_GAP_MS, CLEANUP_JOB, CLEANUP_RETRY_MS, CLEANUP_SOURCE, ContextCleanup } from "../src/context/cleanup.js";
import { Store } from "../src/store.js";
import { proposalOrigin } from "../src/context/proposals.js";
import { Client, tempHome } from "./helpers.js";

/*
 * The job context-cleanup and the count of faults that repeat (card kcard_a3c2b48cfb, spec "Context center: each
 * project's context", "How the context improves itself", 5 and 7). The clean-up's proposals are made as the
 * run's agent makes them: through the workspace connector, with the run's conversation in the header.
 */

describe("when the clean-up starts, decided by code", () => {
  const file = (id: string, kind: ContextFile["kind"], characters: number) => ({ id, kind, text: "x".repeat(characters) });

  it("starts for a file within 10 % of its limit, and not for one at half its limit while the total is under 90 %", () => {
    expect(cleanupNeeds([file("m", "memory", 5_700), file("p", "project", 100)])).toEqual([{ id: "m", kind: "memory", characters: 5_700, limit: 6_000, why: "file" }]);
    expect(cleanupNeeds([file("m", "memory", 5_400)]).map((need) => need.id)).toEqual(["m"]);
    expect(cleanupNeeds([file("m", "memory", 5_399)])).toEqual([]);
    expect(cleanupNeeds([file("m", "memory", 2_000), file("p", "project", 2_000), file("i", "codemap-index", 2_000)])).toEqual([]);
  });

  it("starts for each file that takes proposals when the total is within 10 % of the shared limit, though no file is near its own", () => {
    const files = [file("p", "project", 3_590), file("m", "memory", 3_590), file("i", "codemap-index", 3_620), file("w", "workflow", 5_900)];
    expect(files.reduce((total, each) => total + (each.kind === "workflow" ? 0 : each.text.length), 0)).toBe(10_800);
    // The index is near its own limit too, but the program writes it, and the person writes the workflows.
    expect(cleanupNeeds(files)).toEqual([
      { id: "p", kind: "project", characters: 3_590, limit: 4_000, why: "total" },
      { id: "m", kind: "memory", characters: 3_590, limit: 6_000, why: "total" },
    ]);
    expect(cleanupNeeds([file("p", "project", 3_590), file("m", "memory", 3_590), file("i", "codemap-index", 3_610)])).toEqual([]);
  });

  it("lets a run propose only when the host found it is the run Catervas started of its own job", async () => {
    const never = async (): Promise<string | null> => null;
    expect(await proposalOrigin({ conversation: "s1", inRun: true, peer: null, lastMessage: never, contextJob: CLEANUP_JOB })).toEqual({ from: "job", job: CLEANUP_JOB, conversation: "s1" });
    expect(await proposalOrigin({ conversation: "s1", inRun: true, peer: null, lastMessage: never, contextJob: null })).toHaveProperty("refused");
    expect(await proposalOrigin({ conversation: "s1", inRun: true, peer: null, lastMessage: never })).toHaveProperty("refused");
  });
});

describe("context-cleanup on the installed version", () => {
  let home: string;
  let client: Client;
  let agent: AgentView;

  const context = (group: GroupView, path = "") => `/api/workspaces/${group.id}/context${path}`;
  const proposals = async (group: GroupView, state?: string) =>
    (await client.call<{ proposals: ContextProposal[] }>("GET", context(group, `/proposals${state ? `?state=${state}` : ""}`))).proposals;
  const memory = async (group: GroupView) => {
    const id = (await client.call<ContextList>("GET", context(group))).files.find((file) => file.kind === "memory")!.id;
    return client.call<ContextFile>("GET", context(group, `/files/${id}`));
  };
  const saveMemory = async (group: GroupView, items: { text: string; kind: string }[]) => {
    const file = await memory(group);
    return client.call<ContextFile>("PUT", context(group, `/files/${file.id}`), { items });
  };

  /** Call a tool of the workspace connector as the agent does, from the conversation named. */
  async function callTool(conversation: string, name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> {
    const plain = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, plain.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    const headers = Object.fromEntries(server.headers.map((header) => [header.name, header.name.toLowerCase() === "x-catervas-conversation" ? conversation : header.value]));
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError, text: result.content[0]!.text };
  }

  /** The conversation of the clean-up run Catervas started in the workspace, once the run has opened it. */
  async function cleanupConversation(group: GroupView): Promise<string> {
    const manager = client.daemon.manager;
    const runId = manager.context.contextJob(group.id, CLEANUP_JOB)?.runId;
    expect(runId).toBeTruthy();
    for (let tries = 0; tries < 200; tries++) {
      const found = [...manager.store.runSessions(agent.id)].find(([, run]) => run.runId === runId);
      if (found) return found[0];
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("The clean-up run opened no conversation.");
  }

  /** Items of this many characters each, which with their line prefix fill the memory to about `share` of its limit. */
  const fill = (count: number, share: number, kind = "trap") => {
    const prefix = "- [ctx_aaaaaaaa · trap · 2026-12-14] ".length;
    const each = Math.floor((CONTEXT_LIMITS.files.memory * share - (count - 1)) / count) - prefix;
    return Array.from({ length: count }, (_, index) => ({ text: `Item ${String(index).padStart(2, "0")}: ${"a".repeat(each - 9)}`, kind }));
  };

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("starts no clean-up for a memory at half its limit while the total is under 90 %", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Half" });
    agent = await client.createAgent({ name: "cato-half", groupId: group.id });
    const file = await saveMemory(group, fill(4, 0.5));
    expect(file.text.length).toBeGreaterThan(2_900);
    expect(file.text.length).toBeLessThanOrEqual(3_000);
    expect((await client.call<ContextList>("GET", context(group))).sizes.alwaysLoaded.characters).toBeLessThan(0.9 * CONTEXT_LIMITS.alwaysLoadedTotal);
    expect(client.daemon.manager.context.contextJob(group.id, CLEANUP_JOB)).toBeNull();
    expect(client.daemon.manager.contextCleanup.check(group.id)).toEqual({ skipped: "No file is near its limit." });
    expect(await proposals(group)).toEqual([]);
  });

  it("starts a clean-up for a memory at 95 % of its limit, whose proposals change single items and wait until the person approves them", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Full" });
    agent = await client.createAgent({ name: "cato-full", groupId: group.id });
    const saved = await saveMemory(group, fill(7, 0.95));
    expect(saved.text.length).toBeGreaterThanOrEqual(0.95 * CONTEXT_LIMITS.files.memory - 5);
    expect(saved.text.length).toBeLessThanOrEqual(CONTEXT_LIMITS.files.memory);

    // Catervas made its own job, switched off so that it never wakes on its schedule, and started one run of it.
    const kept = client.daemon.manager.context.contextJob(group.id, CLEANUP_JOB)!;
    expect(kept.runId).toBeTruthy();
    expect(kept.files).toEqual({ [saved.id]: saved.text.length });
    const job = client.daemon.manager.jobBook.detail(kept.jobId);
    expect(job.name).toBe(CLEANUP_JOB);
    expect(job.on).toBe(false);
    const step = job.steps.find((each) => each.kind === "task")!;
    for (const item of saved.items!) expect(step.instructions).toContain(item.id);
    expect(step.instructions).toMatch(/Never add an item, and never write a new text for a whole file/);

    const conversation = await cleanupConversation(group);
    const [first, second, third] = saved.items!;
    // A join: the item kept gets one text, and the other is removed with a reason that names it.
    const join = JSON.parse(
      (await callTool(conversation, "propose_context_change", { file: "memory", action: "change", item: first!.id, kind: "trap", text: "Items 00 and 01 say the same: keep one.", reason: "Items 00 and 01 say the same thing.", evidence: `${first!.id} and ${second!.id}` })).text,
    );
    expect(join.state).toBe("waiting");
    const removal = JSON.parse(
      (await callTool(conversation, "propose_context_change", { file: "memory", action: "remove", item: second!.id, kind: "trap", reason: `Joined into ${first!.id}`, evidence: `${first!.id} and ${second!.id}` })).text,
    );
    expect(removal.state).toBe("waiting");
    // The clean-up never adds an item, and works only on the files it was started for.
    const add = await callTool(conversation, "propose_context_change", { file: "memory", action: "add", kind: "trap", text: "A new lesson.", reason: "x", evidence: "y" });
    expect(add.isError).toBe(true);
    expect(add.text).toMatch(/never adds an item/);
    const project = await callTool(conversation, "propose_context_change", { file: "project", action: "add", kind: "project-fact", text: "## Users\n\nShops.", reason: "x", evidence: "y" });
    expect(project.isError).toBe(true);

    const waiting = await proposals(group, "waiting");
    expect(waiting.map((proposal) => [proposal.action, proposal.item, proposal.source])).toEqual([
      ["change", first!.id, CLEANUP_SOURCE],
      ["remove", second!.id, CLEANUP_SOURCE],
    ]);
    // The file stays as it was until the person decides.
    const before = await memory(group);
    expect(before.version).toBe(saved.version);
    expect(before.text).toBe(saved.text);
    // A second check starts no second run while the clean-up's proposals wait.
    expect(client.daemon.manager.contextCleanup.check(group.id)).toEqual({ skipped: "Proposals of the last clean-up still wait for the person." });

    await client.call("POST", context(group, `/proposals/${join.proposal}/approve`));
    await client.call("POST", context(group, `/proposals/${removal.proposal}/approve`));
    const after = await memory(group);
    expect(after.items!.map((item) => item.id)).toEqual([first!.id, third!.id, ...saved.items!.slice(3).map((item) => item.id)]);
    expect(after.items![0]!.text).toBe("Items 00 and 01 say the same: keep one.");
    // Under the limit's band again, and no new run within a day of the last.
    expect(client.daemon.manager.contextCleanup.needs(group.id)).toEqual([]);
  });

  it("with 'Accept lessons by themselves' on, approves small removals by itself, but waits once the clean-up removes more than 20 % of the file", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Accepting" });
    agent = await client.createAgent({ name: "cato-accept", groupId: group.id });
    expect((await client.call<ContextSettings>("PUT", context(group, "/settings"), { acceptLessons: true })).acceptLessons).toBe(true);
    const items = fill(12, 0.95);
    items[11] = { ...items[11]!, kind: "person-rule" };
    const saved = await saveMemory(group, items);
    const conversation = await cleanupConversation(group);
    const remove = async (index: number, kind = "trap") =>
      JSON.parse((await callTool(conversation, "propose_context_change", { file: "memory", action: "remove", item: saved.items![index]!.id, kind, reason: "It no longer holds.", evidence: "Commit 1a2b3c4 removed that code." })).text);

    // Each removal alone takes about 8 % of the file, under the 20 % of the rule for one proposal.
    const one = await remove(0);
    expect(one.state).toBe("approved");
    expect((saved.text.split("\n")[0]!.length + 1) / saved.text.length).toBeLessThan(0.1);
    expect((await remove(1)).state).toBe("approved");
    const third = await remove(2);
    expect(third.state).toBe("waiting");
    expect(third.message).toMatch(/clean-up removes more than 20 %/);
    const left = await memory(group);
    expect(left.items!.length).toBe(10);
    expect((saved.text.length - left.text.length) / saved.text.length).toBeLessThanOrEqual(0.2);

    // A person's rule waits, even when the proposal names it a trap.
    await client.call("POST", context(group, `/proposals/${third.proposal}/refuse`));
    const rule = await remove(11, "trap");
    expect(rule.state).toBe("waiting");
    expect(rule.message).toMatch(/person's rule/);
  });

  it("refuses the clean-up's proposals from any other run or conversation", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Other" });
    agent = await client.createAgent({ name: "cato-other", groupId: group.id });
    const saved = await saveMemory(group, fill(7, 0.95));
    const kept = client.daemon.manager.context.contextJob(group.id, CLEANUP_JOB)!;
    await cleanupConversation(group);
    // The same job run by hand is not the run Catervas started, so its conversation cannot propose.
    const before = new Set(client.daemon.manager.store.runSessions(agent.id).keys());
    for (let tries = 0; tries < 200 && client.daemon.manager.jobs.goingRun(kept.jobId); tries++) await new Promise((resolve) => setTimeout(resolve, 50));
    client.daemon.manager.jobBook.runNow(kept.jobId);
    let other: string | undefined;
    for (let tries = 0; tries < 200 && !other; tries++) {
      other = [...client.daemon.manager.store.runSessions(agent.id).keys()].find((session) => !before.has(session));
      if (!other) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const answer = await callTool(other!, "propose_context_change", { file: "memory", action: "remove", item: saved.items![0]!.id, kind: "trap", reason: "x", evidence: "y" });
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/run of a job or a loop cannot propose/);
  });
});

describe("when a clean-up starts again", () => {
  const LIMIT = CONTEXT_LIMITS.files.memory;
  /** An item of a sixth of this share of the memory, with its line's prefix. */
  const sixth = (share: number) => Math.floor((share * LIMIT) / 6) - 40;
  const SIX = ["one", "two", "three", "four", "five", "six"];
  const item = (subject: string, length: number) => ({ kind: "trap", text: `${subject} ${`${subject}part `.repeat(120)}`.slice(0, length) });

  /** A clean-up over a store of its own, with a book that only counts its runs, and a clock and wake-ups the test moves. */
  function setUp() {
    const home = tempHome();
    const store = new Store(path.join(home, "catervas.db"));
    store.saveGroup({ id: "grp_one", ownerId: "local", name: "One", connectors: [], skills: [], github: null } as never);
    const clock = { now: Date.UTC(2026, 11, 22, 3) };
    const runs: { id: string; state: string }[] = [];
    const wakes = new Map<string, number>();
    let wake: (key: string) => void = () => {};
    const context = new ContextCenter(store.context, { now: () => clock.now });
    const cleanup = new ContextCleanup(
      context,
      {
        book: {
          create: () => ({ id: "w_1" }),
          save: () => ({ id: "w_1" }),
          list: () => (runs.length > 0 ? [{ id: "w_1" }] : []),
          runNow: () => runs[runs.push({ id: `run_${runs.length + 1}`, state: "going" }) - 1],
          runs: () => runs,
        } as never,
        runner: () => "agt_one",
        wakeupsFor: (_scope, onWake) => {
          wake = onWake;
          return { set: (key, at) => void wakes.set(key, at), clear: (key) => void wakes.delete(key), has: (key) => wakes.has(key), keys: () => [...wakes.keys()], start: () => {}, close: () => {} };
        },
      },
      { now: () => clock.now },
    );
    const memory = () => context.byName("grp_one", "memory", "memory")!;
    /** Move the clock to the wake-up that is set, and let it go off. */
    const sleep = () => {
      const at = wakes.get("grp_one");
      expect(at).toBeDefined();
      clock.now = at!;
      wakes.delete("grp_one");
      wake("grp_one");
    };
    const close = () => {
      store.close();
      fs.rmSync(home, { recursive: true, force: true });
    };
    return { context, cleanup, runs, wakes, clock, memory, sleep, close };
  }

  it("tries a run that failed again after six hours, and a finished one only after a day", () => {
    const { context, runs, wakes, clock, memory, sleep, close } = setUp();
    try {
      const begun = clock.now;
      context.save("grp_one", memory().id, { items: SIX.map((subject) => item(subject, sixth(0.95))) }, "Owner");
      expect(runs).toHaveLength(1);
      runs[0]!.state = "failed";
      sleep();
      expect(clock.now - begun).toBe(CLEANUP_RETRY_MS);
      expect(runs).toHaveLength(2);
      runs[1]!.state = "done";
      sleep();
      // The second run is six hours old: not a day yet, so a look is set for then.
      expect(runs).toHaveLength(2);
      sleep();
      expect(clock.now - begun).toBe(CLEANUP_RETRY_MS + CLEANUP_GAP_MS);
      expect(runs).toHaveLength(3);
      // Once the memory is small again, no look is set.
      runs[2]!.state = "done";
      context.save("grp_one", memory().id, { items: [] }, "Owner");
      sleep();
      expect(runs).toHaveLength(3);
      expect(wakes.size).toBe(0);
    } finally {
      close();
    }
  });

  it("starts for a lesson that finds no room in a file that is not near its limit yet", () => {
    const { context, cleanup, runs, memory, close } = setUp();
    try {
      context.save("grp_one", memory().id, { items: SIX.map((subject) => item(subject, sixth(0.88))) }, "Owner");
      expect(runs).toHaveLength(0);
      const waits = context.propose("grp_one", { file: memory().id, action: "add", kind: "trap", text: item("seven", 960).text, reason: "r", evidence: "e", source: "thread s1" });
      expect(waits.state).toBe("waiting");
      expect(runs).toHaveLength(1);
      expect(cleanup.needs("grp_one").map((need) => need.id)).toEqual([memory().id]);
    } finally {
      close();
    }
  });

  it("refuses the lesson after the last that may wait for room", () => {
    const { context, memory, close } = setUp();
    try {
      context.save("grp_one", memory().id, { items: SIX.map((subject) => item(subject, sixth(0.99))) }, "Owner");
      const propose = (n: number) => context.propose("grp_one", { file: memory().id, action: "add", kind: "trap", text: item(`lesson${String.fromCharCode(97 + n)}`, 900).text, reason: "r", evidence: "e", source: "thread s1" });
      for (let n = 0; n < MOST_WAITING_FOR_ROOM; n++) expect(propose(n).state).toBe("waiting");
      expect(() => propose(MOST_WAITING_FOR_ROOM)).toThrow(/can hold at most 6,000 characters/);
    } finally {
      close();
    }
  });
});

describe("the count of faults that repeat", () => {
  let home: string;
  let client: Client;

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
  });

  afterAll(async () => {
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("rises by one when a second conversation hits the same recorded fault, and only in that workspace", async () => {
    const shop = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const blog = await client.call<GroupView>("POST", "/api/groups", { name: "Blog" });
    const context = client.daemon.manager.context;
    const faults = (group: GroupView) => client.call<ContextFaults>("GET", `/api/workspaces/${group.id}/context/faults`);
    const fault = "verify catervas/shop: billing.test.ts";

    expect(context.recordFault(shop.id, { fault, conversation: "s1", text: "billing.test.ts failed: the tests need Docker.", source: "verify" })).toBe(true);
    expect((await faults(shop)).repeats).toBe(0);
    expect(context.recordFault(shop.id, { fault, conversation: "s2", text: "billing.test.ts failed again." })).toBe(true);
    expect((await faults(shop)).repeats).toBe(1);
    // The same conversation hitting it again counts once, and another fault adds nothing until it repeats.
    expect(context.recordFault(shop.id, { fault, conversation: "s2" })).toBe(false);
    context.recordFault(shop.id, { fault: "verify catervas/shop: lint", conversation: "s2" });
    const listed = await faults(shop);
    expect(listed.repeats).toBe(1);
    expect(listed.faults.find((each) => each.fault === fault)).toMatchObject({ conversations: 2, text: "billing.test.ts failed again." });
    expect((await client.call<ContextList>("GET", `/api/workspaces/${shop.id}/context`)).repeatedFaults).toBe(1);

    context.recordFault(blog.id, { fault, conversation: "s3" });
    expect((await faults(blog)).repeats).toBe(0);
    expect((await faults(shop)).repeats).toBe(1);
    expect(() => context.recordFault(shop.id, { fault: " ", conversation: "s4" })).toThrow(/needs its key/);
  });
});
