/**
 * The page called "Welcome" that every workspace made from the dashboard starts with. It is written for someone who
 * has just made their first workspace and may never have used an AI agent: what the workspace holds, who its agent
 * is, and the three things to do first. It is an ordinary page, so the person can change it or delete it.
 */

export const WELCOME_PAGE_NAME = "Welcome";
export const WELCOME_PAGE_EMOJI = "👋";

/** The page's first passage. It holds the workspace's name, so it follows a new name (`Manager.updateGroup`). */
export const welcomeOpening = (workspaceName: string): string =>
  `This is **${workspaceName}**, a workspace of its own. Everything you and its agent make here stays here: other workspaces never see it.`;

/**
 * The page's text. It names the workspace's agent when the agent was made with the workspace. The dashboard's first
 * screen makes the agent a moment after the workspace, with the program the person picked, so there it is not named.
 */
export function welcomePageMarkdown(workspaceName: string, agentName: string | null): string {
  const agent =
    agentName === null
      ? "This workspace's agent is listed in the sidebar. It is an AI assistant that works for you, with its own name, its own files and its own accounts, and it works only inside this workspace. If there is none yet, add one from the workspace's Home."
      : `**${agentName}** is this workspace's agent. It is an AI assistant that works for you, with its own name, its own files and its own accounts, and it works only inside this workspace.`;
  return `${welcomeOpening(workspaceName)}

## Who works here

${agent}

An agent thinks with an AI program, such as Claude Code, and that program needs your own account with its maker. Catervas does not provide the AI: you sign the agent in to your account, and its use is billed by the program's maker.

## What the workspace holds

- **Pages**, like this one: writing that you and the agent can both read and change. Every change is kept, so an earlier version can always be brought back.
- **Threads**: each conversation with an agent is a thread. Start one with New thread and ask for anything. The agent keeps a short list of your requests in it, and the thread is settled when every request is finished.
- **Waiting on you**, which lists every thread that is not settled: those that need your answer, those where the work goes on, those that wait for a pull request to be merged, and those where nothing happens.
- **Settled**, which lists finished threads with their results, so you can see what shipped.
- **Jobs**: work that happens on a schedule, such as a check every morning.

## What your agent should know

The guide **Knowledge base**, in the workspace's **Context center**, holds what every agent in this workspace should know, so that no conversation has to find it out again. Inside it are "About this workspace", which you can fill in, "Decisions", where Catervas writes down each question you answer on Waiting on you, and "Where things are". When an agent learns something, such as how you like things done, it writes it down there at once and says so in the chat in one short sentence. You can change or remove anything it wrote, and every change is kept.

Pages for agents, such as rules, code maps and decision logs, are **guides** of the Context center, not artifacts: Artifacts hold what is for people. When an agent makes a page whose first line starts with "Use when:", the page becomes a guide, and you can move any page there from its ⋯ menu. At the start of each conversation, every agent is told which guides there are and what each first line says, and it reads a guide when that line fits its task.

## How to begin

1. Open the agent's chat from the sidebar.
2. Sign it in to your AI account. For Claude, the agent's own Terminal tab takes you through it step by step.
3. Give it a first piece of work in plain words, such as "Write a one-page plan for … as a page in this workspace."

You can change or delete this page whenever you like.
`;
}

/** A knowledge page every workspace made from the dashboard starts with, inside its Knowledge base (knowledge-base.ts). */
export const ABOUT_PAGE_NAME = "About this workspace";
export const ABOUT_PAGE_EMOJI = "📌";

/** The heading of its text, which follows a new name of the workspace too. */
export const aboutHeading = (workspaceName: string): string => `# About ${workspaceName}`;

/**
 * Its text: a first line that makes it a knowledge page, and a few headings for the person to fill in. An agent is told
 * of it at the start of each conversation and reads it when a task fits.
 */
export function aboutPageMarkdown(workspaceName: string): string {
  return `Use when: starting any work in this workspace, to learn what it is for and how its people like things done.

${aboutHeading(workspaceName)}

*Write here what every agent in this workspace should know. Keep the first line: it tells the agents when to read this page.*

## What this workspace is for

*Who it is for, what it makes, and what a good result looks like.*

## How we like things done

*How to write to clients, what must always be checked, and anything an agent should never do.*

## Words we use

*Names of products, clients and people, and what they mean here.*
`;
}
