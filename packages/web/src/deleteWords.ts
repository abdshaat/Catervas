import type { GroupView } from "@catervas/daemon";

/** "1 page", "3 spreadsheets": a count with the right form of its word. */
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "a, b and c". */
function listed(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

type Holding = Pick<GroupView, "items" | "boards" | "folders" | "connectors" | "skills" | "github">;

/** The work a person made in a workspace: its pages, spreadsheets and whiteboards. */
export function workIn(group: Holding): string[] {
  const of = (kind: string) => (group.items ?? []).filter((item) => item.kind === kind).length;
  const parts: [number, string, string][] = [
    [of("page"), "page", "pages"],
    [of("spreadsheet"), "spreadsheet", "spreadsheets"],
    [(group.boards ?? []).length, "whiteboard", "whiteboards"],
  ];
  return parts.filter(([count]) => count > 0).map(([count, one, many]) => counted(count, one, many));
}

/**
 * The sentence that says what deleting a workspace removes for good. Until
 * 2026-11-17 the question said only "Its connectors, keys and skills go for
 * good", although its pages, spreadsheets and whiteboards went
 * too, so a person could lose their work without being told.
 */
export function workspaceLoss(group: Holding): string {
  const work = workIn(group);
  const setup: string[] = [];
  if (group.connectors.length > 0) setup.push(counted(group.connectors.length, "connector with its keys and sign-ins", "connectors with their keys and sign-ins"));
  if (group.skills.length > 0) setup.push(counted(group.skills.length, "skill", "skills"));
  if (group.github) setup.push(`its link to the GitHub account ${group.github.login}`);
  if (work.length === 0 && setup.length === 0) return "It holds nothing else, so nothing more is lost.";
  return `This deletes for good ${listed([...work, ...((group.folders ?? []).length > 0 ? [counted(group.folders.length, "folder", "folders")] : []), ...setup])}.`;
}

/**
 * Whether deleting the workspace should ask for its name to be typed first:
 * when it holds work a person made, which cannot be got back.
 */
export function asksForName(group: Holding): boolean {
  return workIn(group).length > 0;
}
