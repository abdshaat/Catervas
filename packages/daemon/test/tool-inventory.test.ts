import { describe, expect, it } from "vitest";
import { ownerOf, retiredTools, retirementBlockers, toolInventory, type ToolEntry } from "./tool-inventory.js";

describe("the inventory of Cato's system tools", () => {
  const inventory = toolInventory();

  it("gives every exposed tool an owner, a purpose and a disposition, with no name twice", () => {
    const names = inventory.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const entry of inventory) {
      expect(entry.purpose.length, entry.name).toBeGreaterThan(3);
      if (entry.disposition !== "keep") expect(entry.replacement, entry.name).toBeTruthy();
    }
  });

  it("covers the workspace and jobs connections, and puts each tool in a named part of Catervas", () => {
    expect(new Set(inventory.map((entry) => entry.connection))).toEqual(new Set(["catervas-workspace", "catervas-jobs"]));
    expect(ownerOf("finish_step")).toBe("Jobs");
    expect(inventory.filter((entry) => entry.owner === "Unowned").map((entry) => entry.name)).toEqual([]);
    for (const tool of ["list_artifacts", "create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "rename_artifact", "move_artifact", "delete_artifact", "artifact_versions"]) {
      expect(inventory.find((entry) => entry.name === tool), tool).toMatchObject({ owner: "Artifacts", disposition: "keep" });
    }
  });

  it("marks the older page and design system tools as combined into the artifact tools, and still offered", () => {
    // Plan "Artifacts" (owner, 19 December 2026): they keep working until no job, skill or agent names them.
    const combined = Object.fromEntries(inventory.filter((entry) => entry.disposition === "combine").map((entry) => [entry.name, entry.replacement]));
    expect(combined).toMatchObject({
      list_items: "list_artifacts",
      create_page: "create_artifact",
      read_page: "read_artifact",
      read_design_system: "read_artifact",
      edit_page: "edit_artifact",
      write_page: "rewrite_artifact",
      rename_item: "rename_artifact",
      move_page: "move_artifact",
      delete_item: "delete_artifact",
      list_page_versions: "artifact_versions",
    });
    expect(combined.write_design_system).toContain("edit_artifact");
    expect(combined.undelete_page).toContain("delete_artifact");
    // Tools with no artifact tool yet, and the tools the plan keeps, stay as they are.
    for (const kept of ["set_page_emoji", "comment_on_design_system", "search_pages", "export_page", "show_in_chat", "add_knowledge", "give_file"]) {
      expect(inventory.find((entry) => entry.name === kept)?.disposition, kept).toBe("keep");
    }
    // A saved job that still names an older tool is found, with what to use instead.
    expect(retirementBlockers(inventory, [{ where: "job Weekly report, step 1", text: "Read the plan with read_page." }])).toEqual([
      { tool: "read_page", where: "job Weekly report, step 1", replacement: "read_artifact" },
    ]);
  });

  it("gives replacement advice and reserves each old name for calls from saved jobs", () => {
    const retired = retiredTools();
    const offered = new Set(inventory.map((entry) => entry.name));
    expect(retired.filter((entry) => offered.has(entry.name)).map((entry) => entry.name)).toEqual([]);
    expect(retired.find((entry) => entry.name === "create_document")?.replacement).toContain("create_page");
    expect(retired.find((entry) => entry.name === "create_spreadsheet")?.replacement).toContain("table in a page");
    // The tools of folders are no longer reserved: a call to one is answered as a call to any unknown tool.
    expect(retired.find((entry) => entry.name === "move_item")).toBeUndefined();
    expect(retired.find((entry) => entry.name === "draw_diagram")?.replacement).toContain("plan in a page");
    // The board's and the software factory's tools left with threads: retired, each sent to the thread tools.
    for (const gone of ["create_board_card", "move_board_card", "read_task_board", "create_epic", "record_evidence", "deliver_run"]) {
      expect(retired.find((entry) => entry.name === gone)?.replacement, gone).toContain("add_request");
    }
  });

  it("an unresolved legacy call blocks retirement, and a resolved one does not", () => {
    const fixture: ToolEntry[] = [
      { name: "list_folders", connection: "catervas-workspace", owner: "Pages and knowledge", purpose: "Lists folders.", disposition: "combine", replacement: "list_items", stillExposed: true },
      { name: "read_page", connection: "catervas-workspace", owner: "Pages and knowledge", purpose: "Reads a page.", disposition: "keep" },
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
