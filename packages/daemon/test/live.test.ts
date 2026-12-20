import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startDaemon, type Daemon, type GroupView } from "../src/index.js";
import { StandInPeople, STAND_IN_HEADER } from "../src/sockets.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * Live updates for everyone: a change made by one person or one agent reaches every open dashboard of the
 * workspace, and a page says who else has it open, as rule 5 of "People in a workspace" in the cloud hosting
 * plan asks.
 */

let home: string;
let daemon: Daemon;
let owner: Client;
let omar: Client;
let shared: GroupView;
let pageId: string;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({
    home,
    port: 0,
    keyStore: null,
    sockets: {
      identity: new StandInPeople({
        omar: { email: "omar@example.com", name: "Omar" },
        lina: { email: "lina@example.com", name: "Lina" },
        mallory: { email: "mallory@example.com", name: "Mallory" },
      }),
    },
  });
  owner = new Client(daemon);
  omar = owner.as("omar");
  shared = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "omar@example.com" });
  await omar.call("GET", "/api/me");
  await owner.as("mallory").call("GET", "/api/me");
  pageId = (await owner.call<{ id: string }>("POST", `/api/groups/${shared.id}/items`, { kind: "page", name: "Plan" })).id;
}, 30_000);

afterAll(async () => {
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

type Heard = { type: string; [key: string]: any };

/** A dashboard's live stream, opened as a person: "owner" by the secret, anyone else by the stand-in. */
async function dashboard(person: string) {
  const socket = new WebSocket(`${daemon.url.replace("http", "ws")}/api/stream`, {
    headers: person === "owner" ? { authorization: `Bearer ${daemon.token}`, origin: daemon.url } : { [STAND_IN_HEADER]: person, origin: daemon.url },
  });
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

describe("a change by one person or one agent", () => {
  it("reaches every open dashboard of the workspace, and no one else's", async () => {
    const [forOwner, forOmar, forMallory] = [await dashboard("owner"), await dashboard("omar"), await dashboard("mallory")];
    // A page Omar makes reaches the owner's dashboard in its list of workspaces, so the sidebar reads nothing.
    // Until threads (19 December 2026) a card Omar made was checked here.
    await omar.call("POST", `/api/groups/${shared.id}/items`, { kind: "page", name: "Made by Omar" });
    const holds = (each: Heard) =>
      each.type === "groups" && each.groups.some((group: { id: string; items?: { name: string }[] }) => group.id === shared.id && group.items?.some((item) => item.name === "Made by Omar"));
    await forOwner.until(holds);
    // A change an agent makes to a page reaches both people.
    daemon.manager.items.writePage(shared.id, pageId, "Written by an agent.", "Builder");
    // Only which page changed comes, not the page: a dashboard that has it open reads it again.
    await forOwner.until((each) => each.type === "itemChanged" && each.id === pageId && each.item === undefined && each.content === undefined);
    await forOmar.until((each) => each.type === "itemChanged" && each.id === pageId);
    await sleep(200);
    expect(forMallory.heard.some((each) => each.type === "itemChanged" || holds(each))).toBe(false);
    for (const each of [forOwner, forOmar, forMallory]) each.socket.close();
  });

  it("to a design system reaches the dashboards with its new last change, so that Home and Artifacts move it up", async () => {
    const system = daemon.manager.designSystem.createSystem(shared.id, { name: "Launch look" }, { name: "Builder", agent: true });
    const made = daemon.manager.items.artifactSummary(system.id)!;
    const forOwner = await dashboard("owner");
    await sleep(5);
    daemon.manager.designSystem.saveSection(shared.id, system.id, "colours", { notes: "Blue leads." }, { name: "Builder", agent: true });
    const heard = await forOwner.until((each) => each.type === "itemChanged" && each.id === system.id);
    expect(heard.entry).toMatchObject({ id: system.id, kind: "design_system", name: "Launch look" });
    expect(heard.entry.updatedAt).toBeGreaterThan(made.updatedAt);
    forOwner.socket.close();
  });

  it("to the workspace's people reaches them, and a person removed loses the workspace at once", async () => {
    const [forOwner, forOmar] = [await dashboard("owner"), await dashboard("omar")];
    await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "lina@example.com" });
    await forOmar.until((each) => each.type === "members" && each.invitations.some((invited: { email: string }) => invited.email === "lina@example.com"));
    // Lina's first sign-in makes her a member, which both dashboards hear.
    await owner.as("lina").call("GET", "/api/me");
    await forOwner.until((each) => each.type === "members" && each.members.some((member: { personId: string }) => member.personId === "lina"));
    await owner.call("DELETE", `/api/groups/${shared.id}/members/omar`);
    await forOmar.until((each) => each.type === "groups" && !each.groups.some((group: { id: string }) => group.id === shared.id));
    await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "omar@example.com" });
    for (const each of [forOwner, forOmar]) each.socket.close();
  });
});

describe("who else has a page open", () => {
  it("is sent to the workspace's dashboards and given by the page's route", async () => {
    const [forOwner, forOmar, forMallory] = [await dashboard("owner"), await dashboard("omar"), await dashboard("mallory")];
    forOmar.send({ type: "viewing", itemId: pageId });
    const opened = await forOwner.until((each) => each.type === "presence" && each.people.length === 1);
    expect(opened.people).toMatchObject([{ personId: "omar", name: "Omar", writing: false }]);
    forOwner.send({ type: "viewing", itemId: pageId, writing: true });
    await forOmar.until((each) => each.type === "presence" && each.people.some((viewer: { personId: string; writing: boolean }) => viewer.personId === "owner" && viewer.writing));
    const viewers = await owner.call<{ people: { personId: string; writing: boolean }[]; agents: { name: string }[] }>("GET", `/api/items/${pageId}/viewers`);
    expect(viewers.people.map((each) => [each.personId, each.writing])).toEqual([
      ["omar", false],
      ["owner", true],
    ]);
    // An agent that read the page lately is named too.
    daemon.manager.items.readPage(shared.id, pageId, undefined, "Builder");
    expect((await omar.call<{ agents: { name: string }[] }>("GET", `/api/items/${pageId}/viewers`)).agents.map((each) => each.name)).toEqual(["Builder"]);
    // A stranger may not say they have it open, and hears nothing of it.
    forMallory.send({ type: "viewing", itemId: pageId });
    await forMallory.until((each) => each.type === "error" && each.error === "You are not in this workspace.");
    expect(forMallory.heard.some((each) => each.type === "presence")).toBe(false);
    // Closing the dashboard takes Omar off the list.
    forOmar.socket.close();
    await forOwner.until((each) => each.type === "presence" && each.people.length === 1 && each.people[0].personId === "owner");
    for (const each of [forOwner, forMallory]) each.socket.close();
  });
});
