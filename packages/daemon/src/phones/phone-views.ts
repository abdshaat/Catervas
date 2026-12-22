import type { StoredEvent } from "@catervas/core";
import type { PhoneAgent, PhoneGroup } from "@catervas/remote";
import type { AgentView, GroupView } from "../manager.js";

/**
 * What a phone is shown of an agent, a workspace and an event: the parts its screens use and no more. The dashboard's
 * own views also hold folders of this computer, connectors, settings and every page's name, and tool output can be
 * megabytes, which a phone on a mobile network would pay for.
 */
export function phoneAgent(agent: AgentView): PhoneAgent {
  return {
    id: agent.id,
    name: agent.name,
    program: agent.harness.id,
    groupId: agent.group?.id ?? null,
    state: agent.state,
    activity: agent.activity,
    waitingForResult: agent.waitingForResult,
    error: agent.error,
    jobsOnly: agent.jobsOnly,
    retired: agent.retired?.why ?? null,
    canSteer: agent.canSteer === true,
    pendingPermissions: agent.pendingPermissions.map(({ id, sessionId, tool, toolKind, options, askedAt }) => ({
      id,
      sessionId,
      tool,
      ...(toolKind !== undefined && { toolKind }),
      options,
      ...(askedAt !== undefined && { askedAt }),
    })),
    chatQuestions: agent.chatQuestions ?? [],
  };
}

export function phoneGroup(group: GroupView): PhoneGroup {
  return { id: group.id, name: group.name, colour: group.colour, members: group.members };
}

/** The longest input or output of a tool that a phone is sent, in letters. */
export const TOOL_TEXT_LIMIT = 4_000;
/** A plan that waits for the person's yes is sent whole, because nobody can say yes to a part of it. */
const PLAN_LIMIT = 200_000;

function shortened(value: unknown, limit = TOOL_TEXT_LIMIT): unknown {
  if (value === undefined) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined || text.length <= limit) return value;
  return `${text.slice(0, limit)}\n… The rest is on your computer.`;
}

export function phoneEvent(stored: StoredEvent): StoredEvent {
  const { event } = stored;
  if (event.type === "tool.call" || event.type === "permission.request") {
    const kind = event.type === "tool.call" ? event.kind : event.toolKind;
    return event.input === undefined ? stored : { ...stored, event: { ...event, input: shortened(event.input, kind === "switch_mode" ? PLAN_LIMIT : TOOL_TEXT_LIMIT) } };
  }
  if (event.type === "tool.update") {
    if (event.input === undefined && event.output === undefined) return stored;
    return {
      ...stored,
      event: { ...event, ...(event.input !== undefined && { input: shortened(event.input) }), ...(event.output !== undefined && { output: shortened(event.output) }) },
    };
  }
  return stored;
}

/** The answer of a route, as a phone is given it. */
export function phoneAnswer(route: string, body: unknown): unknown {
  switch (route) {
    case "GET /api/groups":
      return (body as GroupView[]).map(phoneGroup);
    case "GET /api/agents":
      return (body as AgentView[]).map(phoneAgent);
    case "GET /api/agents/:id":
    case "POST /api/agents/:id/start":
    case "POST /api/agents/:id/stop":
      return phoneAgent(body as AgentView);
    case "GET /api/agents/:id/sessions/:session/history": {
      const history = body as { events: StoredEvent[]; more: boolean };
      return { events: history.events.map(phoneEvent), more: history.more };
    }
    default:
      return body;
  }
}

/** One message of the dashboard's live stream as a phone is given it, or null for a kind no phone screen uses. */
export function phoneLive(message: Record<string, unknown> & { type?: unknown }): ({ type: string } & Record<string, unknown>) | null {
  switch (message.type) {
    case "event":
      return { ...phoneEvent(message as unknown as StoredEvent), type: "event", agentId: message.agentId };
    case "agent":
      return { type: "agent", agent: phoneAgent(message.agent as AgentView) };
    case "groups":
      return { type: "groups", groups: (message.groups as GroupView[]).map(phoneGroup) };
    case "removed":
      return { type: "removed", agentId: message.agentId };
    case "threads":
      return { type: "threads", groupId: message.groupId, agentId: message.agentId, sessionId: message.sessionId };
    case "subscribed":
      return { type: "subscribed", agentId: message.agentId, from: message.from };
    default:
      return null;
  }
}
