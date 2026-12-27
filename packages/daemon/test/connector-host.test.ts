import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { McpServerSpec } from "@catervas/core";
import { ConnectorHost } from "../../runner/src/connector-host.js";
import { claudePrograms, codexFirstAlone } from "../../runner/src/own-programs.js";
import { isAlive, sleep, tempHome } from "./helpers.js";

/**
 * The runner serves the connectors that are programs on the computer. A program starts when a conversation calls it,
 * and not for each conversation that opens, so that many threads fit in the memory (25 December 2026).
 */

/** A connector that counts its starts, and remembers what its conversation did, as a browser does. */
const PROGRAM = `
const fs = require("node:fs");
fs.appendFileSync(process.env.STARTS, process.pid + "\\n");
let calls = 0;
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
let tools = [{ name: "note", inputSchema: { type: "object" } }];
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "notifications/cancelled") return send({ id: params.requestId, result: { content: [{ type: "text", text: "cancelled" }] } });
  if (id === undefined) return;
  if (method === "initialize") return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } });
  if (method === "tools/list") return send({ id, result: { tools } });
  if (method !== "tools/call") return send({ id, error: { code: -32601, message: "no" } });
  if (params.name === "die") process.exit(3);
  if (params.name === "hang") return;
  if (params.name === "grow") { tools = [...tools, { name: "more", inputSchema: { type: "object" } }]; send({ method: "notifications/tools/list_changed" }); }
  send({ id, result: { content: [{ type: "text", text: (process.env.GREETING ?? "") + " call " + ++calls }] } });
});
`;

let home: string;
let host: ConnectorHost;
let served: Extract<McpServerSpec, { url: string }>;

const starts = () => (fs.existsSync(path.join(home, "starts")) ? fs.readFileSync(path.join(home, "starts"), "utf8").trim().split("\n").map(Number) : []);

/** One conversation's connection, as the agent program makes it. */
class Connection {
  private session: string | null = null;
  private nextId = 1;
  constructor(readonly conversation: string) {}

