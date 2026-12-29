import { partNames, whiteboardSvg, connectorTool, withoutWorkspaceNote, writesNotion, type StoredEvent } from "@catervas/core";
import type { PhoneAgent, PhoneArtifact, PhoneGroup, PhoneJob, PhonePage, PhoneProgram, PhoneSheet, PhoneTakenBack, PhoneWhiteboard } from "@catervas/remote";
import type { WorkspaceItem, WorkspaceItemSummary } from "../items.js";
import type { JobDetail, JobSummary } from "../job-book.js";
import type { AgentView, GroupView, HarnessView, SessionView, WorkspaceThread } from "../manager.js";
import type { SheetItem, WhiteboardItem } from "../sheet-store.js";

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
    ...(agent.restartWaiting && { restartWaiting: agent.restartWaiting }),
    pendingPermissions: agent.pendingPermissions.map(({ id, sessionId, tool, toolKind, input, inputCut, warnings, options, askedAt, askedBy }) => ({
      id,
      sessionId,
      tool,
      ...(toolKind !== undefined && { toolKind }),
      ...(input !== undefined && { input }),
      ...(inputCut && { inputCut }),
      ...(warnings && { warnings }),
      options,
      ...(askedBy !== undefined && { askedBy }),
      ...(askedAt !== undefined && { askedAt }),
    })),
    chatQuestions: agent.chatQuestions ?? [],
    waitingMessages: (agent.waitingMessages ?? []).map(({ id, sessionId, text, files, problem, sending }) => ({ id, sessionId, text, files: files.map(shortFile), problem, ...(sending && { sending }) })),
  };
}

const shortFile = ({ name, bytes }: { name: string; bytes: number }) => ({ name, bytes });

export function phoneGroup(group: GroupView): PhoneGroup {
  return { id: group.id, name: group.name, colour: group.colour, members: group.members };
}

const phoneProgram = ({ id, name, installed, supported, update }: HarnessView): PhoneProgram => ({ id, name, ready: installed && supported && update === undefined });

const phoneArtifact = ({ id, kind, name, emoji, parentId, updatedAt }: WorkspaceItemSummary): PhoneArtifact => ({ id, kind, name, emoji: emoji ?? null, parentId: parentId ?? null, updatedAt });

const phonePage = ({ id, name, emoji, content, updatedAt }: WorkspaceItem): PhonePage => ({ id, name, emoji: emoji ?? null, content: content.markdown, updatedAt });

function phoneWhiteboard({ id, name, content }: WhiteboardItem): PhoneWhiteboard {
  const names = partNames(content.nodes);
  return {
    id,
    name,
    picture: content.nodes.length || content.strokes.length ? whiteboardSvg(content) : "",
    parts: content.nodes.map((n) => ({ id: n.id, label: names.get(n.id)! })),
    arrows: content.edges.map(({ id, from, to, label }) => ({ id, from, to, label })),
  };
}

/** The most rows of a sheet that a phone is sent. */
const SHEET_ROWS = 200;
const phoneSheet = ({ id, name, content }: SheetItem): PhoneSheet => ({
  id,
  name,
  columns: content.columns.map((column) => ({ id: column.id, name: column.name, type: column.type })),
  rows: content.rows.slice(0, SHEET_ROWS),
  total: content.rows.length,
});

/** What a list of threads needs. The choices, the options and the job of a thread stay on the computer. */
const phoneSession = ({ id, title, live, resumable, createdAt, lastActiveAt, status, waitingForResult }: SessionView) => ({ id, title, live, resumable, createdAt, lastActiveAt, status, waitingForResult });

/**
 * A thread in the list of a workspace. The list shows when each request ended, and the first line of what came of the
 * newest one that says something. All else of the requests stays on the computer: it is nine tenths of the list, which
 * a phone reads again and again.
 */
function phoneThread({ agentId, sessionId, agentName, title, lastActiveAt, state, settledByPersonAt, requests }: WorkspaceThread) {
  const told = [...(requests ?? [])].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)).find((request) => request.state === "closed" || request.result?.trim());
  const short = requests?.map((request) => ({ state: request.state, result: request === told && request.result ? request.result.trim().split("\n", 1)[0]!.trimEnd() : null, endedAt: request.endedAt }));
  return { agentId, sessionId, agentName, title, lastActiveAt, state, settledByPersonAt, requests: short };
}

const phoneJob = ({ id, name, on, ready, agent, scheduleWords, nextWake, lastRun }: JobSummary): PhoneJob => ({ id, name, on, ready, agentId: agent?.id ?? null, scheduleWords, nextWake, lastRun: { result: lastRun.result, words: lastRun.words, at: lastRun.at } });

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
  // Something of the agent's program that no screen shows. Its number still goes, so that the phone misses no event.
  if (event.type === "raw") return { ...stored, event: { ...event, payload: null } };
  if (event.type === "message.delta" && event.role === "user") {
    return { ...stored, event: { ...event, text: withoutWorkspaceNote(event.text).body } };
  }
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

/** Whether a screen of a phone uses what went into a step or came out of it. An unknown kind can be a plan. */
const usesText = (name: string, kind: string): boolean => kind === "switch_mode" || (kind === "other" && connectorTool(name) === null) || writesNotion(name);

