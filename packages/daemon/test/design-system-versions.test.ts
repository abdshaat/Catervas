import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DesignEntry, DesignSystemView } from "../src/design-system.js";
import type { DesignDeleted, DesignVersion } from "../src/design-system-versions.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Every item and every section of a design system keeps its earlier versions, so that a wrong call of an agent or a
 * deletion loses nothing (25 December 2026).
 */

let home: string;
let client: Client;
let group: GroupView;
let agent: AgentView;
let server: { url: string; headers: { name: string; value: string }[] };
let base: string;
let systemId: string;

async function tool(name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : (JSON.parse(text.split("\n\n---")[0]!) as Record<string, any>);
}
const add = (section: string, name: string, data: Record<string, unknown>) => client.call<DesignEntry>("POST", `${base}/entries`, { section, name, data });
const change = (id: string, data: Record<string, unknown>, name?: string) => client.call<DesignEntry>("PUT", `${base}/entries/${id}`, { data, ...(name && { name }) });
const versions = (target: string) => client.call<DesignVersion[]>("GET", `${base}/versions/${encodeURIComponent(target)}`);
const restore = (target: string, version: number) => client.call<DesignEntry | null>("POST", `${base}/versions/${encodeURIComponent(target)}/restore`, { version });
const view = () => client.call<DesignSystemView>("GET", base);
const item = async (id: string) => (await view()).entries.find((each) => each.id === id);
const frame = async (id: string, query: string) => (await fetch(`${client.daemon.url}${base}/frame/${id}?${query}`, { headers: { authorization: `Bearer ${client.daemon.token}` } })).text();

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  group = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: group.id });
  const session = await client.newSession(agent.id);
  const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
  server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(async () => {
  const made = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/design-systems`, {});
  systemId = made.id;
  base = `/api/groups/${group.id}/design-systems/${systemId}`;
});

describe("the versions of an item", () => {
  it("list what each change changed, newest first, with the item as it is now on top", async () => {
    const blue = await add("colours", "Blue", { light: "#0000ff", usage: "Links" });
    expect(await versions(blue.id)).toMatchObject([{ number: 1, current: true, name: "Blue", changed: [] }]);
    await change(blue.id, { light: "#1111ff" });
    await change(blue.id, { dark: "#8888ff" }, "Brand blue");
    const list = await versions(blue.id);
    expect(list.map((each) => [each.number, each.current, each.name, each.changed])).toEqual([
      [3, true, "Brand blue", ["name", "dark"]],
      [2, false, "Blue", ["light"]],
      [1, false, "Blue", []],
    ]);
    // A value is small, so it comes with the list for the screen to draw.
    expect(list[2]!.data).toMatchObject({ light: "#0000ff" });
  });

  it("are not made by a save that changes nothing, nor by a move", async () => {
    const one = await add("spacing", "One", { value: "4px" });
    const two = await add("spacing", "Two", { value: "8px" });
    await change(one.id, { value: "4px" });
    await client.call("PUT", `${base}/entries/${two.id}/place`, { before: one.id });
    expect(await versions(one.id)).toHaveLength(1);
    expect(await versions(two.id)).toHaveLength(1);
  });

  it("come back as a new version, which keeps the ones after it", async () => {
    const button = await add("components", "Button", { html: "<button>Old</button>", css: "button { color: red }", description: "First" });
    await change(button.id, { html: "<button>New</button>", css: null });
    const [now] = await versions(button.id);
    expect(now).toMatchObject({ number: 2, changed: ["html", "css"] });
    // Code is long, so the list leaves it out.
    expect(now!.data).toBeUndefined();
    await restore(button.id, 1);
    expect((await item(button.id))!.data).toMatchObject({ html: "<button>Old</button>", css: "button { color: red }", description: "First" });
    expect((await versions(button.id)).map((each) => each.number)).toEqual([3, 2, 1]);
    await restore(button.id, 2);
    expect((await item(button.id))!.data.css).toBeUndefined();
  });

  it("show in the closed frame before they come back", async () => {
    const button = await add("components", "Button", { html: "<button>Old words</button>" });
    await change(button.id, { html: "<button>New words</button>" });
    expect(await frame(button.id, "theme=light&version=1")).toContain("Old words");
    expect(await frame(button.id, "theme=light")).toContain("New words");
  });

  it("show and come back for React code too", async () => {
    const button = await add("components", "Button", { react: "export function Button() { return <button>Old words</button>; }", examples: [{ name: "Main", code: "<Button />" }] });
    await change(button.id, { react: "export function Button() { return <button>New words</button>; }" });
    expect(await frame(button.id, "theme=light&version=1")).toContain("Old words");
    await restore(button.id, 1);
    expect((await item(button.id))!.data).toMatchObject({ react: expect.stringContaining("Old words"), parts: { exports: ["Button"] } });
  });

  it("are refused when they are not there", async () => {
    const blue = await add("colours", "Blue", { light: "#0000ff" });
    await expect(restore(blue.id, 7)).rejects.toThrow(/no version 7/);
    await expect(versions("dse_none")).rejects.toThrow(/no longer in the design system/);
  });

  it("stay few: the newest thirty of an item", async () => {
    const blue = await add("colours", "Blue", { light: "#000000" });
    for (let at = 1; at <= 33; at += 1) await change(blue.id, { light: `#0000${at.toString(16).padStart(2, "0")}` });
    const list = await versions(blue.id);
    expect(list).toHaveLength(31);
    expect(list[0]!.number).toBe(34);
    expect(list.at(-1)!.number).toBe(4);
  });
});

