import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { expect, it } from "vitest";
import { AgentEvent } from "@catervas/core";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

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
