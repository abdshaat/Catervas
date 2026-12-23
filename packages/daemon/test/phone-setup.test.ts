import fs from "node:fs";
import path from "node:path";
import { fakeAgentPath } from "@catervas/adapters";
import { ComputerLink, pairWith, type Connect, type PhoneArtifact, type PhoneGroup, type PhoneJob, type PhonePage, type PhonePlan, type PhoneProgram, type PhoneService, type PhoneSheet } from "@catervas/remote";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { GroupView } from "../src/index.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { FakeService } from "./fakes.js";
import { boot, sleep, tempHome, type Client } from "./helpers.js";

/*
 * What a person sets up from their phone (owner, 22 December 2026): a workspace, the sign-in of its agent, and its
 * connectors. Each call goes the whole way through the encrypted channel, as the app makes it. Stand-ins play Claude
 * Code, Codex and the service.
 */
const jwt = (body: object) => `x.${Buffer.from(JSON.stringify(body)).toString("base64url")}.x`;
const CLAUDE = `
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process";
const [first, second] = process.argv.slice(2); const mine = path.join(process.env.HOME, ".standin-sign-in");
if (first === "--version") { console.log("1.0.0 (Claudish)"); process.exit(0); }
if (first === "auth" && second === "status") { const on = fs.existsSync(mine); console.log(JSON.stringify(on ? { loggedIn: true, authMethod: "claude.ai", email: "ada@example.com", subscriptionType: "max" } : { loggedIn: false, authMethod: "none" })); process.exit(on ? 0 : 1); }
if (first === "auth" && second === "login") {
  execFileSync(process.env.BROWSER, ["https://claude.com/cai/oauth/authorize?code=true"]);
  console.log("If the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?shows-a-code");
  process.stdout.write("Paste code here if prompted > ");
  process.stdin.on("data", (data) => {
    if (String(data).trim() === "") return;
    if (String(data).includes("good-code")) { fs.writeFileSync(mine, "in"); console.log("Login successful."); process.exit(0); }
    console.log("\\nCouldn't log in: That code wasn't accepted."); process.exit(1);
  });
} else if (first === "-p") { console.log(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "mcp_status", response: { mcpServers: [] } } })); process.exit(0); }
else await import(${JSON.stringify(fakeAgentPath)});
`;
const CODEX = `#!/bin/sh
if [ "$1" = '--version' ]; then echo 'codex-cli 0.177.4'; exit 0; fi
if [ "$2" = 'status' ]; then exit 1; fi
[ "$1 $2" = 'login --device-auth' ] || exit 1
echo 'https://auth.openai.com/codex/device' >&2
echo 'TEST-1234' >&2
while [ ! -f "GO" ]; do sleep 0.05; done
echo '${JSON.stringify({ tokens: { access_token: jwt({ exp: 4_000_000_000 }), refresh_token: "r", id_token: jwt({ email: "ada@example.com" }), account_id: "one" } })}' > "$CODEX_HOME/auth.json"
`;

let home: string;
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let service: FakeService;
let client: Client;
let phone: ComputerLink;
let go: string;
const heard: { type: string }[] = [];
const originalPath = process.env.PATH;
const connect: Connect = (address) => new WebSocket(address) as never;
const get = <T>(where: string) => phone.call<T>("GET", where);
const post = <T>(where: string, body?: unknown) => phone.call<T>("POST", where, body);