  post(message: object, signal?: AbortSignal): Promise<Response> {
    return fetch(served.url, {
      method: "POST",
      headers: {
        ...Object.fromEntries(served.headers.map(({ name, value }) => [name.toLowerCase(), value])),
        "x-catervas-conversation": this.conversation,
        "content-type": "application/json",
        ...(this.session && { "mcp-session-id": this.session }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      ...(signal && { signal }),
    });
  }

  async ask(method: string, params: object = {}): Promise<any> {
    const response = await this.post({ id: this.nextId++, method, params });
    this.session = response.headers.get("mcp-session-id") ?? this.session;
    const text = await response.text();
    const lines = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
    return lines.length > 0 ? lines.find((line) => line.id !== undefined) : JSON.parse(text);
  }

  async open(): Promise<this> {
    const answer = await this.ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(answer.result.serverInfo.name).toBe("notes");
    await this.post({ method: "notifications/initialized" });
    return this;
  }

  /** Listen until the connector says this by itself. */
  async hears(method: string): Promise<void> {
    const stop = new AbortController();
    const headers = { ...Object.fromEntries(served.headers.map(({ name, value }) => [name.toLowerCase(), value])), "mcp-session-id": this.session! };
    const response = await fetch(served.url, { headers, signal: stop.signal });
    let text = "";
    for await (const chunk of response.body!) if ((text += Buffer.from(chunk).toString()).includes(method)) break;
    stop.abort();
  }

  async tools(): Promise<string[]> {
    return (await this.ask("tools/list")).result.tools.map((tool: { name: string }) => tool.name);
  }

  async call(name: string): Promise<string> {
    return (await this.ask("tools/call", { name, arguments: {} })).result.content[0].text;
  }
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !done(); tries++) await sleep(25);
  expect(done()).toBe(true);
}

beforeEach(async () => {
  home = tempHome();
  fs.writeFileSync(path.join(home, "program.cjs"), PROGRAM);
  host = new ConnectorHost({
    env: { PATH: process.env.PATH! },
    cwd: home,
    logFile: path.join(home, "connectors.log"),
    programs: () => [{ name: "notes", command: process.execPath, args: [path.join(home, "program.cjs")], env: { GREETING: "hello", STARTS: path.join(home, "starts") } }],
    times: { unusedMs: 300, stopMs: 300 },
  });
  await host.listen();
  const [one] = host.programs([]);
  served = one as typeof served;
});

afterEach(() => {
  host.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the connectors that the runner serves", () => {
  it("start one program to learn what a connector offers, however many conversations open", async () => {
    const all = await Promise.all(Array.from({ length: 12 }, (_, at) => new Connection(`c${at}`).open()));
    for (const each of all) expect(await each.tools()).toEqual(["note"]);
    expect(starts()).toHaveLength(1);
    // Nobody called it, so it stops, and the next conversation needs none either.
    await until(() => host.running() === 0);
    await until(() => !isAlive(starts()[0]!));
    expect(await (await new Connection("late").open()).tools()).toEqual(["note"]);
    expect(starts()).toHaveLength(1);
  });

  it("give each conversation that calls one a program of its own, with its settings, until the conversation closes", async () => {
    const [one, two] = [await new Connection("one").open(), await new Connection("two").open()];
    expect(await one.call("note")).toBe("hello call 1");
    expect(await one.call("note")).toBe("hello call 2");
    expect(await two.call("note")).toBe("hello call 1");
    // A used program stays, because it possibly holds what the conversation did.
    await sleep(500);
    expect(host.running()).toBe(2);
    expect(host.holds("one")).toBe(true);
    host.endConversation("one");
    expect(host.holds("one")).toBe(false);
    expect(host.running()).toBe(1);
    await until(() => starts().filter(isAlive).length === 1);
    expect(await two.call("note")).toBe("hello call 2");
  });

  it("answer a call whose program stops, and start the program again for the next one", async () => {
    const one = await new Connection("one").open();
    expect(await one.call("die")).toMatch(/stopped \(exit code 3\)/);
    expect(await one.call("note")).toBe("hello call 1");
  });

  it("answer a call that is cancelled", async () => {
    const one = await new Connection("one").open();
    const hanging = one.ask("tools/call", { name: "hang", arguments: {} });
    await until(() => host.holds("one"));
    await sleep(100);
    await one.post({ method: "notifications/cancelled", params: { requestId: 2 } });
    expect((await hanging).result.content[0].text).toBe("cancelled");
  });

  it("keep new tools of one conversation out of the others", async () => {
    const [one, two] = [await new Connection("one").open(), await new Connection("two").open()];
    await one.call("grow");
    expect(await one.tools()).toEqual(["note", "more"]);
    expect(await two.tools()).toEqual(["note"]);
  });

  it("stop the program of a connection that died in the middle of a call, when the conversation opens again", async () => {
    const one = await new Connection("one").open();
    const died = new AbortController();
    const hanging = one.post({ id: 9, method: "tools/call", params: { name: "hang", arguments: {} } }, died.signal).then((response) => response.text());
    await until(() => host.holds("one"));
    died.abort();
    await expect(hanging).rejects.toThrow();
    await sleep(100);
    const again = await new Connection("one").open();
    expect(await again.call("note")).toBe("hello call 1");
    expect(host.running()).toBe(1);
  });

  it("refuse a call without the agent's own key, and one from a web page", async () => {
    const plain = await fetch(served.url, { method: "POST", body: "{}" });
    expect(plain.status).toBe(401);
    const page = await fetch(served.url, { method: "POST", body: "{}", headers: { authorization: served.headers[0]!.value, origin: "https://example.com" } });
    expect(page.status).toBe(401);
  });

  it("stop with the agent", async () => {
    const one = await new Connection("one").open();
    await one.call("note");
    host.close();
    await until(() => !starts().some(isAlive));
  });
});

/**
 * The first thread after each start of an agent waited until its slowest connector had started: 7 to 13 seconds for
 * three usual ones with the real Claude Code, and later threads 0.15 seconds. What a connector offered the last time
 * is on the disk now, and the runner asks it again behind the open thread.
 */
describe("what the connectors offered before the agent started again", () => {
  const memory = () => path.join(home, "connectors.json");
  let program: { name: string; command: string; args: string[]; env: Record<string, string> };

  beforeEach(() => {
    // As with `npx`, nothing in the settings shows that the program behind them is another one now.
    fs.writeFileSync(path.join(home, "npx.cjs"), 'require("./program.cjs");');
  });

  /** The runner of the agent starts again. */
  const again = async (env: Record<string, string> = {}): Promise<void> => {
    host.close();
    program = { name: "notes", command: process.execPath, args: [path.join(home, "npx.cjs")], env: { STARTS: path.join(home, "starts"), TOKEN: "a-secret-value", ...env } };
    host = new ConnectorHost({ env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), programs: () => [program], times: { unusedMs: 300, stopMs: 300 } });
    await host.listen();
    served = host.programs([])[0] as typeof served;
  };
  /** Another version of the connector, in the same place. */
  const release = (change: (code: string) => string) => fs.writeFileSync(path.join(home, "program.cjs"), change(PROGRAM));
  const HELD = `if (method === "initialize") { const wait = () => (fs.existsSync(process.env.STARTS + ".go") ? send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } }) : setTimeout(wait, 10)); return wait(); }\n  if (method === "initialize")`;
  const hold = (code: string) => code.replace('if (method === "initialize")', HELD);
  const learned = async () => {
    await again();
    expect(await (await new Connection("first").open()).tools()).toEqual(["note"]);
    await until(() => fs.existsSync(memory()));
  };

  it("opens the first thread before the connector answered, and asks the connector behind it", async () => {
    await learned();
    release(hold);
    await again();
    const one = await new Connection("one").open();
    expect(await one.tools()).toEqual(["note"]);
    expect(await (await new Connection("two").open()).tools()).toEqual(["note"]);
    // One program started, and it did not answer yet.
    await until(() => starts().length === 2);
    const called = one.call("note");
    fs.writeFileSync(path.join(home, "starts.go"), "");
    expect(await called).toBe(" call 1");
    expect(starts()).toHaveLength(2);
  });

  it("tells each open thread when the connector offers something else now", async () => {
    await learned();
    release((code) => hold(code).replace('name: "note"', 'name: "write"'));
    await again();
    const threads = [await new Connection("one").open(), await new Connection("two").open()];
    for (const each of threads) expect(await each.tools()).toEqual(["note"]);
    const heard = threads.map((each) => each.hears("notifications/tools/list_changed"));
    fs.writeFileSync(path.join(home, "starts.go"), "");
    await Promise.all(heard);
    for (const each of threads) expect(await each.tools()).toEqual(["write"]);
    // The next start knows the new ones.
    await again();
    expect(await (await new Connection("later").open()).tools()).toEqual(["write"]);
  });

  it("forgets a connector that does not start any more, and tells the open threads", async () => {
    await learned();
    release(() => "process.exit(4);");
    await again();
    const one = await new Connection("one").open();
    await one.hears("notifications/tools/list_changed");
    expect((await one.ask("tools/list")).error.message).toMatch(/stopped \(exit code 4\)/);
    // The next thread is told at once, as without a memory.
    expect((await new Connection("two").ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} })).error.message).toMatch(/exit code 4/);
    release((code) => code);
    await again();
    expect(await (await new Connection("three").open()).tools()).toEqual(["note"]);
  });

  it("asks again with the next thread when the first one closed before the connector answered", async () => {
    await learned();
    release((code) => hold(code).replace('name: "note"', 'name: "write"'));
    await again();
    await new Connection("one").open();
    await until(() => host.running() === 1);
    host.endConversation("one");
    const two = await new Connection("two").open();
    const heard = two.hears("notifications/tools/list_changed");
    fs.writeFileSync(path.join(home, "starts.go"), "");
    await heard;
    expect(await two.tools()).toEqual(["write"]);
  });

  it("asks one connector after the other, and does not wait for ever for one that says nothing", async () => {
    const names = ["a", "b", "c"];
    const many = async (code: string) => {
      host.close();
      fs.writeFileSync(path.join(home, "program.cjs"), code);
      host = new ConnectorHost({
        env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), times: { unusedMs: 300, stopMs: 100 },
        programs: () => names.map((name) => ({ name, command: process.execPath, args: [path.join(home, "npx.cjs")], env: { NAME: name, STARTS: path.join(home, "starts") } })),
      });
      await host.listen();
      for (const each of host.programs([])) {
        served = each as typeof served;
        expect(await (await new Connection("one").open()).tools()).toEqual(["note"]);
      }
    };
    await many(PROGRAM);
    await until(() => Object.keys(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors).length === 3);
    await until(() => host.running() === 0);
    // "a" never answers. The others are asked after it was given up.
    await many(PROGRAM.replace('if (method === "initialize")', 'if (method === "initialize" && process.env.NAME === "a") return;\n  if (method === "initialize")'));
    expect(host.running()).toBeLessThanOrEqual(1);
    await until(() => starts().length === 6);
  });

  /** The connector as it is now, with other tools than before the agent started. */
  const other = (code: string) => code.replace('name: "note"', 'name: "write"');
  const go = () => fs.writeFileSync(path.join(home, "starts.go"), "");
  /** A thread as an agent program has it: it reads the tools again each time it is told that they changed. */
  const follows = async (thread: Connection): Promise<() => string[]> => {
    let last = await thread.tools();
    void (async () => {
      for (;;) {
        await thread.hears("notifications/tools/list_changed");
        last = await thread.tools();
      }
    })().catch(() => undefined);
    return () => last;
  };
  const all = async (threads: Array<() => string[]>, tools: string[]) => until(() => threads.every((each) => String(each()) === String(tools)));

  it("tells the other threads too when one of them called the connector before it was asked again", async () => {
    // "slow" is asked first, so "notes" waits for its turn.
    const two = async (code: string) => {
      host.close();
      fs.writeFileSync(path.join(home, "program.cjs"), code);
      const env = { STARTS: path.join(home, "starts") };
      host = new ConnectorHost({
        env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), times: { unusedMs: 3_000, stopMs: 100 },
        programs: () => ["slow", "notes"].map((name) => ({ name, command: process.execPath, args: [path.join(home, "npx.cjs")], env: { ...env, NAME: name } })),
      });
      await host.listen();
      const both = host.programs([]) as Array<typeof served>;
      served = both[0]!;
      await (await new Connection("one").open()).tools();
      served = both[1]!;
    };
    await two(PROGRAM);
    await (await new Connection("one").open()).tools();
    await until(() => Object.keys(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors).length === 2);
    await two(other(PROGRAM).replace('if (method === "initialize")', HELD.replace('if (method === "initialize")', 'if (method === "initialize" && process.env.NAME === "slow")')));
    const [a, b, c] = [await new Connection("a").open(), await new Connection("b").open(), await new Connection("c").open()];
    const views = [await follows(a), await follows(b), await follows(c)];
    expect(await b.call("note")).toBe(" call 1");
    go();
    await all(views, ["write"]);
  });

  it("asks a connector that says at its start that its tools changed, for all threads and for the next start", async () => {
    const early = 'if (method === "initialize") send({ method: "notifications/tools/list_changed" });\n  if (method === "initialize")';
    const late = 'if (method === "tools/list" && !globalThis.said) { globalThis.said = true; send({ id, result: { tools: [] } }); return setTimeout(() => send({ method: "notifications/tools/list_changed" }), 100); }\n  if (method === "initialize")';
    for (const says of [early, late]) {
      release((code) => code);
      fs.rmSync(memory(), { force: true });
      fs.rmSync(path.join(home, "starts"), { force: true });
      await learned();
      release((code) => other(code).replace('if (method === "initialize")', says));
      await again();
      const views = [await follows(await new Connection("a").open()), await follows(await new Connection("b").open())];
      await all(views, ["write"]);
      expect(await (await new Connection("late").open()).tools()).toEqual(["write"]);
      expect(fs.readFileSync(memory(), "utf8")).toContain('"write"');
      expect(starts()).toHaveLength(2);
    }
  });

  it("asks also when the first thread closes, or opens its connection again, before the connector answered", async () => {
    for (const next of ["closes", "opens again"]) {
      release((code) => code);
      fs.rmSync(memory(), { force: true });
      fs.rmSync(path.join(home, "starts.go"), { force: true });
      await learned();
      release((code) => other(hold(code)));
      await again();
      await new Connection("one").open();
      const views = [await follows(await new Connection("two").open())];
      await until(() => host.running() === 1);
      if (next === "closes") host.endConversation("one");
      else views.push(await follows(await new Connection("one").open()));
      go();
      await all(views, ["write"]);
    }
  });

  it("asks again when the thread closes that called the connector before it answered", async () => {
    await learned();
    release((code) => other(hold(code)));
    await again();
    const one = await new Connection("one").open();
    const view = await follows(await new Connection("two").open());
    const called = one.ask("tools/call", { name: "note", arguments: {} }).catch(() => undefined);
    await until(() => host.holds("one"));
    host.endConversation("one");
    await called;
    go();
    await all([view], ["write"]);
  });

  it("answers a call to a connector that says nothing any more when it starts", async () => {
    await learned();
    release((code) => code.replace('if (method === "initialize")', 'if (method === "initialize") return;\n  if (method === "initialize")'));
    await again();
    const one = await new Connection("one").open();
    const answer = (await one.ask("tools/call", { name: "note", arguments: {} })).result;
    expect(answer.isError).toBe(true);
    expect(answer.content[0].text).toMatch(/notes did not answer/);
  });

  it("asks the connector first when it had no tools before, because an open thread would never ask for them", async () => {
    release((code) => code.replace("capabilities: { tools: {} }", "capabilities: {}"));
    await again();
    await new Connection("one").open();
    release(other);
    await again();
    const answer = await new Connection("two").ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    expect(answer.result.capabilities.tools).toBeDefined();
  });

  it("tells an open thread of prompts too, when the connector had none before", async () => {
    await learned();
    release((code) => hold(code).replaceAll("capabilities: { tools: {} }", "capabilities: { tools: {}, prompts: {} }").replace('if (method === "tools/list")', 'if (method === "prompts/list") return send({ id, result: { prompts: [{ name: "plan" }] } });\n  if (method === "tools/list")'));
    await again();
    const one = new Connection("one");
    const greeting = (await one.ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} })).result;
    expect(greeting.capabilities.prompts).toEqual({ listChanged: true });
    expect((await one.ask("prompts/list")).result).toEqual({ prompts: [] });
    const heard = one.hears("notifications/prompts/list_changed");
    go();
    await heard;
    expect((await one.ask("prompts/list")).result.prompts).toEqual([{ name: "plan" }]);
    // Asked now, so the next thread gets the connector's own greeting.
    const next = await new Connection("two").ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    expect(Object.keys(next.result.capabilities)).toEqual(["tools", "prompts"]);
  });

  it("tells an open thread also of a list that was promised and not kept", async () => {
    // It said that its lists changed while it was asked, so the runner of that time kept its greeting alone.
    const early = 'if (method === "initialize") send({ method: "notifications/tools/list_changed" });\n  if (method === "initialize")';
    release((code) => code.replaceAll("capabilities: { tools: {} }", "capabilities: { tools: {}, prompts: {} }").replace('if (method === "initialize")', early));
    await again();
    await (await new Connection("first").open()).tools();
    await until(() => fs.existsSync(memory()));
    release(hold);
    await again();
    const one = await new Connection("one").open();
    // The kept greeting promised prompts, and there are none now. That is an empty list, not an error.
    const asked = one.ask("prompts/list");
    await sleep(100);
    go();
    expect((await asked).result).toEqual({ prompts: [] });
    await one.hears("notifications/prompts/list_changed");
  });

  it("gives an open thread an empty list when the connector does not have that kind any more", async () => {
    release((code) => code.replaceAll("capabilities: { tools: {} }", "capabilities: { tools: {}, resources: {} }"));
    await again();
    await (await new Connection("first").open()).tools();
    await until(() => fs.existsSync(memory()));
    release((code) => hold(code).replaceAll("capabilities: { tools: {} }", "capabilities: {}").replace('if (method === "tools/list") return', 'if (method === "nothing") return'));
    await again();
    const one = await new Connection("one").open();
    expect(await one.tools()).toEqual(["note"]);
    const heard = one.hears("notifications/tools/list_changed");
    go();
    await heard;
    expect(await one.tools()).toEqual([]);
    expect((await one.ask("resources/list")).result).toEqual({ resources: [] });
    expect((await one.ask("resources/templates/list")).result).toEqual({ resourceTemplates: [] });
    // The same when its own program says that something changed.
    await one.ask("tools/call", { name: "grow", arguments: {} });
    expect(await one.tools()).toEqual([]);
  });

  it("starts a connector anew after it answered its first greeting with an error", async () => {
    await learned();
    release((code) => code.replace('if (method === "initialize")', 'if (method === "initialize" && !fs.existsSync(process.env.STARTS + ".go")) return send({ id, error: { code: -32000, message: "Sign in first" } });\n  if (method === "initialize")'));
    await again();
    const one = await new Connection("one").open();
    await one.hears("notifications/tools/list_changed");
    expect((await one.ask("tools/list")).error.message).toMatch(/Sign in first/);
    expect(host.running()).toBe(0);
    go();
    expect(await one.call("note")).toBe(" call 1");
  });

  it("lets an older thread call again after a sign-in, when an earlier call of it got the sign-in error", async () => {
    await learned();
    release((code) => code.replace('if (method === "initialize")', 'if (method === "initialize" && !fs.existsSync(process.env.STARTS + ".go")) return send({ id, error: { code: -32000, message: "Sign in first" } });\n  if (method === "initialize")'));
    await again();
    const one = await new Connection("one").open();
    await one.hears("notifications/tools/list_changed");
    expect(await one.call("note")).toMatch(/Sign in first/);
    // The program that refused is of no use, so it does not stay.
    expect(host.running()).toBe(0);
    go();
    const heard = one.hears("notifications/tools/list_changed");
    expect(await (await new Connection("two").open()).tools()).toEqual(["note"]);
    await heard;
    expect(await one.tools()).toEqual(["note"]);
    expect(await one.call("note")).toBe(" call 1");
  });

  it("tells an open thread of a list in several parts that the connector did not have before", async () => {
    await learned();
    const prompts = 'if (method === "prompts/list") return send({ id, result: { prompts: [{ name: "plan" }], nextCursor: "2" } });\n  if (method === "tools/list")';
    release((code) => hold(code).replaceAll("capabilities: { tools: {} }", "capabilities: { tools: {}, prompts: {} }").replace('if (method === "tools/list")', prompts));
    await again();
    const one = await new Connection("one").open();
    const heard = one.hears("notifications/prompts/list_changed");
    go();
    await heard;
    expect((await one.ask("prompts/list")).result).toEqual({ prompts: [{ name: "plan" }], nextCursor: "2" });
  }, 10_000);

  it("starts a connector that is broken now one time, however many threads are open, and tells them when it works again", async () => {
    await learned();
    release(() => 'require("node:fs").appendFileSync(process.env.STARTS, process.pid + "\\n"); setTimeout(() => process.exit(4), 200);');
    await again();
    const threads = await Promise.all(Array.from({ length: 10 }, (_, at) => new Connection(`c${at}`).open()));
    await Promise.all(threads.map((each) => each.hears("notifications/tools/list_changed")));
    for (const each of threads) expect((await each.ask("tools/list")).error.message).toMatch(/exit code 4/);
    expect(starts()).toHaveLength(2);
    release(other);
    const heard = threads.map((each) => each.hears("notifications/tools/list_changed"));
    await new Connection("new").open();
    await Promise.all(heard);
    for (const each of threads) expect(await each.tools()).toEqual(["write"]);
  });

  it("gives new threads the tools of a connector that works again since a call started it", async () => {
    for (const calledBefore of [false, true]) {
      release((code) => code);
      fs.rmSync(memory(), { force: true });
      await learned();
      release(() => "process.exit(4);");
      await again();
      const one = await new Connection("one").open();
      await one.hears("notifications/tools/list_changed");
      expect((await one.ask("tools/list")).error.message).toMatch(/exit code 4/);
      if (calledBefore) expect(await one.call("note")).toMatch(/exit code 4/);
      release(other);
      const heard = one.hears("notifications/tools/list_changed");
      expect(await one.call("write")).toBe(" call 1");
      await heard;
      const started = starts().length;
      for (const name of ["two", "three", "four"]) expect(await (await new Connection(name).open()).tools()).toEqual(["write"]);
      expect(await one.tools()).toEqual(["write"]);
      // What it offers was learned from the call, so the new threads start no program, and the next start knows it.
      expect(starts()).toHaveLength(started);
      const kept = Object.values(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors) as { lists: Record<string, { tools: { name: string }[] }> }[];
      expect(kept.map((each) => each.lists["tools/list"]?.tools.map((tool) => tool.name))).toEqual([["write"]]);
    }
  });

  it("does not make a thread wait for the other connectors when one has a list that cannot be kept", async () => {
    const prompts = (answer: string) => (code: string) =>
      code
        .replace('if (method === "initialize")', 'if (method === "initialize" && process.env.NAME === "slow" && fs.existsSync(process.env.STARTS + ".hold")) return;\n  if (method === "initialize")')
        .replaceAll("capabilities: { tools: {} }", "capabilities: { tools: {}, prompts: {} }")
        .replace('if (method === "tools/list")', `if (method === "prompts/list") return send({ id, ${answer} });\n  if (method === "tools/list")`);
    const both = async (): Promise<Connection[]> => {
      host.close();
      host = new ConnectorHost({
        env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), times: { unusedMs: 60_000, stopMs: 100 },
        programs: () => ["slow", "notes"].map((name) => ({ name, command: process.execPath, args: [path.join(home, "npx.cjs")], env: { NAME: name, STARTS: path.join(home, "starts") } })),
      });
      await host.listen();
      const opened: Connection[] = [];
      for (const each of host.programs([])) {
        served = each as typeof served;
        opened.push(await new Connection("one").open());
        expect(await opened.at(-1)!.tools()).toEqual(["note"]);
      }
      return opened;
    };
    const cases = [
      ['result: { prompts: [{ name: "plan" }], nextCursor: "2" }', { result: { prompts: [{ name: "plan" }], nextCursor: "2" } }],
      ['error: { code: -32603, message: "no prompts today" }', { error: { message: "no prompts today" } }],
    ] as const;
    for (const [answer, expected] of cases) {
      for (const file of [memory(), path.join(home, "starts.hold")]) fs.rmSync(file, { force: true });
      release(prompts(answer));
      await both();
      await until(() => fs.existsSync(memory()) && Object.keys(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors).length === 2);
      // "slow" is asked first and says nothing now, for as long as this test runs.
      fs.writeFileSync(path.join(home, "starts.hold"), "");
      const [, notes] = await both();
      expect(await Promise.race([notes!.ask("prompts/list"), sleep(4_000).then(() => "no answer")])).toMatchObject(expected);
    }
  }, 20_000);

  it("answers what a connector asks while Catervas asks it", async () => {
    await learned();
    release((code) => other(code).replace('if (id === undefined) return;', 'if (method === "notifications/initialized") return send({ id: "r", method: "roots/list" });\n  if (id === undefined) return;\n  if (id === "r") { globalThis.roots = true; return; }')
      .replace('if (method === "tools/list") return', 'if (method === "tools/list") { const wait = () => (globalThis.roots ? send({ id, result: { tools } }) : setTimeout(wait, 10)); return wait(); }\n  if (method === "tools/list") return'));
    await again();
    await all([await follows(await new Connection("one").open())], ["write"]);
  });

  it("forgets a connector that the agent removed, also the last one", async () => {
    await learned();
    host.close();
    host = new ConnectorHost({ env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), programs: () => [] });
    await host.listen();
    host.programs([]);
    expect(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors).toEqual({});
  });

  it("answers a call to a tool that is gone, or to a connector that does not start, as it always did", async () => {
    await learned();
    // The new version knows no tool "note" any more.
    release((code) => code.replace('name: "note"', 'name: "write"').replace('if (params.name === "die")', 'if (params.name === "note") return send({ id, error: { code: -32602, message: "Unknown tool: note" } });\n  if (params.name === "die")'));
    await again();
    const one = await new Connection("one").open();
    expect((await one.ask("tools/call", { name: "note", arguments: {} })).error.message).toBe("Unknown tool: note");
    release(() => "process.exit(4);");
    await again();
    const two = await new Connection("two").open();
    const answer = (await two.ask("tools/call", { name: "write", arguments: {} })).result;
    expect(answer.isError).toBe(true);
    expect(answer.content[0].text).toMatch(/stopped \(exit code 4\)/);
  });

  it("says in its greeting that the lists can change, because an agent program listens for that only then", async () => {
    await learned();
    await again();
    const answer = await new Connection("one").ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    expect(answer.result.capabilities.tools).toEqual({ listChanged: true });
  });

  it("asks the connector first when the program that its command names was updated in its place", async () => {
    await learned();
    fs.writeFileSync(path.join(home, "npx.cjs"), 'require("./program.cjs"); // 2');
    release((code) => code.replace('name: "note"', 'name: "write"'));
    await again();
    expect(await (await new Connection("one").open()).tools()).toEqual(["write"]);
  });

  it("serves nothing of a connector that the agent switched off or removed", async () => {
    await learned();
    await again();
    const url = served.url;
    host.close();
    host = new ConnectorHost({ env: { PATH: process.env.PATH! }, cwd: home, logFile: path.join(home, "connectors.log"), memory: memory(), programs: () => [] });
    await host.listen();
    expect(host.programs([])).toEqual([]);
    expect((await fetch(url).catch(() => ({ status: 0 }))).status).toBe(0);
  });

  it("asks the connector first when its settings, or the way the agent program speaks, are others", async () => {
    await learned();
    await again({ GREETING: "new" });
    await new Connection("one").open();
    expect(starts()).toHaveLength(2);
    await until(() => host.running() === 0);
    const answer = await new Connection("two").ask("initialize", { protocolVersion: "2024-11-05", capabilities: {} });
    expect(answer.result.protocolVersion).toBe("2024-11-05");
  });

  it("holds no setting of a connector, and only those that the agent has", async () => {
    await learned();
    expect(fs.readFileSync(memory(), "utf8")).not.toContain("a-secret-value");
    expect(fs.statSync(memory()).mode & 0o777).toBe(0o600);
    await again({ GREETING: "new" });
    await (await new Connection("one").open()).tools();
    await until(() => Object.keys(JSON.parse(fs.readFileSync(memory(), "utf8")).connectors).length === 1);
  });

  it("does not matter when it is damaged or cannot be written", async () => {
    fs.writeFileSync(`${memory()}.new`, '{"version":1,"conn');
    for (const text of ["", "{", "[]", '{"version":1,"connectors":{"x":null}}', '{"version":2}']) {
      fs.rmSync(memory(), { recursive: true, force: true });
      fs.writeFileSync(memory(), text);
      await again();
      expect(await (await new Connection("one").open()).tools()).toEqual(["note"]);
    }
    for (const greeting of ["null", "5", "{}", '{"capabilities":{"tools":5}}']) {
      fs.rmSync(memory(), { force: true });
      await learned();
      const kept = JSON.parse(fs.readFileSync(memory(), "utf8"));
      for (const each of Object.values<any>(kept.connectors)) each.hello["2025-06-18"] = JSON.parse(greeting);
      fs.writeFileSync(memory(), JSON.stringify(kept));
      await again();
      expect(await (await new Connection("one").open()).tools()).toEqual(["note"]);
    }
    fs.rmSync(memory(), { force: true });
    fs.mkdirSync(memory());
    await again();
    expect(await (await new Connection("one").open()).tools()).toEqual(["note"]);
  });
});

