import { describe, expect, it } from "vitest";
import { ownerOf, retiredTools, toolInventory } from "./tool-inventory.js";

describe("the inventory of the system tools an agent is given", () => {
  const inventory = toolInventory();

  it("gives every exposed tool a purpose, with no name twice", () => {
    const names = inventory.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of inventory) expect(entry.purpose.length, entry.name).toBeGreaterThan(3);
  });

  it("covers every connection that Catervas serves, and puts each tool in a named part of Catervas", () => {
    expect(new Set(inventory.map((entry) => entry.connection))).toEqual(new Set(["catervas-workspace", "catervas-jobs", "catervas-agents"]));
    expect(ownerOf("finish_step")).toBe("Jobs");
    expect(inventory.filter((entry) => entry.owner === "Unowned").map((entry) => entry.name)).toEqual([]);
    for (const tool of ["list_artifacts", "create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "rename_artifact", "move_artifact", "delete_artifact", "artifact_versions"]) {
      expect(inventory.find((entry) => entry.name === tool), tool).toMatchObject({ owner: "Artifacts" });
    }
  });

  it("gives replacement advice and reserves each old name for calls from saved jobs", () => {
    const retired = retiredTools();
    const offered = new Set(inventory.map((entry) => entry.name));
    expect(retired.filter((entry) => offered.has(entry.name)).map((entry) => entry.name)).toEqual([]);
    expect(retired.find((entry) => entry.name === "create_document")?.replacement).toContain("create_page");
    expect(retired.find((entry) => entry.name === "create_spreadsheet")?.replacement).toContain("table in a page");
    // The tools of folders are no longer reserved: a call to one is answered as a call to any unknown tool.
    expect(retired.find((entry) => entry.name === "move_item")).toBeUndefined();
    // Whiteboards now use Artifacts. Keep the old tools retired and guide saved calls to the new kind.
    for (const name of ["list_whiteboards", "read_whiteboard", "create_whiteboard", "rename_whiteboard", "draw_diagram", "redraw_diagram", "remove_diagram"]) {
      const advice = retired.find((entry) => entry.name === name)?.replacement;
      expect(advice, name).toContain("create_artifact with kind whiteboard");
      expect(advice, name).toContain("create_job");
    }
    // The board's and the software factory's tools left with threads: retired, each sent to the thread tools.
    for (const gone of ["create_board_card", "move_board_card", "read_task_board", "create_epic", "record_evidence", "deliver_run"]) {
      expect(retired.find((entry) => entry.name === gone)?.replacement, gone).toContain("add_request");
    }
  });
});
