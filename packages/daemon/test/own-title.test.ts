import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { expect, it } from "vitest";
import { AgentEvent } from "@catervas/core";
import type { GroupView, SessionView } from "../src/index.js";
import { Store } from "../src/store.js";
import { boot, tempHome } from "./helpers.js";

// A thread of Codex is opened without its history only when Codex made its title, which this mark says.
it("knows the threads whose title the agent program made, and only those", () => {
  const home = tempHome();
  const store = new Store(path.join(home, "catervas.db"));
  // The events are enough here, without their agents and threads.
  (store as unknown as { db: Database.Database }).db.exec("PRAGMA foreign_keys = OFF");
  let seq = 0;
  const say = (agentId: string, sessionId: string, event: object) => store.insertEvent(agentId, { seq: ++seq, sessionId, ts: 1, event: AgentEvent.parse(event) });
  say("ag_1", "own", { type: "title.update", title: "Booking page", own: true });
  say("ag_1", "own", { type: "title.update", title: "Booking page" });
  say("ag_1", "repeated", { type: "title.update", title: "Build me the booking page" });
  say("ag_1", "refused", { type: "title.update", title: "Build me the booking page", own: false });
  say("ag_2", "repeated", { type: "title.update", title: "Another agent", own: true });
  expect(["own", "repeated", "refused", "none"].map((sessionId) => store.hasOwnTitle("ag_1", sessionId))).toEqual([true, false, false, false]);
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** Stands in for codex-acp: it writes down how each conversation is opened, and plays back a title that Codex made. */
const HELPER = `
import fs from "node:fs"; import readline from "node:readline";
const asked = process.env.CODEX_HOME + "/asked.txt";
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const say = (update) => send({ method: "session/update", params: { sessionId: params.sessionId, update } });
  if (method === "initialize") return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, close: {} } } } });
  if (method === "session/load" || method === "session/resume") fs.appendFileSync(asked, method + "\\n");
  if (method === "session/load") {
    say({ sessionUpdate: "session_info_update", title: "Booking page" });
    say({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "Build me the page" } });
  }
  if (method === "session/prompt") say({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
  send({ id, result: method === "session/prompt" ? { stopReason: "end_turn" } : { sessionId: "s1", configOptions: [] } });
});
`;

it.skipIf(process.platform === "win32")("learns the title from the one load of an older thread, and opens it without its history from then on", async () => {
  const home = tempHome();
  const before = process.env.PATH;
  const put = (file: string, text: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), text, { mode });
  };
  put("host-bin/codex", `#!${process.execPath}\nconsole.log("codex-cli 0.180.0");\n`, 0o755);
  const helper = "bridges/agentclientprotocol-codex-acp-2.6.0/node_modules/@agentclientprotocol/codex-acp";
  put(`${helper}/package.json`, JSON.stringify({ type: "module", bin: "./helper.js" }));
  put(`${helper}/helper.js`, HELPER);
  process.env.PATH = `${path.join(home, "host-bin")}${path.delimiter}${before}`;
  const client = await boot(home);
  try {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Bakery" });
    const { id } = await client.createAgent({ groupId: group.id, harness: { id: "codex" } });
    const thread = await client.newSession(id);
    const title = async () => (await client.call<SessionView[]>("GET", `/api/agents/${id}/sessions`)).find((each) => each.id === thread.id)!.title;
    const asked = () => (fs.readdirSync(home, { recursive: true }) as string[]).filter((file) => file.endsWith("asked.txt")).flatMap((file) => fs.readFileSync(path.join(home, file), "utf8").trim().split("\n"));
    await client.ask(id, thread.id, "Build me the page");
    const shown = await title();
    for (const after of [["session/load"], ["session/load", "session/resume"], ["session/load", "session/resume", "session/resume"]]) {
      await client.call("POST", `/api/agents/${id}/restart`);
      expect(await client.ask(id, thread.id, "Go on")).toBe("Done.");
      expect(asked()).toEqual(after);
      // A load never renamed a thread.
      expect(await title()).toBe(shown);
    }
  } finally {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
