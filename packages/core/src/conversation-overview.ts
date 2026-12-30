import { readAttachmentNote } from "./attachments.js";
import type { AgentEvent } from "./events.js";
import { connectorTool, notionLinks, type OutsideLink } from "./outside-links.js";

/**
 * What a conversation made and used, for the panel beside the chat (owner, 26 November 2026). Catervas works it out
 * over the whole conversation, since the chat holds only its latest turns until the reader goes up; where the host
 * cannot, the dashboard works it out from what it holds.
 */
export type ConversationOutput =
  | { kind: "item"; seq: number; groupId: string; itemId: string; name: string; itemKind: "page" | "sheet" | "whiteboard" | "spreadsheet" | "slides" | "creative"; made: boolean }
  | { kind: "file"; seq: number; groupId: string; fileId: string; name: string; bytes: number; fileType: string }
  | { kind: "outside"; seq: number; link: OutsideLink };

export interface ConversationOverview {
  /** Everything made or changed, newest first, each once. */
  outputs: ConversationOutput[];
  /** The names of the files the person attached, oldest first. */
  uploads: string[];
  /** The connectors the agent called, by their names, other than Catervas's own. */
  connectors: string[];
  /** How many web searches the agent made. */
  searches: number;
  /** How many web pages the agent read. */
  pagesRead: number;
  /** The skills the agent loaded, by name. */
  skills: string[];
  /**
   * What the commands of the conversation show of code work: that it began a branch, and how the last run of the tests
   * ended. "ran" does not say that they passed: a command such as "npm test | tail" hides that. Left out when neither was seen.
   */
  work?: { branch?: true; tests?: "ran" | "failed" };
}

const BRANCH = /^git (?:-[cC] \S+ )*(?:worktree add|checkout (?:\S+ )?-[bB]|switch (?:\S+ )?(?:-[cC]|--create))(?= )/;
const RUNS_TESTS =
  /^(?:(?:npx|pnpm exec|yarn|bunx) )?(?:vitest|jest|mocha|playwright test|pytest|rspec|phpunit)(?= |$)|^(?:npm|pnpm|yarn|bun) (?:(?:-\S+|--(?:filter|prefix|dir) \S+) )*(?:run )?(?:t|test)(?::\S+)?(?= |$)|^python3? -m (?:pytest|unittest)(?= |$)|^node (?:-\S+ )*--test(?= |$)|^(?:go|cargo|mvn|gradle|\.\/gradlew|dotnet|swift|mix|deno|make) test(?= |$)/;

/** What one command did for code work, by each command in its line. */
function codeWork(line: string): { branch: boolean; tests: boolean } {
  const commands = line.replace(/"[^"]*"|'[^']*'/g, "x").split(/&&|\|\||[;|\n]/).map((each) => each.trim().replace(/^(?:\w+=\S* )+/, "").replace(/\s+/g, " "));
  return { branch: commands.some((each) => BRANCH.test(each)), tests: commands.some((each) => RUNS_TESTS.test(each)) };
}

/** Catervas's own connectors, which are how agents reach Catervas and are not counted as connectors used. */
const OWN_CONNECTOR = /^catervas-/;

/** What a tool call is, by its latest name: a web search, a web page read, a skill loaded or a connector's tool. */
export function toolUse(name: string, kind: string): { search: true } | { page: true } | { skill: string } | { connector: string } | null {
  const skill = /^(?:Load skill|Skill):\s*(.+)$/i.exec(name.trim());
  if (skill) return { skill: skill[1]!.trim() };
  // A subagent goes by its task, whose words can have the form of a connector's tool.
  const named = kind === "think" ? null : connectorTool(name);
  if (named) return OWN_CONNECTOR.test(named.connector) ? null : { connector: named.connector };
  if (kind === "fetch") return /^(web search|search\b)/i.test(name.trim()) ? { search: true } : { page: true };
  return null;
}

