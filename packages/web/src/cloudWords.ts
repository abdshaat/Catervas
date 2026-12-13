import type { AgentView, SessionView } from "@catervas/daemon";
import type { HostOffers } from "@catervas/core";
import { sleepsWhenIdle } from "./wake";

/**
 * What is said in the cloud where a computer's own Catervas says something that is not true there. Each function
 * returns the cloud's words for an agent that sleeps, and null elsewhere, so that a self-hosted Catervas keeps its
 * own words. These came from the browser trial on the cloud test copy of 21 November 2026.
 */

/** The line under a conversation that is not open in the agent program now, or null for none. */
export function conversationNote(agent: Pick<AgentView, "name" | "asleep">, session: Pick<SessionView, "live" | "resumable">): string | null {
  if (session.live) return null;
  if (sleepsWhenIdle(agent)) {
    return session.resumable
      ? `${agent.name} has slept since this conversation. Your next message wakes it and carries the conversation on.`
      : `${agent.name} cannot pick this conversation up again after its sleep. Your next message starts a new one.`;
  }
  return session.resumable
    ? "The agent was restarted since this conversation. Your next message carries it on."
    : "This conversation ended when the agent was stopped. Your next message starts a new one.";
}

/** The line above an agent's terminal. In the cloud, the agent signs in to nothing here; a subscription's sign-in has its own button. */
export function terminalNote(agent: Pick<AgentView, "name" | "asleep" | "modelAccount">): string {
  if (sleepsWhenIdle(agent) && agent.modelAccount?.uses === "subscription") {
    return `A command line inside ${agent.name}'s own computer in the cloud. To sign ${agent.name} in to Claude, use "Sign in to Claude" in its Settings, under Agent program.`;
  }
  return sleepsWhenIdle(agent)
    ? `A command line inside ${agent.name}'s own computer in the cloud. ${agent.name} uses the workspace's model key, so nothing needs signing in here.`
    : `A command line inside ${agent.name}'s own environment. Running its agent program here signs in or changes settings for this agent only.`;
}

// The agent program may put its own "Internal error:" in front of the code, as Claude Code does in its error line.
const API_ERROR = /^(?:Internal error:\s*)?API Error:\s*\d{3}\s*/i;

/**
 * The words of a refusal the agent program shows as "API Error: 400 …". In the cloud the refusal comes from
 * Catervas itself, such as the spending limit's plain sentence, so the program's code and the wrapping around the
 * sentence are left out. Elsewhere, and for any other text, the text is kept exactly.
 */
export function plainRefusal(agent: Pick<AgentView, "asleep">, text: string): string {
  if (!sleepsWhenIdle(agent) || !API_ERROR.test(text)) return text;
  const rest = text.replace(API_ERROR, "").trim();
  try {
    const parsed = JSON.parse(rest) as { error?: { message?: unknown }; message?: unknown };
    const message = parsed.error?.message ?? parsed.message;
    if (typeof message === "string" && message.trim() !== "") return message.trim();
  } catch {
    // Not wrapped: the sentence itself follows the code.
  }
  return rest === "" ? text : rest;
}

/**
 * Whether an error line in the chat only repeats a refusal the agent has just said in its reply, as Claude Code
 * does at the spending limit: the reply carries Catervas's sentence, and an error line carries it again with the
 * program's codes. Then the error line is not shown. Only for an agent that sleeps, and only for such a refusal.
 */
export function repeatsRefusal(agent: Pick<AgentView, "asleep">, error: string, lastReply: string | null): boolean {
  if (!sleepsWhenIdle(agent) || lastReply === null || !API_ERROR.test(error)) return false;
  return plainRefusal(agent, lastReply).trim() === plainRefusal(agent, error).trim();
}

/** What the dialog for a new agent offers. Where the host runs agents itself, each goes in a workspace and runs there. */
export function newAgentChoices(offers: Pick<HostOffers, "hostedAgents">): { noWorkspace: boolean; fromFile: boolean; askWhere: boolean } {
  const hosted = offers.hostedAgents === true;
  return { noWorkspace: !hosted, fromFile: !hosted, askWhere: !hosted };
}

/**
 * The line where the mode, the model and the effort are chosen under the message box, while there are none to
 * choose yet. In the cloud the agent program lists them itself, and it runs only while the agent is awake, so a
 * new agent has none until its first conversation. Null once there are choices, and outside the cloud.
 */
export function choicesNotYet(agent: Pick<AgentView, "name" | "asleep" | "options">): string | null {
  if (!sleepsWhenIdle(agent) || agent.options.length > 0) return null;
  return `The mode, the model and the effort can be chosen here once ${agent.name} has woken for its first conversation. Your first message wakes it.`;
}

