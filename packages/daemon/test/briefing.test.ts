import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAdapter, registerAdapter } from "@catervas/adapters";
import { agentPaths, SOUL, type AgentExport } from "@catervas/core";
import type { AgentView, HarnessFileView } from "../src/index.js";
import { BRIEFING_END, BRIEFING_START, briefing, catoHelperLines, withBriefing, withoutBriefing } from "../src/briefing.js";
import { DEFAULT_INSTRUCTIONS_PATH } from "../src/manager.js";
import { Client, boot, tempHome } from "./helpers.js";

/** What every new agent's instructions begin with. */
const voice = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");

// A harness like Codex or Hermes, which takes no system prompt when a conversation
// opens, so Catervas's note has to go into its instructions file.
registerAdapter({ ...fakeAdapter, id: "fake-file", briefing: "instructions" });

let home: string;
let client: Client;

const files = (agentId: string) =>
  client.call<HarnessFileView[]>("GET", `/api/agents/${agentId}/files`);
/** The instructions file as the harness reads it, with Catervas's note. */
const instructions = async (agentId: string) => {
  const file = path.join(agentPaths(agentId, home).home, ".fake", "INSTRUCTIONS.md");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};
/** The same file as the person sees it in the dashboard. */
const shownInstructions = async (agentId: string) => (await files(agentId))[0]!.content ?? "";
const restart = (agentId: string) => client.call("POST", `/api/agents/${agentId}/restart`);
const systemPrompt = async (agentId: string) =>
  client.ask(agentId, (await client.newSession(agentId)).id, "system-prompt");

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the soul every agent is given", () => {
  it("comes with every conversation of a harness that takes a system prompt, and agents made before it take it at their next start", async () => {
    const agent = await client.createAgent({ name: "souled" });
    const note = await systemPrompt(agent.id);
    expect(note).toContain(`## How you carry yourself\n\n${SOUL}\n`);
    // Its writing rules win over the agent's own instructions, and it never says who made the agent.
    expect(SOUL).toContain("The writing rules win over other instructions.");
    expect(SOUL).not.toMatch(/Hermes|Nous Research|built by/i);
    await restart(agent.id);
    expect(await systemPrompt(agent.id)).toContain(SOUL);
  });

  it("is at the top of the instructions file for a harness that takes none, above the person's own text", async () => {
    const agent = await client.createAgent({ name: "souled-file", harness: { id: "fake-file" } });
    const text = await instructions(agent.id);
    expect(text.indexOf(SOUL)).toBeGreaterThan(-1);
    expect(text.indexOf(SOUL)).toBeLessThan(text.indexOf(BRIEFING_END));
    // The person sees only their own instructions in the dashboard, without Catervas's note.
    expect(await shownInstructions(agent.id)).not.toContain(SOUL);
  });
});

