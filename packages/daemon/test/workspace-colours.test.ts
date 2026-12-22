import fs from "node:fs";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { daemonPaths, WORKSPACE_COLOURS } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name });
const groups = () => client.call<GroupView[]>("GET", "/api/groups");

describe("a workspace's colour", () => {
  it("is handed out in turn, so that two workspaces share one only after all eight are in use", async () => {
    const made: GroupView[] = [];
    for (let count = 1; count <= 9; count++) made.push(await newGroup(`Project ${count}`));
    expect(made.slice(0, 8).map((each) => each.colour)).toEqual([...WORKSPACE_COLOURS]);
    expect(made[8]!.colour).toBe("teal");
    // A deleted workspace's colour is the next one given.
    await client.call("DELETE", `/api/groups/${made[2]!.id}`);
    expect((await newGroup("Project ten")).colour).toBe("moss");
  });

  it("can be chosen when the workspace is made, also one that another workspace already has", async () => {
    const first = await newGroup("Catervas website");
    expect(first.colour).toBe("teal");
    const second = await client.call<GroupView>("POST", "/api/groups", { name: "Catervas shop", colour: "teal" });
    expect(second.colour).toBe("teal");
    const third = await client.call<GroupView>("POST", "/api/groups", { name: "Catervas blog", colour: "clay" });
    expect(third.colour).toBe("clay");
    // A workspace made without a choice still gets the colour the fewest have.
    expect((await newGroup("Catervas shop two")).colour).toBe("violet");
    await expect(client.call("POST", "/api/groups", { name: "Catervas yellow", colour: "yellow" })).rejects.toMatchObject({ status: 400 });
    expect((await groups()).some((each) => each.name === "Catervas yellow")).toBe(false);
  });

  it("is kept through a rename, can be changed, and refuses a colour that is not one of the eight", async () => {
    const space = await newGroup("Catervas website");
    expect(space.colour).toBe("teal");
    const changed = await client.call<GroupView>("PATCH", `/api/groups/${space.id}`, { colour: "ochre" });
    expect(changed.colour).toBe("ochre");
    await client.call("PATCH", `/api/groups/${space.id}`, { name: "Catervas shop" });
    expect((await groups()).find((each) => each.id === space.id)).toMatchObject({ name: "Catervas shop", colour: "ochre" });
    await expect(client.call("PATCH", `/api/groups/${space.id}`, { colour: "yellow" })).rejects.toMatchObject({ status: 400 });
    expect((await groups()).find((each) => each.id === space.id)!.colour).toBe("ochre");
  });

  it("is given once, in the order they were made, to workspaces saved before colours existed", async () => {
    const first = await newGroup("Older one");
    const second = await newGroup("Older two");
    const third = await newGroup("Newer");
    await client.call("PATCH", `/api/groups/${third.id}`, { colour: "violet" });
    await client.daemon.close();

    // Put the first two back as an older Catervas saved them: with no colour.
    const db = new Database(daemonPaths(home).db);
    for (const id of [first.id, second.id]) {
      const row = db.prepare("SELECT spec FROM groups WHERE id = ?").get(id) as { spec: string };
      const { colour: _colour, ...older } = JSON.parse(row.spec) as Record<string, unknown>;
      db.prepare("UPDATE groups SET spec = ? WHERE id = ?").run(JSON.stringify(older), id);
    }
    db.close();

    client = await boot(home);
    const after = await groups();
    const colourOf = (id: string) => after.find((each) => each.id === id)!.colour;
    // Violet is taken by the newer workspace, so the older ones get Teal and then Moss.
    expect([colourOf(first.id), colourOf(second.id), colourOf(third.id)]).toEqual(["teal", "moss", "violet"]);
    const saved = new Database(daemonPaths(home).db);
    const spec = JSON.parse((saved.prepare("SELECT spec FROM groups WHERE id = ?").get(second.id) as { spec: string }).spec);
    saved.close();
    expect(spec.colour).toBe("moss");
  });
});
