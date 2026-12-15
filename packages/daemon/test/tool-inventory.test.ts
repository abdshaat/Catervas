import { describe, expect, it } from "vitest";
import { ownerOf, retiredTools, retirementBlockers, toolInventory, type ToolEntry } from "../src/tool-inventory.js";

describe("the inventory of Cato's system tools", () => {
  const inventory = toolInventory();

  it("gives every exposed tool an owner, a purpose and a disposition, with no name twice", () => {
    expect(inventory.length).toBeGreaterThan(60);
    const names = inventory.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of inventory) {
      expect(entry.owner, entry.name).not.toBe("");
      expect(entry.purpose.length, entry.name).toBeGreaterThan(3);
      expect(["keep", "combine", "retire"]).toContain(entry.disposition);
      if (entry.disposition !== "keep") expect(entry.replacement, entry.name).toBeTruthy();
    }
  });

  it("covers the workspace, jobs and whiteboard connections, and puts each tool in a named part of Catervas", () => {
    expect(new Set(inventory.map((entry) => entry.connection))).toEqual(new Set(["catervas-workspace", "catervas-jobs", "catervas-whiteboard"]));
    expect(ownerOf("create_board_card")).toBe("Board");
    expect(ownerOf("finish_step")).toBe("Jobs");
    expect(ownerOf("draw_diagram")).toBe("Whiteboard");
    expect(inventory.filter((entry) => entry.owner === "Unowned").map((entry) => entry.name)).toEqual([]);
  });

  it("lists the retired tools with their replacements, and none of them is still offered", () => {
    const retired = retiredTools();
    expect(retired.find((entry) => entry.name === "create_document")?.replacement).toContain("create_page");
    const offered = new Set(inventory.map((entry) => entry.name));
    for (const entry of retired) if (entry.name !== "send_email") expect(entry.stillExposed).toBe(false);
    expect(retired.some((entry) => offered.has(entry.name) && entry.stillExposed)).toBe(false);
  });

  it("an unresolved legacy call blocks retirement, and a resolved one does not", () => {
    const fixture: ToolEntry[] = [
      { name: "list_folders", connection: "catervas-workspace", owner: "Pages and knowledge", purpose: "Lists folders.", disposition: "combine", replacement: "list_items", stillExposed: true },
      { name: "read_page", connection: "catervas-workspace", owner: "Pages and knowledge", purpose: "Reads a page.", disposition: "keep", stillExposed: true },
    ];
    const callers = [
      { where: "job Weekly report, step 2", text: "Call list_folders and write the result to a page." },
      { where: "skill release-notes", text: "Use read_page, then list_items." },
    ];
    expect(retirementBlockers(fixture, callers)).toEqual([{ tool: "list_folders", where: "job Weekly report, step 2", replacement: "list_items" }]);
    expect(retirementBlockers(fixture, [{ where: "job", text: "Call list_items." }])).toEqual([]);
    // A tool whose name only contains the retired name is not a call to it.
    expect(retirementBlockers(fixture, [{ where: "x", text: "Use list_folders_extra" }])).toEqual([]);
  });
});
