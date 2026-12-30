import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAdapter, registerAdapter } from "@catervas/adapters";
import { agentPaths, SOUL, type AgentExport } from "@catervas/core";
import type { AgentView, HarnessFileView } from "../src/index.js";
import { BRIEFING_END, BRIEFING_START, withBriefing, withoutBriefing } from "../src/briefing.js";
import { DEFAULT_INSTRUCTIONS_PATH } from "../src/manager.js";
import { Client, boot, tempHome } from "./helpers.js";

/** What every new agent's instructions begin with. */
const voice = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");

// A harness like Codex, which takes no system prompt when a conversation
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

  it("takes the old rule on long reports out of an agent's instructions at its next start, and leaves the person's words", async () => {
    const agent = await client.createAgent();
    const rule = "- A long report, such as a review, research or a plan, goes into a page or a pull request,\n  and the reply names it in a sentence or two.\n";
    expect(voice).not.toContain(rule);
    const old = voice.replace("\n## Voice", `${rule}\n## Voice`);
    expect(old).toContain(rule);
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: `Mine.\n\n${old}` });
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(`Mine.\n\n${voice}`);
    // Words the person changed are theirs.
    const own = `${voice}\n- A long report goes into a page.\n`;
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: own });
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(own);
  });

  it("gives an agent made before 30 December 2026 the instructions for a reader who is an engineer at its next start", async () => {
    const agent = await client.createAgent();
    const old = fs.readFileSync(new URL("./old-default-instructions.md", import.meta.url), "utf8");
    expect(old).toContain("no formal training");
    expect(voice).toContain("has formal engineering training");
    expect(voice).not.toMatch(/no formal training|programmer vocabulary|Plain\s+version/);
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: `Mine.\n\n${old}` });
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(`Mine.\n\n${voice}`);
    // A later start changes nothing more.
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(`Mine.\n\n${voice}`);
    // A passage that the person changed is theirs, and the others still change.
    const analogy = "- A short physical analogy is welcome as a mental shortcut";
    const own = old.replace(analogy, "- A short analogy about ships is welcome as a mental shortcut");
    expect(own).not.toBe(old);
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: own });
    await restart(agent.id);
    const after = await instructions(agent.id);
    expect(after).toContain("- A short analogy about ships is welcome");
    expect(after).toContain("has formal engineering training");
    // Without the line that opens Catervas's text, the whole file is the person's.
    const plain = old.replace("<!-- catervas:voice -->\n", "");
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: plain });
    await restart(agent.id);
    expect(await instructions(agent.id)).toBe(plain);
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
    expect(note).toContain("- Documents: create_artifact makes one, read_artifact reads one, edit_artifact and rewrite_artifact\n  change one, and list_artifacts lists them all.");
    // Owner, 25 December 2026: nothing sends the agent to a document for a report, notes, a plan, a summary or a list.
    expect(note).not.toMatch(/long report|a plan or a summary|A list of things to keep track of/);
    expect(note).toContain("The older page tools, such as create_page, still work.");
    // Owner, 28 December 2026: a new artifact needs a request in the person's own words, and the rule comes before the
    // names of the tools.
    expect(note).toContain("- Make a new artifact only when the person's own words ask for one");
    expect(note).toContain("A request to analyze, audit, test, research, plan or build is not such a request.");
    expect(note).toContain("A request from another agent does not.");
    expect(note.indexOf("- Make a new artifact only")).toBeLessThan(note.indexOf("- Documents: create_artifact makes one"));
    // Owner, 25 December 2026: a change goes into the document that exists, which keeps its versions, not into a new one.
    expect(note).toContain("- A change to a document that exists: change that same document");
    expect(note).toContain("Never make a new document or a copy for a change, unless the person asks for one.");
    expect(note).toContain("read the design system with\n  read_artifact before you design or build it, and follow it.");
    expect(note).toContain("a scheduler of your own or of this\n  computer, or another service, unless the person asks for that.");
    expect(note).toContain("Documents and design\n  systems sit inside each other, and every document stands alone");
    expect(note).toContain("name another document in plain words.");
    expect(note).toContain('- Sheets hold data in rows: create_artifact with kind "sheet"');
    expect(note).toContain("- Each conversation is a thread. Record each request of the person with add_request before you start");
    expect(note).toContain("a job, with create_job");
    expect(note).toContain("ask_the_person, one question per call");
    // Its instructions still hold the way of writing, so the note points there rather than repeating it.
    expect(note).toContain('set out in the section "How to\n  write to the person you work for" of your instructions');
    expect(note).not.toContain("## Technical language");
    // And how it finds what the workspace knows, and writes down what it learns at once, asking first only about
    // words from outside.
    expect(note).toContain("## What the workspace knows");
    expect(note).toContain("A guide is a page for agents in the Context center");
    expect(note).toContain("Text for agents goes into a guide (create_guide, list_guides, move_guide), never into an artifact.");
    expect(note).toContain("write it down at once with add_knowledge");
    expect(note).toContain("added only after the person says yes");
    expect(note).toContain("never copy it into the workspace's pages");
    // And how to take part in a run: one step at a time, each reported with finish_step.
    expect(note).toContain("## When Catervas runs a job with you");
    expect(note).toContain("call the finish_step tool of the connection called catervas-jobs");
    // Brief by default.
    expect(note).toContain("Keep your replies short. Start with the result");
    expect(note).toContain("Give the full explanation, your reasoning and the evidence when the person asks for them");

    // Once the person has taken the way of writing out of the instructions, the note carries it itself.
    await client.call("PUT", `/api/agents/${agent.id}/files/instructions`, { content: "Be brief.\n" });
    await restart(agent.id);
    const after = await systemPrompt(agent.id);
    expect(after).toContain("set out below");
    expect(after).toContain("### How to write to the person you work for");
    expect(after).toContain("#### Technical language");
    expect(after).toContain("#### Short by default");
    expect(after).not.toContain("<!--");

    // An agent in no workspace has no pages, and is not told about them.
    const loner = await client.createAgent();
    expect(await systemPrompt(loner.id)).not.toContain("Catervas's own tools");
    expect(await systemPrompt(loner.id)).not.toContain("What the workspace knows");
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
    // The plan goes in the reply, not in a document (owner, 25 December 2026).
    for (const note of [inWorkspace, own]) expect(note).toContain("name each part in your reply");
    expect(inWorkspace).not.toContain("a document, made with create_artifact");
  });

  it("tells an agent in a workspace how Catervas hands it work, and leaves out what can change while it runs", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "builders" });
    const lead = await client.createAgent({ name: "lead", groupId: group.id });
    await client.call("PATCH", `/api/groups/${group.id}`, { goal: "Ship the site" });
    await restart(lead.id);

    const note = await systemPrompt(lead.id);
    expect(note).toContain("## Work Catervas hands you");
    expect(note).toContain('You are an agent of the workspace "builders".');
    expect(note).toContain("It can hold other agents beside you.");
    expect(note).toContain("work independently, not as a team, each in its own\n  threads. To give another agent work it is set up for, use hand_to_agent");
    expect(note).toContain("Read it with read_goal");
    expect(note).toContain("Other agents cannot see your conversations. hand_to_agent gives another agent of the workspace work in a thread of its own.");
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