describe("the programs that an agent added to Claude Code itself", () => {
  const found = (settings: object, taken: string[] = [], project?: object) => {
    fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify(settings));
    if (project) fs.writeFileSync(path.join(home, ".mcp.json"), JSON.stringify(project));
    return claudePrograms({ CLAUDE_CONFIG_DIR: home, KEY: "k1" }, home, taken);
  };

  it("are read with their settings filled in", () => {
    expect(found({ mcpServers: { git: { type: "stdio", command: "uvx", args: ["mcp-git", "${PLACE:-here}"], env: { TOKEN: "${KEY}" } }, plain: { command: "x" } } })).toEqual([
      { name: "git", command: "uvx", args: ["mcp-git", "here"], env: { TOKEN: "k1" } },
      { name: "plain", command: "x", args: [], env: {} },
    ]);
    expect(found({})).toEqual([]);
    fs.rmSync(path.join(home, ".claude.json"));
    expect(claudePrograms({ CLAUDE_CONFIG_DIR: home }, home, [])).toEqual([]);
  });

  it("stay with Claude Code when they are not plain, or when the project says something about the name", () => {
    const x = { type: "stdio", command: "x" };
    expect(found({ mcpServers: { web: { type: "http", url: "https://example.com" }, unknown: { ...x, timeout: 5 }, empty: { ...x, args: ["${NOWHERE}"] }, "catervas-jobs": x } }, ["catervas-jobs"])).toEqual([]);
    expect(found({ mcpServers: { a: x, b: x, c: x, d: x }, projects: { [home]: { mcpServers: { a: x }, disabledMcpServers: ["b"] } } }, [], { mcpServers: { c: x } }).map(({ name }) => name)).toEqual(["d"]);
  });
});

it("the first Codex thread opens alone only when Codex has connectors of its own", () => {
  const home = tempHome();
  const alone = () => codexFirstAlone({ CODEX_HOME: home }, home);
  const file = path.join(home, "config.toml");
  expect(alone()).toBe(0);
  fs.writeFileSync(file, 'model = "x"\n# [mcp_servers.git]\n[model_providers.mine]\nname = "x"\n');
  expect(alone()).toBe(0);
  for (const text of ['[mcp_servers.git]\ncommand = "uvx"', 'mcp_servers.git = { command = "uvx" }', '[mcp_servers]\ngit = { command = "uvx" }']) {
    fs.writeFileSync(file, 'model = "x"\n' + text + "\n");
    expect(alone()).toBeGreaterThan(0);
  }
});