/** What the agent's Settings say about the agent program's options: the words of the cloud, or null for a computer's own. */
export function optionsWords(agent: Pick<AgentView, "name" | "asleep" | "options">): { info: string; none: string; asleep: string | null } | null {
  if (!sleepsWhenIdle(agent)) return null;
  return {
    info:
      "A change applies at once while the agent is awake, in conversations already open as well as new ones. While it sleeps, the change is kept and used when it next wakes. The mode, the model and the effort can also be chosen under the message box in the chat. The mode decides when the agent program stops to ask you. These are the choices the program itself reports, and the models are the ones the workspace's model key can use.",
    none: `Its options appear here once ${agent.name} has woken for its first conversation. Your first message to it in the chat wakes it.`,
    asleep: agent.asleep === true && agent.options.length > 0 ? `${agent.name} is asleep. These are the choices it will use when it wakes.` : null,
  };
}

/**
 * What is said before an Owner switches an agent to their own Claude subscription, so that they know what it means
 * before they go on: who it answers, what Anthropic's plans assume, and that the sign-in ends with each sleep.
 */
export function subscriptionWarning(agentName: string, workspaceName: string | null): string[] {
  return [
    `${agentName} will answer ${workspaceName ? `everyone in ${workspaceName}` : "everyone who writes to it"} on your own Claude subscription. Anthropic's plans assume ordinary use by one person, so a busy shared agent may reach your plan's limits.`,
    `Spending is not counted for a subscription, and the workspace's spending limit does not apply to ${agentName}.`,
    `You sign in on Anthropic's own page. The sign-in stays inside ${agentName}'s own computer, and Catervas never sees or keeps it. Because of that, it ends each time ${agentName} goes to sleep, and you sign in again when it wakes.`,
  ];
}

/** The steps shown beside Claude Code's own sign-in, for someone who has never used a terminal. */
export const CLAUDE_SIGN_IN_STEPS = [
  "Press “Open Anthropic's sign-in page”. It opens in a new tab.",
  "Sign in to Claude there and allow access. The page then shows a code.",
  "Copy the whole code, with the # in the middle, paste it into the box below, and press “Send the code”.",
];

/**
 * A refusal from Claude Code on a person's subscription, said plainly: the sign-in ended or was withdrawn, or the
 * subscription reached its own usage limit. Null for any other text, and for an agent on the workspace's key.
 */
export function subscriptionRefusal(agent: Pick<AgentView, "name" | "asleep" | "modelAccount">, text: string): { kind: "signed-out" | "limit"; text: string } | null {
  const account = agent.modelAccount;
  if (!sleepsWhenIdle(agent) || account?.uses !== "subscription") return null;
  const person = account.person?.name ?? "The person";
  if (/usage limit|hit your limit|limit reached|rate_limit|resets? (at|in)\b/i.test(text)) {
    return {
      kind: "limit",
      text: `${person}'s Claude subscription has reached its usage limit for now, so ${agent.name} cannot answer until the limit resets. Claude said: “${text.trim().slice(0, 200)}” An Owner can switch ${agent.name} to the workspace's model key meanwhile, in its Settings under Agent program.`,
    };
  }
  if (/not logged in|run \/login|oauth token (has )?expired|token (was )?revoked|invalid (bearer|api|oauth)|authentication_error|\b401\b/i.test(text)) {
    return {
      kind: "signed-out",
      text: `${agent.name}'s sign-in to ${person}'s Claude subscription has ended or was withdrawn, so it cannot answer. ${person} signs it in again in its Settings, under Agent program, with “Sign in to Claude”.`,
    };
  }
  return null;
}

/** The sign-in that runs Claude Code's own `claude auth login` in a cloud agent's computer. */
export const CLAUDE_SUBSCRIPTION = "claude-subscription";

/**
 * How an agent that thinks with the workspace's own key is counted. A key that is a Claude subscription token is
 * not counted, and the workspace's limit does not apply to it: Anthropic keeps that usage.
 */
export function workspaceKeyWords(agentName: string, kind: "api-key" | "subscription-token" | undefined): string {
  return kind === "subscription-token"
    ? `${agentName} thinks with the workspace's Claude subscription token. Spending is not counted for a subscription, and the workspace's spending limit does not apply to it.`
    : `${agentName} thinks with the workspace's model key. What it uses is counted against the workspace's spending limit.`;
}

/**
 * The address of Anthropic's sign-in page in what Claude Code printed, if it has printed it yet. Claude Code
 * prints it as a link the terminal can follow, so the same address may appear twice, wrapped in the link's codes.
 */
