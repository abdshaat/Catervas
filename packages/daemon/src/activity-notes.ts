import { catervasToolSentence, connectorTool, type StoredEvent, type ToolKind, type WorkspaceActivity } from "@catervas/core";

/**
 * One entry for a workspace's record of its agents' actions, as read from one of an agent's events, before the
 * workspace adds who did it and when.
 */
export type ActivityDraft = Partial<Omit<WorkspaceActivity, "id" | "agent" | "at" | "sessionId">> &
  Pick<WorkspaceActivity, "kind" | "what">;

/**
 * Reads an agent's events for the workspace's record: a page, spreadsheet or design it made or
 * changed (from Catervas's own note of the change), what one of Catervas's tools that changes something did once it
 * succeeded, and each use of an outside service's tool. Tools that only read Catervas are left out, so the record stays
 * about actions. A tool call's name and input come with its start, and the record is written at its end, so the
 * calls under way are kept here between the two. The
 * manager notes pushes to GitHub itself, with its marks on the conversation.
 */
export class ActivityNotes {
  /** Tool calls under way, by the harness's id for the call: the name and input the record needs at the end. */
  private readonly calls = new Map<string, { name: string; kind?: ToolKind; input: unknown }>();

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
    const known = this.calls.get(event.id);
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
    const tool = toolOfName(name);
    if (!tool) return null;
    const args = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    if (tool.connector.startsWith("catervas-")) return catervasToolSentence(tool.tool, args);
    return {
      kind: "service",
      what: `Used ${tool.connector}: ${tool.tool.replaceAll(/[_-]+/g, " ")}`,
      service: tool.connector,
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
  const titled = /^([\w-]+):\s+(\S.*)$/.exec(name.trim());
  return titled ? { connector: titled[1]!, tool: titled[2]!.trim().toLowerCase().replaceAll(/\s+/g, "_") } : null;
}
