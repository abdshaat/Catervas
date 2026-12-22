import type { AgentView, SessionView } from "@catervas/daemon";

/** Words about an agent that the dashboard says in more than one place, kept here so that they read the same. */

/**
 * The line under a conversation that is not open in the agent program now, or null for none. `asleep` names an agent
 * that is not running: a message wakes it up (owner, 21 December 2026), and only a running agent says whether it can
 * carry a conversation on.
 */
export function conversationNote(session: Pick<SessionView, "live" | "resumable">, asleep?: string): string | null {
  if (session.live) return null;
  if (asleep !== undefined) return `${asleep} is asleep. Your next message wakes it up, and it carries this conversation on where its program can.`;
  return session.resumable
    ? "The agent was restarted since this conversation. Your next message carries it on."
    : "This conversation ended when the agent was stopped. Your next message starts a new one.";
}

/** The line above an agent's terminal. Its model comes from its own Model center, so nothing is signed in here. */
export function terminalNote(agent: Pick<AgentView, "name">): string {
  return `A command line inside ${agent.name}'s own environment. ${agent.name} uses its own Model center, so nothing needs signing in here. A change made here is for this agent only.`;
}

/** The start screen's words. Catervas finds the agent programs installed on the person's own computer. */
export function startWords(
  found: number,
  firstWorkspace: string | null,
  newWorkspace: string,
  showsPrograms: boolean,
): { lead: string; heading: string; body: string; installed: string } {
  return {
    lead: "Catervas gives every project you work on its own workspace, with its own AI agent. Each workspace keeps its own accounts, connections, skills and files on your own computer, and nothing from one project reaches another.",
    heading: found === 0 ? "No agent program found yet" : showsPrograms ? "Agent programs on this computer" : "Start your first agent",
    body:
      found === 0
        ? "Catervas did not find an agent program on this computer. Install one below, and Catervas finds it straight away."
        : firstWorkspace
          ? `Catervas found the programs below on this computer. Choose one to add your first agent to the workspace “${firstWorkspace}”; you sign it in to your AI account next.`
          : `Catervas found the programs below on this computer. Choose one to start your first agent. Catervas puts it in a new workspace called “${newWorkspace}”, which you can rename, and you sign it in to your AI account next.`,
    installed: "Installed on this machine.",
  };
}

/** What a jobs panel says a job needs in order to wake: Catervas must be running at the job's time. */
export function jobsHowTheyRun(timeZone?: string): string {
  return `A job that is switched on wakes up at its time${timeZone ? `, in this computer's time zone (${timeZone})` : ""}, and starts its agent if the agent is stopped. Catervas must be running then; a wake-up missed by less than twelve hours is caught up on.`;
}

/** What only an Owner of a workspace may do, said the same way wherever a Member meets it. */
export const OWNER_ONLY = {
  goal: "Only an Owner of this workspace can change the goal.",
  board: "Only an Owner of this workspace can change the board's settings.",
};

/**
 * What a Member is told in place of a control that only an Owner of the workspace may use, or null for anyone
 * else. Catervas refuses a Member's change to the goal or to the board's settings, and the controls used to open
 * and then do nothing, without a word.
 */
export function ownerOnly(part: "goal" | "board", role: "owner" | "member" | null | undefined): string | null {
  return role === "member" ? OWNER_ONLY[part] : null;
}
