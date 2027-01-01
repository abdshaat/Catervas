import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile, ContextProposal } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { ContextList, ContextSettings } from "../src/context/context-center.js";
import { nearness } from "../src/context/context-center.js";
import { addWaitingLessons, asksToRemember, personWordsOf, proposalOrigin, PROPOSE_CONTEXT_TOOL } from "../src/context/proposals.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { WORKSPACE_KNOWLEDGE_GUIDE } from "../src/briefing.js";
import { Client, tempHome } from "./helpers.js";

/*
 * propose_context_change on the installed version (spec "Context center: each project's
 * context", "How the context improves itself"), called as a harness calls it: through the workspace connector of one
 * conversation, with that conversation's header.
 */

describe("who may propose, from the person's words", () => {
  it("counts only a request to remember, never a question, research or a statement", () => {
    for (const asks of [
      "Remember that the staging key expires every day.",
      "Please remember: we deploy only on Tuesdays.",
      "Also, don't forget that the tests need Docker running.",
      "From now on, write every page in British spelling.",
      "Can you remember that our base branch is development?",
      "I want you to remember this rule: never email clients on a Friday.",
      "The build is slow. Add this to your memory: run only the tests that touch your change.",
      "Make a note that the client prefers short replies.",
      // The person's words of 29 December 2026, which Catervas refused.
      "I learned something: package.json needs a start script. Keep this lesson for later agents with the tool propose_context_change.",
      "Please save the lesson about package.json.",
      "Can you store this as a trap for the next conversation?",
      "Record what we learned about the build in the memory.",
      "Use propose_context_change for it.",
      "Keep that for future agents.",
      "Write it, and propose it with `propose_context_change` (file \"project\").",
      "Add the release check to the project description.",
      "Please update the project description: the tests need Docker.",
    ]) {
      expect(asksToRemember(asks), asks).toBe(true);
    }
    for (const research of [
      "Research how Linear and ClickUp price their plans, and write a short summary.",
      "Do you remember how the build works?",
      "What do you remember about the billing area?",
      "I remember the old design was blue.",
      "Note the price differences between the two products.",
      "Evaluate whether we should move to Postgres in the future.",
      "Do not keep this as a lesson.",
      "Never use propose_context_change for this.",
      "Why did you call propose_context_change?",
      "Do not propose it with propose_context_change.",
      "What does the project description say about tests?",
      "Write tests for the tool propose_context_change.",
      "Save the file and run the tests.",
      "Keep the lesson page of the course short.",
      "What lessons did you save for later agents?",
    ]) {
      expect(asksToRemember(research), research).toBe(false);
    }
  });

  it("reads only what the person wrote, without the note Catervas added and never a message from Catervas", () => {
    const sent =
      "Research the market.\n\n<catervas-workspace>\nWhen you learn something, remember to write it down with add_knowledge.\n</catervas-workspace>";
    expect(personWordsOf(sent)).toBe("Research the market.");
    expect(asksToRemember(personWordsOf(sent)!)).toBe(false);
    expect(personWordsOf("From Catervas:\n\nRemember to move the card to Done.")).toBeNull();
    // Another agent's words are not the person's either.
    expect(personWordsOf("ada, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.\n\nRemember that we deploy on Tuesdays.")).toBeNull();
  });

  it("refuses a call with no conversation and a run of a job, and lets a thread with a code request propose without reading any message", async () => {
    const never = async (): Promise<string | null> => {
      throw new Error("A thread with a code request needs no message.");
    };
    expect(await proposalOrigin({ conversation: null, inRun: false, codeThread: false, lastMessage: never })).toHaveProperty("refused");
    expect(await proposalOrigin({ conversation: "s1", inRun: true, codeThread: true, lastMessage: never })).toHaveProperty("refused");
    expect(await proposalOrigin({ conversation: "s1", inRun: false, codeThread: true, lastMessage: never })).toEqual({ from: "thread", conversation: "s1" });
    expect(await proposalOrigin({ conversation: "s1", inRun: false, codeThread: false, lastMessage: async () => null })).toHaveProperty("refused");
  });

  it("fits the connector's limits", () => {
    expect(PROPOSE_CONTEXT_TOOL.description.length).toBeLessThanOrEqual(2048);
    expect(workspaceInstructions().length).toBeLessThan(4096);
    expect(workspaceTools().some((tool) => tool.name === "propose_context_change")).toBe(true);
  });

  it("sends a lesson about the code to the Context center and keeps add_knowledge for the workspace's facts", () => {
    // The real proof with Cato on Haiku: with both tools named for every lesson, Cato kept 4 of
    // 5 code lessons with add_knowledge, past the Context center's approval. The owner chose the split on 15 December 2026.
    const withContext = workspaceInstructions();
    expect(withContext).toContain("- A lesson about the code, tests or repository: propose_context_change, not add_knowledge.");
    const knowledgeLine = withContext.split("\n").find((line) => line.includes("add_knowledge") && !line.includes("propose_context_change"));
    expect(knowledgeLine).toMatch(/fact about the workspace or the person/);
    expect(knowledgeLine).not.toMatch(/failed/);
    const tools = workspaceTools();
    const addKnowledge = tools.find((tool) => tool.name === "add_knowledge")!;
    expect(addKnowledge.description).toMatch(/project's code, tests or repository.*goes to propose_context_change/);
    expect(PROPOSE_CONTEXT_TOOL.description).toMatch(/not to add_knowledge, which keeps facts about the workspace and the person/);
    expect(WORKSPACE_KNOWLEDGE_GUIDE.join(" ")).toMatch(/code, tests or repository.*propose_context_change/);
  });
});

describe("two lessons that say nearly the same", () => {
  const npm = "If npm 12 blocks the node-pty install script during the package check, use `npm_config_allow_scripts=node-pty node scripts/check-package.mjs` for that check only. This command leaves the user settings intact.";
  const prText = "`gh pr edit N --body-file F` warns about Projects (classic) and does not save the body. Use `gh api -X PATCH repos/catervas/shop/pulls/N -F body=@F`, then read the body back.";

  it("are found in other words and at another length", () => {
    expect(nearness(npm, "On npm 12.2.3, if scripts/check-package.mjs fails because npm blocks the node-pty build, use npm_config_allow_scripts=node-pty node scripts/check-package.mjs for this test only. The default installation can still fail.")).toBeGreaterThan(0);
    expect(nearness(prText, "gh pr edit with --body-file prints a Projects (classic) warning and the body is not saved. Use gh api -X PATCH repos/catervas/shop/pulls/N with body=@F instead.")).toBeGreaterThan(0);
  });

  it("are not two lessons on one subject, a short one beside a long one, or two short ones", () => {
    expect(nearness(prText, "gh pr checks N answers 403 in catervas/ops, so read the run with gh api repos/catervas/ops/actions/runs.")).toBe(0);
    expect(
      nearness(
        "In catervas/ops, every GitHub Actions \"test\" run fails since 19 December, on main too: its jobs end after a few seconds with zero steps and no runner, so they never start. The agent's token cannot read check runs or statuses there. Prove a change of ops locally instead: run pnpm test and node build.mjs --strict in website/ after a change.",
        "The tests of accounts/ in catervas/ops read wrangler.jsonc. Run pnpm test after a change there.",
      ),
    ).toBe(0);
    expect(nearness("Close the drawer first.", "Close the drawer first.")).toBe(0);
  });
});

describe("propose_context_change on the installed version", () => {
  let home: string;
  let client: Client;
  let group: GroupView;
  let agent: AgentView;

  const context = (path = "") => `/api/workspaces/${group.id}/context${path}`;
  const proposals = async (state?: string) => (await client.call<{ proposals: ContextProposal[] }>("GET", context(`/proposals${state ? `?state=${state}` : ""}`))).proposals;
  const memory = async () => {
    const id = (await client.call<ContextList>("GET", context())).files.find((file) => file.kind === "memory")!.id;
    return client.call<ContextFile>("GET", context(`/files/${id}`));
  };
  const accept = (on: boolean) => client.call<ContextSettings>("PUT", context("/settings"), { acceptLessons: on });

  /**
   * A new conversation of the agent; with `code`, a thread whose request changes code, as the agent records it with
   * add_request (threads, 19 December 2026; before, a conversation a board card opened).
   */
  async function conversation(code?: string): Promise<string> {
    const session = await client.newSession(agent.id);
    if (code) await client.ask(agent.id, session.id, `workspace-tool add_request ${JSON.stringify({ words: code, code: true })}`);
    return session.id;
  }

  /** The person's message that makes the agent call the tool, with more of the person's words on the lines after. */
  const propose = (sessionId: string, args: Record<string, unknown>, words = "") =>
    client.ask(agent.id, sessionId, `workspace-tool propose_context_change ${JSON.stringify(args)}${words ? `\n${words}` : ""}`);

  const trap = { file: "memory", action: "add", kind: "trap", text: "The tests need Docker running.", reason: "Two runs failed without it.", evidence: "PR 12: the run failed until Docker started." };

  beforeAll(async () => {
    home = tempHome();
    // No "Continue" arrives for the open requests these tests leave.
    client = new Client(await startDaemon({ home, port: 0, threadContinueMs: 600_000 }));
    group = await client.call("POST", "/api/groups", { name: "Shop" });
    agent = await client.createAgent({ name: "cato", groupId: group.id });
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("lets a thread with a code request propose a trap with evidence, which waits until the person approves it", async () => {
    expect((await client.call<ContextSettings>("GET", context("/settings"))).acceptLessons).toBe(false);
    const session = await conversation("Fix the checkout tests");
    const answer = JSON.parse(await propose(session, trap));
    expect(answer.state).toBe("waiting");
    expect(answer.message).toMatch(/waits in the Context center/);
    const [waiting] = await proposals("waiting");
    expect(waiting).toMatchObject({ id: answer.proposal, kind: "trap", source: `thread ${session}`, conversation: session, evidence: trap.evidence });
    expect((await memory()).items).toEqual([]);

    const approved = await client.call<{ proposal: ContextProposal; file: ContextFile }>("POST", context(`/proposals/${answer.proposal}/approve`));
    expect(approved.proposal.state).toBe("approved");
    expect((await memory()).items!.map((item) => [item.text, item.kind, item.source])).toEqual([[trap.text, "trap", `thread ${session}`]]);
  });

  it("refuses a proposal with no evidence or of another kind", async () => {
    const session = await conversation("Fix the login tests");
    expect(await propose(session, { ...trap, evidence: "" })).toMatch(/needs its evidence/);
    expect(await propose(session, { ...trap, evidence: undefined })).toMatch(/needs its evidence/);
    expect(await propose(session, { ...trap, kind: "research" })).toMatch(/one of these kinds/);
    expect(await propose(session, { ...trap, file: "workflows" })).toMatch(/no context file/);
  });

  it("takes a lesson whatever the agent calls its place, and says where it went", async () => {
    const context = client.daemon.manager.context;
    const index = "Built from main at abc1234.\n- packages-pay: folder `packages/pay/`, note x\n- packages-pay-src: folder `packages/pay/src/`, note x\n- docs: folder `docs/`, note x";
    context.saveCodemap(group.id, { kind: "codemap-index", repository: "catervas/shop", name: "index", text: index, describesCommit: "abc1234" });
    for (const name of ["packages-pay", "packages-pay-src", "docs"]) context.saveCodemap(group.id, { kind: "codemap-note", repository: "catervas/shop", name, text: `Folder ${name}.`, describesCommit: "abc1234" });
    const session = await conversation("Fix the payments");
    let count = 0;
    const words = ["ledger", "voucher", "terminal", "courier", "barcode", "shelf", "discount", "refund", "cashier", "parcel", "stamp", "basket", "coupon", "register", "pallet", "label"];
    /** Propose a lesson of its own words, and give the file that took it, with its kind and text. */
    const goes = async (file: string, kind: string, text = "") => {
      const word = words[count++]!;
      const answer = JSON.parse(await propose(session, { ...trap, file, kind, text: `The ${word} ${text || "stops when it is empty"} (${word}).` }));
      const made = (await proposals()).find((each) => each.id === answer.proposal)!;
      const at = context.read(group.id, made.fileId);
      return { at: at.kind === "codemap-note" ? at.name : at.kind, kind: made.kind, text: made.text, message: answer.message as string };
    };
    // The folder or the file of the code, with or without the repository, and marks around the name.
    for (const name of ["packages/pay/src/card.ts", "catervas/shop/packages/pay/src", "shop/packages/pay/src/", "repository/catervas/shop/packages/pay/src", "`packages-pay-src`", "catervas/shop/packages-pay-src.md", "wrong/packages/pay/src"]) {
      expect(await goes(name, "trap"), name).toMatchObject({ at: "packages-pay-src", kind: "trap" });
    }
    expect((await goes("<span>memory</span>", "trap")).at).toBe("memory");
    // A trap or a fact for the project description goes to the note of the files that its text names, or else to the memory.
    const moved = await goes("project", "trap", "in `docs/till.md` is old");
    expect(moved).toMatchObject({ at: "docs", kind: "trap" });
    expect(moved.message).toContain("Catervas put it in the code map note catervas/shop/docs");
    expect(await goes("project", "trap")).toMatchObject({ at: "memory", kind: "trap" });
    expect(await goes("project", "project-fact", "in docs/till.md is old")).toMatchObject({ at: "docs", kind: "codemap" });
    expect(await goes("somewhere/else", "trap")).toMatchObject({ at: "memory", kind: "trap" });
    // A fact without a heading gets one from its first words, and an item is one paragraph.
    expect((await goes("project", "project-fact")).text).toMatch(/^## The \w+ stops when it is empty/);
    expect((await goes("memory", "trap", "has two parts.\n\n## Second\n\nAnd this")).text).not.toMatch(/\n\n|##/);
    // A person's rule stays a person's rule, which always waits for a person.
    expect(await goes("packages/pay/src", "person-rule")).toMatchObject({ at: "memory", kind: "person-rule" });
    for (const each of await proposals("waiting")) await client.call("POST", `/api/workspaces/${group.id}/context/proposals/${each.id}/refuse`);
  });

  it("refuses a plain conversation about research, and a call that names no conversation", async () => {
    const before = (await proposals()).length;
    const session = await conversation();
    expect(await propose(session, trap, "Research how Linear and ClickUp price their plans, and write a short summary.")).toMatch(/did not ask that here/);

    // A call with no conversation header, as from the agent's own script.
    const servers = JSON.parse(await client.ask(agent.id, session, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    const headers = Object.fromEntries(server.headers.filter((header) => header.name.toLowerCase() !== "x-catervas-conversation").map((header) => [header.name, header.value]));
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_context_change", arguments: trap } }),
    });
    const result = (await response.json()).result;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/cannot tell which conversation/);
    expect((await proposals()).length).toBe(before);
  });

  it("lets a plain conversation propose when the person asks to remember, and records the person's words", async () => {
    const session = await conversation();
    const rule = { file: "memory", action: "add", kind: "person-rule", text: "Deploy only on Tuesdays.", reason: "The person asked me to remember it." };
    const answer = JSON.parse(await propose(session, rule, "Remember that we deploy only on Tuesdays."));
    expect(answer.state).toBe("waiting");
    const made = (await proposals("waiting")).find((each) => each.id === answer.proposal)!;
    expect(made.source).toBe("person");
    expect(made.evidence).toContain("Remember that we deploy only on Tuesdays.");
    expect(made.evidence).not.toContain("catervas-workspace");
    await client.call("POST", context(`/proposals/${answer.proposal}/refuse`));
  });

  it("with 'Accept lessons by themselves' on, approves a lesson with evidence, but a person-rule, the project description and a large removal still wait", async () => {
    expect((await accept(true)).acceptLessons).toBe(true);
    const session = await conversation("Speed up the build");

    const lesson = JSON.parse(await propose(session, { ...trap, text: "Run pnpm build before the tests.", evidence: "Run 41 failed on stale files." }));
    expect(lesson.state).toBe("approved");
    expect((await memory()).items!.map((item) => item.text)).toContain("Run pnpm build before the tests.");

    const rule = JSON.parse(await propose(session, { ...trap, kind: "person-rule", text: "Never email clients on a Friday." }));
    expect(rule.state).toBe("waiting");
    expect(rule.message).toMatch(/person's rule always waits/);

    const project = JSON.parse(await propose(session, { file: "project", action: "add", kind: "project-fact", text: "## Users\n\nSmall shop owners.", reason: "The request says so.", evidence: "The thread's request." }));
    expect(project.state).toBe("waiting");
    expect(project.message).toMatch(/project description always waits/);

    // The memory holds two items of about the same size, so removing one removes about half of it.
    const docker = (await memory()).items!.find((item) => item.text === trap.text)!;
    const removal = JSON.parse(await propose(session, { file: "memory", action: "remove", item: docker.id, kind: "trap", reason: "It no longer holds.", evidence: "PR 20 runs the tests without Docker." }));
    expect(removal.state).toBe("waiting");
    expect(removal.message).toMatch(/more than 20 %/);
    await accept(false);
  });

  it("keeps a lesson that finds the memory full, and adds it by itself once there is room", async () => {
    const shop = group;
    group = await client.call("POST", "/api/groups", { name: "Full shop" });
    const writer = agent;
    agent = await client.createAgent({ name: "cato-full", groupId: group.id });
    try {
      await accept(true);
      const file = await memory();
      const subjects = ["invoice", "printer", "warehouse", "holiday", "drawer", "receipt"];
      const items = subjects.map((subject) => ({ kind: "trap", text: `${subject}: ${`${subject}detail `.repeat(90)}`.slice(0, 955).replace(/ $/, "x") }));
      await client.call("PUT", context(`/files/${file.id}`), { items });
      const session = await conversation("Fix the till");
      const lesson = { ...trap, text: `The till rounds down when the drawer is open, so close the drawer before a test of the totals. ${"Close it first. ".repeat(12)}` };
      const answer = JSON.parse(await propose(session, lesson));
      expect(answer.state).toBe("waiting");
      expect(answer.message).toMatch(/kept, but its file is full, so it waits/);
      expect(answer.message).toMatch(/Catervas adds it by itself/);
      expect((await memory()).items).toHaveLength(6);
      expect(client.daemon.manager.context.waitingForRoom(group.id).map((each) => each.id)).toEqual([answer.proposal]);
      expect(await propose(session, lesson)).toMatch(/A lesson that waits for room \(ctxp_\w+\) says nearly the same/);

      // A change of an item that finds no room is refused as before.
      expect(await propose(session, { ...trap, action: "change", item: (await memory()).items![0]!.id, text: "x".repeat(1000) })).toMatch(/can hold at most 6,000 characters/);

      // Another lesson moves on to the note of its area, which has room, so it no longer waits.
      client.daemon.manager.context.saveCodemap(group.id, { kind: "codemap-note", repository: "catervas/shop", name: "till", text: "Folder `till/`.", describesCommit: "abc1234" });
      const area = { ...trap, text: `The scanner reads a wrinkled label twice, so count the labels by hand in a test of the scanner. ${"Count them twice. ".repeat(12)}` };
      const waits = JSON.parse(await propose(session, area));
      expect(waits.message).toMatch(/propose it now for the note of that area/);
      expect(JSON.parse(await propose(session, { ...area, file: "catervas/shop/till" })).state).toBe("approved");
      expect((await proposals("refused")).map((each) => each.id)).toContain(waits.proposal);

      // A person removes an item: the lesson goes in at once, with no answer from anybody.
      const now = await memory();
      await client.call("PUT", context(`/files/${file.id}`), { items: now.items!.slice(1).map(({ id, text, kind }) => ({ id, text, kind })) });
      expect((await memory()).items!.map((item) => item.text)).toContain(lesson.text.trim());
      expect((await proposals("waiting")).filter((each) => each.id === answer.proposal)).toEqual([]);

    } finally {
      group = shop;
      agent = writer;
    }
  });

  it("refuses a lesson that says nearly the same as an item, names that item, and takes it when the agent says that it is different", async () => {
    const session = await conversation("Fix the package check");
    await accept(true);
    const text = "If npm blocks the node-pty install script during the package check, run npm_config_allow_scripts=node-pty node scripts/check-package.mjs for that check only.";
    const kept = JSON.parse(await propose(session, { ...trap, text }));
    expect(kept.state).toBe("approved");
    const item = (await memory()).items!.find((each) => each.text === text)!;
    const copy = { ...trap, text: "When npm refuses the install script of node-pty in the package check, run npm_config_allow_scripts=node-pty node scripts/check-package.mjs." };
    const refused = await propose(session, copy);
    expect(refused).toContain(`The item ${item.id} in memory says nearly the same`);
    expect(refused).toContain("different: true");
    const other = JSON.parse(await propose(session, { ...trap, text: "The package check needs an empty folder, or npm takes the workspace copy." }));
    expect(other.state).toBe("approved");
    expect(JSON.parse(await propose(session, { ...copy, different: true })).state).toBe("approved");
    await accept(false);
  });

  it("lets the same lesson wait one time, also when two conversations propose it", async () => {
    await accept(false);
    const lesson = { ...trap, text: "The label printer prints twice after it sleeps, so wake it before a batch." };
    const first = JSON.parse(await propose(await conversation("Fix the printer"), lesson));
    const second = JSON.parse(await propose(await conversation("Fix the label printer"), lesson));
    expect(first.state).toBe("waiting");
    expect(second.proposal).toBe(first.proposal);
  });

  it("leaves a lesson from before the setting was switched on to the person", async () => {
    await accept(false);
    const session = await conversation("Fix the labels");
    const answer = JSON.parse(await propose(session, { ...trap, text: "Labels wider than the paper lose their last letters." }));
    expect(answer.state).toBe("waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await accept(true);
    expect(addWaitingLessons(client.daemon.manager.context, group.id)).toEqual([]);
    expect((await proposals("waiting")).map((each) => each.id)).toContain(answer.proposal);
    await accept(false);
  });

  it("refuses a setting that is not on or off", async () => {
    await expect(client.call("PUT", context("/settings"), { acceptLessons: "yes" })).rejects.toMatchObject({ status: 400 });
  });
});