/**
 * The events of a phone's threads, one after the other. Of a step, the phone shows its name and how it ended, and never
 * its input or output, which were nine tenths of a thread that a phone opens on a slow line. A plan that waits for a
 * yes and a Notion page that a step made come from them, so there they go, and also for a step whose call came before
 * this phone.
 */
export function phoneEvents(): (stored: StoredEvent) => StoredEvent {
  /** By thread, the calls of the turn whose texts stay on the computer. */
  const known = new Map<string | null, Set<string>>();
  return (stored) => {
    const { event, sessionId } = stored;
    if (event.type === "turn.end") known.delete(sessionId);
    if (event.type !== "tool.call" && event.type !== "tool.update") return phoneEvent(stored);
    const calls = known.get(sessionId) ?? new Set();
    if (event.type === "tool.call") {
      if (usesText(event.name, event.kind)) calls.delete(event.id);
      else known.set(sessionId, calls.add(event.id));
    }
    if (event.type === "tool.update" && event.name !== undefined && writesNotion(event.name)) calls.delete(event.id);
    if (!calls.has(event.id)) return phoneEvent(stored);
    const { input: _input, output: _output, ...shown } = event as typeof event & { output?: unknown };
    return { ...stored, event: shown as StoredEvent["event"] };
  };
}

/**
 * The same for a browser of the account, which is given less: never what went into a step or came out of it, also when
 * the step began before the browser came. Only a plan that waits for a yes keeps its text, because its card shows it.
 */
export function browserEvents(): (stored: StoredEvent) => StoredEvent {
  const short = phoneEvents();
  const plans = new Set<string>();
  return (stored) => {
    const { event } = short(stored);
    if (event.type !== "tool.call" && event.type !== "tool.update") return { ...stored, event };
    if (event.type === "tool.call" && event.kind === "switch_mode") plans.add(event.id);
    if (plans.has(event.id)) return { ...stored, event };
    const { input: _input, output: _output, ...shown } = event as typeof event & { output?: unknown };
    return { ...stored, event: shown as StoredEvent["event"] };
  };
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
    case "GET /api/agents/:id/sessions":
      return (body as SessionView[]).map(phoneSession);
    case "GET /api/groups/:id/threads":
      return { threads: (body as { threads: WorkspaceThread[] }).threads.map(phoneThread) };
    case "POST /api/agents/:id/sessions/:session/waiting/:message/take-back": {
      const { text, files } = body as PhoneTakenBack;
      return { text, files: files.map(shortFile) } satisfies PhoneTakenBack;
    }
    case "POST /api/agents/:id/sessions":
      return { id: (body as SessionView).id };
    case "GET /api/agents/:id/sessions/:session/history": {
      const history = body as { events: StoredEvent[]; more: boolean };
      return { events: history.events.map(phoneEvents()), more: history.more };
    }
    case "POST /api/new-workspace":
      return phoneGroup(body as GroupView);
    case "GET /api/harnesses":
      return (body as HarnessView[]).map(phoneProgram);
    case "GET /api/groups/:id/artifacts":
      return (body as WorkspaceItemSummary[]).map(phoneArtifact);
    case "GET /api/groups/:id/artifacts/:artifact": {
      const read = body as { page: WorkspaceItem } | { sheet: SheetItem } | { whiteboard: WhiteboardItem };
      if ("whiteboard" in read) return { whiteboard: phoneWhiteboard(read.whiteboard) };
      return "page" in read ? { page: phonePage(read.page) } : { sheet: phoneSheet(read.sheet) };
    }
    case "GET /api/groups/:id/jobs":
      return (body as JobSummary[]).map(phoneJob);
    // The whole job, with its steps, stays on the computer. The phone reads the list again.
    case "PUT /api/jobs/:id/switch":
      return { id: (body as JobDetail).id };
    case "POST /api/jobs/:id/run":
      return { ok: true };
    default:
      return body;
  }
}

/** One message of the dashboard's live stream as a phone is given it, or null for a kind no phone screen uses. */
export function phoneLive(message: Record<string, unknown> & { type?: unknown }, eventOf = phoneEvent): ({ type: string } & Record<string, unknown>) | null {
  switch (message.type) {
    case "event":
      return { ...eventOf(message as unknown as StoredEvent), type: "event", agentId: message.agentId };
    case "agent":
      return { type: "agent", agent: phoneAgent(message.agent as AgentView) };
    case "groups":
      return { type: "groups", groups: (message.groups as GroupView[]).map(phoneGroup) };
    case "removed":
      return { type: "removed", agentId: message.agentId };
    case "threads":
      return {
        type: "threads",
        groupId: message.groupId,
        agentId: message.agentId,
        sessionId: message.sessionId,
        // The changed thread itself, or null when it is gone, so that the phone does not read the whole list for it.
        ...(message.thread !== undefined && { thread: message.thread && phoneThread(message.thread as WorkspaceThread) }),
      };
    // Only that something changed. The screen that shows it asks again.
    case "modelCenter":
    case "claudeConnectors":
      return typeof message.agentId === "string" ? { type: "plan", agentId: message.agentId } : null;
    case "itemChanged":
      return { type: "artifacts", groupId: message.groupId };
    case "jobs":
      return { type: "jobs" };
    case "subscribed":
      return { type: "subscribed", agentId: message.agentId, from: message.from };
    default:
      return null;
  }
}
