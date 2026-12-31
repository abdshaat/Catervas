// Proves on the real agent programs what a change of configuration without a restart depends on. Catervas gives a
// running agent new connectors and another model key by closing a quiet conversation and picking it up again
// (`session/close`, then `session/resume`), and it sends the settings of the conversation again after that. An update
// of a program or of its helper can change this behaviour, and the tests with the stand-in program do not see that.
//
// It talks to each helper as Catervas does, over ACP. The model is a stand-in service on this computer that records
// each call, so the check needs no account and no key and costs nothing. GitHub's checks run it after
// scripts/check-installs.mjs, on a computer where Catervas installed the programs.
//
//   node scripts/check-live-config.mjs [claude-code] [codex]
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catervasHome = process.env.CATERVAS_HOME ?? path.join(os.homedir(), ".catervas");
const { ensureBridge, getAdapter } = await import(pathToFileURL(path.join(repo, "packages/adapters/dist/index.js")).href);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-live-config-"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const children = new Set();

// The programs that a helper started, and the programs under them, each with the time of its start. Linux tells this
// in /proc. On another system the list is empty, and the folder goes with the retries of its removal.
function started(pid) {
  try {
    // The name of a program can hold spaces and brackets, so the fields count from the last bracket.
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { parent: Number(fields[1]), at: fields[19] };
  } catch {
    return null;
  }
}
function descendants(roots) {
  let all;
  try {
    all = fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
  } catch {
    return [];
  }
  const known = new Map(all.map((pid) => [pid, started(pid)]).filter(([, state]) => state !== null));
  const found = [];
  let layer = new Set(roots);
  while (layer.size > 0) {
    const next = new Set();
    for (const [pid, state] of known) {
      if (layer.has(state.parent) && !found.some((each) => each.pid === pid)) {
        found.push({ pid, at: state.at });
        next.add(pid);
      }
    }
    layer = next;
  }
  return found;
}
// True while the same program still runs under that number, and not another one that got the number later.
const runs = (each) => started(each.pid)?.at === each.at;
const servers = new Set();

