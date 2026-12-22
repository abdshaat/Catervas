import { catervasToolSentence, connectorTool, type StoredEvent, type ToolKind, type WorkspaceActivity } from "@catervas/core";
import { pullRequestIn, readCommand } from "./remote.js";

/**
 * One entry for a workspace's record of its agents' actions, as read from one of an agent's events, before the
 * workspace adds who did it and when. `connector` names the outside service's connector whose account the entry
 * needs, which only the host can look up (card kcard_401b4c21ac).
 */
export type ActivityDraft = Partial<Omit<WorkspaceActivity, "id" | "agent" | "at" | "sessionId">> &
  Pick<WorkspaceActivity, "kind" | "what"> & { connector?: string };

/**
 * Reads an agent's events for the workspace's record (card kcard_0ccf1ad774): a page, spreadsheet or design it made or
 * changed (from Catervas's own note of the change), what one of Catervas's tools that changes something did once it
 * succeeded, and each use of an outside service's tool. Tools that only read Catervas are left out, so the record stays
 * about actions. A tool call's name and input come with its start, and the record is written at its end, so the
 * calls under way are kept here between the two. Used by the daemon's manager and by the cloud's agent objects.
 */
export class ActivityNotes {
  /** Tool calls under way, by the harness's id for the call: the name and input the record needs at the end. */
  private readonly calls = new Map<string, { name: string; kind?: ToolKind; input: unknown }>();

  /**
   * `lookUp` finds a call's start in the agent's kept events when it is not in memory, as for a cloud agent's object
   * that was put away while the call ran. Harnesses often send the name and input only at the start. With `gitHub`,
   * a command that pushed to GitHub or opened a pull request is noted too, with the kind "github" and no account, which
   * the host adds (card kcard_35795d81b2). The daemon's manager notes those itself, with its marks on the conversation.
   */
  constructor(
    private readonly lookUp?: (callId: string) => { name: string; kind?: ToolKind; input: unknown } | null,
    private readonly options: { gitHub?: boolean } = {},
  ) {}

  /** What one event adds to the record, if anything. */
  read(stored: StoredEvent): ActivityDraft | null {
    const { event } = stored;
    if (event.type === "item.changed") {
      return {
        kind: "item",
        what: `${event.made ? "Made" : "Changed"} the ${event.kind === "page" ? "page" : event.kind === "spreadsheet" ? "spreadsheet" : event.kind} "${event.name}"`,
        itemId: event.itemId,
        versionBefore: event.versionBefore ?? null,
      };
    }
    if (event.type !== "tool.call" && event.type !== "tool.update") return null;
    const ended = event.type === "tool.update" && event.status !== "running";
    const known = this.calls.get(event.id) ?? (ended && (!event.name || event.input === undefined) ? (this.lookUp?.(event.id) ?? undefined) : undefined);
    const name = event.name ?? known?.name ?? "";
    const input = event.input ?? known?.input;
    const kind = event.type === "tool.call" ? event.kind : known?.kind;
    if (event.type === "tool.call" || event.status === "running") {
      this.calls.set(event.id, { name, kind, input });
      // A harness that never ends a call leaves it here; the oldest go first.
      if (this.calls.size > 200) this.calls.delete(this.calls.keys().next().value!);
      return null;
    }
    this.calls.delete(event.id);
    if (event.status !== "ok") return null;
    if (this.options.gitHub) {
      const command = readCommand({ type: "tool.call", id: event.id, name, kind: kind ?? "other", input });
      if (command?.pushes) {
        const opened = command.opens ? pullRequestIn(event.output) : null;
        return {
          kind: "github",
          what: opened ? "Opened a pull request on GitHub" : "Pushed commits to GitHub",
          service: "GitHub",
          link: opened?.url ?? null,
        };
      }
    }
    const tool = toolOfName(name);
    if (!tool) return null;
    const args = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    if (tool.connector.startsWith("catervas-")) return catervasToolSentence(tool.tool, args);
    return {
      kind: "service",
      what: `Used ${tool.connector}: ${tool.tool.replaceAll(/[_-]+/g, " ")}`,
      service: tool.connector,
      connector: tool.connector,
    };
  }
}

/**
 * The connector and tool of a tool call's name, as each harness writes it: Claude Code's "mcp__notion__create-pages",
 * "notion.create-pages", or a title such as "catervas-workspace: move board card".
 */
export function toolOfName(name: string): { connector: string; tool: string } | null {
  const named = connectorTool(name);
  if (named) return named;
  const titled = /^([\w-]+):\s+(.+)$/.exec(name.trim());
  return titled ? { connector: titled[1]!, tool: titled[2]!.trim().toLowerCase().replaceAll(/\s+/g, "_") } : null;
}
