import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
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

/** The parts of an agent's object the tests reach into to give it an account of its own, as before 13 December 2026. */
interface OwnAccountInside {
  vault: { set(name: string, value: string, by: string | null): Promise<unknown>; get(name: string): Promise<string | undefined> };
  kv(key: string, value: unknown): void;
  get(key: string): unknown;
}

const PLAN = JSON.stringify({ access_token: "access-1", refresh_token: "refresh-1", id_token: null, expires_at: "2099-01-01T00:00:00Z", account_id: "acct_team" });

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
    // The same list as the installed version's (GOOSE_CONTEXT_FILE_NAMES in packages/adapters/src/builtin.ts).
    expect(JSON.parse(launch.env.CONTEXT_FILE_NAMES!)).toEqual([".goosehints", "AGENTS.md", "CATERVAS.md", "PROJECT.md", "MEMORY.md", "CODEMAP.md"]);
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

  // Every model access is the workspace's (owner, 13 December 2026): an agent has no OpenRouter account, ChatGPT plan
  // or Claude subscription of its own, and the routes that gave it one are gone.
  it("gives an agent no model account of its own: the routes for one answer that there is no such page", async () => {
    const group = (await call("POST", "/api/groups", { name: "No own account" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Nell", harness: { id: "goose" }, groupId: group });
    const id = made.body.id as string;
    for (const [method, path] of [
      ["POST", `/api/agents/${id}/harness/openrouter`],
      ["POST", `/api/agents/${id}/harness/chatgpt`],
      ["POST", `/api/agents/${id}/harness/chatgpt/device`],
      ["GET", `/api/agents/${id}/harness/chatgpt/device`],
      ["DELETE", `/api/agents/${id}/harness/chatgpt`],
      ["POST", `/api/agents/${id}/harness/chatgpt/return`],
      ["PUT", `/api/agents/${id}/model-account`],
      ["GET", "/api/harness-accounts"],
    ] as const) {
      expect((await call(method, path, method === "GET" || method === "DELETE" ? undefined : { uses: "subscription" })).status, `${method} ${path}`).toBe(404);
    }
    expect((await open(`/api/openrouter/callback/${id}?state=x&code=y`)).status).toBe(404);
    const view = (await call("GET", `/api/agents/${id}`)).body;
    expect(view.modelAccount).toBeUndefined();
    expect(view.account).toBeUndefined();
  });

  it("moves a person's own OpenRouter key of before into the workspace's Model center at the agent's next start", async () => {
    const group = (await call("POST", "/api/groups", { name: "Old router" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Rory", harness: { id: "goose" }, groupId: group });
    const id = made.body.id as string;
    // As an agent signed in to OpenRouter on its own before 13 December 2026 was kept.
    const object = env.AGENTS.get(env.AGENTS.idFromName(id));
    await runInDurableObject(object, async (instance) => {
      const inside = instance as unknown as OwnAccountInside;
      await inside.vault.set("openrouter-key", "sk-or-v1-stand-in-own-router-key", "ada");
      inside.kv("agent.model-account", { uses: "openrouter", personId: "ada", name: "Ada", since: 1 });
    });
    expect((await call("POST", `/api/agents/${id}/start`)).status).toBeLessThan(300);
    const center = (await call("GET", `/api/groups/${group}/model-center`)).body;
    expect(center.sources).toMatchObject([{ kind: "openrouter" }]);
    const started = boxOf(id).starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("openrouter");
    expect(started.OPENROUTER_API_KEY).toBe(STAND_INS.openrouter);
    expect(JSON.stringify(started)).not.toContain("sk-or-v1-stand-in-own-router-key");
    await runInDurableObject(object, async (instance) => {
      const inside = instance as unknown as OwnAccountInside;
      expect(await inside.vault.get("openrouter-key")).toBeUndefined();
      expect(inside.get("agent.model-account") ?? null).toBeNull();
    });
  });

  // The owner chose the device code on 6 December 2026: the browser sign-in's page at localhost:1455 cannot open in
  // the cloud, and OpenAI recommends the device code for remote computers. Since 13 December 2026 it runs only from
  // the workspace's Model center, and the plan always joins it.
  it("adds a ChatGPT plan to the Model center with a short code typed on OpenAI's page, and nothing pasted back", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose code" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Dev", harness: { id: "goose" }, groupId: group });
    const begun = await call("POST", `/api/groups/${group}/model-center/chatgpt`);
    expect(begun.status, JSON.stringify(begun.body)).toBe(200);
    expect(begun.body.signingIn).toMatchObject({ code: "WXYZ-1234", page: "https://auth.openai.com/codex/device" });
    const agent = env.AGENTS.get(env.AGENTS.idFromName(made.body.id));
    expect(await agent.chatGptDeviceStatus()).toEqual({ value: { status: "waiting" } });
    // The person types the code on OpenAI's page; the program in the container writes Goose's sign-in file.
    const box = boxOf(made.body.id);
    box.chatgptTokens = PLAN;
    box.chatgptDevice = "done";
    expect(await agent.chatGptDeviceStatus()).toEqual({ value: { status: "done" } });
    const center = await until(async () => {
      const view = (await call("GET", `/api/groups/${group}/model-center`)).body;
      return view.sources.some((each: { kind: string }) => each.kind === "chatgpt") && view.signingIn === null && view;
    });
    expect(center.sources).toMatchObject([{ kind: "chatgpt" }]);
    expect((await call("GET", `/api/agents/${made.body.id}`)).body.modelAccount).toBeUndefined();
  });

  // Until 8 December 2026 every refusal to start a code read as "switch on device code sign-in".
  it("says why a code did not start, and asks to switch on device codes only when OpenAI does not offer them", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose refusal" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Rae", harness: { id: "goose" }, groupId: group });
    // A first code wakes the agent's computer; the next start of a code is refused.
    expect((await call("POST", `/api/groups/${group}/model-center/chatgpt`)).status).toBe(200);
    expect((await call("DELETE", `/api/groups/${group}/model-center/chatgpt`)).status).toBe(200);
    const box = boxOf(made.body.id);
    box.chatgptDeviceRefusal = { error: "OpenAI did not start the sign-in (530)." };
    const passing = await call("POST", `/api/groups/${group}/model-center/chatgpt`);
    expect(passing.status).toBe(502);
    expect(JSON.stringify(passing.body)).toContain("(530)");
    expect(JSON.stringify(passing.body)).not.toContain("Security");
    box.chatgptDeviceRefusal = { error: "OpenAI does not offer the device code for this sign-in.", off: true };
    const off = await call("POST", `/api/groups/${group}/model-center/chatgpt`);
    expect(JSON.stringify(off.body)).toContain("under Security");
  });

  it("finishes a code by itself at the half-minute look, with nobody's settings open", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose look" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Lou", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/groups/${group}/model-center/chatgpt`)).status).toBe(200);
    const box = boxOf(made.body.id);
    box.chatgptTokens = PLAN;
    box.chatgptDevice = "done";
    expect(await runDurableObjectAlarm(env.AGENTS.get(env.AGENTS.idFromName(made.body.id)))).toBe(true);
    await until(async () => (await call("GET", `/api/groups/${group}/model-center`)).body.sources.some((each: { kind: string }) => each.kind === "chatgpt"));
  });

  it("cancels a code from the Model center, in the container too, and answers a later question with nothing", async () => {
    const group = (await call("POST", "/api/groups", { name: "Goose quiet" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Quin", harness: { id: "goose" }, groupId: group });
    expect((await call("POST", `/api/groups/${group}/model-center/chatgpt`)).status).toBe(200);
    const box = boxOf(made.body.id);
    expect(box.chatgptDevice).toBe("waiting");
    const cancelled = await call("DELETE", `/api/groups/${group}/model-center/chatgpt`);
    expect(cancelled.body.signingIn).toBeNull();
    expect(box.chatgptDevice).toBeNull();
    expect(await env.AGENTS.get(env.AGENTS.idFromName(made.body.id)).chatGptDeviceStatus()).toEqual({ value: { status: "none" } });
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