/** One line for each thing that was proven. The first thing that does not hold ends the check. */
function proven(holds, words, seen) {
  if (!holds) throw new Error(`Not as Catervas needs it: ${words}.${seen === undefined ? "" : ` Seen: ${JSON.stringify(seen)}`}`);
  console.log(`  ✓ ${words}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The stand-in for the model services of Anthropic and OpenAI. It answers every call with one word, or with the call
// of a tool when the message asks for one, and keeps what each call carried.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Each model call that arrived: the key it carried, its tools, its effort, the last words of the person in it (`said`),
 * everything that the conversation held (`history`), and the result of a tool call that came back with it.
 */
const calls = [];
/** The tool call that the stand-in asked for and whose result it waits for. */
let asked = null;
/** Every tool call that the stand-in asked for. A program that asks before a call names the call by this id. */
const askedCalls = new Set();

function anthropic(body, request, response) {
  const tools = (body.tools ?? []).map((tool) => tool.name);
  const all = body.messages ?? [];
  let from = all.length - 1;
  while (from > 0 && all[from - 1].role !== "assistant") from--;
  const parts = all.slice(Math.max(from, 0)).flatMap((message) => (Array.isArray(message.content) ? message.content : [{ type: "text", text: String(message.content ?? "") }]));
  // The last message of the person with words in it. A call that carries the result of a tool has none after it.
  const texts = (message) => (Array.isArray(message.content) ? message.content.filter((part) => part.type === "text").map((part) => part.text) : [String(message.content ?? "")]);
  const said = texts(all.findLast((message) => message.role === "user" && texts(message).length > 0) ?? {}).join(" ");
  const result = parts.find((part) => part.type === "tool_result" && part.tool_use_id === asked);
  const key = request.headers["x-api-key"] ?? (request.headers.authorization ? `bearer ${String(request.headers.authorization).replace(/^Bearer /, "")}` : "none");
  // Claude Code also sends small calls of its own, such as one for a title. Only a call with tools is a reply.
  calls.push({ maker: "anthropic", key, tools, reply: tools.length > 0, effort: body.output_config?.effort ?? null, said, history: JSON.stringify(all), result: result ? JSON.stringify(result.content) : null });
  let block = { type: "text", text: "ok" };
  let stop = "end_turn";
  if (tools.length > 0 && result) asked = null;
  else if (tools.length > 0 && /CALL ping/.test(said) && tools.includes("mcp__tiny__ping")) {
    block = { type: "tool_use", id: `toolu_${Date.now()}`, name: "mcp__tiny__ping", input: {} };
    stop = "tool_use";
    asked = block.id;
    askedCalls.add(block.id);
  }
  const message = { id: "msg_standin", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
  if (!body.stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  send("message_start", { message });
  if (block.type === "text") {
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "ok" } });
  } else {
    send("content_block_start", { index: 0, content_block: { ...block, input: {} } });
    send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: "{}" } });
  }
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
  send("message_stop", {});
  response.end();
}

let responses = 0;
function openai(body, request, response) {
  const input = Array.isArray(body.input) ? body.input : [];
  const at = input.findLastIndex((item) => item.role === "user");
  const said = JSON.stringify(input[at] ?? "");
  const after = input.slice(at + 1).filter((item) => /_output$/.test(item.type ?? ""));
  const tools = (body.tools ?? []).map((tool) => tool.name ?? tool.type);
  calls.push({
    maker: "openai",
    key: String(request.headers.authorization ?? "none"),
    tools,
    reply: tools.length > 0,
    effort: body.reasoning?.effort ?? null,
    said,
    history: JSON.stringify(input),
    result: after.length > 0 ? JSON.stringify(after.at(-1)) : null,
  });
  const id = `resp_${++responses}`;
  // Codex keeps the tools of a connector behind its tool search, so the stand-in searches first and then calls.
  let item = { type: "message", id: `msg_${responses}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: "ok", annotations: [] }] };
  if (tools.length > 0 && /CALL ping/.test(said)) {
    if (after.length === 0) item = { type: "tool_search_call", id: `ts_${responses}`, call_id: `ts_${responses}`, status: "completed", execution: "client", arguments: { query: "ping tiny", limit: 5 } };
    else if (after.length === 1) {
      const found = (after[0].tools ?? [])[0];
      if (found) item = { type: "function_call", id: `fc_${responses}`, call_id: `fc_${responses}`, status: "completed", namespace: found.type === "namespace" ? found.name : "mcp__tiny", name: "ping", arguments: "{}" };
      if (found) askedCalls.add(item.call_id);
    }
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("response.created", { response: { id } });
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", {
    response: { id, status: "completed", output: [item], usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } },
  });
  response.end();
}

const service = http.createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", async () => {
    let raw = Buffer.concat(chunks);
    if (request.headers["content-encoding"] === "zstd") raw = (await import("node:zlib")).zstdDecompressSync(raw);
    let body = {};
    try {
      body = JSON.parse(raw.toString());
    } catch {
      // A call without a body, such as the list of models.
    }
    const route = (request.url ?? "").split("?")[0];
    if (request.method === "POST" && route.endsWith("/v1/messages")) return anthropic(body, request, response);
    if (request.method === "POST" && route.endsWith("/responses")) return openai(body, request, response);
    if (route.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ object: "list", data: ["gpt-5.5", "gpt-5.4"].map((model) => ({ id: model, object: "model" })) }));
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ type: "error", error: { type: "not_found_error", message: "The stand-in knows no such address." } }));
  });
});
servers.add(service);
await new Promise((done) => service.listen(0, "127.0.0.1", done));
const modelAddress = `http://127.0.0.1:${service.address().port}`;

// ---------------------------------------------------------------------------------------------------------------------
// A small connector over stdio with one tool, "ping", which answers "pong". It notes each request in a file.
// ---------------------------------------------------------------------------------------------------------------------

const connectorLog = path.join(work, "connector.log");
const connectorFile = path.join(work, "tiny-connector.mjs");
fs.writeFileSync(
  connectorFile,
  `import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
const note = (words) => appendFileSync(${JSON.stringify(connectorLog)}, words + "\\n");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  note(message.method);
  if (message.method === "initialize") send({ id: message.id, result: { protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tiny", version: "1" } } });
  else if (message.method === "tools/list") send({ id: message.id, result: { tools: [{ name: "ping", description: "Answers pong.", inputSchema: { type: "object", properties: {} } }] } });
  else if (message.method === "tools/call") send({ id: message.id, result: { content: [{ type: "text", text: "pong" }] } });
  else send({ id: message.id, result: {} });
}).on("close", () => process.exit(0));
`,
);
const connector = { name: "tiny", command: process.execPath, args: [connectorFile], env: [] };
const toolCalls = () => (fs.existsSync(connectorLog) ? fs.readFileSync(connectorLog, "utf8").split("\n").filter((line) => line === "tools/call").length : 0);

