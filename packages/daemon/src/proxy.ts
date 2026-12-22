import type { FastifyInstance } from "fastify";
import { Readable } from "node:stream";
import { CatervasError } from "./errors.js";
import { CALENDAR_INSTRUCTIONS, CALENDAR_TOOLS, callCalendarTool, type CalendarRequest } from "./google-calendar.js";
import { OUTLOOK_INSTRUCTIONS, OUTLOOK_TOOLS, callOutlookTool } from "./outlook-calendar.js";
import { SEARCH_CONSOLE_INSTRUCTIONS, SEARCH_CONSOLE_TOOLS, callSearchConsoleTool, searchConsoleRequest } from "./search-console.js";
import { SLACK_INSTRUCTIONS, SLACK_TOOLS, callSlackTool, type SlackRequest } from "./slack-messages.js";
import type { AgentManager } from "./manager.js";
import { signedInRequest } from "./signed-in-request.js";
import { connectorCaller, respond, type McpTool } from "./mcp-server.js";
import { refusalAnswer, rpcMessages, toolCallOf, withTools, withToolsInStream, type ListedTool } from "./connector-gate.js";

/** A signal that fires when the agent program gives up on a request before Catervas has answered it. */
function givenUp(reply: { raw: { on(event: "close", listener: () => void): unknown; writableFinished: boolean } }): AbortSignal {
  const controller = new AbortController();
  reply.raw.on("close", () => {
    if (!reply.raw.writableFinished) controller.abort();
  });
  return controller.signal;
}

/** Request headers worth passing on to a connector's service. Everything else stays behind. */
const FORWARDED = ["accept", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const RETURNED = ["content-type", "mcp-session-id", "cache-control"];

/**
 * Agents reach signed-in connectors through the daemon. The agent presents its
 * own secret; the daemon swaps it for the agent's real sign-in and passes the
 * request on. The sign-in never enters the agent's environment, and taking it
 * away is immediate.
 */
export async function registerConnectorProxy(
  app: FastifyInstance,
  manager: AgentManager,
): Promise<void> {
  await app.register(async (scope) => {
    // Bodies are passed through untouched, whatever they contain.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));

    scope.all<{ Params: { agentId: string; connector: string } }>(
      "/mcp/:agentId/:connector",
      async (request, reply) => {
        const { agentId, connector } = request.params;
        const { secret, conversation } = connectorCaller(request);
        const headers: Record<string, string> = {};
        for (const name of FORWARDED) {
          const value = request.headers[name];
          if (typeof value === "string") headers[name] = value;
        }
        const body = request.body instanceof Buffer && request.body.length > 0 ? request.body : undefined;

        // Google, Microsoft and Slack run no connector Catervas may pass requests to, so Catervas answers their tools itself.
        const own = manager.ownServiceOf(agentId, connector, secret);
        if (own) {
          if (request.method !== "POST") return reply.code(405).header("allow", "POST").send();
          let message: unknown;
          try {
            message = body ? JSON.parse(body.toString("utf8")) : undefined;
          } catch {
            message = undefined;
          }
          const served = ownService(own, manager, agentId, connector, secret);
          const signal = givenUp(reply);
          const { status, answer } = await respond(
            {
              name: connector,
              title: served.title,
              instructions: served.instructions,
              // Catervas's own tools for these services only read, and say so.
              tools: () =>
                manager.connectorGate.list(
                  agentId,
                  connector,
                  served.tools.map((tool) => ({ ...tool, annotations: { readOnlyHint: true } })),
                ) as unknown as McpTool[],
              call: async (_caller: null, name, args) => {
                const checked = await manager.connectorGate.call(agentId, connector, name, args, {
                  conversation,
                  signal,
                });
                if (!checked.allowed) throw new CatervasError(403, checked.message);
                return served.call(name, args);
              },
            },
            null,
            message,
          );
          return answer === undefined ? reply.code(status).send() : reply.code(status).send(answer);
        }

        // Every tool call is checked against the person's levels of access before it is passed on.
        const messages = request.method === "POST" ? rpcMessages(body) : null;
        const calls = (messages ?? []).map(toolCallOf).filter((call) => call !== null);
        if (calls.length > 0) {
          manager.checkAgentSecret(agentId, secret);
          if (messages!.length > 1) {
            return reply
              .code(400)
              .send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Catervas passes on one tool call at a time." } });
          }
          const call = calls[0]!;
          const checked = await manager.connectorGate.call(agentId, connector, call.name, call.args, {
            conversation,
            signal: givenUp(reply),
          });
          if (!checked.allowed) return reply.code(200).send(refusalAnswer(call.id, checked.message));
        }
        const lists = messages?.length === 1 && messages[0]!.method === "tools/list";

        const send = async (forceRenew: boolean) => {
          const target = await manager.passOnTarget(agentId, connector, secret, forceRenew);
          try {
            return await fetch(target.url, {
              method: request.method,
              headers: { ...headers, ...target.headers },
              body,
            });
          } catch {
            throw new CatervasError(502, `Catervas could not reach ${connector}.`);
          }
        };

        let response = await send(false);
        // The service says the sign-in has lapsed: renew it once and try again.
        if (response.status === 401) response = await send(true);

        reply.code(response.status);
        for (const name of RETURNED) {
          const value = response.headers.get(name);
          if (value !== null) reply.header(name, value);
        }
        // A list of tools is read whole, so that Catervas keeps it and leaves out the tools of a Denied category.
        if (lists && response.ok && response.body) {
          const text = await response.text();
          const change = (tools: ListedTool[]) => manager.connectorGate.list(agentId, connector, tools);
          if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) return reply.send(withToolsInStream(text, change));
          try {
            return reply.send(JSON.stringify(withTools(JSON.parse(text), change)));
          } catch {
            return reply.send(text);
          }
        }
        return reply.send(response.body ? Readable.fromWeb(response.body as never) : null);
      },
    );

    // Claude Code asks here, through assets/claude-connector-gate.mjs, before each call to a connector of the person's
    // own Claude account, which reaches it without passing through Catervas.
    scope.post<{ Params: { agentId: string } }>("/agent/:agentId/claude-connector-gate", async (request, reply) => {
      const { agentId } = request.params;
      manager.checkAgentSecret(agentId, request.headers.authorization?.replace(/^Bearer\s+/i, ""));
      const [message] = rpcMessages(request.body instanceof Buffer ? request.body : undefined) ?? [];
      const tool = (message as { tool?: unknown } | undefined)?.tool;
      if (typeof tool !== "string") return reply.code(400).send({ error: "Catervas expected the name of a tool." });
      return manager.claudeConnectors.check(agentId, tool);
    });

    // A connector that runs as a program on the computer is reached through assets/connector-gate.mjs, which asks
    // here before each tool call and tells Catervas the tools the connector lists.
    scope.post<{ Params: { agentId: string; connector: string } }>(
      "/agent/:agentId/connector-gate/:connector",
      async (request, reply) => {
        const { agentId, connector } = request.params;
        manager.checkAgentSecret(agentId, request.headers.authorization?.replace(/^Bearer\s+/i, ""));
        const [message] = rpcMessages(request.body instanceof Buffer ? request.body : undefined) ?? [];
        const asked = message as { call?: { name?: unknown; arguments?: unknown }; list?: { tools?: unknown } } | undefined;
        if (asked?.call && typeof asked.call.name === "string") {
          const checked = await manager.connectorGate.call(agentId, connector, asked.call.name, asked.call.arguments, {
            signal: givenUp(reply),
          });
          return checked.allowed ? { allow: true } : { allow: false, message: checked.message };
        }
        if (asked?.list && Array.isArray(asked.list.tools)) {
          return { tools: manager.connectorGate.list(agentId, connector, asked.list.tools as ListedTool[]) };
        }
        return reply.code(400).send({ error: "Catervas expected a tool call or a list of tools." });
      },
    );
  });
}

