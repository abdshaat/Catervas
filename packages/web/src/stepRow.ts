import type { ChatItem } from "./chatLogic";
import { inProject, notDoneLine } from "./chatSteps";
import { nowLine, stepLine } from "./phoneSteps";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/** One step of the chat in one line: what the agent did, does or did not do, and exactly what with. */
export function rowLine(tool: Pick<ToolItem, "name" | "toolKind" | "status">, project: string): { words: string; exact: string | null } {
  const { words, exact } = tool.status === "ok" ? stepLine(tool) : tool.status === "running" ? nowLine(tool) : notDoneLine(tool);
  // "Edit files", a change of several files, names none of them.
  if (exact === "files" && tool.toolKind === "edit") return { words: `${words} files`, exact: null };
  // A command stays whole.
  return { words, exact: exact === null || tool.toolKind === "execute" ? exact : inProject(exact, project) };
}