// ---------------------------------------------------------------------------------------------------------------------
// One helper program, spoken to over ACP as Catervas speaks to it.
// ---------------------------------------------------------------------------------------------------------------------

async function start(id, env) {
  const adapter = getAdapter(id);
  const found = await adapter.detect({ env: process.env, home: os.homedir() });
  if (found === null) return null;
  const program = found.path;
  const entry = await ensureBridge(catervasHome, adapter.helper);
  const cwd = path.join(work, id, "project");
  fs.mkdirSync(cwd, { recursive: true });
  const child = spawn(process.execPath, [entry], { cwd, env: env(program, path.join(work, id)), stdio: ["pipe", "pipe", "pipe"] });
  children.add(child);
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  // A helper that ended takes no more words. The request that waits for it says so.
  child.stdin.on("error", () => undefined);
  const waiting = new Map();
  child.on("exit", (code) => {
    for (const answer of waiting.values()) answer({ error: { message: `The helper ended with code ${code}. Its last words: ${errors.slice(-600)}` } });
    waiting.clear();
  });
  let next = 1;
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.method === undefined) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    } else if (message.id !== undefined) {
      // A question of the program. Only the call that the stand-in asked for is allowed: the tool of the check, which
      // is harmless. Anything else is refused.
      const forPing = message.method === "session/request_permission" && askedCalls.has(message.params?.toolCall?.toolCallId);
      const allow = forPing ? (message.params?.options ?? []).find((option) => /^allow/.test(option.kind)) : undefined;
      const answer = allow ? { result: { outcome: { outcome: "selected", optionId: allow.optionId } } } : { error: { code: -32601, message: "The check does not answer this." } };
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...answer })}\n`);
    }
  });
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const number = next++;
      const timer = setTimeout(() => reject(new Error(`${id} did not answer ${method} in 90 seconds. Its last words: ${errors.slice(-600)}`)), 90_000);
      waiting.set(number, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(`${id} refused ${method}: ${JSON.stringify(message.error)}`));
        else resolve(message.result);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: number, method, params })}\n`);
    });
  const started = await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "catervas", version: "0.0.0" } });
  console.log(`\n${adapter.displayName} ${found.version ?? ""}: ${program}, helper ${adapter.helper.package} ${started.agentInfo?.version ?? adapter.helper.version}`);
  return {
    cwd,
    call,
    /** Send one message and give back the model calls that it led to. */
    async say(sessionId, words) {
      const before = calls.length;
      const answer = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: words }] });
      // The stand-in notes a call before it answers, so each call of this reply is in the list now. A call of another
      // conversation, or one that the program makes for itself, does not carry these words.
      return { stopReason: answer.stopReason, replies: calls.slice(before).filter((each) => each.reply && each.said.includes(words)) };
    },
    /** As Catervas does it for a quiet conversation: close it, then pick it up with what it gets now. */
    async pickUp(sessionId, params) {
      await call("session/close", { sessionId });
      return call("session/resume", { sessionId, cwd, ...params });
    },
    runs: () => child.exitCode === null && child.signalCode === null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code: the model key and the connectors travel with each opening, so a conversation takes another key and
// other connectors at a pick-up, and a second conversation keeps what it was opened with.
// ---------------------------------------------------------------------------------------------------------------------

