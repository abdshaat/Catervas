import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { startDaemon } from "../src/index.js";
import { WorkspaceItems, type SheetItem } from "../src/items.js";
import { StandInPeople } from "../src/sockets.js";
import { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

const data = {
  columns: [
    { id: "fruit", name: "Fruit", type: "text" },
    { id: "cost", name: "Cost", type: "number" },
  ],
  rows: [{ id: "r1", cells: { fruit: "Apricot", cost: 5 } }],
};
const changes = { rows: [{ id: "r1", cells: { cost: 7 } }] };

describe("sheets as workspace artifacts", () => {
  it("keeps versions across restarts, checks revisions and restores a nested tree without loss", () => {
    const home = tempHome();
    const file = path.join(home, "store.db");
    let store = new Store(file);
    try {
      for (const id of ["alpha", "beta"]) store.saveGroup({ id, ownerId: "local", name: id, connectors: [], skills: [], github: null } as never);
      let items = new WorkspaceItems(store);
      const parent = items.createPage("alpha", "Plan", null);
      const sheet = items.createSheet("alpha", "Costs", data, "alice", parent.id);
      const child = items.createPage("alpha", "Summary", null, "", sheet.id);
      const top = items.createSheet("alpha", "Zinc", {}, null);
      const last = items.createPage("alpha", "Appendix", null);
      expect(items.artifactSummary(top.id)?.position).toBe(1);
      expect(items.artifactSummary(last.id)?.position).toBe(2);
      expect(items.resolveArtifact("alpha", "Plan/Costs").id).toBe(sheet.id);
      expect(items.artifactSummary(child.id)?.path).toBe("Plan/Costs/Summary");
      expect(items.summaries("alpha").map((item) => item.id)).not.toContain(sheet.id);
      expect(() => items.get(sheet.id)).toThrow();
      expect(() => items.readSheet(sheet.id, "beta")).toThrow();
      expect(() => items.createSheet("beta", "Other", data, null, sheet.id)).toThrow();
      expect(() => items.editSheet(sheet.id, 1, changes, "alice", "beta")).toThrow();
      expect(() => items.move(parent.id, child.id)).toThrow();
      const events: unknown[] = [];
      items.on("item", (event) => events.push(event));
      const saved = items.editSheet(sheet.id, 1, changes, "bob", "alpha");
      expect(saved.content.rows[0]?.cells).toMatchObject({ fruit: "Apricot", cost: 7 });
      expect(events).toEqual([{ id: sheet.id, groupId: "alpha", revision: 2 }]);
      expect(items.summaryOne(sheet.id)).toMatchObject({ kind: "sheet", version: 2, updatedBy: "bob" });
      expect(() => items.editSheet(sheet.id, 1, changes, null)).toThrow(/changed/);
      expect(() => items.restoreSheet(sheet.id, 1, 1, null)).toThrow(/changed/);
      expect(() => items.restoreSheet(sheet.id, 99, 2, null)).toThrow();
      expect(items.renameSheet(sheet.id, "Totals").revision).toBe(3);
      expect(items.remove(parent.id)).toEqual({ inside: 2 });
      expect(items.searchPages("alpha", "apricot").found).toEqual([]);
      expect(() => items.editSheet(sheet.id, 3, changes, null)).toThrow(/Deleted/);
      store.close();
      store = new Store(file);
      items = new WorkspaceItems(store);
      items.bringBack(parent.id);
      expect(items.readSheet(sheet.id, "alpha", 1).content).toEqual(sheet.content);
      expect(items.restoreSheet(sheet.id, 1, 3, null)).toEqual({ ...sheet, version: 4, revision: 4 });
      expect(items.readSheet(sheet.id, "alpha", 2).content).toEqual(saved.content);
      expect(items.sheetVersions(sheet.id).map((v) => [v.number, v.madeBy])).toEqual([
        [4, null],
        [3, null],
        [2, "bob"],
        [1, "alice"],
      ]);
      expect(items.searchPages("alpha", "apricot").found[0]).toMatchObject({ id: sheet.id, kind: "sheet", path: "Plan/Costs" });
      expect(items.searchPages("beta", "apricot").found).toEqual([]);
      items.remove(sheet.id);
      expect(items.removeForGood(sheet.id)).toEqual({ removed: 2 });
      expect(store.sheets.versions(sheet.id)).toEqual([]);
    } finally {
      store.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("limits sheet routes to the workspace and downloads only the requested current revision", async () => {
    const home = tempHome();
    const daemon = await startDaemon({
      home,
      port: 0,
      keyStore: null,
      sockets: { identity: new StandInPeople({ outsider: { email: "outside@example.com", name: "Outside" } }) },
    });
    const client = new Client(daemon);
    try {
      const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Market" });
      const create = `/api/groups/${group.id}/sheets`;
      const first = await client.call<SheetItem>("POST", create, { name: "Café" });
      const item = `/api/items/${first.id}`;
      const route = `${item}/sheet`;
      expect(await client.call("GET", route)).toEqual(first);
      const other = client.as("outsider");
      await expect(other.call("POST", create, { name: "No" })).rejects.toMatchObject({ status: 403 });
      for (const suffix of ["", "/versions", "/excel?revision=1"])
        await expect(other.call("GET", route + suffix)).rejects.toMatchObject({ status: 403 });
      await expect(other.call("PUT", route, { revision: 1, changes: data })).rejects.toMatchObject({ status: 403 });
      await expect(client.call("PUT", route, { changes: data })).rejects.toMatchObject({ status: 400 });
      expect(await client.call("PUT", route, { revision: 1, changes: data })).toMatchObject({ revision: 2, version: 2 });
      await expect(client.call("PUT", route, { revision: 2, changes: { rows: [{ id: "r1", cells: { cost: "abc" } }] } })).rejects.toMatchObject({
        status: 400,
      });
      await expect(client.call("PUT", route, { revision: 1, changes })).rejects.toMatchObject({ status: 409 });
      await expect(client.call("GET", `${route}/excel?revision=1`)).rejects.toMatchObject({ status: 409 });
      await expect(client.call("GET", `${route}/excel`)).rejects.toMatchObject({ status: 400 });
      const file = await fetch(`${daemon.url}${route}/excel?revision=2`, { headers: { authorization: `Bearer ${daemon.token}` } });
      expect(file.status).toBe(200);
      expect(file.headers.get("content-disposition")).toContain("Caf%C3%A9.xlsx");
      expect(
        Buffer.from(await file.arrayBuffer())
          .subarray(0, 2)
          .toString(),
      ).toBe("PK");
      expect(await client.call("GET", `/api/groups/${group.id}/pages/search?words=apricot`)).toMatchObject({
        pages: [{ id: first.id, kind: "sheet" }],
      });
      expect(await client.call("GET", `${route}/versions`)).toMatchObject([{ number: 2 }, { number: 1 }]);
      expect(await client.call("PUT", route, { revision: 2, restore: 1 })).toEqual({ ...first, revision: 3, version: 3 });
      expect(await client.call("PATCH", item, { name: "Menu" })).toMatchObject({ kind: "sheet", name: "Menu" });
      await client.call("DELETE", item);
      await expect(client.call("GET", route)).rejects.toMatchObject({ status: 409 });
      await client.call("POST", `${item}/undelete`);
      expect(await client.call("GET", route)).toMatchObject({ name: "Menu", revision: 4 });
    } finally {
      await daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
