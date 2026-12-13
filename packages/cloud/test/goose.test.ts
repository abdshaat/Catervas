import { env, runDurableObjectAlarm } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { STAND_INS } from "../src/proxy.js";
import { MOVED_TO_CATO_WORDS } from "../src/agent-object.js";
import { cloudHarnesses } from "../src/worker.js";
import { makeOldClaudeCodeAgent } from "./old-agent.js";
import { services } from "./worker.js";
import { StandInBox } from "./stand-in-box.js";

// Goose, the only agent program in the cloud (owner, 12 December 2026: "The cloud will only be allowed to hold goose
// agent only from now on").

const worker = (exports as unknown as { default: Fetcher }).default;
const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

async function until<T>(check: () => Promise<T> | T, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

/** A page the browser opens, which is HTML rather than JSON. */
async function open(path: string): Promise<{ status: number; text: string }> {
  const response = await worker.fetch(`https://catervas.test${path}`, { headers: { [STAND_IN_HEADER]: "ada" } });
  return { status: response.status, text: await response.text() };
}

describe("Goose in the cloud", () => {
  it("is the only program the cloud offers", () => {
    expect(cloudHarnesses().map((harness) => harness.id)).toEqual(["goose"]);
  });

  it("refuses every other program, Claude Code included, for an agent and for a workspace's first agent", async () => {
    const group = (await call("POST", "/api/groups", { name: "No Codex" })).body.id as string;
    for (const program of ["codex", "claude-code", "hermes"]) {
      const made = await call("POST", "/api/agents", { name: `Cody ${program}`, harness: { id: program }, groupId: group });
      expect(made.status).toBe(400);
      expect(made.body.error).toBe("Agents in Catervas Cloud run Cato only.");
    }
    const first = await call("POST", "/api/groups", { name: "No Claude first", firstAgent: true, agentHarness: "claude-code" });
    expect(first.status).toBe(400);
    expect(first.body.error).toBe("Agents in Catervas Cloud run Cato only.");
  });

  it("gives a new workspace a Goose agent when no program is asked for", async () => {
    const made = await call("POST", "/api/groups", { name: "Goose first", firstAgent: true });
    expect(made.status).toBeLessThan(300);
    const agents = (await call("GET", "/api/agents")).body as { name: string; harness: { id: string } }[];
    expect(agents.find((agent) => agent.name === "Goose first-agent")?.harness.id).toBe("goose");
  });

  it("starts Goose with its own folder, the workspace's key through the proxy, the full model name and its note in a file", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose start" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Gus", harness: { id: "goose" }, groupId: group });
    expect(made.status).toBe(201);
    expect((await call("POST", `/api/agents/${made.body.id}/start`)).status).toBeLessThan(300);
    const box = boxOf(made.body.id);
    const launch = box.launches.at(-1)!.launch;
    expect(launch.command).toBe("/usr/local/bin/goose-acp");
    expect(launch.env.GOOSE_PATH_ROOT).toBe("/home/agent/.goose");
    expect(launch.env.GOOSE_DISABLE_KEYRING).toBe("1");
    // Usage data stays off (card kcard_6fee360a7c).
    expect(launch.env.GOOSE_TELEMETRY_OFF).toBe("1");
    expect(JSON.parse(launch.env.CONTEXT_FILE_NAMES!)).toContain("CATERVAS.md");
    // Goose takes no note when a conversation opens, so the note is in its own file and not sent as a system prompt.
    expect(launch.systemPrompt).toBeUndefined();
    expect(box.disk.home.get(".goose/config/CATERVAS.md")).toContain("Catervas");
    const started = box.starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("anthropic");
    expect(started.GOOSE_MODEL).toBe("claude-haiku-5-5");
    expect(started.ANTHROPIC_MODEL).toBeUndefined();
  });

  it("keeps a person's instructions in Goose's AGENTS.md, apart from Catervas's note", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose words" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Gwen", harness: { id: "goose" }, groupId: group });
    expect((await call("PUT", `/api/agents/${made.body.id}/files/instructions`, { content: "Answer in French." })).status).toBeLessThan(300);
    expect((await call("POST", `/api/agents/${made.body.id}/start`)).status).toBeLessThan(300);
    const box = boxOf(made.body.id);
    expect(box.disk.home.get(".goose/config/AGENTS.md")).toBe("Answer in French.");
    expect(box.disk.home.get(".claude/CLAUDE.md")).toBeUndefined();
    const files = (await call("GET", `/api/agents/${made.body.id}/files`)).body as { id: string; content: string }[];
    expect(files.find((file) => file.id === "instructions")?.content).toBe("Answer in French.");
  });

  it("signs a Goose agent in to a person's OpenRouter account, keeps the key outside the container, and starts it on OpenRouter", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose router" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Rory", harness: { id: "goose" }, groupId: group });
    const begun = await call("POST", `/api/agents/${made.body.id}/harness/openrouter`);
    expect(begun.status, JSON.stringify(begun.body)).toBe(200);
    const page = new URL(begun.body.url);
    expect(page.origin + page.pathname).toBe("https://openrouter.test/auth");
    expect(page.searchParams.get("code_challenge_method")).toBe("S256");
    const back = new URL(page.searchParams.get("callback_url")!);
    expect(back.pathname).toBe(`/api/openrouter/callback/${made.body.id}`);

    back.searchParams.set("code", "good-code");
    const returned = await open(back.pathname + back.search);
    expect(returned.status, returned.text).toBe(200);
    expect(returned.text).toContain("is now in the Model center");
    expect(returned.text).not.toContain("sk-or-v1-stand-in-openrouter-key");
    // The secret sent with the code is the one behind the challenge.
    const asked = services.openRouterAsks.at(-1)!;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(asked.code_verifier)));
    const challenge = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    expect(challenge).toBe(page.searchParams.get("code_challenge"));

    // Since 12 December 2026 the key joins the workspace's Model center, which every agent there shares.
    const view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.uses).toBe("workspace-key");
    expect((await call("GET", `/api/groups/${group}/model-center`)).body.sources).toMatchObject([{ kind: "openrouter" }]);
    expect((await call("POST", `/api/agents/${made.body.id}/start`)).status).toBeLessThan(300);
    const started = boxOf(made.body.id).starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("openrouter");
    expect(started.GOOSE_MODEL).toBe("anthropic/claude-sonnet-5.5");
    expect(started.OPENROUTER_API_KEY).toBe(STAND_INS.openrouter);
    expect(started.ANTHROPIC_API_KEY).toBeUndefined();
    expect(JSON.stringify(started)).not.toContain("sk-or-v1-stand-in-openrouter-key");

    // The same return address works one time only.
    const again = await open(back.pathname + back.search);
    expect(again.status).toBe(400);
    expect(again.text).toContain("expired or was already used");
  });

  it("refuses an OpenRouter sign-in for an agent that does not run Goose", async () => {
    const group = (await call("POST", "/api/groups", { name: "Claude router" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Cleo", harness: { id: "goose" }, groupId: group });
    // An agent made on Claude Code before 12 December 2026, which has not started since.
    await makeOldClaudeCodeAgent(made.body.id);
    const begun = await call("POST", `/api/agents/${made.body.id}/harness/openrouter`);
    expect(begun.status).toBe(400);
  });

  it("signs a Goose agent in to a person's ChatGPT plan inside its container, with the return address pasted back", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose chat" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Chet", harness: { id: "goose" }, groupId: group });
    const begun = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`);
    expect(begun.status, JSON.stringify(begun.body)).toBe(200);
    // Only the page on auth.openai.com is shown, never the page elsewhere that Goose also opened.
    expect(begun.body.page).toBe("https://auth.openai.com/oauth/authorize?state=stand-in");
    expect((await call("GET", `/api/agents/${made.body.id}`)).body.modelAccount.chatgptSignIn).toEqual({ page: begun.body.page });

    const wrong = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/return`, { address: "https://evil.example.com/auth/callback?code=x&state=y" });
    expect(wrong.status).toBe(400);
    const startsBefore = boxOf(made.body.id).starts.length;
    const back = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/return`, { address: "http://localhost:1455/auth/callback?code=abc&state=stand-in" });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    const box = boxOf(made.body.id);
    expect(box.signInReturns).toEqual(["/auth/callback?code=abc&state=stand-in"]);

    // Goose's answer makes the agent sleep and wake again on the person's plan, with no model key at all.
    for (let tries = 0; tries < 200 && box.starts.length === startsBefore; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
    const view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.uses).toBe("chatgpt");
    expect(view.modelAccount.chatgptSignIn ?? null).toBeNull();
    expect(box.disk.home.has(".goose/config/chatgpt_codex/tokens.json")).toBe(true);
    const started = box.starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("chatgpt_codex");
    expect(started.GOOSE_MODEL).toBe("gpt-6.2-sol");
    expect(started.ANTHROPIC_API_KEY).toBeUndefined();
  });

  // On 6 December 2026 the owner's ChatGPT sign-in failed on staging, and the panel still said "Sent".
  it("answers a pasted address with OpenAI's real refusal, in words that say what to do", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose refused" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Rex", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`)).status).toBe(200);
    const refused = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/return`, { address: "http://localhost:1455/auth/callback?code=refused&state=stand-in" });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("OpenAI did not accept this sign-in");
    expect(JSON.stringify(refused.body)).toContain("within 5 minutes");
    // The same address again: the sign-in has ended, and the answer says why.
    const again = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/return`, { address: "http://localhost:1455/auth/callback?code=refused&state=stand-in" });
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain("OpenAI did not accept this sign-in");
    expect((await call("GET", `/api/agents/${made.body.id}`)).body.modelAccount.uses).toBe("workspace-key");
  });

  // The owner chose the device code on 6 December 2026: the browser sign-in's page at localhost:1455 cannot open in
  // the cloud, and OpenAI recommends the device code for remote computers.
  it("signs a Goose agent in to ChatGPT with a short code typed on OpenAI's page, and nothing pasted back", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose code" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Dev", harness: { id: "goose" }, groupId: group });
    const begun = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`);
    expect(begun.status, JSON.stringify(begun.body)).toBe(200);
    expect(begun.body).toMatchObject({ userCode: "WXYZ-1234", verificationUrl: "https://auth.openai.com/codex/device" });
    expect((await call("GET", `/api/agents/${made.body.id}`)).body.modelAccount.chatgptDevice).toMatchObject({ userCode: "WXYZ-1234" });
    expect((await call("GET", `/api/agents/${made.body.id}/harness/chatgpt/device`)).body).toEqual({ status: "waiting" });

    // The person types the code on OpenAI's page; the program in the container writes Goose's sign-in file.
    const box = boxOf(made.body.id);
    const startsBefore = box.starts.length;
    box.chatgptDevice = "done";
    expect((await call("GET", `/api/agents/${made.body.id}/harness/chatgpt/device`)).body).toEqual({ status: "done" });
    for (let tries = 0; tries < 200 && box.starts.length === startsBefore; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
    const view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.uses).toBe("chatgpt");
    expect(view.modelAccount.chatgptDevice ?? null).toBeNull();
    expect(box.disk.home.has(".goose/config/chatgpt_codex/tokens.json")).toBe(true);
    expect(box.starts.at(-1)!.env.GOOSE_PROVIDER).toBe("chatgpt_codex");
    expect(box.starts.at(-1)!.env.GOOSE_MODEL).toBe("gpt-6.2-sol");
  });

  // On 7 December 2026 the owner clicked one ChatGPT sign-in in production, and every other choice disappeared.
  it("cancels a browser sign-in, tells Goose to stop waiting, and lets the person start again", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose cancel" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Cass", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`)).status).toBe(200);
    const box = boxOf(made.body.id);
    const cancelled = await call("DELETE", `/api/agents/${made.body.id}/harness/chatgpt`);
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body).toEqual({ cancelled: true });
    expect(box.signInReturns.at(-1)).toMatch(/^\/auth\/callback\?error=cancelled/);
    // Goose's late refusal of the cancelled attempt leaves no failure behind and does not end the next attempt.
    for (let tries = 0; tries < 40 && box.finishSignIn !== null; tries++) await new Promise((resolve) => setTimeout(resolve, 25));
    let view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.chatgptSignIn ?? null).toBeNull();
    expect(view.modelAccount.uses).toBe("workspace-key");
    const again = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.chatgptSignIn).toEqual({ page: again.body.page });
    expect((await call("DELETE", `/api/agents/${made.body.id}/harness/chatgpt`)).status).toBe(200);
    // Nothing under way: the cancel says so.
    expect((await call("DELETE", `/api/agents/${made.body.id}/harness/chatgpt`)).body).toEqual({ cancelled: false });
  });

  it("ends a browser sign-in when the person asks for a code instead, and a code when they choose another account", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose switch" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Swen", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`)).status).toBe(200);
    const coded = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`);
    expect(coded.status, JSON.stringify(coded.body)).toBe(200);
    const box = boxOf(made.body.id);
    expect(box.signInReturns.at(-1)).toMatch(/error=cancelled/);
    let view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.chatgptSignIn ?? null).toBeNull();
    expect(view.modelAccount.chatgptDevice).toMatchObject({ userCode: "WXYZ-1234" });

    // A new browser sign-in ends the code, in the container too.
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt`)).status).toBe(200);
    expect(box.chatgptDevice).toBeNull();
    view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.chatgptDevice ?? null).toBeNull();

    // A code, then the cancel: the code is forgotten in the container.
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`)).status).toBe(200);
    expect(box.chatgptDevice).toBe("waiting");
    expect((await call("DELETE", `/api/agents/${made.body.id}/harness/chatgpt`)).body).toEqual({ cancelled: true });
    expect(box.chatgptDevice).toBeNull();
    expect((await call("GET", `/api/agents/${made.body.id}`)).body.modelAccount.chatgptDevice ?? null).toBeNull();
  });

  // Until 8 December 2026 every refusal to start a code read as "switch on device code sign-in".
  it("says why a code did not start, and asks to switch on device codes only when OpenAI does not offer them", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose refusal" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Rae", harness: { id: "goose" }, groupId: group });
    // A first code wakes the agent's computer; the next start of a code is refused.
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`)).status).toBe(200);
    const box = boxOf(made.body.id);
    box.chatgptDeviceRefusal = { error: "OpenAI did not start the sign-in (530)." };
    const passing = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`);
    expect(passing.status).toBe(502);
    expect(JSON.stringify(passing.body)).toContain("(530)");
    expect(JSON.stringify(passing.body)).not.toContain("Security");
    box.chatgptDeviceRefusal = { error: "OpenAI does not offer the device code for this sign-in.", off: true };
    const off = await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`);
    expect(JSON.stringify(off.body)).toContain("under Security");
  });

  it("finishes a code by itself at the half-minute look, once, even when two panels ask at the same moment", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose look" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Lou", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`)).status).toBe(200);
    const box = boxOf(made.body.id);
    const startsBefore = box.starts.length;
    box.chatgptDevice = "done";
    // Nobody has the settings open: the agent's own look notices the approval.
    expect(await runDurableObjectAlarm(env.AGENTS.get(env.AGENTS.idFromName(made.body.id)))).toBe(true);
    for (let tries = 0; tries < 200 && box.starts.length === startsBefore; tries++) await new Promise((resolve) => setTimeout(resolve, 25));
    let view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.uses).toBe("chatgpt");
    expect(view.modelAccount.chatgptDevice ?? null).toBeNull();

    // A second code, and two panels that ask at once after the approval: the agent starts again only once.
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`)).status).toBe(200);
    const again = box.starts.length;
    box.chatgptDevice = "done";
    const answers = await Promise.all([1, 2].map(() => call("GET", `/api/agents/${made.body.id}/harness/chatgpt/device`)));
    expect(answers.map((each) => each.body.status).sort()).toEqual(["done", "none"]);
    for (let tries = 0; tries < 200 && box.starts.length === again; tries++) await new Promise((resolve) => setTimeout(resolve, 25));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(box.starts.length).toBe(again + 1);
    view = (await call("GET", `/api/agents/${made.body.id}`)).body;
    expect(view.modelAccount.uses).toBe("chatgpt");
  });

  it("answers a question about a cancelled code with nothing, not with a failure", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose quiet" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Quin", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/agents/${made.body.id}/harness/chatgpt/device`)).status).toBe(200);
    expect((await call("DELETE", `/api/agents/${made.body.id}/harness/chatgpt`)).body).toEqual({ cancelled: true });
    expect((await call("GET", `/api/agents/${made.body.id}/harness/chatgpt/device`)).body).toEqual({ status: "none" });
    const activity = JSON.stringify((await call("GET", `/api/agents/${made.body.id}`)).body);
    expect(activity).not.toContain("lost the code");
  });

  it("says plainly when Goose stopped waiting for the address", async () => {
    const { chatGptFailureWords } = await import("../src/agent-object.js");
    expect(chatGptFailureWords("OAuth flow failed: timed out waiting for callback")).toContain("waits only 5 minutes");
  });

  // Since 12 December 2026 the cloud holds Cato agents only (owner). An agent made earlier on Claude Code moves to Cato
  // at its next start, with the instructions last kept for it, and its old conversations stay readable but end.
  it("moves an old Claude Code agent to Cato at its next start, keeps its instructions, and ends its old conversations", async () => {
    const group = (await call("POST", "/api/groups", { name: "Moved to Cato" })).body.id as string;
    const id = (await call("POST", "/api/agents", { name: "Milo", harness: { id: "goose" }, groupId: group })).body.id as string;
    const old = (await call("POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect((await call("POST", `/api/agents/${id}/sessions/${old}/prompt`, { text: "hello" })).status).toBe(202);
    const events = async (session: string) => ((await call("GET", `/api/agents/${id}/events?session=${session}&limit=2000`)).body as { event: { type: string; text?: string; message?: string } }[]).map((each) => each.event);
    await until(async () => (await events(old)).some((each) => each.type === "turn.end"));
    expect((await call("POST", `/api/agents/${id}/stop`)).status).toBe(200);
    await makeOldClaudeCodeAgent(id, (object) => {
      object.kv("agent.instructions", { content: "Answer in French.", pending: false });
      object.store.updateSpec({ ...object.record().spec, settings: { model: "sonnet" } });
    });
    const before = (await call("GET", "/api/agents")).body as { id: string; harness: { id: string } }[];
    expect(before.find((agent) => agent.id === id)?.harness.id).toBe("claude-code");

    expect((await call("POST", `/api/agents/${id}/start`)).status).toBeLessThan(300);
    const box = boxOf(id);
    expect(box.launches.at(-1)!.launch.command).toBe("/usr/local/bin/goose-acp");
    expect(box.disk.home.get(".goose/config/AGENTS.md")).toBe("Answer in French.");
    expect(box.disk.home.get(".goose/config/CATERVAS.md")).toContain("Your name is Cato.");
    const view = (await call("GET", `/api/agents/${id}`)).body;
    expect(view.harness.id).toBe("goose");
    expect(view.settings).toEqual({});
    expect(view.skills).toContain("catervas-guide");
    // The workspace's list was told, so the dashboard shows Cato.
    const listed = (await call("GET", "/api/agents")).body as { id: string; harness: { id: string } }[];
    expect(listed.find((agent) => agent.id === id)?.harness.id).toBe("goose");

    // The old conversation is still there to read, offers no going on, and says why when someone writes in it.
    const sessions = (await call("GET", `/api/agents/${id}/sessions`)).body as { id: string; resumable: boolean; live: boolean }[];
    expect(sessions.find((each) => each.id === old)).toMatchObject({ resumable: false, live: false });
    expect((await call("POST", `/api/agents/${id}/sessions/${old}/prompt`, { text: "still there?" })).status).toBe(202);
    await until(async () => (await events(old)).some((each) => each.type === "error" && each.message?.includes(MOVED_TO_CATO_WORDS)));

    // A new conversation works.
    const fresh = (await call("POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect((await call("POST", `/api/agents/${id}/sessions/${fresh}/prompt`, { text: "bonjour" })).status).toBe(202);
    await until(async () => (await events(fresh)).some((each) => each.type === "message.delta" && each.text === "echo: bonjour"));
  });
});