async function claudeCode() {
  const helper = await start("claude-code", (program, folder) => {
    // No key and no sign-in at the start of the program, as Catervas starts it, and nothing else of this computer.
    const env = {
      PATH: process.env.PATH,
      HOME: path.join(folder, "home"),
      CLAUDE_CONFIG_DIR: path.join(folder, "config"),
      CLAUDE_CODE_EXECUTABLE: program,
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      ENABLE_TOOL_SEARCH: "false",
    };
    fs.mkdirSync(env.HOME, { recursive: true });
    fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
    return env;
  });
  if (helper === null) return false;
  const opening = (key, mcpServers = []) => ({
    mcpServers,
    _meta: { claudeCode: { options: { settings: { model: "haiku", env: { ANTHROPIC_BASE_URL: modelAddress, ...key } } } } },
  });
  const keyOf = (said) => said.replies.at(-1)?.key;
  // Catervas sends the mode of a thread after each opening. In the mode that asks, the check answers the question.
  const asks = (sessionId) => helper.call("session/set_config_option", { sessionId, configId: "mode", value: "default" });

  const a = (await helper.call("session/new", { cwd: helper.cwd, ...opening({ ANTHROPIC_API_KEY: "standin-key-one" }) })).sessionId;
  const b = (await helper.call("session/new", { cwd: helper.cwd, ...opening({ ANTHROPIC_API_KEY: "standin-key-other" }) })).sessionId;
  let said = await helper.say(a, "MARK first");
  proven(keyOf(said) === "standin-key-one", "a conversation thinks with the key that its opening gave it", said.replies);
  proven(said.replies.at(-1).effort !== "low", "a conversation opens with the effort of the program, which is not low", said.replies.at(-1).effort);
  proven(!said.replies.at(-1).tools.includes("mcp__tiny__ping"), "a conversation that was opened with no connector has no tool of one");

  await helper.pickUp(a, opening({ ANTHROPIC_API_KEY: "standin-key-two" }, [connector]));
  await asks(a);
  await helper.call("session/set_config_option", { sessionId: a, configId: "effort", value: "low" });
  said = await helper.say(a, "MARK second");
  proven(said.replies.at(-1)?.effort === "low", "an effort that is sent after the pick-up holds in the next model call", said.replies.at(-1)?.effort);
  proven(keyOf(said) === "standin-key-two", "after close and resume, the conversation thinks with the key of the pick-up", said.replies);
  proven(said.replies.at(-1).history.includes("MARK first"), "after close and resume, the conversation still holds what was said before");
  proven(said.replies.at(-1).tools.includes("mcp__tiny__ping"), "after close and resume, the conversation has the tool of a new connector", said.replies.at(-1).tools.filter((tool) => tool.startsWith("mcp__")));
  const before = toolCalls();
  said = await helper.say(a, "CALL ping");
  proven(toolCalls() === before + 1 && /pong/.test(said.replies.at(-1)?.result ?? ""), "the tool of the new connector answers a call", said.replies.map((each) => each.result));

  said = await helper.say(b, "MARK other");
  proven(keyOf(said) === "standin-key-other" && !said.replies.at(-1).tools.includes("mcp__tiny__ping"), "a second conversation keeps the key and the connectors of its own opening", said.replies);

  await helper.pickUp(a, opening({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-standin-token" }));
  said = await helper.say(a, "MARK third");
  proven(keyOf(said) === "bearer sk-ant-oat01-standin-token", "a pasted token of a pick-up goes as a bearer token", said.replies);
  proven(!said.replies.at(-1).tools.includes("mcp__tiny__ping"), "a connector that the pick-up leaves out is gone");
  proven(helper.runs(), "the helper program ran from the first step to the last");
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Codex: close and resume give a conversation new connectors and keep what was said in it. Model, effort and mode
// can be those of the program again after that, so Catervas sends them again, and they must hold.
// ---------------------------------------------------------------------------------------------------------------------

async function codex() {
  const helper = await start("codex", (program, folder) => {
    const home = path.join(folder, "home");
    fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
    // The model service is the stand-in. Without apps and plugins, Codex fetches nothing from the internet for them.
    fs.writeFileSync(
      path.join(home, ".codex", "config.toml"),
      `model = "gpt-5.5"\nmodel_provider = "stand"\ncheck_for_update_on_startup = false\n[model_providers.stand]\nname = "stand"\nbase_url = "${modelAddress}/v1"\nenv_key = "STAND_KEY"\nwire_api = "responses"\nsupports_websockets = false\n[features]\napps = false\nplugins = false\n`,
    );
    return { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, ".codex"), CODEX_PATH: program, STAND_KEY: "standin-key-codex" };
  });
  if (helper === null) return false;
  const effortOf = (answer) => (answer.configOptions ?? []).find((option) => option.category === "thought_level");

  const opened = await helper.call("session/new", { cwd: helper.cwd, mcpServers: [] });
  const a = opened.sessionId;
  // Catervas sends the mode of a thread after each opening. In a mode that asks, the check answers the question. In
  // the mode that Codex opens with, a second model call reviews each tool call, and the stand-in is no reviewer.
  const mode = (opened.configOptions ?? []).find((option) => option.category === "mode");
  const asks = (sessionId) => helper.call("session/set_config_option", { sessionId, configId: mode.id, value: "workspace-write" });
  proven(mode?.options?.some((option) => option.value === "workspace-write") === true, "the program offers the mode workspace-write", mode);
  const b = (await helper.call("session/new", { cwd: helper.cwd, mcpServers: [] })).sessionId;
  let said = await helper.say(a, "MARK first");
  proven(said.replies.at(-1)?.key === "Bearer standin-key-codex", "a conversation calls the model service of its configuration", said.replies);

  let before = toolCalls();
  await helper.pickUp(a, { mcpServers: [connector] });
  await asks(a);
  said = await helper.say(a, "CALL ping");
  proven(toolCalls() === before + 1, "after close and resume, the tool of a new connector answers a call", said.replies.map((each) => each.result));
  proven(said.replies.at(-1).history.includes("MARK first"), "after close and resume, the conversation still holds what was said before");

  // Model, effort and mode are those of the program again after a pick-up, so Catervas sends them again.
  const effort = effortOf(opened);
  const other = effort?.options?.map((option) => option.value).find((value) => value !== effort.currentValue);
  proven(other !== undefined, "the program offers an effort to choose", effort);
  await helper.call("session/set_config_option", { sessionId: a, configId: effort.id, value: other });
  const again = await helper.pickUp(a, { mcpServers: [] });
  console.log(`  · after a pick-up the effort is "${effortOf(again)?.currentValue}", and it was set to "${other}" before`);
  await helper.call("session/set_config_option", { sessionId: a, configId: effort.id, value: other });
  await asks(a);
  before = toolCalls();
  said = await helper.say(a, "CALL ping");
  proven(said.replies.at(-1)?.effort === other, "an effort that is sent again after the pick-up holds in the next model call", said.replies.at(-1));
  const searches = said.replies.filter((each) => each.result?.includes("tool_search_output"));
  proven(searches.length > 0 && !searches.some((each) => each.result.includes("mcp__tiny")) && toolCalls() === before, "a connector that the pick-up leaves out is not found by the tool search, and answers no call", said.replies.map((each) => each.result));

  said = await helper.say(b, "MARK other");
  proven(said.stopReason === "end_turn" && said.replies.length > 0, "a second conversation still answers", said);
  proven(helper.runs(), "the helper program ran from the first step to the last");
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------

const programs = { "claude-code": claudeCode, codex };
const chosen = process.argv.slice(2).length > 0 ? process.argv.slice(2) : Object.keys(programs);
let failed = null;
try {
  for (const id of chosen) {
    if (!programs[id]) throw new Error(`The check knows no program "${id}". It knows: ${Object.keys(programs).join(", ")}.`);
    // A computer without the program proves nothing about it, and says so.
    if (!(await programs[id]())) throw new Error(`${id} is not installed on this computer, so nothing was proven for it.`);
  }
  console.log("\nA change without a restart can depend on each program that was checked.");
} catch (error) {
  failed = error;
} finally {
  // A helper ends its program, but the program starts programs of its own that outlive it for a moment and write
  // into the folder again. So the check notes each program under a helper first, and the folder goes after the last.
  const under = descendants([...children].map((child) => child.pid));
  const ended = [...children].map((child) => (child.exitCode !== null || child.signalCode !== null ? null : new Promise((done) => child.once("exit", done))));
  for (const child of children) child.kill();
  await Promise.race([Promise.all(ended), sleep(10_000)]);
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  for (let waited = 0; waited < 5_000 && under.some(runs); waited += 100) await sleep(100);
  for (const each of under.filter(runs)) {
    try {
      process.kill(each.pid, "SIGKILL");
    } catch {
      // It ended between the question and the signal.
    }
  }
  for (let waited = 0; waited < 5_000 && under.some(runs); waited += 100) await sleep(100);
  for (const server of servers) server.close();
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.error(`The folder ${work} stays: ${error.message}`);
  }
}
if (failed) {
  console.error(`\n${failed.message}`);
  process.exit(1);
}
process.exit(0);
