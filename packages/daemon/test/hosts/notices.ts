import { describe, expect, it } from "vitest";
import type { AgentSpec, GroupSpec } from "@catervas/core";
import type { AgentRecord, Store } from "../../src/store.js";
import { Notices, type NoticeHost, type TurnNews } from "../../src/notices.js";
import type { TestHost } from "./host.js";
import { places } from "./places.js";
import { agent, group } from "./store.js";

// The tests every host must pass import nothing of the Node host's own helpers, so that another host can run them.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const LIMITS = { tickMs: 60_000 };

/**
 * A workspace with its agent, Bo, over a host's database, with a stand-in for
 * the rest of Catervas. The receiving side is the agent's part of Catervas: it
 * keeps the numbers of the notices its agent took, and gives back "repeat" for
 * a hand-over made only of numbers it took before.
 */
interface Place {
  store: Store;
  group: GroupSpec;
  bo: AgentSpec;
  /** What each agent was sent, in order, with the conversation. */
  sent: { agentId: string; sessionId: string; text: string }[];
  /** How many times a hand-over was made only of messages the agent had taken before. */
  repeats: number;
  busy: Map<string, Set<string>>;
  /**
   * How the next hand-over goes down with Catervas: "before" never reaches the
   * agent; "after" reaches it, and Catervas goes down before writing that down.
   */
  goesDown: "before" | "after" | null;
  host: NoticeHost;
  hubs: Notices[];
  hub(now?: () => number): Notices;
  /** Throw away every notice engine and the store, and open the same database again, as a restart would. */
  restart(): void;
}

function place(store: Store, reopen: () => Store): Place {
  const g = group("grp_notices");
  store.saveGroup(g);
  const bo = agent("ag_bo", "Bo", g.id);
  store.insertAgent(bo, "running");
  let sessions = 0;
  const t: Place = {
    store,
    group: g,
    bo,
    sent: [],
    repeats: 0,
    busy: new Map(),
    goesDown: null,
    hubs: [],
    host: {
      groups: () => [t.group],
      agent: (agentId): AgentRecord | null => t.store.getAgent(agentId),
      members: () => [bo],
      agents: () => [bo],
      start: async () => undefined,
      settled: async () => undefined,
      unsettled: () => false,
      busy: (agentId) => [...(t.busy.get(agentId) ?? [])],
      usable: (agentId, sessionId) => t.store.getSession(agentId, sessionId) !== null,
      newSession: async (agentId) => {
        const id = `ses_${++sessions}_${Date.now()}`;
        t.store.insertSession({ id, agentId, harnessSessionId: id, title: null, epoch: 0, createdAt: Date.now() } as never, "local");
        return { id };
      },
      titleSession: () => undefined,
      prompt: (agentId, sessionId, text, messageIds) => {
        if (t.goesDown === "before") return new Promise<"accepted">(() => undefined);
        if (messageIds.length > 0 && t.store.acceptedTeamMessages(agentId, messageIds).size === messageIds.length) {
          t.repeats++;
          return Promise.resolve("repeat");
        }
        t.store.acceptTeamMessages(agentId, messageIds, sessionId, Date.now());
        t.sent.push({ agentId, sessionId, text });
        if (t.goesDown === "after") return new Promise<"accepted">(() => undefined);
        return Promise.resolve("accepted");
      },
      accepted: (agentId, messageIds) => t.store.acceptedTeamMessages(agentId, messageIds),
    },
    hub(now) {
      const made = new Notices(t.store, t.host, { limits: LIMITS, ...(now && { now }) });
      t.hubs.push(made);
      return made;
    },
    restart() {
      for (const each of t.hubs.splice(0)) each.close();
      t.store = reopen();
    },
  };
  return t;
}

const news = (sessionId: string): TurnNews => ({ kind: "ended", sessionId, reason: "done" });

/**
 * Hand Bo the workspace's goal, as the person does with the goal's Start: the one notice left since threads
 * (19 December 2026), when the board's notices of cards and their comments left.
 */
const goal = (t: Place, hub: Notices, words: string) => {
  t.group = { ...t.group, goal: { text: words, setAt: Date.now() } };
  t.store.saveGroup(t.group);
  hub.startGoal(t.group.id);
};

/**
 * A notice of one piece of work, written as the engine writes one, with the key that keeps the piece's notices in one
 * conversation, and looked at at once. Since threads only the goal sends notices, each goal with a key of its own, but
 * the engine keeps a piece's later notices in its conversation, and hands one over in a tool's answer there.
 */
