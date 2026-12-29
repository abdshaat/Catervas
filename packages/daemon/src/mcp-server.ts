import type { RouteTable } from "./routes.js";
import { askedBy, inRow, turn } from "./asker.js";
import { CatervasError } from "./errors.js";

/**
 * A small MCP server over HTTP that the daemon itself answers, for the
 * connections Catervas gives agents of its own (`catervas-workspace`, `catervas-jobs`).
 * It speaks only what those need: starting, ping, listing tools and calling one.
 */

/**
 * The header in which an agent's harness tells Catervas's own connections which conversation a call came from.
 * Catervas gives each conversation the header with its own id when it opens or picks up that conversation.
 */
export const CONVERSATION_HEADER = "x-catervas-conversation";

/** The MCP protocol versions this server can speak, newest first. */
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** What the tool does, as MCP says it to the agent's program. */
  annotations?: { readOnlyHint?: boolean };
  /** What one agent program alone understands, such as Claude Code's mark for a tool that it shows from the start. */
  _meta?: Record<string, unknown>;
}

/**
 * The mark of a tool that only reads. Claude Code runs marked tools of one message at the same time, and any other
 * tool alone, so that several reads without it wait for each other and for every command beside them (25 December
 * 2026). Give it only to a tool that changes nothing with any of its options.
 */
export const READS = { readOnlyHint: true } as const;

export interface McpServerSetup<Caller> {
  /** The address, with ":agentId" standing for the agent's id. */
  path: string;
  name: string;
  title: string;
  instructions: string;
  /** The tools this caller may use. */
  tools: (caller: Caller) => readonly McpTool[];
  /**
   * Checks the agent's own secret and says who is calling. Throws a CatervasError to refuse. `conversation` is
   * what the request says in its `X-Catervas-Conversation` header: the conversation the call came from, where
   * Catervas gave the harness that header for each conversation it opened.
   */
  authorise: (agentId: string, secret: string | undefined, conversation: string | undefined) => Caller;
  call: (caller: Caller, name: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Tools that can wait for a person or for another service. The next call of the agent does not wait for their end. */
  waits?: ReadonlySet<string>;
  /** Tools that were removed, each with the sentence that says what to use instead. */
  removed?: Readonly<Record<string, string>>;
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

async function answer<Caller>(
  setup: Pick<McpServerSetup<Caller>, "name" | "title" | "instructions" | "tools" | "call" | "waits" | "removed">,
  caller: Caller, message: RpcMessage): Promise<unknown | null> {
  // A message with no id is a notification, which gets no answer.
  if (message.id === undefined || message.id === null) return null;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: message.id, result });
  const fail = (code: number, text: string) => ({ jsonrpc: "2.0", id: message.id, error: { code, message: text } });
  switch (message.method) {
    case "initialize": {
      const asked = message.params?.protocolVersion;
      return reply({
        protocolVersion: typeof asked === "string" && VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: setup.name, title: setup.title, version: "1.0.0" },
        instructions: setup.instructions,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: setup.tools(caller) });
    case "tools/call": {
      const name = message.params?.name;
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      if (typeof name !== "string") return fail(-32602, "The tool's name is missing.");
      try {
        if (!setup.tools(caller).some((tool) => tool.name === name)) {
          const instead = setup.removed && Object.hasOwn(setup.removed, name) ? setup.removed[name] : undefined;
          throw new CatervasError(404, instead ?? `There is no tool named "${name}".`);
        }
        const result = await inRow(() => setup.call(caller, name, args), setup.waits?.has(name));
        // A tool that answers in words is given as the words themselves, which read better than quoted text.
        return reply({ content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result, null, 1) }] });
      } catch (error) {
        // A refusal is told to the agent as the tool's answer, so that it can act on it.
        if (error instanceof CatervasError) return reply({ content: [{ type: "text", text: error.message }], isError: true });
        throw error;
      }
    }
    default:
      return fail(-32601, `This server does not offer "${message.method}".`);
  }
}

/** The most calls in one list, and the most characters of their answers together. */
const MOST_CALLS = 20;
const MOST_ANSWERS = 10_000_000;

const tooLong = (message: RpcMessage) =>
  message?.id === undefined || message.id === null ? null : { jsonrpc: "2.0", id: message.id, error: { code: -32600, message: "The answers of this list are too long together. Send this call alone." } };

/** What to send back for one request's body: a status, and the answer to send, if any. */
export async function respond<Caller>(
  setup: Pick<McpServerSetup<Caller>, "name" | "title" | "instructions" | "tools" | "call" | "waits" | "removed">,
  caller: Caller,
  body: unknown,
): Promise<{ status: number; answer?: unknown }> {
  if (body === undefined || body === null || typeof body !== "object") {
    return { status: 400, answer: { jsonrpc: "2.0", id: null, error: { code: -32700, message: "The request was not JSON." } } };
  }
  if (Array.isArray(body)) {
    if (body.length > MOST_CALLS) return { status: 400, answer: { jsonrpc: "2.0", id: null, error: { code: -32600, message: `A list can hold at most ${MOST_CALLS} calls.` } } };
    // One after the other, with a turn for other work between them.
    const answers: unknown[] = [];
    let size = 0;
    for (const each of body as RpcMessage[]) {
      const made = size > MOST_ANSWERS ? tooLong(each) : await answer(setup, caller, each);
      if (made === null) continue;
      answers.push(made);
      size += JSON.stringify(made).length;
      await turn();
    }
    return answers.length === 0 ? { status: 202 } : { status: 200, answer: answers };
  }
  const result = await answer(setup, caller, body as RpcMessage);
  return result === null ? { status: 202 } : { status: 200, answer: result };
}

/**
 * The agent's secret and the conversation a request to one of its connectors comes from.
 */
export function connectorCaller(request: { headers: Record<string, string | string[] | undefined> }): {
  secret: string | undefined;
  conversation: string | undefined;
} {
  const header = (name: string) => {
    const value = request.headers[name];
    return typeof value === "string" ? value : undefined;
  };
  return {
    secret: header("authorization")?.replace(/^Bearer\s+/i, ""),
    conversation: header(CONVERSATION_HEADER),
  };
}

/** Serve one of Catervas's own connections. Each request carries the agent's own secret. */
export async function registerMcpServer<Caller>(app: RouteTable, setup: McpServerSetup<Caller>): Promise<void> {
  app.all<{ Params: { agentId: string } }>(setup.path, async (request, reply) => {
    const { secret, conversation } = connectorCaller(request);
    const caller = setup.authorise(request.params.agentId, secret, conversation);
    // This server sends nothing of its own accord, so there is no stream to open.
    if (request.method !== "POST") return reply.code(405).header("allow", "POST").send();
    const { status, answer: result } = await askedBy(request.params.agentId, () => respond(setup, caller, request.body));
    return result === undefined ? reply.code(status).send() : reply.code(status).send(result);
  });
}
