import { connectorTool } from "@catervas/core";
import { doingWords } from "./chatSteps";
import type { SymbolName } from "./phoneSymbols";
import { shortCommand } from "./phoneText";
import { stepWords, type ToolItem } from "./phoneWords";

/** How the phone app and the browser dashboard show one step of an agent. */

/** One step in one line: its symbol, what the agent did, and exactly what it did that with, such as a command or a file. */
export interface StepLine {
  icon: SymbolName;
  words: string;
  exact: string | null;
}
const NAMED = /^(\w+)\s+([^]+)$/;
export function stepLine(tool: Pick<ToolItem, "name" | "toolKind">): StepLine {
  const connector = connectorTool(tool.name)?.connector;
  if (connector !== undefined) return { icon: connector.startsWith("catervas-") ? "copies" : "plug", words: stepWords(tool), exact: null };
  const name = tool.name.trim();
  const [, first = "", rest = ""] = NAMED.exec(name) ?? [];
  const target = rest.replace(/^`([^`]*)`$/, "$1");
  switch (tool.toolKind) {
    case "execute":
      return name === "" || /^(terminal|bash)$/i.test(name) ? { icon: "terminal", words: "Ran a command", exact: null } : { icon: "terminal", words: "Ran", exact: shortCommand(name) };
    case "read":
      return /^read/i.test(first) ? { icon: "file", words: "Read", exact: target } : { icon: "file", words: stepWords(tool), exact: null };
    case "edit":
      return /^(edit|write|update|create|delete|change)/i.test(first) ? { icon: "pencil", words: /^(write|create)/i.test(first) ? "Wrote" : /^delete/i.test(first) ? "Deleted" : "Changed", exact: target } : { icon: "pencil", words: stepWords(tool), exact: null };
    case "search":
      return { icon: "search", words: "Searched", exact: name.replace(/^(?:grep|rg|find|glob|search)\s+/i, "").replace(/(?<!\S)-\S+\s*/g, "").replaceAll("`", "").trim() || null };
    case "fetch":
      return { icon: "globe", words: stepWords(tool), exact: null };
    default:
      return { icon: "list", words: stepWords(tool), exact: null };
  }
}

/** What the agent does at this moment, such as "Running" and its command. */
export function nowLine(tool: Pick<ToolItem, "name" | "toolKind">): StepLine {
  const line = stepLine(tool);
  return { ...line, words: line.words === "Wrote" ? "Writing" : line.words === "Searched" ? "Searching the files" : doingWords(line.words), exact: line.words === "Searched" ? null : line.exact };
}
