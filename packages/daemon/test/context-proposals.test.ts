import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile, ContextProposal } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { ContextList, ContextSettings } from "../src/context/context-center.js";
import { asksToRemember, personWordsOf, proposalOrigin, PROPOSE_CONTEXT_TOOL } from "../src/context/proposals.js";
import { WORKSPACE_TEXT, workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { WORKSPACE_KNOWLEDGE_GUIDE } from "../src/briefing.js";
import { Client, tempHome } from "./helpers.js";

/*
 * propose_context_change on the installed version (card kcard_27bad8cf55, spec "Context center: each project's context
 * for Cato", "How the context improves itself"), called as a harness calls it: through the workspace connector of one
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
    ]) {
      expect(asksToRemember(research), research).toBe(false);
    }
  });

  it("reads only what the person wrote, without the notes Catervas added and never a message from Catervas", () => {
    const sent =
      "Message from Ada, an Owner of this workspace:\nResearch the market.\n\n(The people of the workspace are Ada and Bo.)\n\n<catervas-workspace>\nWhen you learn something, remember to write it down with add_knowledge.\n</catervas-workspace>";
    expect(personWordsOf(sent)).toBe("Research the market.");
    expect(asksToRemember(personWordsOf(sent)!)).toBe(false);
    expect(personWordsOf("From Catervas:\n\nRemember to move the card to Done.")).toBeNull();
  });

  it("refuses a call with no conversation and a run of a job, and lets a card's conversation propose without reading any message", async () => {
    const never = async (): Promise<string | null> => {
      throw new Error("A card's conversation needs no message.");
    };
    expect(await proposalOrigin({ conversation: null, inRun: false, peer: null, lastMessage: never })).toHaveProperty("refused");
    expect(await proposalOrigin({ conversation: "s1", inRun: true, peer: "card:kcard_1", lastMessage: never })).toHaveProperty("refused");
    expect(await proposalOrigin({ conversation: "s1", inRun: false, peer: "card:kcard_1", lastMessage: never })).toEqual({ from: "card", cardId: "kcard_1", conversation: "s1" });
    expect(await proposalOrigin({ conversation: "s1", inRun: false, peer: null, lastMessage: async () => null })).toHaveProperty("refused");
  });

  it("fits the connector's limits", () => {
    expect(PROPOSE_CONTEXT_TOOL.description.length).toBeLessThanOrEqual(2048);
    expect(WORKSPACE_TEXT.instructions().length).toBeLessThan(4096);
    expect(WORKSPACE_TEXT.tools().some((tool) => tool.name === "propose_context_change")).toBe(true);
  });

  it("sends a lesson about the code to the Context center and keeps add_knowledge for the workspace's facts", () => {
    // The real proof with Cato on Haiku (card kcard_38f24b0bec): with both tools named for every lesson, Cato kept 4 of
    // 5 code lessons with add_knowledge, past the Context center's approval. The owner chose the split on 15 December 2026.
    const withContext = workspaceInstructions({ context: true });
    expect(withContext).toContain("- A lesson about the code, tests or repository: propose_context_change, not add_knowledge.");
    const knowledgeLine = withContext.split("\n").find((line) => line.includes("add_knowledge") && !line.includes("propose_context_change"));
    expect(knowledgeLine).toMatch(/fact about the workspace or the person/);
    expect(knowledgeLine).not.toMatch(/failed/);
    // Without the Context center, add_knowledge keeps every lesson as before.
    const without = workspaceInstructions({});
    expect(without).not.toContain("propose_context_change");
    expect(without).toMatch(/why something failed: write it down with add_knowledge/);
    const tools = workspaceTools({ context: true });
    const addKnowledge = tools.find((tool) => tool.name === "add_knowledge")!;
    expect(addKnowledge.description).toMatch(/project's code, tests or repository.*goes to propose_context_change/);
    expect(PROPOSE_CONTEXT_TOOL.description).toMatch(/not to add_knowledge, which keeps facts about the workspace and the person/);
    expect(WORKSPACE_KNOWLEDGE_GUIDE.join(" ")).toMatch(/code, tests or repository.*propose_context_change/);
    expect(workspaceInstructions({ goal: true, mail: true, domainMail: true, designSystem: true, factory: true, context: true }).length).toBeLessThanOrEqual(4096);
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

  /** A new conversation of the agent, opened by a card when one is named, as the board's notices record it. */
  async function conversation(cardId?: string): Promise<string> {
    const session = await client.newSession(agent.id);
    if (cardId) client.daemon.manager.store.setTeamConversation(agent.id, `card:${cardId}`, session.id);
    return session.id;
  }

  /** The person's message that makes the agent call the tool, with more of the person's words on the lines after. */
  const propose = (sessionId: string, args: Record<string, unknown>, words = "") =>
    client.ask(agent.id, sessionId, `workspace-tool propose_context_change ${JSON.stringify(args)}${words ? `\n${words}` : ""}`);

  const trap = { file: "memory", action: "add", kind: "trap", text: "The tests need Docker running.", reason: "Two runs failed without it.", evidence: "PR 12: the run failed until Docker started." };

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
    group = await client.call("POST", "/api/groups", { name: "Shop" });
    agent = await client.createAgent({ name: "cato", groupId: group.id });
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("lets a card's conversation propose a trap with evidence, which waits until the person approves it", async () => {
    expect((await client.call<ContextSettings>("GET", context("/settings"))).acceptLessons).toBe(false);
    const session = await conversation("kcard_aaaaaaaaaa");
    const answer = JSON.parse(await propose(session, trap));
    expect(answer.state).toBe("waiting");
    expect(answer.message).toMatch(/waits in the Context center/);
    const [waiting] = await proposals("waiting");
    expect(waiting).toMatchObject({ id: answer.proposal, kind: "trap", source: "card kcard_aaaaaaaaaa", conversation: session, evidence: trap.evidence });
    expect((await memory()).items).toEqual([]);

    const approved = await client.call<{ proposal: ContextProposal; file: ContextFile }>("POST", context(`/proposals/${answer.proposal}/approve`));
    expect(approved.proposal.state).toBe("approved");
    expect((await memory()).items!.map((item) => [item.text, item.kind, item.source])).toEqual([[trap.text, "trap", "card kcard_aaaaaaaaaa"]]);
  });

  it("lets a card's conversation propose when it is also the agent's first, general conversation", async () => {
    // A new agent's first conversation is opened by its first card, and Catervas also keeps it as the conversation for
    // its word that names no card (notices.ts). The real proof with Cato found every proposal of such a card refused.
    const session = (await client.newSession(agent.id)).id;
    client.daemon.manager.store.setTeamConversation(agent.id, "", session);
    client.daemon.manager.store.setTeamConversation(agent.id, "card:kcard_ffffffffff", session);
    const answer = JSON.parse(await propose(session, trap));
    expect(answer.state).toBe("waiting");
    expect((await proposals("waiting")).find((each) => each.id === answer.proposal)).toMatchObject({ source: "card kcard_ffffffffff" });
    await client.call("POST", context(`/proposals/${answer.proposal}/refuse`));
  });

  it("refuses a proposal with no evidence or of another kind", async () => {
    const session = await conversation("kcard_bbbbbbbbbb");
    expect(await propose(session, { ...trap, evidence: "" })).toMatch(/needs its evidence/);
    expect(await propose(session, { ...trap, evidence: undefined })).toMatch(/needs its evidence/);
    expect(await propose(session, { ...trap, kind: "research" })).toMatch(/one of these kinds/);
    expect(await propose(session, { ...trap, file: "workflows" })).toMatch(/no context file/);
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
    const session = await conversation("kcard_cccccccccc");

    const lesson = JSON.parse(await propose(session, { ...trap, text: "Run pnpm build before the tests.", evidence: "Run 41 failed on stale files." }));
    expect(lesson.state).toBe("approved");
    expect((await memory()).items!.map((item) => item.text)).toContain("Run pnpm build before the tests.");

    const rule = JSON.parse(await propose(session, { ...trap, kind: "person-rule", text: "Never email clients on a Friday." }));
    expect(rule.state).toBe("waiting");
    expect(rule.message).toMatch(/person's rule always waits/);

    const project = JSON.parse(await propose(session, { file: "project", action: "add", kind: "project-fact", text: "## Users\n\nSmall shop owners.", reason: "The card says so.", evidence: "Card kcard_cccccccccc." }));
    expect(project.state).toBe("waiting");
    expect(project.message).toMatch(/project description always waits/);

    // The memory holds two items of about the same size, so removing one removes about half of it.
    const docker = (await memory()).items!.find((item) => item.text === trap.text)!;
    const removal = JSON.parse(await propose(session, { file: "memory", action: "remove", item: docker.id, kind: "trap", reason: "It no longer holds.", evidence: "PR 20 runs the tests without Docker." }));
    expect(removal.state).toBe("waiting");
    expect(removal.message).toMatch(/more than 20 %/);
    await accept(false);
  });

  it("refuses a setting that is not on or off", async () => {
    await expect(client.call("PUT", context("/settings"), { acceptLessons: "yes" })).rejects.toMatchObject({ status: 400 });
  });
});