beforeAll(async () => {
  home = tempHome();
  go = path.join(home, "approved");
  const bin = path.join(home, "host-bin");
  for (const dir of [bin, path.join(home, "manifests")]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(bin, "claudish.mjs"), CLAUDE);
  fs.writeFileSync(path.join(bin, "claudish"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(bin, "claudish.mjs")}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "codex"), CODEX.replace("GO", go), { mode: 0o755 });
  fs.writeFileSync(path.join(home, "manifests", "claudish.json"), JSON.stringify({ id: "claudish", displayName: "Claudish", binaries: ["claudish"], launch: { kind: "binary", args: ["acp"] }, claudeAccount: true, modelKinds: { anthropic: { env: "ANTHROPIC_API_KEY" }, claude: { env: "CLAUDE_CODE_OAUTH_TOKEN" } } }));
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  service = new FakeService();
  await service.start();
  client = await boot(home, undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [50], pingMs: 500 } });
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
  await vi.waitFor(async () => expect((await client.call<{ online: boolean }>("GET", "/api/phones")).online).toBe(true), { timeout: 10_000 });
  const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
  await sleep(50);
  let online = false;
  phone = new ComputerLink(await pairWith(text, { name: "Sam's phone", platform: "ios" }, connect), { connect, onState: (state) => (online = state === "online"), onLive: (message) => heard.push(message), waits: [50], pingMs: 500 });
  phone.start();
  await vi.waitFor(() => expect(online).toBe(true), { timeout: 10_000 });
});
afterAll(async () => {
  phone?.stop();
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await accounts.stop();
  await service.stop();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

let made = 0;
/** A new workspace with its agent, as the phone makes one. The agent waits for its sign-in. */
const workspace = (program: string) => post<PhoneGroup>("/api/new-workspace", { name: `From the phone ${++made}`, colour: "moss", program });

describe("a workspace from the phone", () => {
  it("is made with its agent, and the answer holds only what the phone shows", async () => {
    const programs = await get<PhoneProgram[]>("/api/harnesses");
    expect(programs.find((each) => each.id === "codex")).toEqual({ id: "codex", name: expect.any(String), ready: true });
    const group = await workspace("codex");
    expect(Object.keys(group).sort()).toEqual(["colour", "id", "members", "name"]);
    expect(group).toMatchObject({ colour: "moss", members: [expect.stringMatching(/^ag_/)] });
  });

  it("is made one time, also when the phone asks again because the answer was lost", async () => {
    const body = { name: "One time", colour: "teal", program: "codex" };
    const [first, second] = await Promise.all([phone.call<PhoneGroup>("POST", "/api/new-workspace", body, "the-same-name"), phone.call<PhoneGroup>("POST", "/api/new-workspace", body, "the-same-name")]);
    expect(first.id).toBe(second.id);
  });
});

describe("a phone that asks for more than its screens do", () => {
  it("gets no ready-made space, no running agent and no other route for a workspace", async () => {
    const body = { name: "More", colour: "teal", program: "codex" };
    await expect(post("/api/new-workspace", { ...body, space: "software" })).rejects.toMatchObject({ status: 400 });
    await expect(post("/api/new-workspace", { ...body, startAgent: true })).rejects.toMatchObject({ status: 400 });
    await expect(post("/api/groups", { name: "More" })).rejects.toMatchObject({ status: 403 });
  });
});

describe("an agent's sign-in to its plan", { timeout: 60_000 }, () => {
  it("to Claude: gives the page that shows a code, refuses a wrong code in words, and takes the correct one", async () => {
    const [agent] = (await workspace("claudish")).members as [string];
    const plan = () => get<PhonePlan>(`/api/agents/${agent}/plan`);
    expect(await plan()).toEqual({ kind: "claude", connected: false, needed: true, account: null, signingIn: null, problem: null });
    // Never the page that hands the sign-in back to a program on the computer: a phone's browser cannot reach it.
    expect(await post(`/api/agents/${agent}/plan/sign-in`)).toMatchObject({ signingIn: { page: "https://claude.ai/oauth/authorize?shows-a-code", asksCode: true } });
    await post(`/api/agents/${agent}/plan/code`, { code: "wrong-code" });
    await expect.poll(async () => (await plan()).problem, { timeout: 20_000 }).toContain("wasn't accepted");
    expect((await plan()).signingIn).toBeNull();

    await post(`/api/agents/${agent}/plan/sign-in`);
    heard.length = 0;
    await post(`/api/agents/${agent}/plan/code`, { code: "good-code" });
    await expect.poll(plan, { timeout: 20_000 }).toMatchObject({ connected: true, needed: false, account: "ada@example.com", signingIn: null, problem: null });
    // The phone hears that something changed, and nothing of what.
    expect(heard.filter((each) => each.type === "plan")[0]).toEqual({ type: "plan", agentId: agent });
  });

  it("to ChatGPT: gives the page and the code to type there, answers before the person is done, and can be stopped", async () => {
    const [agent] = (await workspace("codex")).members as [string];
    const plan = () => get<PhonePlan>(`/api/agents/${agent}/plan`);
    const waits = { kind: "chatgpt", connected: false, signingIn: { page: "https://auth.openai.com/codex/device", code: "TEST-1234", asksCode: false } };
    expect(await post(`/api/agents/${agent}/plan/sign-in`)).toMatchObject(waits);
    // Pressed again, it is the same sign-in.
    expect(await post(`/api/agents/${agent}/plan/sign-in`)).toMatchObject(waits);
    expect(await post(`/api/agents/${agent}/plan/stop`)).toMatchObject({ signingIn: null, problem: null });
    expect(await post(`/api/agents/${agent}/plan/sign-in`)).toMatchObject(waits);
    fs.writeFileSync(go, "");
    await expect.poll(plan, { timeout: 20_000 }).toMatchObject({ connected: true, needed: false, signingIn: null, problem: null });
    fs.rmSync(go);
  });

  it("stays connected while the agent starts, when no source is in use yet", async () => {
    const [agent] = (await workspace("codex")).members as [string];
    await post(`/api/agents/${agent}/plan/sign-in`);
    fs.writeFileSync(go, "");
    await expect.poll(async () => (await get<PhonePlan>(`/api/agents/${agent}/plan`)).connected, { timeout: 20_000, interval: 20 }).toBe(true);
    fs.rmSync(go);
    // The start goes on now, and ends in a fault, because the stand-in is no whole Codex.
    for (let look = 0; look < 40; look++) {
      expect(await get<PhonePlan>(`/api/agents/${agent}/plan`)).toMatchObject({ connected: true, needed: false });
      await sleep(25);
    }
  });

  it("is not offered for an agent whose program signs in on the computer only", async () => {
    const agent = await client.createAgent({ start: false });
    expect(await get(`/api/agents/${agent.id}/plan`)).toMatchObject({ kind: null, needed: false });
    await expect(post(`/api/agents/${agent.id}/plan/sign-in`)).rejects.toMatchObject({ status: 400 });
  });
});

describe("the services of a workspace", () => {
  it("are those that sign in through the browser and need no key", async () => {
    const services = await get<PhoneService[]>(`/api/groups/${(await workspace("codex")).id}/services`);
    expect(services.length).toBeGreaterThan(20);
    expect(services.every((each) => each.state === "offered" && each.title !== "")).toBe(true);
    expect(services.map((each) => each.name)).toContain("notion");
  });

  it("are signed in to from the phone, which passes on what the service gave its browser", async () => {
    const group = await workspace("codex");
    const own = await client.call<{ id: string }>("POST", "/api/connectors", { kind: "http", name: "notes", url: `${service.origin}/mcp`, signIn: true });
    await client.call<GroupView>("POST", `/api/groups/${group.id}/connectors`, { connectorId: own.id });
    const state = async () => (await get<PhoneService[]>(`/api/groups/${group.id}/services`)).find((each) => each.name === "notes")?.state;
    expect(await state()).toBe("sign-in");
    const { url } = await post<{ url: string }>(`/api/groups/${group.id}/services/notes/sign-in`);
    // The person approves in the phone's browser. The way back leads to the computer's own address, where the phone stops.
    const back = new URL((await fetch(`${url}&login=ada`, { redirect: "manual" })).headers.get("location")!);
    expect(back.pathname).toBe("/api/oauth/callback");
    const said = { state: back.searchParams.get("state"), code: back.searchParams.get("code") };
    await expect(post("/api/services/signed-in", { ...said, state: "another-state" })).rejects.toMatchObject({ status: 400 });
    expect(await post("/api/services/signed-in", said)).toEqual({ name: group.name });
    expect(await state()).toBe("connected");
    // What was used once is worth nothing.
    await expect(post("/api/services/signed-in", said)).rejects.toMatchObject({ status: 400 });
  });

  it("are refused where only the computer can add one", async () => {
    const group = await workspace("codex");
    await expect(post(`/api/groups/${group.id}/services/no-such-service/sign-in`)).rejects.toMatchObject({ status: 404 });
    // The computer has another connector under the name of a service in the library. The phone does not put it in the workspace.
    await client.call("POST", "/api/connectors", { kind: "http", name: "notion", url: `${service.origin}/mcp`, signIn: true });
    await expect(post(`/api/groups/${group.id}/services/notion/sign-in`)).rejects.toMatchObject({ status: 409 });
  });

  it("leave nothing of a sign-in whose connector was removed while its page was open", async () => {
    const group = await workspace("codex");
    const own = await client.call<{ id: string }>("POST", "/api/connectors", { kind: "http", name: "late", url: `${service.origin}/mcp`, signIn: true });
    const attach = () => client.call<GroupView>("POST", `/api/groups/${group.id}/connectors`, { connectorId: own.id });
    await attach();
    const { url } = await post<{ url: string }>(`/api/groups/${group.id}/services/late/sign-in`);
    const back = new URL((await fetch(`${url}&login=ada`, { redirect: "manual" })).headers.get("location")!);
    await client.call("DELETE", `/api/groups/${group.id}/connectors/late`);
    await expect(post("/api/services/signed-in", { state: back.searchParams.get("state"), code: back.searchParams.get("code") })).rejects.toBeInstanceOf(Error);
    expect((await attach()).connectors.find((each) => each.name === "late")).toMatchObject({ signedIn: false });
  });
});

describe("what a workspace made", () => {
  it("shows on the phone: its artifacts, a page, a sheet and its schedule", async () => {
    const group = await workspace("codex");
    const page = await client.call<{ id: string; revision: number }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Launch plan" });
    await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "# Launch\n\nOn **Monday**.", blocks: null }, revision: page.revision });
    const sheet = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/sheets`, { name: "Costs" });
    const list = await get<PhoneArtifact[]>(`/api/groups/${group.id}/artifacts`);
    expect(list.find((each) => each.id === page.id)).toEqual({ id: page.id, kind: "page", name: "Launch plan", emoji: null, parentId: null, updatedAt: expect.any(Number) });
    const read = <T>(id: string) => get<T>(`/api/groups/${group.id}/artifacts/${id}`);
    const { page: shown } = await read<{ page: PhonePage }>(page.id);
    expect(Object.keys(shown).sort()).toEqual(["content", "emoji", "id", "name", "updatedAt"]);
    expect(shown.content).toContain("Monday");
    expect(await read<{ sheet: PhoneSheet }>(sheet.id)).toMatchObject({ sheet: { name: "Costs", total: expect.any(Number) } });
    // The guides are for the agents, and what was deleted or belongs to another workspace is not the phone's to read.
    const guide = (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === group.id)!.items.find((each) => (each as { guide?: boolean }).guide)!;
    expect(list.map((each) => each.id)).not.toContain(guide.id);
    await expect(read(guide.id)).rejects.toMatchObject({ status: 404 });
    await expect(get(`/api/groups/${(await workspace("codex")).id}/artifacts/${page.id}`)).rejects.toMatchObject({ status: 404 });
    await client.call("DELETE", `/api/items/${page.id}`);
    await expect(read(page.id)).rejects.toMatchObject({ status: 404 });

    const job = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Weekly report", runner: group.members[0], schedule: { days: [1], time: "09:00" }, steps: [{ key: "one", kind: "task", title: "Report", instructions: "Write the report." }] });
    const jobs = await get<PhoneJob[]>(`/api/groups/${group.id}/jobs`);
    expect(jobs).toMatchObject([{ id: job.id, name: "Weekly report", on: false, agentId: group.members[0] }]);
    expect(Object.keys(jobs[0]!).sort()).toEqual(["agentId", "id", "lastRun", "name", "nextWake", "on", "ready", "scheduleWords"]);
    expect(jobs[0]!.ready).toBe(true);
    expect(await phone.call("PUT", `/api/jobs/${job.id}/switch`, { on: true })).toEqual({ id: job.id });
    expect((await get<PhoneJob[]>(`/api/groups/${group.id}/jobs`))[0]).toMatchObject({ on: true, nextWake: expect.any(Number) });
  });
});
