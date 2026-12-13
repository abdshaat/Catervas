#!/usr/bin/env node
// Stands between an agent program and a connector that runs as a program on this computer, so that Catervas can
// apply the person's levels of access to each tool call, as it does for a connector it passes requests on to.
//
//   node connector-gate.mjs <command> [arguments...]
//
// It starts the connector's program with the given command, and passes messages both ways, one JSON message per
// line, as connectors speak over a program's input and output. Before a tool call reaches the connector, it asks
// Catervas at CATERVAS_GATE_URL, with the agent's own secret in CATERVAS_GATE_SECRET, whether the call may go on.
// Catervas answers at once, or once the person has answered a question about it. A refused call is answered here,
// with Catervas's words, and the connector never sees it. When the connector lists its tools, Catervas is told
// them and says which to show. If Catervas cannot be reached, calls are refused: a call is never passed on unchecked.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const [command, ...args] = process.argv.slice(2);
const gateUrl = process.env.CATERVAS_GATE_URL;
const gateSecret = process.env.CATERVAS_GATE_SECRET;
if (!command || !gateUrl || !gateSecret) {
  process.stderr.write("connector-gate: a command, CATERVAS_GATE_URL and CATERVAS_GATE_SECRET are all needed.\n");
  process.exit(2);
}
const env = { ...process.env };
delete env.CATERVAS_GATE_URL;
delete env.CATERVAS_GATE_SECRET;

// A connector can name a command that readies what it needs, such as Playwright's browser, in
// CATERVAS_CONNECTOR_PREPARE, as a JSON list of the program and its arguments. It runs beside the connector and does
// not hold up its start, which a long download would do past the agent program's patience. Its output goes to
// standard error, because standard output carries the connector's messages.
const prepare = env.CATERVAS_CONNECTOR_PREPARE;
delete env.CATERVAS_CONNECTOR_PREPARE;
if (prepare) {
  try {
    const [run, ...rest] = JSON.parse(prepare);
    const readying = spawn(run, rest, { stdio: ["ignore", 2, 2], env, shell: process.platform === "win32" });
    readying.on("error", (error) => process.stderr.write(`connector-gate: could not start ${run}: ${error.message}\n`));
    readying.unref();
  } catch (error) {
    process.stderr.write(`connector-gate: CATERVAS_CONNECTOR_PREPARE is not a JSON list: ${error.message}\n`);
  }
}

const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], env, shell: process.platform === "win32" });
child.on("error", (error) => {
  process.stderr.write(`connector-gate: could not start ${command}: ${error.message}\n`);
  process.exit(127);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const name of ["SIGINT", "SIGTERM"]) process.on(name, () => child.kill(name));

/** Tool calls waiting for Catervas, by their id, so that a call the agent gives up on stops waiting too. */
const waiting = new Map();
/** The ids of tools/list requests, whose answers carry the tools to tell Catervas about. */
const listing = new Set();

async function ask(body, signal) {
  const response = await fetch(gateUrl, {
    method: "POST",
    headers: { authorization: `Bearer ${gateSecret}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`Catervas answered ${response.status}`);
  return response.json();
}

const toAgent = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const toConnector = (line) => child.stdin.write(`${line}\n`);
const refusal = (id, text) => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } });

async function fromAgent(message, line) {
  if (message.method === "notifications/cancelled") {
    waiting.get(message.params?.requestId)?.abort();
    toConnector(line);
    return;
  }
  if (message.method === "tools/list" && message.id !== undefined) listing.add(message.id);
  if (message.method !== "tools/call") {
    toConnector(line);
    return;
  }
  const controller = new AbortController();
  waiting.set(message.id, controller);
  try {
    const answer = await ask({ call: { name: message.params?.name, arguments: message.params?.arguments } }, controller.signal);
    if (answer.allow === true) toConnector(line);
    else toAgent(refusal(message.id ?? null, String(answer.message ?? "Catervas did not allow this call.")));
  } catch {
    if (!controller.signal.aborted) {
      toAgent(refusal(message.id ?? null, "Catervas could not check whether this call is allowed, so it was not made. Nothing was done."));
    }
  } finally {
    waiting.delete(message.id);
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    toConnector(line);
    return;
  }
  for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
    void fromAgent(message, Array.isArray(parsed) ? JSON.stringify(message) : line);
  }
}).on("close", () => child.stdin.end());

// The connector's answers go back in the order it gave them, even while a list of tools is being checked.
let order = Promise.resolve();
createInterface({ input: child.stdout }).on("line", (line) => {
  order = order.then(async () => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${line}\n`);
      return;
    }
    if (message && listing.has(message.id) && Array.isArray(message.result?.tools)) {
      listing.delete(message.id);
      try {
        const answer = await ask({ list: { tools: message.result.tools } });
        if (Array.isArray(answer.tools)) message = { ...message, result: { ...message.result, tools: answer.tools } };
      } catch {
        // The tools are shown as they are; every call is still checked.
      }
      toAgent(message);
      return;
    }
    process.stdout.write(`${line}\n`);
  });
});