describe("a deleted item", () => {
  it("is listed, and comes back as it was with the same id", async () => {
    const button = await add("components", "Button", { html: "<button>Go</button>" });
    const screen = await add("mockups", "Home", { canvas: { width: 600, height: 400, placed: [{ entry: button.id, x: 0, y: 0, w: 100, h: 40 }] } });
    await client.call("DELETE", `${base}/entries/${button.id}`);
    const [gone] = (await view()).deleted as DesignDeleted[];
    expect(gone).toMatchObject({ id: button.id, section: "components", name: "Button" });
    // The screen that lost it keeps the version that had it.
    expect((await versions(screen.id)).map((each) => each.changed)).toEqual([["canvas"], []]);
    const [last] = await versions(button.id);
    expect(last).toMatchObject({ number: 1, current: false });
    await restore(button.id, last!.number);
    expect((await view()).deleted).toEqual([]);
    expect(await item(button.id)).toMatchObject({ name: "Button", data: { html: "<button>Go</button>" } });
    await restore(screen.id, 1);
    expect((await item(screen.id))!.data.canvas).toMatchObject({ placed: [{ entry: button.id }] });
  });

  it("gets a free name when its own was taken meanwhile", async () => {
    const old = await add("colours", "Blue", { light: "#0000ff" });
    await client.call("DELETE", `${base}/entries/${old.id}`);
    await add("colours", "Blue", { light: "#1111ff" });
    await restore(old.id, 1);
    expect(await item(old.id)).toMatchObject({ name: "Blue 2", data: { light: "#0000ff" } });
  });

  it("leaves a restored screen without the components that are gone", async () => {
    const button = await add("components", "Button", { html: "<button>Go</button>" });
    const screen = await add("mockups", "Home", { canvas: { width: 600, height: 400, placed: [{ entry: button.id, x: 0, y: 0, w: 100, h: 40 }] } });
    await client.call("DELETE", `${base}/entries/${button.id}`);
    await restore(screen.id, 1);
    expect((await item(screen.id))!.data.canvas).toMatchObject({ placed: [] });
  });
});

describe("the versions of a section", () => {
  it("hold its notes and its fields", async () => {
    await client.call("PUT", `${base}/sections/voice`, { data: { tone: "Warm" }, notes: "Say you." });
    await client.call("PUT", `${base}/sections/voice`, { data: { tone: "Cold" } });
    await client.call("PUT", `${base}/sections/voice`, { notes: "" });
    const list = await versions("section:voice");
    expect(list.map((each) => [each.number, each.changed])).toEqual([[3, ["notes"]], [2, ["tone"]], [1, []]]);
    // The start of the notes comes with the list, so that a person knows which ones they were.
    expect(list.map((each) => each.data)).toEqual([undefined, { notes: "Say you." }, { notes: "Say you." }]);
    await restore("section:voice", 1);
    expect((await view()).sections.voice).toMatchObject({ notes: "Say you.", data: { tone: "Warm" } });
  });
});

describe("the tool artifact_versions on a design system", () => {
  it("lists, reads and brings back an item's versions, and lists the deleted items", async () => {
    await tool("edit_artifact", { artifact: systemId, section: "components", items: [{ name: "Button", html: "<button>Old</button>" }] });
    await tool("edit_artifact", { artifact: systemId, section: "components", items: [{ name: "Button", html: "<button>New</button>" }] });
    const list = await tool("artifact_versions", { artifact: systemId, item: "Button" });
    expect(list).toMatchObject({ kind: "design system", item: "Button", versions: [{ version: 2, current: true, by: "alice", changed: ["html"] }, { version: 1, by: "alice" }] });
    expect(await tool("artifact_versions", { artifact: systemId, item: "Button", version: 1 })).toMatchObject({ version: 1, content: { html: "<button>Old</button>" } });
    expect(await tool("artifact_versions", { artifact: systemId, item: "Button", restore: 1 })).toMatchObject({ item: "Button", version: 3 });
    expect((await tool("read_artifact", { artifact: systemId, item: "Button" })).item.html).toBe("<button>Old</button>");

    await tool("edit_artifact", { artifact: systemId, section: "components", remove: ["Button"] });
    const all = await tool("artifact_versions", { artifact: systemId });
    expect(all).toMatchObject({ deletedItems: [{ name: "Button", section: "Components", by: "alice", version: 3 }] });
    expect(await tool("artifact_versions", { artifact: systemId, item: "Button", restore: 3 })).toMatchObject({ item: "Button", version: 4 });
    expect((await tool("artifact_versions", { artifact: systemId, restore: 1 })).error).toMatch(/"item"/);
  });

  it("never approves a screen: a version that a person approved comes back as a proposal", async () => {
    const screen = await add("mockups", "Home", { html: "<h1>One</h1>", state: "approved" });
    await change(screen.id, { html: "<h1>Two</h1>" });
    await tool("artifact_versions", { artifact: systemId, item: "Home", restore: 1 });
    expect((await item(screen.id))!.data).toMatchObject({ html: "<h1>One</h1>", state: "proposal" });
    await restore(screen.id, 1);
    expect((await item(screen.id))!.data.state).toBe("approved");
  });

  it("works on a section too", async () => {
    await tool("edit_artifact", { artifact: systemId, section: "colours", notes: "Use few." });
    await tool("edit_artifact", { artifact: systemId, section: "colours", notes: "Use many." });
    await tool("artifact_versions", { artifact: systemId, section: "colours", restore: 1 });
    expect((await view()).sections.colours.notes).toBe("Use few.");
  });
});
