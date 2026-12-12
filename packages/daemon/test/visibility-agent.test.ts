import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isSaveDraftToolName } from "../src/manager.js";
import { WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { DraftsView } from "../src/visibility-drafts.js";
import { VISIBILITY_TOOL_NAMES, WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { boot, Client, tempHome } from "./helpers.js";

/*
 * Visibility's agent tools (owner, 7 December 2026): the workspace's own agent changes Visibility's settings, asks the
 * AI assistants, reads their answers, marks fixes, starts drafts and sets up daily or weekly jobs, in ask mode and in
 * full access alike. It publishes only where a person switched on publishing without approval, and never changes the
 * monthly limit or the connections. The calls go through the workspace connector, as the agent's harness makes them.
 */

let home: string;
let client: Client;
let group: GroupView;
let agent: AgentView;
let mcp: Mcp;

class Mcp {
  private next = 1;
  constructor(
    readonly url: string,
    readonly authorization: string,
  ) {}

  static async of(agent: AgentView): Promise<Mcp> {
    const session = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    return new Mcp(server.url, server.headers.find((h) => h.name === "Authorization")!.value);
  }

  async rpc(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: this.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.next++, method, params }),
    });
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  }

  /** Call a tool; a refusal comes back as `{ error }`. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    const text = result.content[0].text as string;
    return result.isError ? { error: text } : JSON.parse(text);
  }
}

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Harbour" });
  agent = await client.createAgent({ name: "Baker", groupId: group.id, start: true });
  mcp = await Mcp.of(agent);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the workspace agent's Visibility tools", () => {
  it("offers every Visibility tool, and Catervas lets each run without asking the person", async () => {
    const offered = ((await mcp.rpc("tools/list")).tools as { name: string }[]).map((tool) => tool.name);
    for (const name of ["read_visibility", "change_visibility_settings", "ask_ai_assistants", "read_visibility_answers", "choose_visibility_fix", "start_visibility_draft", "save_visibility_draft", "publish_visibility_draft", "create_visibility_job", "add_visibility_fix", "give_job_to_visibility"]) {
      expect(offered).toContain(name);
      expect(VISIBILITY_TOOL_NAMES.has(name)).toBe(true);
      expect(isSaveDraftToolName(`mcp__${WORKSPACE_CONNECTOR}__${name}`)).toBe(true);
    }
    // Other tools still ask, and a tool of the same name on another connector is not Catervas's.
    expect(isSaveDraftToolName(`mcp__${WORKSPACE_CONNECTOR}__create_job`)).toBe(false);
    expect(isSaveDraftToolName("mcp__other__change_visibility_settings")).toBe(false);
    expect(WORKSPACE_TEXT.instructions()).toContain("create_visibility_job");
  });

  it("changes the brand, the questions, the models and the times, and keeps what it was not given", async () => {
    const first = await mcp.call("change_visibility_settings", { brand: { name: "Harbour Bakery", competitors: ["Crust Co"] } });
    expect(first.changed).toEqual(["brand"]);
    expect(first.settings.brand).toEqual({ name: "Harbour Bakery", otherNames: [], competitors: ["Crust Co"], exclude: [] });
    // Only the other names change; the name and the competitors stay.
    const second = await mcp.call("change_visibility_settings", {
      brand: { otherNames: ["harbourbakery.com"] },
      questions: [{ text: "Where can I buy fresh sourdough in Portland?", kind: "buying" }, { text: "Is Harbour Bakery open on Sundays?", kind: "brand" }],
      models: ["openai/gpt-chat-latest", "perplexity/sonar"],
      ask_day: "Thursday",
      ask_time: "09:30",
      read_every_day_at: "05:15",
      weekly_page_day: 2,
      weekly_page_time: "10:00",
    });
    expect(second.changed).toEqual(["brand", "times", "ai"]);
    expect(second.settings).toMatchObject({
      brand: { name: "Harbour Bakery", otherNames: ["harbourbakery.com"], competitors: ["Crust Co"] },
      readEveryDayAt: "05:15",
      weeklyPage: { day: "Tuesday", time: "10:00" },
      ai: { openRouterConnected: false, models: ["openai/gpt-chat-latest", "perplexity/sonar"], askEvery: { day: "Thursday", time: "09:30" }, monthlyLimitUsd: 20 },
    });
    expect(second.settings.ai.questions.map((question: { kind: string }) => question.kind)).toEqual(["buying", "brand"]);
    // A question given again with the same words keeps its id, so its weeks of answers stay with it.
    const before = await client.call<{ ai: { questions: { id: string; text: string }[] } }>("GET", `/api/groups/${group.id}/visibility`);
    const sourdough = before.ai.questions.find((question) => question.text.startsWith("Where can I buy"))!;
    await mcp.call("change_visibility_settings", { questions: [{ text: "where can I buy fresh sourdough in Portland? ", kind: "buying" }, { text: "Which bakery makes wedding cakes?", kind: "buying" }] });
    const after = await client.call<{ ai: { questions: { id: string; text: string }[] } }>("GET", `/api/groups/${group.id}/visibility`);
    expect(after.ai.questions[0]!.id).toBe(sourdough.id);
    expect(after.ai.questions[1]!.id).not.toBe(sourdough.id);
    await mcp.call("change_visibility_settings", { questions: [{ text: "Where can I buy fresh sourdough in Portland?", kind: "buying" }, { text: "Is Harbour Bakery open on Sundays?", kind: "brand" }] });
    // The person's view says the same.
    const view = await client.call<{ brand: { otherNames: string[] }; ai: { models: string[] } }>("GET", `/api/groups/${group.id}/visibility`);
    expect(view.brand.otherNames).toEqual(["harbourbakery.com"]);
    expect(view.ai.models).toEqual(["openai/gpt-chat-latest", "perplexity/sonar"]);
    // read_visibility gives the settings too.
    expect((await mcp.call("read_visibility")).settings.readEveryDayAt).toBe("05:15");
  });

  it("never changes the monthly limit or the connections, and refuses a wrong time", async () => {
    expect((await mcp.call("change_visibility_settings", { monthlyLimit: 500 })).error).toBeTruthy();
    expect((await mcp.call("change_visibility_settings", { read_every_day_at: "25:00" })).error).toContain("hours and minutes");
    expect((await mcp.call("change_visibility_settings", {})).error).toContain("Give a setting to change");
    const view = await client.call<{ ai: { monthlyLimit: number } }>("GET", `/api/groups/${group.id}/visibility`);
    expect(view.ai.monthlyLimit).toBe(20);
  });

  it("asks no AI assistant without the person's OpenRouter, and says to improve Google results and suggest OpenRouter", async () => {
    const answer = await mcp.call("ask_ai_assistants");
    expect(answer.asked).toBe(false);
    expect(answer.note).toContain("suggest that the person connects their own OpenRouter account");
    expect(answer.open.address).toBe(`/workspaces/${group.id}/visibility`);
    expect((await mcp.call("read_visibility_answers")).note).toContain("not been asked yet");
  });

  it("sets up a daily or weekly job that it runs itself, and nothing else", async () => {
    const steps = [{ key: "check", kind: "task", title: "Check searches", instructions: "Read read_visibility and fix the closest search." }];
    const made = await mcp.call("create_visibility_job", { name: "Weekly SEO check", every: "Monday", time: "07:00", steps });
    expect(made.message).toContain('The job "Weekly SEO check" was set up');
    const daily = await mcp.call("create_visibility_job", { name: "Daily AEO check", every: "every day", time: "06:30", steps });
    expect(daily.message).toContain("switched on");
    expect((await mcp.call("create_visibility_job", { name: "Hourly", every: "every hour", time: "07:00", steps })).error).toContain("every day");
    const jobs = await mcp.call("list_jobs");
    const weekly = jobs.jobs.find((job: { name: string }) => job.name === "Weekly SEO check");
    expect(weekly).toMatchObject({ runBy: "Baker", on: true, wakesUp: expect.stringContaining("Monday") });
  });

  it("marks fixes, starts a draft itself without a card, and publishes only when a person allows it", async () => {
    const manager = client.daemon.manager;
    // Without Google or answers, the list holds no fix, so a made-up one is refused.
    const fixes = manager.visibility.fixes(group.id);
    expect(fixes).toEqual([]);
    expect((await mcp.call("choose_visibility_fix", { fix: "fix_0000000000000000", state: "shipped" })).error).toBeTruthy();
    expect((await mcp.call("start_visibility_draft", { fix: "fix_0000000000000000", kind: "blog" })).error).toContain("no longer in Visibility's list");
    // Publishing is off until a person switches it on, and the tool then says what to do instead.
    const refused = await mcp.call("publish_visibility_draft", { draft: "vdraft_none000001" });
    expect(refused.error).toContain("Publishing without approval is off");
    const on = await client.call<DraftsView>("PUT", `/api/groups/${group.id}/visibility/publishing/auto`, { on: true });
    expect(on.autoPublish).toMatchObject({ on: true, by: "Owner" });
    // With it on, a draft that does not exist is still refused.
    expect((await mcp.call("publish_visibility_draft", { draft: "vdraft_none000001" })).error).toBeTruthy();
    const off = await client.call<DraftsView>("PUT", `/api/groups/${group.id}/visibility/publishing/auto`, { on: false });
    expect(off.autoPublish).toEqual({ on: false, by: null, at: null });
  });

  it("owns the jobs it makes, takes an older job, and lists them for the person and the agent", async () => {
    const steps = [{ key: "look", kind: "task", title: "Look", instructions: "Read read_visibility." }];
    const made = await mcp.call("create_visibility_job", { name: "Visibility's own job", every: "weekdays", time: "09:00", steps });
    const older = await mcp.call("create_job", { name: "Daily SEO from before", schedule: { days: "every day", time: "08:00" }, steps });
    const other = await mcp.call("create_job", { name: "Daily release", schedule: { days: "every day", time: "23:00" }, steps });
    let view = await client.call<{ jobIds: string[] }>("GET", `/api/groups/${group.id}/visibility`);
    expect(view.jobIds).toContain(made.id);
    expect(view.jobIds).not.toContain(older.id);
    // An older job is given to Visibility by name, unchanged; a job that does not exist is refused.
    const given = await mcp.call("give_job_to_visibility", { job: "Daily SEO from before" });
    expect(given).toMatchObject({ id: older.id, name: "Daily SEO from before" });
    expect((await mcp.call("give_job_to_visibility", { job: "No such job" })).error).toContain("no job");
    view = await client.call<{ jobIds: string[] }>("GET", `/api/groups/${group.id}/visibility`);
    expect(view.jobIds).toEqual(expect.arrayContaining([made.id, older.id]));
    expect(view.jobIds).not.toContain(other.id);
    const read = await mcp.call("read_visibility");
    expect(read.jobs.map((job: { name: string }) => job.name)).toEqual(expect.arrayContaining(["Visibility's own job", "Daily SEO from before"]));
    expect(read.jobs.map((job: { name: string }) => job.name)).not.toContain("Daily release");
    // Giving it twice changes nothing, and a deleted job leaves Visibility's list.
    await mcp.call("give_job_to_visibility", { job: older.id });
    await client.call("DELETE", `/api/jobs/${older.id}`);
    view = await client.call<{ jobIds: string[] }>("GET", `/api/groups/${group.id}/visibility`);
    expect(view.jobIds).not.toContain(older.id);
    expect(view.jobIds.filter((id) => id === made.id)).toHaveLength(1);
  });

  it("adds its own fixes and link chances, so that every draft and note is written in Visibility", async () => {
    const manager = client.daemon.manager;
    // Without a site, a change to the site has nowhere to go.
    expect((await mcp.call("add_visibility_fix", { kind: "page", page: "/faq", fix: "Answer the install question", why: "Buyers ask it." })).error).toContain("no site");
    (manager as unknown as { store: { setVisibilitySites(groupId: string, sites: { siteUrl: string; permission: string }[], at: number): void } }).store.setVisibilitySites(group.id, [{ siteUrl: "sc-domain:harbour.example", permission: "siteOwner" }], 0);
    const page = await mcp.call("add_visibility_fix", { kind: "page", page: "/faq", fix: "Answer 'Does it run on my computer?' near the top", why: "The llms.txt says it, but the page does not." });
    expect(page).toMatchObject({ kind: "agent-change", state: "new", next: expect.stringContaining('"change"') });
    // The same fix again is kept once; another site's page is not a change to this site.
    expect((await mcp.call("add_visibility_fix", { kind: "page", page: "https://harbour.example/faq", fix: "Answer 'Does it run on my computer?' near the top", why: "Again." })).fix).toBe(page.fix);
    expect((await mcp.call("add_visibility_fix", { kind: "page", page: "https://elsewhere.example/faq", fix: "Something", why: "Something else." })).error).toContain("not a page of the workspace's site");
    const link = await mcp.call("add_visibility_fix", { kind: "link", page: "https://lists.example/agent-tools#top", fix: "Ask lists.example to list the product", why: "Its list of agent tools names two competitors and not us." });
    expect(link).toMatchObject({ kind: "link-chance", next: expect.stringContaining('"note"') });
    expect((await mcp.call("add_visibility_fix", { kind: "link", page: "https://harbour.example/blog", fix: "Our own page", why: "Not another site." })).error).toContain("another site");
    // The agent reads both, the change among the fixes and the chance among the link chances.
    const read = await mcp.call("read_visibility");
    expect(read.fixes.find((fix: { id: string }) => fix.id === page.fix)).toMatchObject({ kind: "agent-change", evidence: { page: "https://harbour.example/faq", addedBy: "Baker" } });
    expect(read.linkChances).toEqual([expect.objectContaining({ id: link.fix, page: "https://lists.example/agent-tools" })]);
    // A change draft and a note can be started for them, and are written in Visibility.
    const change = await mcp.call("start_visibility_draft", { fix: page.fix, kind: "change" });
    expect(change.draft).toMatch(/^vdraft_/);
    expect((await mcp.call("start_visibility_draft", { fix: page.fix, kind: "blog" })).error).toBeTruthy();
    const note = await mcp.call("start_visibility_draft", { fix: link.fix, kind: "note" });
    expect(note.draft).toMatch(/^vdraft_/);
    const saved = await mcp.call("save_visibility_draft", { draft: note.draft, title: "Agent tools list", markdown: "To: editor@lists.example\n\nHello, your list of agent tools is useful to people who compare them. Catervas gives each project its own agent, and it may fit the list beside the two tools you already name." });
    expect(saved.error).toBeUndefined();
    const fixes = manager.visibility.fixes(group.id);
    expect(fixes.find((fix) => fix.id === link.fix)?.state).toBe("drafted");
    // The change is written and a person approves it; the agent then finds the approved words by the draft's page.
    const written = await mcp.call("save_visibility_draft", {
      draft: change.draft,
      title: "Opening hours on the FAQ",
      markdown: "Before: the FAQ gives no hours.\n\nAfter: the first answer on the FAQ says that the bakery opens every day from seven in the morning until four in the afternoon, Sundays included.",
    });
    expect(written.error).toBeUndefined();
    await client.call("PUT", `/api/groups/${group.id}/visibility/drafts/${change.draft}/state`, { state: "approved" });
    const after = await mcp.call("read_visibility");
    const approved = after.fixes.find((fix: { id: string }) => fix.id === page.fix);
    expect(approved).toMatchObject({ state: "approved", draft: { id: change.draft, kind: "change", state: "approved", title: "Opening hours on the FAQ", page: expect.stringMatching(/^page_/) } });
    expect(after.linkChances[0]).toMatchObject({ draft: { id: note.draft, kind: "note", state: "draft", page: expect.stringMatching(/^page_/) } });
    // A note marked sent waits no more, so it does not hold a place under the limit of waiting drafts.
    const before = await client.call<DraftsView>("GET", `/api/groups/${group.id}/visibility/drafts`);
    await client.call("PUT", `/api/groups/${group.id}/visibility/fixes/${link.fix}`, { state: "shipped" });
    const sent = await client.call<DraftsView>("GET", `/api/groups/${group.id}/visibility/drafts`);
    expect(sent.waitingNow).toBe(before.waitingNow - 1);
    // Rejected, the agent's fix stays rejected at the next read.
    await mcp.call("choose_visibility_fix", { fix: page.fix, state: "rejected" });
    expect(manager.visibility.fixes(group.id).find((fix) => fix.id === page.fix)?.state).toBe("rejected");
    // The agent sees what a person rejected, so that it does not add the same idea again in other words.
    const later = await mcp.call("read_visibility");
    expect(later.rejectedFixes).toEqual([expect.objectContaining({ id: page.fix, kind: "agent-change", page: "https://harbour.example/faq", fix: "Answer 'Does it run on my computer?' near the top" })]);
    expect(later.rejectedNote).toContain("Do not add the same ideas again");
    // Another wording for the same page is refused, also with www and a closing slash, until the agent says it is a new idea.
    const reworded = { kind: "page", page: "https://www.harbour.example/faq/", fix: "Say near the top of the FAQ that it runs on your own computer", why: "Same idea." };
    const refused = await mcp.call("add_visibility_fix", reworded);
    expect(refused.error).toContain("rejected a fix for https://www.harbour.example/faq");
    expect(refused.error).toContain("newIdea");
    expect(manager.visibility.fixes(group.id).filter((fix) => fix.kind === "agent-change")).toHaveLength(1);
    // Another page is not held back, and a different idea for the same page goes in with newIdea.
    expect((await mcp.call("add_visibility_fix", { kind: "page", page: "/pricing", fix: "Say that people bring their own model", why: "Buyers ask who pays." })).state).toBe("new");
    expect((await mcp.call("add_visibility_fix", { ...reworded, fix: "Add the opening hours to the FAQ", newIdea: true })).state).toBe("new");
  });

  it("refuses an agent's own secret on the switch: only a person allows publishing", async () => {
    const secret = await client.secretOf(agent.id);
    const answer = await fetch(`${client.daemon.url}/api/groups/${group.id}/visibility/publishing/auto`, {
      method: "PUT",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ on: true }),
    });
    expect(answer.status).toBe(401);
    const view = await client.call<DraftsView>("GET", `/api/groups/${group.id}/visibility/drafts`);
    expect(view.autoPublish.on).toBe(false);
  });
});
