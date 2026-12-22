import {
  KIND_LABELS,
  categoryOfTool,
  decide,
  hintedKind,
  levelFor,
  type AccessLevel,
  type AgentSpec,
  type ConnectorAccess,
  type SeenTool,
  type ToolKind,
} from "@catervas/core";

/**
 * Catervas's own check of every connector tool call, at the point where it passes an agent's call on to the
 * connector: a signed-in or keyed connector through the daemon's proxy, Catervas's own Google, Outlook and Slack
 * tools in the daemon itself, and a program on the computer through `assets/connector-gate.mjs`, which stands
 * between the agent program and the connector's program. The check sits outside the agent program, so every
 * program is treated alike and none can skip it.
 */

/** The connector as one agent uses it, with what its two possible holders set for it. */
export interface GateSubject {
  spec: AgentSpec;
  /** The connector's name, and its title for the person. */
  connector: string;
  title: string;
  /** What the agent set for it: for its own connector all of it, for a workspace's only its own levels. */
  own: ConnectorAccess | undefined;
  /** What the workspace set, for a connector the agent has from its workspace. */
  workspace: ConnectorAccess | undefined;
  /** What whoever holds the connector keeps, where the tools seen are written. */
  held: ConnectorAccess;
}

/** A tool as a connector lists it. */
export interface ListedTool {
  name: string;
  description?: string;
  annotations?: unknown;
  [other: string]: unknown;
}

/** The person's answer to a question about one call. */
export type GateAnswer = "once" | "always" | "refuse" | "withdrawn";

export interface GateQuestion {
  agentId: string;
  connector: string;
  title: string;
  category: string;
  tool: string;
  /** What the tool is about to do, from its arguments, in a few lines. */
  details: string;
  kind: ToolKind;
  conversation: string | undefined;
}

export interface GateDeps {
  /** The connector as this agent uses it, or null when the agent has no connector of that name. */
  subject(agentId: string, connector: string): GateSubject | null;
  /** Keep the tools a connector listed, with whoever holds it. */
  saveTools(agentId: string, connector: string, tools: SeenTool[]): void;
  /** Set the agent's own level for a category, as the third answer to a question does. */
  setOwnLevel(agentId: string, connector: string, category: string, level: AccessLevel): void;
  /** Ask the person; resolves with their answer, or "withdrawn" when the call was given up first. */
  ask(question: GateQuestion, signal: AbortSignal | undefined): Promise<GateAnswer>;
  /** Show the person that a Denied call was refused. */
  refused(agentId: string, conversation: string | undefined, line: { connector: string; title: string; category: string; tool: string }): void;
}

export type GateResult = { allowed: true } | { allowed: false; message: string };

/** The tool kind an approval request is shown with, from the category's kind. */
const REQUEST_KIND: Record<string, ToolKind> = {
  read: "read",
  write: "edit",
  send: "fetch",
  delete: "delete",
  pay: "other",
  other: "other",
};

export class ConnectorGate {
  constructor(private readonly deps: GateDeps) {}

  /** Whether this call may go on. Asks the person first where the level says Ask. */
  async call(
    agentId: string,
    connector: string,
    tool: string,
    args: unknown,
    options: { conversation?: string; signal?: AbortSignal } = {},
  ): Promise<GateResult> {
    const subject = this.deps.subject(agentId, connector);
    if (!subject) return { allowed: false, message: `This agent has no connector named "${connector}".` };
    // A tool called before the connector listed it is kept as seen, in Other, so the person finds it on the screen.
    if (tool.length > 0 && !subject.held.tools.some((each) => each.name === tool)) {
      const seen: SeenTool = { name: tool, description: "", hinted: "other", firstSeen: Date.now() };
      this.deps.saveTools(agentId, connector, [...subject.held.tools, seen]);
    }
    const category = categoryOfTool(connector, tool, subject.held);
    const { level } = levelFor(category, subject.own, subject.workspace);
    const decision = decide(level, subject.spec.approvals);
    if (decision === "allow") return { allowed: true };
    if (decision === "deny") {
      this.deps.refused(agentId, options.conversation, { connector, title: subject.title, category: category.name, tool });
      return {
        allowed: false,
        message:
          `The person has not allowed this agent to use "${category.name}" in ${subject.title}. Nothing was done. ` +
          `Do not try another tool or another way to do it. Tell the person it is not allowed, and offer what you can do instead.`,
      };
    }
    const answer = await this.deps.ask(
      {
        agentId,
        connector,
        title: subject.title,
        category: category.name,
        tool,
        details: describeArguments(args),
        kind: REQUEST_KIND[category.kind] ?? "other",
        conversation: options.conversation,
      },
      options.signal,
    );
    // A call given up before the answer came is never passed on, so that nothing happens after the agent moved on.
    if (options.signal?.aborted || answer === "withdrawn") {
      return { allowed: false, message: `Catervas stopped waiting for the person to answer about "${tool}". Nothing was done.` };
    }
    if (answer === "always") this.deps.setOwnLevel(agentId, connector, category.name, "allow");
    if (answer === "once" || answer === "always") return { allowed: true };
    return {
      allowed: false,
      message: `The person refused this use of "${tool}" in ${subject.title}. Nothing was done. Tell the person, and ask how they would like to go on.`,
    };
  }