const threaded = (t: Place, hub: Notices, thread: string, words: string) => {
  t.store.insertTeamMessage(
    { groupId: t.group.id, kind: "notice", fromId: null, fromName: "Catervas", toId: t.bo.id, toName: t.bo.name, taskId: null, body: words, prompt: `From Catervas:\n\n${words}`, urgent: false, fromSession: null, thread, createdAt: Date.now() },
    t.group.ownerId,
  );
  hub.tick();
};

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(10);
  }
}

/**
 * What the notice engine must do over any host's database. Each test lets an
 * engine get part of the way, then throws it away as a cleared memory would,
 * as when Catervas restarts or a cloud object is woken afresh.
 */
export function describeNoticeEngine(host: TestHost): void {
  describe(`${host.name}: the notice engine`, () => {
    const opened = places(host);
    const make = () => {
      const { store, reopen } = opened.open();
      return place(store, reopen);
    };

    it("hands a notice to its agent, once", async () => {
      const t = make();
      t.hub().boot();
      goal(t, t.hubs[0]!, "Ship the shop.");
      await until(() => t.sent.length === 1);
      expect(t.sent[0]).toMatchObject({ agentId: t.bo.id });
      expect(t.sent[0]!.text).toContain("From Catervas:");
      expect(t.sent[0]!.text).toContain("Ship the shop.");
      t.hubs[0]!.tick();
      await sleep(50);
      expect(t.sent).toHaveLength(1);
    });

    it("hands over again, after a restart, a notice it was in the middle of handing over", async () => {
      const t = make();
      t.hub().boot();
      t.goesDown = "before";
      goal(t, t.hubs[0]!, "The plan is on the page.");
      await until(() => t.store.waitingTeamMessages(t.bo.id).some((each) => t.store.teamHandover(each.id) !== null));
      const [message] = t.store.waitingTeamMessages(t.bo.id);

      t.restart();
      t.goesDown = null;
      t.hub().boot();
      await until(() => t.sent.length === 1);
      expect(t.sent[0]!.text).toContain("The plan is on the page.");
      await until(() => t.store.teamMessage(message!.id)?.state === "delivered");
      expect(t.store.teamHandover(message!.id)).toBeNull();
    });

    it("does not give the agent a notice twice when Catervas went down after the agent took it", async () => {
      const t = make();
      t.hub().boot();
      // Bo takes the notice, and Catervas goes down before it writes down that he did.
      t.goesDown = "after";
      goal(t, t.hubs[0]!, "Only once, please.");
      await until(() => t.sent.length === 1);
      const [message] = t.store.waitingTeamMessages(t.bo.id);
      expect(message).toBeDefined();
      expect(t.store.teamMessage(message!.id)?.state).not.toBe("delivered");

      // Catervas comes back over the same database, as a restarted daemon or a woken object does.
      t.restart();
      t.goesDown = null;
      t.hub().boot();
      await until(() => t.store.teamMessage(message!.id)?.state === "delivered");
      t.hubs[0]!.tick();
      await sleep(100);
      expect(t.sent).toHaveLength(1);
      // The new engine asked the receiving side first, so it did not even try to hand it over again.
      expect(t.repeats).toBe(0);
      // And if the hand-over is made again all the same, the receiving side ignores it.
      expect(await t.host.prompt(t.bo.id, t.sent[0]!.sessionId, "again", [message!.id])).toBe("repeat");
      expect(t.sent).toHaveLength(1);
    });

    it("does not hand over twice a notice another running engine is handing over", async () => {
      const t = make();
      t.hub().boot();
      t.goesDown = "before";
      goal(t, t.hubs[0]!, "Only once.");
      await until(() => t.store.waitingTeamMessages(t.bo.id).some((each) => t.store.teamHandover(each.id) !== null));
      t.goesDown = null;
      t.hubs[0]!.tick();
      await sleep(100);
      expect(t.sent).toEqual([]);
    });

    it("hands over what waited for a conversation once the reply in it ends", async () => {
      const t = make();
      const made = t.hub();
      made.boot();
      threaded(t, made, "work:first", "First.");
      await until(() => t.sent.length === 1);
      const sessionId = t.sent[0]!.sessionId;
      // Bo is replying in that conversation when a second notice of the same piece of work comes.
      t.busy.set(t.bo.id, new Set([sessionId]));
      threaded(t, made, "work:first", "More on it.");
      await sleep(50);
      expect(t.sent).toHaveLength(1);
      t.busy.delete(t.bo.id);
      made.onEvent(t.bo.id, news(sessionId));
      await until(() => t.sent.length === 2);
      expect(t.sent[1]).toMatchObject({ sessionId });
    });

    it("hands what arrived only to the conversation the tool call came from, when the agent replies in several", async () => {
      const t = make();
      const made = t.hub();
      made.boot();
      // Bo works on two pieces of work, each in a conversation of its own.
      threaded(t, made, "work:asks", "First piece.");
      await until(() => t.sent.length === 1);
      threaded(t, made, "work:other", "Second piece.");
      await until(() => t.sent.length === 2);
      const asking = t.sent[0]!.sessionId;
      const other = t.sent[1]!.sessionId;
      expect(other).not.toBe(asking);
      // The answer to a question Bo asked in the first conversation belongs there; then both conversations are busy.
      t.store.setTeamConversation(t.bo.id, "work:question", asking);
      t.busy.set(t.bo.id, new Set([asking, other]));
      threaded(t, made, "work:question", "The person answered: Yes.");
      await sleep(50);
      expect(t.sent).toHaveLength(2);
      // A tool call from the other conversation must not carry the answer, which belongs to the asking one.
      expect(made.arrived({ agentId: t.bo.id, groupId: t.group.id, conversation: other })).toBe("");
      // Nor a call that does not say where it came from, while two conversations are busy.
      expect(made.arrived({ agentId: t.bo.id, groupId: t.group.id })).toBe("");
      expect(made.arrived({ agentId: t.bo.id, groupId: t.group.id, conversation: asking })).toContain("The person answered: Yes.");
    });

    it("reads a store saved while agents wrote to each other: their waiting messages are not handed over, a team's pause is let go, and notices still go", async () => {
      const t = make();
      // Saved before workspaces held one agent: a message from a teammate waiting for Bo, and a team the person paused.
      const old = t.store.insertTeamMessage(
        { groupId: t.group.id, kind: "message", fromId: "ag_gone", fromName: "Ada", toId: t.bo.id, toName: "Bo", taskId: null, body: "hello", prompt: "Message from your teammate Ada:\nhello", urgent: false, fromSession: null, thread: null, createdAt: Date.now() },
        t.group.ownerId,
      );
      t.store.saveTeamState({ ...t.store.teamState(t.group.id), paused: true, pausedReason: null });
      const made = t.hub();
      made.boot();
      expect(t.store.teamMessage(old.id)?.state).toBe("failed");
      expect(made.held(t.group.id)).toBe(false);
      expect(t.store.wakeups("notices").some((row) => row.key === "tick")).toBe(false);
      goal(t, made, "Still told.");
      await until(() => t.sent.length === 1);
      expect(t.sent[0]!.text).toContain("Still told.");
    });

    it("holds a workspace's notices back, as the cloud does at its spending limit, and lets them go for the same reason only", async () => {
      const t = make();
      const made = t.hub();
      made.boot();
      made.hold(t.group.id, "limit");
      goal(t, made, "Wait for it.");
      await sleep(100);
      expect(t.sent).toEqual([]);
      made.release(t.group.id, "another reason");
      await sleep(100);
      expect(t.sent).toEqual([]);
      made.release(t.group.id, "limit");
      await until(() => t.sent.length === 1);
      // A store opened again keeps a hold that was not the teams' own.
      made.hold(t.group.id, "limit");
      t.restart();
      t.hub().boot();
      expect(t.hubs[0]!.held(t.group.id)).toBe(true);
    });

    it("sets its clock only while something waits, so that an idle workspace is never woken", async () => {
      const t = make();
      const tick = () => t.store.wakeups("notices").find((row) => row.key === "tick")?.at ?? null;
      const now = { at: Date.now() };
      const made = t.hub(() => now.at);
      made.boot();
      // Nothing is waiting.
      expect(tick()).toBeNull();
      // A notice that cannot be handed over yet keeps the clock looking until it is.
      t.goesDown = "before";
      goal(t, made, "When you can.");
      expect(tick()).toBe(now.at + LIMITS.tickMs);
      made.tick();
      expect(tick()).toBe(now.at + LIMITS.tickMs);
    });
  });
}
