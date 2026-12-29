import { z } from "zod";
import { readRunMessage } from "./run-message.js";

/**
 * A workspace's goal, and what Catervas itself tells a workspace's agent.
 *
 * A workspace may hold several agents that the person talks to (owner,
 * 7 December 2026), beside any number that only run jobs. The person can set
 * a goal for the workspace; Catervas hands it to the oldest agent that the
 * person talks to, which reports on it. What is
 * here is shared by the daemon, which carries the notices, and the dashboard,
 * which shows them.
 */

/** The most characters a goal may have. */
export const GOAL_LIMIT = 4000;
/** The most characters of the agent's report on the goal. Longer detail belongs in a page or a pull request that the report names. */
export const GOAL_REPORT_LIMIT = 1200;

/** The goal the person set for a workspace. Kept on the workspace. */
export const GoalSpec = z.object({
  /** What the person wants the workspace's agent to achieve. Empty when no goal is set. */
  text: z.string().max(GOAL_LIMIT).default(""),
  /** When the goal was last set or changed. */
  setAt: z.number().nullable().default(null),
});
export type GoalSpec = z.infer<typeof GoalSpec>;

export const NO_GOAL: GoalSpec = { text: "", setAt: null };

/** How the goal stands, as the agent last reported it. */
export const GoalState = z.enum([
  /** A goal is set and has not been handed to the agent. */
  "not-started",
  "working",
  "done",
  "blocked",
]);
export type GoalState = z.infer<typeof GoalState>;

/**
 * The first line of what Catervas tells an agent, such as that it was given a
 * card. The dashboard reads it back with `catervasOpening`, to show such a
 * message as Catervas's and not as the person's.
 */
export const catervasOpenings = {
  notice: () => "From Catervas:",
  /** What opens a message that carries several notices that arrived together. */
  several: (count: number) => `${count} things arrived from Catervas while you were working:`,
} as const;

/** What a message in a conversation is, when Catervas wrote it and the person did not type it. */
export interface CatervasOpening {
  /** The agent it is from: the one that handed this work over, or the sender in a conversation saved before workspaces held one agent. Null when Catervas wrote it. */
  from: string | null;
  /** A few words that say what it is, such as "From Catervas". */
  label: string;
  /** What was said: the message without its first line and without what Catervas added for the agent. */
  body: string;
  /**
   * What Catervas added under the message for the receiving agent, such as how
   * to answer. The person need not read it, so the chat shows it small. Empty
   * when nothing was added.
   */
  note: string;
}

/**
 * The first lines Catervas writes. Conversations saved before workspaces held
 * one agent also hold messages that agents of the same workspace sent each
 * other; those are still read back, so that old chats do not show them as the
 * person's words.
 */
const OPENINGS: { pattern: RegExp; read: (match: RegExpExecArray) => Omit<CatervasOpening, "body" | "note"> }[] = [
  // News of work that was handed over stands in the same line as these words.
  { pattern: /^From Catervas:(?:\n| (?=\S))/, read: () => ({ from: null, label: "From Catervas" }) },
  {
    pattern: /^(\d+) things arrived from Catervas while you were working:\n/,
    read: (match) => ({ from: null, label: `${match[1]} messages from Catervas` }),
  },
  // The first message of a thread that another agent opened with hand_to_agent (AgentManager.openHandedThread).
  {
    pattern: /^(.+), another agent of this workspace, hands you this work with hand_to_agent\. Catervas recorded it as this thread's request\.\n/,
    read: (match) => ({ from: match[1]!, label: `Work from ${match[1]}` }),
  },
  // Saved before workspaces held one agent.
  {
    pattern: /^Message from your teammate (.+?)(, the team's manager)?:\n/,
    read: (match) => ({ from: match[1]!, label: `Message from ${match[1]}` }),
  },
  {
    pattern: /^Task (\d+) from your teammate (.+?)(, the team's manager)?: (.*)\n/,
    read: (match) => ({ from: match[2]!, label: `Task ${match[1]} from ${match[2]}: ${match[4]}` }),
  },
  {
    pattern: /^Report from your teammate (.+?)(, the team's manager)? on task (\d+) \("(.*)"\): (\w+)\n/,
    read: (match) => ({ from: match[1]!, label: `${match[1]} reports task ${match[3]} ${match[5]}` }),
  },
  { pattern: /^From Catervas, about your team:\n/, read: () => ({ from: null, label: "From Catervas" }) },
  {
    pattern: /^(\d+) things arrived from your team while you were working:\n/,
    read: (match) => ({ from: null, label: `${match[1]} messages from Catervas` }),
  },
];

/** How the last paragraph of a message begins when Catervas wrote it for the receiving agent. */
const ADDED = /^(Do it, and settle the request with settle_request|\(This is from another agent on your team|\(.+ marked this urgent\.|When the task is finished, call report_task|\(Every task you handed out|\(Still open among the tasks|\(Your team in the workspace|\(The people of the workspace: )/;

/** Read the first line of a message back. Null for a message that Catervas did not write. */
export function catervasOpening(text: string): CatervasOpening | null {
  for (const { pattern, read } of OPENINGS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const opening = read(match);
    let body = text.slice(match[0].length).replace(/^\n+/, "");
    // Several messages in one are shown whole: each part has additions of its own.
    if (/^\d+ messages from Catervas$/.test(opening.label)) return { ...opening, body, note: "" };
    // What Catervas added sits in the last paragraphs. They are taken off the end one at a time.
    const added: string[] = [];
    for (;;) {
      const cut = body.lastIndexOf("\n\n");
      const last = cut === -1 ? body : body.slice(cut + 2);
      if (!ADDED.test(last)) break;
      added.unshift(last);
      body = cut === -1 ? "" : body.slice(0, cut);
    }
    return { ...opening, body: body.trimEnd(), note: added.join("\n\n") };
  }
  const run = readRunMessage(text);
  return run && { from: null, ...run };
}