/** The tools Catervas answers itself for one service, with the agent's own sign-in there. */
function ownService(
  own: NonNullable<ReturnType<AgentManager["ownServiceOf"]>>,
  manager: AgentManager,
  agentId: string,
  connector: string,
  secret: string | undefined,
): { title: string; instructions: string; tools: readonly McpTool[]; call: (name: string, args: Record<string, unknown>) => Promise<unknown> } {
  switch (own.provider) {
    case "google": {
      if (own.service === "search-console") {
        const request = searchConsoleRequest({
          target: (forceRenew) => manager.upstream(agentId, connector, secret, forceRenew),
          signedOut: `Google no longer accepts the sign-in to ${connector}. Press Connect for it in the dashboard.`,
        });
        return { title: "Google Search Console", instructions: SEARCH_CONSOLE_INSTRUCTIONS, tools: SEARCH_CONSOLE_TOOLS, call: (name, args) => callSearchConsoleTool(request, name, args) };
      }
      const service = serviceRequest(manager, agentId, connector, secret, "Google");
      return { title: "Google Calendar", instructions: CALENDAR_INSTRUCTIONS, tools: CALENDAR_TOOLS, call: (name, args) => callCalendarTool(service, name, args) };
    }
    case "microsoft": {
      const service = serviceRequest(manager, agentId, connector, secret, "Microsoft");
      return { title: "Outlook Calendar", instructions: OUTLOOK_INSTRUCTIONS, tools: OUTLOOK_TOOLS, call: (name, args) => callOutlookTool(service, name, args) };
    }
    case "slack": {
      const service = slackRequest(manager, agentId, connector, secret);
      return { title: "Slack", instructions: SLACK_INSTRUCTIONS, tools: SLACK_TOOLS, call: (name, args) => callSlackTool(service, name, args) };
    }
  }
}

