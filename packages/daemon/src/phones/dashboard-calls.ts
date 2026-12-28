import { createHash } from "node:crypto";
import type { MessageHit, StoredEvent } from "@catervas/core";
import type { AgentView, GroupView } from "../manager.js";
import type { PhonesOptions } from "./phones.js";
import type { SessionHost } from "./phone-session.js";
import { browserEvents, phoneAgent, phoneGroup } from "./phone-views.js";

type Access = NonNullable<PhonesOptions["browserAccess"]>;
type Call = SessionHost["answer"];
const refused = { status: 403, body: { error: "This action needs the main computer." } };
const conflict = { status: 409, body: { error: "Check the thread on the main computer. Catervas cannot repeat this action." } };
type Thread = { agentId: string; sessionId: string; title: string | null; lastActiveAt: number };
/** What a thread shows in a browser. A thought, a report of the agent's program and what a subagent does stay here. */
const conversation = new Set([
  "message.delta",
  "turn.start",
  "turn.end",
  "permission.request",
  "permission.resolved",
  "permission.answered",
  "question.asked",
  "question.answered",
  "tool.call",
  "tool.update",
  "plan.update",
  "error",
  "item.changed",
  "item.shown",
  "file.given",
]);
export function visibleEvent(stored: StoredEvent) {
  const e = stored.event;
  return conversation.has(e.type) && !("parent" in e && e.parent) && !(e.type === "message.delta" && !["user", "assistant"].includes(e.role));
}

// Resolve membership here on the main computer, even when the other end sends a path by hand.
export function dashboardCalls(scope: Access, device: string, local: Call) {
  const { store } = scope;
  const reaches = (kind: string, id: string) => (kind === "groups" ? scope.group(id) : kind === "agents" ? scope.agent(id) : kind === "jobs" && scope.job(id));
  const answer: Call = async (method, path, body) => {
    if (method === "GET" && path.startsWith("/api/dashboard/receipts/")) {
      const receipt = store.browserReceipt(device, path.split("/").at(-1)!);
      // Enqueue and take are synchronous. Work still in the queue here never reached the agent.
      if (receipt?.queued) {
        store.finishBrowserAction(device, path.split("/").at(-1)!, 409, null);
        return { status: 200, body: { found: true, status: 409, thread: null } };
      }
      return { status: 200, body: receipt ? { found: true, status: receipt.status, thread: receipt.thread } : { found: false } };
    }
    if (method === "GET" && path === "/api/dashboard") {
      const [spaces, all] = await Promise.all([local("GET", "/api/groups", undefined), local("GET", "/api/agents", undefined)]);
      if (spaces.status !== 200 || all.status !== 200) return refused;
      const groups = (spaces.body as GroupView[]).filter((g) => scope.group(g.id)).map((g) => ({ ...phoneGroup(g), members: [] }));
      const agents = (all.body as AgentView[]).filter((a) => !a.jobsOnly && scope.agent(a.id)).map(phoneAgent);
      const threads: Thread[] = [];
      for (const group of groups) {
        const result = await local("GET", "/api/groups/" + group.id + "/threads", undefined);
        if (result.status !== 200) return refused;
        for (const { agentId, sessionId, title, lastActiveAt } of (result.body as { threads: Thread[] }).threads) {
          if (agents.some((a) => a.id === agentId && a.groupId === group.id)) threads.push({ agentId, sessionId, title, lastActiveAt });
        }
      }
      if (groups.some((g) => !scope.group(g.id)) || agents.some((a) => !scope.agent(a.id))) return refused;
      return { status: 200, body: { groups, agents, threads } };
    }
    const [, , kind, id] = path.split("/");
    if (id && !reaches(kind!, id)) return refused;
    const result = await local(method, path, body);
    if (result.status >= 300) {
      const said = (result.body as { error?: unknown } | null)?.error;
      const error =
        // About the person's own file, choice or message, such as that a file is too large. These name nothing of this computer.
        typeof said === "string" && ((result.status < 500 && /\/(uploads\/[^/]+|choice)$/.test(path)) || (result.status === 400 && /\/(prompt|steer)$/.test(path)))
          ? said
          : result.status === 404
          ? "This thread or action no longer exists. Open the thread again."
          : result.status === 409
            ? "The agent changed state. Check the latest reply before you try again."
            : result.status >= 500
              ? "Catervas could not finish the request. Check the thread on your main computer."
              : "The main computer refused this action. Check the agent and its sign-in there.";
      return { status: result.status, body: { error } };
    }
    if (path === "/api/groups")
      return { ...result, body: (result.body as GroupView[]).filter((g) => scope.group(g.id)).map((g) => ({ ...g, members: [] })) };
    if (path === "/api/agents") return { ...result, body: (result.body as AgentView[]).filter((a) => scope.agent(a.id)) };
    if (path.endsWith("/threads")) {
      // `phoneAnswer` makes each thread as short as a phone's.
      return { ...result, body: { threads: (result.body as { threads: Thread[] }).threads.filter((t) => scope.agent(t.agentId)) } };
    }
    if (path.includes("/messages/search")) {
      return { ...result, body: { found: (result.body as { found: MessageHit[] }).found.filter((hit) => scope.agent(hit.agentId)) } };
    }
    if (method === "GET" && path.includes("/history")) {
      const { events, more } = result.body as { events: StoredEvent[]; more: boolean };
      return { ...result, body: { events: events.filter(visibleEvent).map(browserEvents()), more, before: events[0]?.seq } };
    }
    if (method === "POST" && path.endsWith("/sessions")) return { ...result, body: { id: (result.body as { id: string }).id } };
    return result;
  };
  const answerOnce: SessionHost["answerOnce"] = async (id, once, method, path, body) => {
    if (device !== id) return refused;
    const [, , kind, at] = path.split("/");
    if (!at || !reaches(kind!, at)) return refused;
    const work = JSON.stringify([method, path, body]);
    const fingerprint = createHash("sha256").update(work).digest("hex");
    if (!store.claimBrowserAction(device, once, fingerprint, work)) {
      const receipt = store.browserReceipt(device, once);
      if (!receipt?.status || receipt.fingerprint !== fingerprint || receipt.status >= 300 || /\/(start|stop)$/.test(path)) return conflict;
      return { status: receipt.status, body: receipt.thread ? { id: receipt.thread } : { ok: true } };
    }
    if (store.takeBrowserAction(device, once) !== work) return conflict;
    const result = await answer(method, path, body);
    const thread = result.status < 300 && path.endsWith("/sessions") ? (result.body as { id: string }).id : null;
    store.finishBrowserAction(device, once, result.status, thread);
    return result;
  };
  return { answer, answerOnce };
}
