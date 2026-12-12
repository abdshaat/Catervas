import type { AgentSpec, GroupSpec } from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import type { AgentRecord } from "../../daemon/src/store.js";
import type { NoticeHost } from "../../daemon/src/notices.js";
import type { AgentObject } from "./agent-object.js";
import { newTurnId, trace } from "./trace.js";

/**
 * What the workspace's object asks of its agents, for Catervas's notices (the cards an agent is given, and the
 * goal): everything the notices' `NoticeHost` asks, except the workspace itself, which the object knows. Each
 * agent has an object of its own, which runs its container. Where no agent's object can be reached, notices wait,
 * kept, until one can.
 */
export type AgentsDoor = Omit<NoticeHost, "groups">;

/** A workspace with no agents the notices can reach yet. */
export const noAgentsYet: AgentsDoor = {
  agent: () => null,
  members: () => [],
  start: async () => undefined,
  settled: async () => undefined,
  unsettled: () => false,
  busy: () => [],
  usable: () => false,
  newSession: async () => {
    throw new Error("This workspace has no agent that Catervas can reach yet.");
  },
  titleSession: () => undefined,
  prompt: () => new Promise(() => undefined),
  accepted: () => new Map(),
};

/** How an agent stands, as its object last told the workspace's object. */
export interface AgentMirror {
  id: string;
  name: string;
  state: string;
  asleep: boolean;
  /** The conversations in the middle of a reply. */
  busy: string[];
  /** Whether it waits for a person to answer an approval request. */
  asking: boolean;
  /** The conversations with an approval request still waiting for a person, which stays open while it sleeps. */
  askingIn?: string[];
  harness: { id: string; version?: string };
  /** Whether its container, as it runs now, was given the tool a job's step is reported with. */
  jobsTools?: boolean;
  /** Whether it acts by itself ("auto-all") or asks first, which decides whether Catervas asks before a delete. */
  approvals?: string;
  /** The questions Catervas put to a person for it that are still waiting, such as a job's Ask a person step. */
  questions?: string[];
  /** Its conversations, newest last, that a notice from Catervas can go into. */
  sessions?: string[];
  /** Whether it only runs jobs: asleep between runs, with no chat of its own but a run's conversation. */
  jobsOnly?: boolean;
  /**
   * The categories of its connectors that it would ask a person about now: at Ask, for an agent not set to Allow
   * everything. A job's screen reads them to say that a run waits for the person there.
   */
  atAsk?: { connector: string; title: string; category: string }[];
}

/** How the workspace's object reaches its agents' own objects, to hand them notices. */
export interface AgentReach {
  agents: DurableObjectNamespace<AgentObject>;
  /** The notices each agent's object said it accepted, with the conversation each went into. */
  accepted: (agentId: string) => [number, string][];
  keepAccepted: (agentId: string, accepted: [number, string][]) => void;
  /** Keep the object running until a call made without waiting for it has ended. */
  waitUntil: (work: Promise<unknown>) => void;
}

/**
 * An agent's settings as the workspace's object knows them: only what its mirror says, and the rest left empty.
 * Whether it only runs jobs is kept, because the one agent the person talks to is told apart by it: that agent is
 * the one the goal goes to, and the one beside which no other may be added.
 */
export function mirrorSpec(mirror: AgentMirror, group: GroupSpec | null): AgentSpec {
  return {
      id: mirror.id,
      ownerId: group?.ownerId ?? "",
      name: mirror.name,
      harness: mirror.harness,
      runtime: { type: "docker", packages: [] },
      settings: {},
      toolchains: null,
      approvals: "ask",
      autostart: false,
      connectors: [],
      skills: [],
      ports: null,
      github: null,
      harnessAccount: null,
      group: group ? { groupId: group.id } : null,
      prTemplate: null,
      jobsOnly: mirror.jobsOnly === true,
    } as unknown as AgentSpec;
}

/**
 * The workspace's agents as their objects last told the workspace's object, for what the notices ask and must be
 * answered at once: who the members are, and whether each is busy. Where the agents' own objects can be reached, a
 * notice is handed to the agent's object, which wakes the agent for it. Without them a notice waits, kept, and is
 * said to be undeliverable after its tries.
 */
export function agentsFromMirror(read: () => Record<string, AgentMirror>, workspace: () => GroupSpec | null, reach?: AgentReach): AgentsDoor {
  const spec = (mirror: AgentMirror): AgentSpec => mirrorSpec(mirror, workspace());
  const all = () => Object.values(read());
  return {
    ...noAgentsYet,
    agent: (agentId) => {
      const mirror = read()[agentId];
      if (!mirror) return null;
      return { spec: spec(mirror), state: mirror.asleep ? "stopped" : mirror.state, epoch: 0 } as unknown as AgentRecord;
    },
    members: () => all().map(spec),
    busy: (agentId) => read()[agentId]?.busy ?? [],
    start: async (agentId) => {
      if (!reach) throw new Error("This deployment has no agents' objects, so Catervas cannot reach the agent.");
      const answer = await stub(reach, agentId).wakeForCatervas();
      if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
    },
    ...(reach && {
      usable: (agentId: string, sessionId: string) => read()[agentId]?.sessions?.includes(sessionId) ?? false,
      newSession: async (agentId: string) => stub(reach, agentId).openSession(),
      titleSession: (agentId: string, sessionId: string, title: string) => {
        reach.waitUntil(stub(reach, agentId).titleSession(sessionId, title).catch(() => undefined));
      },
      prompt: async (agentId: string, sessionId: string, text: string, messageIds: number[]) => {
        const turn = newTurnId();
        trace("workspace", "notice", { turn, agent: agentId, session: sessionId, messages: messageIds.length });
        const answer = await stub(reach, agentId).promptFromCatervas(sessionId, text, messageIds, turn);
        if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
        reach.keepAccepted(agentId, answer.accepted as [number, string][]);
        return answer.taken;
      },
      accepted: (agentId: string, messageIds: number[]) => {
        const wanted = new Set(messageIds);
        return new Map(reach.accepted(agentId).filter(([id]) => wanted.has(id)));
      },
    }),
  };
}

function stub(reach: AgentReach, agentId: string) {
  return reach.agents.get(reach.agents.idFromName(agentId));
}
