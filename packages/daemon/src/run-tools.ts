import { useWhenOf } from "./page-search.js";

/*
 * The workspace's tools that ask nobody in a run of a job or a loop. An agent set to ask stopped its run at every use
 * of a page tool, even to read one, and nobody reads along at night (user test of 29 December 2026). In a chat the
 * person is there, so there these tools ask as before.
 *
 * A run goes on alone only where it reads what the workspace holds, or makes or changes a document or a sheet, which
 * keeps every version. It still stops at everything else: a shell command, a file, another service, a deletion, a
 * job, a skill, work for another agent, and a change of a guide. Every agent follows the guides, and a run can have
 * read the words of people outside the workspace.
 */

const READS = new Set([
  "read_workspace_overview",
  "list_items",
  "read_page",
  "search_pages",
  "list_guides",
  "list_page_versions",
  "list_artifacts",
  "read_artifact",
  "read_design_system",
  "list_jobs",
  "read_job",
]);

/** The tools that make or change a document or a sheet, each with the parts of its input that name one. */
const MAKES: Readonly<Record<string, readonly string[]>> = {
  create_artifact: ["inside"],
  edit_artifact: ["artifact"],
  rewrite_artifact: ["artifact"],
  rename_artifact: ["artifact"],
  move_artifact: ["artifact", "inside", "before"],
  artifact_versions: ["artifact"],
  create_page: ["inside"],
  write_page: ["page"],
  edit_page: ["page"],
  append_to_page: ["page"],
  restore_page_version: ["page"],
  move_page: ["page", "inside", "before"],
  set_page_emoji: ["page"],
};

/** The parts of an input that hold text for the page. */
const TEXTS = ["markdown", "replace", "append"] as const;

/**
 * Whether a line of this text starts with "Use when:". Such a line at the top of a page is the mark of a guide, and a
 * page made with it is a guide at once.
 */
const holdsUseWhen = (text: string): boolean => text.split("\n").some((line) => useWhenOf(line) !== null);

/** The question for the person itself, which waits in the thread by its own means. */
const ASKS = "ask_the_person";

/**
 * Whether a run may use this tool of the workspace connection without the person's Yes. `isGuide` says whether the
 * page that an input names is a guide of the Context center, and throws when it finds no such page.
 */
export function runMayUse(tool: string, input: unknown, isGuide: (named: string, pageTool: boolean) => boolean): boolean {
  if (READS.has(tool) || tool === ASKS) return true;
  const parts = Object.hasOwn(MAKES, tool) ? MAKES[tool]! : null;
  if (parts === null || input === null || typeof input !== "object") return false;
  const given = input as Record<string, unknown>;
  if (TEXTS.some((part) => typeof given[part] === "string" && holdsUseWhen(given[part]))) return false;
  try {
    return parts.every((part) => {
      const named = given[part];
      // Only the place to put it can be left out, and then it is the top level.
      if (named === undefined || named === null || named === "") return part !== parts[0] || part === "inside";
      return typeof named === "string" && !isGuide(named, !tool.includes("artifact"));
    });
  } catch {
    return false;
  }
}
