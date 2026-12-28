import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startDaemon, type Daemon, type GroupView } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/** Live updates: a change made in one window or by an agent reaches every open dashboard. */

let home: string;
let daemon: Daemon;
let owner: Client;
let group: GroupView;
let pageId: string;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({ home, port: 0, keyStore: null });
  owner = new Client(daemon);
  group = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  pageId = (await owner.call<{ id: string }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" })).id;
}, 30_000);

afterAll(async () => {
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

type Heard = { type: string; [key: string]: any };

/** A dashboard's live stream. */
async function dashboard() {
  const socket = new WebSocket(`${daemon.url.replace("http", "ws")}/api/stream`, { headers: { authorization: `Bearer ${daemon.token}`, origin: daemon.url } });
  const heard: Heard[] = [];
  socket.on("message", (data) => heard.push(JSON.parse(String(data))));
  await new Promise((resolve) => socket.once("open", resolve));
  const until = async (found: (each: Heard) => boolean): Promise<Heard> => {
    const deadline = Date.now() + 5000;
    for (;;) {
      const match = heard.find(found);
      if (match) return match;
      if (Date.now() > deadline) throw new Error(`Not heard. Heard: ${JSON.stringify(heard.map((each) => each.type))}`);
      await sleep(20);
    }
  };
  return { socket, heard, until, send: (message: unknown) => socket.send(JSON.stringify(message)) };
}

describe("a change by the person or by an agent", () => {
  it("reaches every open dashboard", async () => {
    const windows = [await dashboard(), await dashboard()];
    // A new page comes in the list of workspaces, so the sidebar reads nothing.
    await owner.call("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Made in one window" });
    const holds = (each: Heard) =>
      each.type === "groups" && each.groups.some((one: { id: string; items?: { name: string }[] }) => one.id === group.id && one.items?.some((item) => item.name === "Made in one window"));
    for (const each of windows) await each.until(holds);
    daemon.manager.items.writePage(group.id, pageId, "Written by an agent.", "Builder");
    // Only which page changed comes, not the page: a dashboard that has it open reads it again.
    for (const window of windows) await window.until((each) => each.type === "itemChanged" && each.id === pageId && each.item === undefined && each.content === undefined);
    for (const each of windows) each.socket.close();
  });

  it("to a design system reaches the dashboards with its new last change, so that Home and Artifacts move it up", async () => {
    const system = daemon.manager.designSystem.createSystem(group.id, { name: "Launch look" }, { name: "Builder", agent: true });
    const made = daemon.manager.items.artifactSummary(system.id)!;
    const window = await dashboard();
    await sleep(5);
    daemon.manager.designSystem.saveSection(group.id, system.id, "colours", { notes: "Blue leads." }, { name: "Builder", agent: true });
    const heard = await window.until((each) => each.type === "itemChanged" && each.id === system.id);
    expect(heard.entry).toMatchObject({ id: system.id, kind: "design_system", name: "Launch look" });
    expect(heard.entry.updatedAt).toBeGreaterThan(made.updatedAt);
    window.socket.close();
  });
});

describe("a dashboard that was open during an update", () => {
  // Until 27 December 2026 a dashboard said which page it showed, for the other people of the workspace.
  it("gets no error for the message that it no longer needs to send", async () => {
    const window = await dashboard();
    window.send({ type: "viewing", itemId: pageId, writing: true });
    window.send({ type: "nonsense" });
    // The errors come in the order of the messages, so the first one is for the second message.
    await window.until((each) => each.type === "error");
    await sleep(50);
    expect(window.heard.filter((each) => each.type === "error")).toHaveLength(1);
    window.socket.close();
  });
});