export function signInAddress(printed: string): string | null {
  const found = /https:\/\/[^\s\x07\x1b"'<>]*\/oauth\/authorize\?[^\s\x07\x1b"'<>]+/.exec(printed);
  if (!found) return null;
  try {
    const url = new URL(found[0]);
    // Only Anthropic's own pages are offered as a button.
    return /(^|\.)(claude\.com|claude\.ai|anthropic\.com)$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The start screen's words, as far as they depend on where agents run. On a person's own computer Catervas finds
 * the agent programs installed there. Where the host runs the agents itself, as the cloud does, nothing is on the
 * person's computer: the agents run in the cloud and think with the workspace's own model key or the person's own
 * sign-in, because Catervas provides no AI model.
 */
export function startWords(
  offers: Pick<HostOffers, "hostedAgents">,
  found: number,
  firstWorkspace: string | null,
  newWorkspace: string,
  showsPrograms: boolean,
): { lead: string; heading: string; body: string; installed: string } {
  if (offers.hostedAgents === true) {
    const model =
      "Catervas provides no AI model: the agent thinks with your workspace's own model key, which an Owner adds in the Model center of the workspace's Settings, or with your own sign-in to the agent program's maker.";
    return {
      lead: "Catervas gives every project you work on its own workspace, with its own AI agent. Each workspace keeps its own connections, skills and files in the cloud, and nothing from one project reaches another.",
      heading: "Start your first agent",
      body: firstWorkspace
        ? `Choose an agent program to add your first agent to the workspace “${firstWorkspace}”. The agent runs in the cloud, on a computer of its own that sleeps while it has no work. ${model}`
        : `Choose an agent program to start your first agent. Catervas puts it in a new workspace called “${newWorkspace}”, which you can rename. The agent runs in the cloud, on a computer of its own that sleeps while it has no work. ${model}`,
      installed: "Ready to use in the cloud.",
    };
  }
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

/**
 * What a jobs panel says a job needs in order to wake. On a person's own computer Catervas must be running at the
 * job's time. Where the host runs the agents, it is always running, and the times are not in "this computer's" zone.
 */
export function jobsHowTheyRun(offers: Pick<HostOffers, "hostedAgents">, timeZone?: string): string {
  if (offers.hostedAgents === true) {
    return `A job that is switched on wakes up at its time${timeZone ? `, in the time zone ${timeZone}` : ""}, and wakes its agent if the agent is asleep. Nothing of yours has to be running then.`;
  }
  return `A job that is switched on wakes up at its time${timeZone ? `, in this computer's time zone (${timeZone})` : ""}, and starts its agent if the agent is stopped. Catervas must be running then; a wake-up missed by less than twelve hours is caught up on.`;
}

/** Where a person signs out of a host that has a sign-in of its own in front of it, as the cloud has. */
export const SIGN_OUT_ADDRESS = "/cdn-cgi/access/logout";

/** The words of the page for a person who signed in to the cloud but was not invited. */
export const NOT_INVITED_WORDS = {
  title: "Catervas Cloud is open to invited people only",
  body: "You signed in, but nobody invited this email address yet. Ask an Owner of a workspace to invite it, or ask for a place on the waitlist.",
  waitlist: "Join the waitlist",
  other: "Sign in with another email address",
};

/** What only an Owner of a workspace may do, said the same way wherever a Member meets it. */
export const OWNER_ONLY = {
  terminal: (agentName: string) => `Only an Owner of this workspace can open a terminal in ${agentName}'s computer. Ask an Owner, or ask ${agentName} in the chat to run the command for you.`,
  goal: "Only an Owner of this workspace can change the goal.",
  board: "Only an Owner of this workspace can change the board's settings.",
};

/**
 * Why a person cannot open an agent's terminal, or null when they can. Where the host runs the agents, only an
 * Owner of the agent's workspace may: the host refuses a Member, and the terminal used to report that as "could
 * not be started in the cloud", a notice that then stayed on the agent's other tabs. While the workspace's people
 * are not read yet, nothing is refused here and the host decides.
 */
export function terminalRefusal(agent: Pick<AgentView, "name" | "asleep">, role: "owner" | "member" | null | undefined): string | null {
  return sleepsWhenIdle(agent) && role === "member" ? OWNER_ONLY.terminal(agent.name) : null;
}

/**
 * What a Member is told in place of a control that only an Owner of the workspace may use, or null for anyone
 * else. The host refuses a Member's change to the goal or to the board's settings, and the controls used to open
 * and then do nothing, without a word.
 */
export function ownerOnly(part: "goal" | "board", role: "owner" | "member" | null | undefined): string | null {
  return role === "member" ? OWNER_ONLY[part] : null;
}