/**
 * Works out the overview of a conversation from its events in their order, which can come in parts: after each part,
 * `overview` is what it would be had they all come at once.
 */
export class OverviewReader {
  private readonly tools = new Map<string, { name: string; kind: string; input: unknown; status: string }>();
  private readonly outputs = new Map<string, ConversationOutput>();
  private readonly uploads: string[] = [];
  /** The person's message at the end so far, whose next words can come with the next part. */
  private userText = "";

  /** The latest name of a tool call that was read, or undefined when none by that id was. */
  nameOf(callId: string): string | undefined {
    return this.tools.get(callId)?.name;
  }

  add(events: { seq: number; event: AgentEvent }[]): void {
    for (const { seq, event } of events) {
      if (event.type === "message.delta" && event.role === "user") {
        this.userText += event.text;
        continue;
      }
      this.uploads.push(...this.lastUploads());
      this.userText = "";
      switch (event.type) {
        case "tool.call":
          this.tools.set(event.id, { name: event.name, kind: event.kind, input: event.input, status: "waiting" });
          break;
        case "tool.update": {
          const tool = this.tools.get(event.id);
          if (!tool) break;
          if (event.name !== undefined) tool.name = event.name;
          if (event.input !== undefined) tool.input = event.input;
          tool.status = event.status;
          if (event.status === "ok" && event.output !== undefined) {
            for (const link of notionLinks(tool.name, event.output, tool.input)) this.put(`outside:${link.url}`, { kind: "outside", seq, link });
          }
          break;
        }
        case "item.changed":
          this.put(`item:${event.itemId}`, { kind: "item", seq, groupId: event.groupId, itemId: event.itemId, name: event.name, itemKind: event.kind, made: event.made });
          break;
        case "file.given":
          this.put(`file:${event.fileId}`, { kind: "file", seq, groupId: event.groupId, fileId: event.fileId, name: event.name, bytes: event.bytes, fileType: event.fileType });
          break;
      }
    }
  }

  overview(): ConversationOverview {
    const connectors = new Set<string>();
    const skills = new Set<string>();
    let searches = 0;
    let pagesRead = 0;
    const work: NonNullable<ConversationOverview["work"]> = {};
    // A call is counted by the name it ended with, which says more than the one it began with.
    for (const tool of this.tools.values()) {
      if (tool.kind === "execute" && (tool.status === "ok" || tool.status === "failed")) {
        const given = (tool.input as { command?: unknown } | null | undefined)?.command;
        const did = codeWork(typeof given === "string" ? given : tool.name);
        if (did.branch && tool.status === "ok") work.branch = true;
        if (did.tests) work.tests = tool.status === "ok" ? "ran" : "failed";
      }
      if (tool.status === "failed") continue;
      const use = toolUse(tool.name, tool.kind);
      if (!use) continue;
      if ("search" in use) searches += 1;
      else if ("page" in use) pagesRead += 1;
      else if ("skill" in use) skills.add(use.skill);
      else connectors.add(use.connector);
    }
    return { outputs: [...this.outputs.values()].reverse(), uploads: [...this.uploads, ...this.lastUploads()], connectors: [...connectors], searches, pagesRead, skills: [...skills], ...(Object.keys(work).length > 0 && { work }) };
  }

  private lastUploads(): string[] {
    return this.userText === "" ? [] : readAttachmentNote(this.userText).files.map((file) => file.name);
  }

  private put(key: string, output: ConversationOutput): void {
    const was = this.outputs.get(key);
    this.outputs.delete(key);
    // An item made earlier in the conversation stays "made" when it is changed later.
    if (was?.kind === "item" && output.kind === "item") output.made ||= was.made;
    this.outputs.set(key, output);
  }
}

export function conversationOverview(events: { seq: number; event: AgentEvent }[]): ConversationOverview {
  const reader = new OverviewReader();
  reader.add(events);
  return reader.overview();
}