  /**
   * The tools to show the agent: Catervas keeps every tool the connector listed, so the person can set its level,
   * and leaves out those of a Denied category, so the agent does not plan around them. Leaving them out is only a
   * courtesy; a call to one is still refused.
   */
  list(agentId: string, connector: string, tools: ListedTool[]): ListedTool[] {
    const subject = this.deps.subject(agentId, connector);
    if (!subject) return tools;
    const known = new Map(subject.held.tools.map((tool) => [tool.name, tool]));
    const now = Date.now();
    const seen: SeenTool[] = tools
      .filter((tool): tool is ListedTool & { name: string } => typeof tool.name === "string" && tool.name.length > 0)
      .map((tool) => ({
        name: tool.name,
        description: typeof tool.description === "string" ? tool.description.slice(0, 500) : "",
        hinted: hintedKind(tool.annotations),
        firstSeen: known.get(tool.name)?.firstSeen ?? now,
      }));
    const changed =
      seen.length !== subject.held.tools.length ||
      seen.some((tool) => {
        const before = known.get(tool.name);
        return !before || before.hinted !== tool.hinted || before.description !== tool.description;
      });
    if (changed) this.deps.saveTools(agentId, connector, seen);
    const held = changed ? { ...subject.held, tools: seen } : subject.held;
    return tools.filter((tool) => {
      const category = categoryOfTool(connector, tool.name, held);
      return levelFor(category, subject.own, subject.workspace).level !== "denied";
    });
  }
}

/** What a tool is about to do, from its arguments, short enough for a question card and a phone. */
export function describeArguments(args: unknown): string {
  if (typeof args !== "object" || args === null) return "";
  const lines: string[] = [];
  for (const [name, value] of Object.entries(args as Record<string, unknown>)) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (text === undefined) continue;
    lines.push(`${name}: ${text.length > 160 ? `${text.slice(0, 157)}...` : text}`);
    if (lines.length === 6) break;
  }
  const all = lines.join("\n");
  return all.length > 700 ? `${all.slice(0, 697)}...` : all;
}

/** The category's kind label, for a line that names what kind of thing was asked. */
export function kindLabel(kind: keyof typeof KIND_LABELS): string {
  return KIND_LABELS[kind];
}

// ---- JSON-RPC, as connectors speak it ---------------------------------------------------------------------------

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown; [other: string]: unknown };
  result?: { tools?: unknown; [other: string]: unknown };
}

/** The messages in a request's body, or null when it is not JSON-RPC at all. */
export function rpcMessages(body: Buffer | string | undefined): RpcMessage[] | null {
  if (body === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof body === "string" ? body : body.toString("utf8"));
  } catch {
    return null;
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (!list.every((each) => typeof each === "object" && each !== null)) return null;
  return list as RpcMessage[];
}

/** The tool call a message makes, if it is one. */
export function toolCallOf(message: RpcMessage): { id: RpcMessage["id"]; name: string; args: unknown } | null {
  if (message.method !== "tools/call") return null;
  const name = message.params?.name;
  return { id: message.id ?? null, name: typeof name === "string" ? name : "", args: message.params?.arguments };
}

/** The answer Catervas gives in place of the connector's when a call is not passed on. */
export function refusalAnswer(id: RpcMessage["id"], message: string): unknown {
  return { jsonrpc: "2.0", id: id ?? null, result: { content: [{ type: "text", text: message }], isError: true } };
}

/** A connector's answer with the tools of its tools/list answers changed by `change`. */
export function withTools(answer: unknown, change: (tools: ListedTool[]) => ListedTool[]): unknown {
  const one = (message: unknown): unknown => {
    if (typeof message !== "object" || message === null) return message;
    const result = (message as RpcMessage).result;
    if (!result || !Array.isArray(result.tools)) return message;
    return { ...(message as object), result: { ...result, tools: change(result.tools as ListedTool[]) } };
  };
  return Array.isArray(answer) ? answer.map(one) : one(answer);
}

/** The same as `withTools`, for an answer sent as a stream of events, each with its JSON on a data line. */
export function withToolsInStream(stream: string, change: (tools: ListedTool[]) => ListedTool[]): string {
  return stream
    .split("\n")
    .map((line) => {
      if (!line.startsWith("data:")) return line;
      const raw = line.slice(5).trim();
      try {
        return `data: ${JSON.stringify(withTools(JSON.parse(raw), change))}`;
      } catch {
        return line;
      }
    })
    .join("\n");
}