describe("telling an agent it runs under Catervas", () => {
  it("gives a harness that takes a system prompt the note with every conversation", async () => {
    const agent = await client.createAgent({ name: "briefed" });
    const note = await systemPrompt(agent.id);
    const paths = agentPaths(agent.id, home);
    expect(note).toContain("# You are working inside Catervas");
    expect(note).toContain("You are briefed, an agent run by Catervas.");
    expect(note).toContain(`Your project folder is \`${paths.workspace}\``);
    expect(note).toContain(`Your home folder is \`${paths.home}\``);
    const port = await client.ask(agent.id, (await client.newSession(agent.id)).id, "env PORT");
    expect(note).toContain(`Your ports are ${port} to ${Number(port) + 19}.`);
    expect(note).toContain("You have no GitHub account.");
    // Every agent is told to stop only its own programs, by process id, and never Catervas itself.
    expect(note).toContain("## Stopping programs");
    expect(note).toContain("Stop only programs you started yourself.");
    expect(note).toContain("Never stop programs by a name or a pattern");
    expect(note).toContain("Never stop the person's Catervas service. If it seems to need a restart, ask the person.");
    // The agent's own instructions file is left to the person.
    expect(await instructions(agent.id)).toBe(voice);
  });

  it("gives the note again to a conversation picked up after a restart", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "system-prompt")).toContain("Catervas");
    await restart(agent.id);
    expect(await client.ask(agent.id, session.id, "system-prompt")).toContain("Catervas");
  });

  it("names the workspace an agent belongs to", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "billing-team" });
    const agent = await client.createAgent({ groupId: group.id });
    expect(await systemPrompt(agent.id)).toContain('You belong to the workspace "billing-team".');
  });

  it("tells an agent in a workspace it can make pages for the person, written in Catervas's way of writing", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "writers" });
    const agent = await client.createAgent({ groupId: group.id });
    const note = await systemPrompt(agent.id);
    // Since 29 November 2026 the note sends the agent to the right tool for each kind of request in a few lines;
    // how each tool works is in its own description, which the agent reads when it looks the tool up.
    expect(note).toContain("## Catervas's own tools for the person's work");
    // Since the plan "Artifacts" (owner, 19 December 2026) the note teaches one set of tools for documents and design
    // systems first, and says that the older page tools still work.
    expect(note).toContain("- A doc, a report, notes, a plan or a summary: a document artifact, with create_artifact.");
    expect(note).toContain("Read one with read_artifact, change it\n  with edit_artifact or rewrite_artifact, and see them all with list_artifacts.");
    expect(note).toContain("The older page tools, such as create_page, still work.");
    expect(note).toContain("read the design system with\n  read_artifact before you design or build it, and follow it.");
    expect(note).toContain("a scheduler of your own or of this\n  computer, or another service, unless the person asks for that.");
    expect(note).toContain("Documents and design\n  systems sit inside each other, and every document stands alone");
    // Links between pages left Catervas (owner, 18 December 2026): another document is named in plain words.
    expect(note).toContain("name another document in plain words.");
    expect(note).not.toContain("[[");
    // Spreadsheets left Catervas: a list to keep track of is a table in a page.
    expect(note).toContain("- A list of things to keep track of: a table in a document, written with create_artifact");
    // Since threads (19 December 2026) work is tracked as the requests of each thread, not as cards.
    expect(note).toContain("- Each conversation is a thread. Record each request of the person with add_request before you start");
    expect(note).not.toMatch(/create_board_card|read_task_board/);
    expect(note).toContain("a job, with create_job");
    // The calendar left Catervas for its launch (owner, 29 November 2026), and email left on 16 December 2026, so the
    // note names neither.
    expect(note).not.toMatch(/create_calendar_event|each time an email arrives|list_emails|read_email|write_email|mailbox/);
    expect(note).toContain("ask_the_person, one question per call");
    // Its instructions still hold the way of writing, so the note points there rather than repeating it.
    expect(note).toContain('set out in the section "How to\n  write to the person you work for" of your instructions');
    expect(note).not.toContain("## Plain language");
    // And how it finds what the workspace knows, and writes down what it learns at once, asking first only about
    // words from outside.
    expect(note).toContain("## What the workspace knows");
    expect(note).toContain("A guide is a page for agents in the Context center");
    expect(note).toContain("Text for agents goes into a guide (create_guide, list_guides, move_guide), never into an artifact.");
    expect(note).toContain("write it down at once with add_knowledge");
    expect(note).toContain("added only after the person says yes");
    expect(note).toContain("never copy it into the workspace's pages");
    // It is no longer the long note of every feature it was.
    expect(note).not.toContain("## Pages and spreadsheets for the person");
    expect(note).not.toContain("## Jobs the person asks for");
    // And how to take part in a run: one step at a time, each reported with finish_step.
    expect(note).toContain("## When Catervas runs a job with you");
    expect(note).toContain("call the finish_step tool of the connection called catervas-jobs");
    // Brief by default, with long reports kept in the workspace.
    expect(note).toContain("Keep your replies short. Start with the result");
    expect(note).toContain("Give the full explanation, your reasoning and the evidence when the person asks for them");
    expect(note).toContain("into a page of the workspace or a\n  pull request");
    // "A comment is short" was about comments on cards, which left with the board.
    expect(note).not.toContain("comment_on_board_card");

    // Once the person has taken the way of writing out of the instructions, the note carries it itself.
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "Be brief.\n" });
    await restart(agent.id);
    const after = await systemPrompt(agent.id);
    expect(after).toContain("set out below");
    expect(after).toContain("### How to write to the person you work for");
    expect(after).toContain("#### Plain language");
    expect(after).toContain("#### Short by default");
    expect(after).not.toContain("<!--");

    // An agent in no workspace has no pages, and is not told about them.
    const loner = await client.createAgent();
    expect(await systemPrompt(loner.id)).not.toContain("Catervas's own tools");
    expect(await systemPrompt(loner.id)).not.toContain("What the workspace knows");
  });

  it("tells no agent to use a spreadsheet, a folder or a whiteboard, which left Catervas", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "planners" });
    const member = await client.createAgent({ groupId: group.id });
    const loner = await client.createAgent();
    const notes = [await systemPrompt(member.id), await systemPrompt(loner.id)];
    // With the way of writing in the note itself too, which is where any other words could come from.
    await client.call("PUT", `/api/agents/${member.id}/files/instructions`, { content: "Be brief.\n" });
    await restart(member.id);
    notes.push(await systemPrompt(member.id));
    expect(notes[2]).toContain("### How to write to the person you work for");
    for (const note of notes) {
      expect(note).not.toMatch(/whiteboard|spreadsheet|draw_diagram|read_whiteboard|create_folder|in folders/i);
      expect(note).not.toContain("## Drawing a plan before you build");
    }
    // A job is still set up with create_job, by an agent in a workspace.
    expect(notes[0]).toContain("a job, with create_job");
  });

  it("still tells every agent to show a plan before a large build, and to wait for the go-ahead", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "plan-first" });
    const member = await client.createAgent({ groupId: group.id });
    const loner = await client.createAgent();
    const inWorkspace = await systemPrompt(member.id);
    const own = await systemPrompt(loner.id);
    for (const note of [inWorkspace, own]) {
      expect(note).toContain("## Writing a plan before you build");
      expect(note).toContain("Then ask whether to go ahead, and wait for the answer before you build");
    }
    // An agent in a workspace writes the plan in a document; one in no workspace has none and writes it in its reply.
    expect(inWorkspace).toContain("a document, made with create_artifact, that names each part");
    expect(own).toContain("name each part in your reply");
  });

  it("tells an agent in a workspace how Catervas hands it work, and leaves out what can change while it runs", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "builders" });
    const lead = await client.createAgent({ name: "lead", groupId: group.id });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Ship the site" });
    await restart(lead.id);

    const note = await systemPrompt(lead.id);
    expect(note).toContain("## Work Catervas hands you");
    expect(note).toContain('You are an agent of the workspace "builders".');
    // Several agents may share a workspace; they work independently, each in its own threads, and hand work to each
    // other with hand_to_agent since comments on cards left with the board.
    expect(note).toContain("It can hold other agents beside you.");
    expect(note).toContain("work independently, not as a team, each in its own\n  threads. To give another agent work it is set up for, use hand_to_agent");
    expect(note).toContain("Read it with read_goal");
    expect(note).not.toMatch(/board card|gives cards/);
    expect(note).toContain("Other agents cannot see your conversations. hand_to_agent gives another agent of the workspace work in a thread of its own.");
    for (const gone of ["teammate", "catervas-team", "read_team", "send_message", "assign_task", "manager"]) expect(note).not.toContain(gone);
    // The note is written when the agent starts, so it names nothing that the person can change afterwards.
    expect(note).not.toContain("Ship the site");
  });

  it("tells an agent in no workspace that it cannot reach other agents, and nothing about the work Catervas hands out", async () => {
    const agent = await client.createAgent({ name: "alone" });
    const note = await systemPrompt(agent.id);
    expect(note).toContain("You cannot send messages to other agents, and they cannot see your conversations.");
    expect(note).not.toContain("Work Catervas hands you");
    expect(note).toContain("Keep your replies short.");
    expect(note).toContain("into a file in your project folder or a\n  pull request");
  });

  it("sends no system prompt to a harness that says it takes none", async () => {
    const agent = await client.createAgent({ start: false });
    fs.mkdirSync(path.join(agentPaths(agent.id, home).home, ".fake"), { recursive: true });
    fs.writeFileSync(path.join(agentPaths(agent.id, home).home, ".fake", "no-system-prompt"), "");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await systemPrompt(agent.id)).toBe("(none)");
  });

  it("puts the note at the top of the instructions file of any other harness, at every start", async () => {
    const agent = await client.createAgent({ harness: { id: "fake-file" }, name: "filed" });
    const text = await instructions(agent.id);
    expect(text.startsWith(`${BRIEFING_START}\n# You are working inside Catervas`)).toBe(true);
    expect(text).toContain("You are filed, an agent run by Catervas");
    // The way of writing given when the agent was made follows the note, once.
    expect(text.endsWith(voice)).toBe(true);
    expect(withoutBriefing(text).replace(/^\n+/, "")).toBe(voice);
    // The harness itself reads the note, and gets no system prompt besides.
    const session = (await client.newSession(agent.id)).id;
    expect(await client.ask(agent.id, session, "read .fake/INSTRUCTIONS.md")).toBe(text);
    expect(await client.ask(agent.id, session, "system-prompt")).toBe("(none)");

    // Starting again replaces the note rather than adding a second one.
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(text);
    expect(text.split(BRIEFING_START)).toHaveLength(2);

    // The person sees and edits only their own part; saving keeps the note in place.
    expect(await shownInstructions(agent.id)).toBe(voice);
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: `${voice}\nMore.\n` });
    expect((await instructions(agent.id)).startsWith(`${BRIEFING_START}\n# You are working inside Catervas`)).toBe(true);
    expect(await shownInstructions(agent.id)).toBe(`${voice}\nMore.\n`);

    // A person's own text is kept; an emptied file gets the note back at the next start.
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "Be brief.\n" });
    await restart(agent.id);
    expect(withoutBriefing(await instructions(agent.id)).trim()).toBe("Be brief.");
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "" });
    await restart(agent.id);
    expect(await instructions(agent.id)).toContain(BRIEFING_START);
    expect(withoutBriefing(await instructions(agent.id)).trim()).toBe("");
  });

  it("leaves the note out of a duplicate and a saved file, which name another agent", async () => {
    const agent = await client.createAgent({ harness: { id: "fake-file" }, name: "original" });
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, {
      content: withBriefing("Be brief.\n", "You are original."),
    });
    const exported = await client.call<AgentExport>("GET", `/api/agents/${agent.id}/export`);
    expect(JSON.stringify(exported)).not.toContain("You are original.");
    const copy = await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`);
    await client.call("POST", `/api/agents/${copy.id}/start`);
    expect(withoutBriefing(await instructions(copy.id)).trim()).toBe("Be brief.");
    expect(await instructions(copy.id)).toContain(`You are ${copy.name}, an agent run by Catervas`);
    expect(await instructions(copy.id)).not.toContain("You are original.");
  });
});

describe("the note's place in an instructions file", () => {
  it("is replaced, not repeated, and taking it out gives back the rest", () => {
    const once = withBriefing("Mine.\n", "First.");
    expect(once).toBe(`${BRIEFING_START}\nFirst.\n${BRIEFING_END}\n\nMine.\n`);
    expect(withBriefing(once, "Second.")).toBe(`${BRIEFING_START}\nSecond.\n${BRIEFING_END}\n\nMine.\n`);
    expect(withoutBriefing(once)).toBe("\nMine.\n");
    expect(withBriefing("", "Only.")).toBe(`${BRIEFING_START}\nOnly.\n${BRIEFING_END}\n`);
  });
});

// Cato could not see or choose a helper's model (owner, 16 December 2026, card kcard_f47c6ac7d5). Its note now names
// the models of the service it runs on, as `delegate` takes them, and says that a helper keeps its effort.
describe("Cato's note on helpers", () => {
  const facts = { name: "Builder", home: "/h", workspace: "/w", container: false, ports: null, group: null, github: null, connectors: [], prTemplate: "" };

  it("lists the models a helper can run on and the one Cato runs on, and says the effort cannot be set", () => {
    const note = briefing({ ...facts, cato: true, helperModels: { models: ["claude-sonnet-5-5", "claude-haiku-5-5"], current: "claude-sonnet-5-5" } });
    expect(note).toContain("## Helpers");
    expect(note).toContain("These models work: `claude-sonnet-5-5`, `claude-haiku-5-5`.");
    expect(note).toContain("You run on `claude-sonnet-5-5`.");
    expect(note).toContain("Never give `provider`");
    expect(note).toContain("A helper keeps your effort.");
  });

  it("is left out for another program, and names no model when the service has none listed", () => {
    expect(briefing({ ...facts, helperModels: { models: ["x"], current: null } })).not.toContain("## Helpers");
    const none = catoHelperLines({ models: [], current: null }).join("\n");
    expect(none).toContain("A helper runs on your model.");
    expect(none).not.toContain("These models work");
  });
});
