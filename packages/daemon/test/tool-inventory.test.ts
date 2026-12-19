import { describe, expect, it } from "vitest";
import { ownerOf, retiredTools, retirementBlockers, toolInventory, type ToolEntry } from "../src/tool-inventory.js";

describe("the inventory of Cato's system tools", () => {
  const inventory = toolInventory();

  it("gives every exposed tool an owner, a purpose and a disposition, with no name twice", () => {
    // 59 on 18 December 2026, after the 21 tools of spreadsheets, folders and whiteboards left.
    expect(inventory.length).toBeGreaterThan(50);
    const names = inventory.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of inventory) {
      expect(entry.owner, entry.name).not.toBe("");
      expect(entry.purpose.length, entry.name).toBeGreaterThan(3);
      expect(["keep", "combine", "retire"]).toContain(entry.disposition);
      if (entry.disposition !== "keep") expect(entry.replacement, entry.name).toBeTruthy();
    }
  });

  it("covers the workspace and jobs connections, and puts each tool in a named part of Catervas", () => {
    // The whiteboard connection left Catervas with whiteboards.
    expect(new Set(inventory.map((entry) => entry.connection))).toEqual(new Set(["catervas-workspace", "catervas-jobs"]));
    expect(ownerOf("create_board_card")).toBe("Board");
    expect(ownerOf("finish_step")).toBe("Jobs");
    // A retired tool still has the part of Catervas it belonged to.
    expect(ownerOf("draw_diagram")).toBe("Whiteboard");
    expect(inventory.filter((entry) => entry.owner === "Unowned").map((entry) => entry.name)).toEqual([]);
  });

  it("lists the retired tools with their replacements, and none of them is still offered", () => {
    const retired = retiredTools();
    const offered = new Set(inventory.map((entry) => entry.name));
    expect(retired.find((entry) => entry.name === "create_document")?.replacement).toContain("create_page");
    // Spreadsheets, folders and whiteboards left Catervas: their tools are retired, with what to use instead.
    expect(retired.find((entry) => entry.name === "create_spreadsheet")?.replacement).toContain("table in a page");
    expect(retired.find((entry) => entry.name === "move_item")?.replacement).toContain("move_page");
    expect(retired.find((entry) => entry.name === "draw_diagram")?.replacement).toContain("plan in a page");
    for (const gone of ["create_spreadsheet", "read_table", "add_records", "create_folder", "move_item", "draw_diagram", "read_whiteboard"]) {
      expect(offered.has(gone), gone).toBe(false);
    }
    for (const entry of retired) expect(entry.stillExposed).toBe(false);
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