/**
 * A request to a Google or Microsoft service with the agent's own sign-in there, made only when a tool is called, so that
 * listing the tools works before the agent is signed in. A refusal is a CatervasError, which the agent is told
 * as the tool's answer, such as "press Connect for it in the dashboard".
 */
function serviceRequest(
  manager: AgentManager,
  agentId: string,
  connector: string,
  secret: string | undefined,
  maker: "Google" | "Microsoft",
): CalendarRequest {
  return signedInRequest(
    (forceRenew) => manager.upstream(agentId, connector, secret, forceRenew),
    maker,
    `${maker} no longer accepts this agent's sign-in to ${connector}. Press Connect for it in the dashboard.`,
    { limits: manager.callLimits, service: maker === "Google" ? "google" : "microsoft", who: `${agentId}|${connector}` },
  );
}

/** Slack's methods that read a conversation or a thread, which Slack allows an app outside its Marketplace once a minute. */
const SLACK_MESSAGE_READS = new Set(["conversations.history", "conversations.replies"]);
/** Slack's answers that mean the person's sign-in is gone: revoked, signed out, or the account deactivated. */
const SLACK_SIGNED_OUT = new Set(["invalid_auth", "not_authed", "token_revoked", "account_inactive"]);
/** Slack's answers that mean the conversation, thread or person named does not exist or cannot be seen. */
const SLACK_NOT_FOUND = new Set(["channel_not_found", "thread_not_found", "user_not_found", "message_not_found"]);

/**
 * A request to one of Slack's Web API methods with the agent's own Slack sign-in, made only when a tool is called.
 * Slack answers 200 even when it refuses, with "ok": false and a reason, so the reason is read rather than the
 * status. Only that reason is ever passed on to the agent, never the rest of Slack's answer.
 */
function slackRequest(manager: AgentManager, agentId: string, connector: string, secret: string | undefined): SlackRequest {
  return async (method, params = {}) => {
    // Reading a conversation or a thread has Slack's lowest limit, so it is counted on its own.
    const service = SLACK_MESSAGE_READS.has(method) ? "slack-messages" : "slack";
    const send = (forceRenew: boolean) => manager.callLimits.run(service, `${agentId}|${connector}`, () => call(forceRenew));
    const call = async (forceRenew: boolean) => {
      const target = await manager.upstream(agentId, connector, secret, forceRenew);
      try {
        return await fetch(`${target.url.replace(/\/$/, "")}/${method}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${target.accessToken}`,
            accept: "application/json",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(params),
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new CatervasError(502, "Catervas could not reach Slack.");
      }
    };
    const read = async (response: Response) => ({ response, data: (await response.json().catch(() => null)) as any });
    let { response, data } = await read(await send(false));
    // Slack says the short-lived key has run out: renew it once and try again.
    if (data?.ok === false && data.error === "token_expired") ({ response, data } = await read(await send(true)));
    // Catervas already spaces its reads as Slack asks, so a refusal here means someone else in the same Slack
    // workspace used the minute's turn: the agent is told how long to wait.
    if (response.status === 429 || data?.error === "ratelimited") {
      const wait = Number(response.headers.get("retry-after"));
      const seconds = Number.isFinite(wait) && wait > 0 ? `${wait} seconds` : "a minute";
      throw new CatervasError(
        429,
        `Slack asks this app to wait ${seconds} before asking again. Slack lets it read messages only about once a minute; search_messages may answer sooner.`,
      );
    }
    if (response.ok && data?.ok === true) return data;
    const reason = typeof data?.error === "string" ? data.error : null;
    const said = reason ? ` Slack said: ${reason}` : "";
    if ((reason !== null && SLACK_SIGNED_OUT.has(reason)) || reason === "token_expired" || response.status === 401) {
      throw new CatervasError(401, `Slack no longer accepts this agent's sign-in to ${connector}. Press Connect for it in the dashboard.${said}`);
    }
    if (reason && SLACK_NOT_FOUND.has(reason)) throw new CatervasError(404, `Slack found no such conversation, thread or person, or this account cannot see it.${said}`);
    if (reason === "missing_scope" || reason === "not_allowed_token_type" || reason === "no_permission") {
      throw new CatervasError(403, `Slack refused this request, because this sign-in was not given the permission it needs.${said}`);
    }
    if (reason === "not_in_channel") throw new CatervasError(403, `Slack refused this request, because this account is not in that conversation.${said}`);
    throw new CatervasError(502, `Slack could not answer${response.ok ? "" : ` (${response.status})`}.${said}`);
  };
}
