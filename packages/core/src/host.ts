/**
 * What a host of Catervas offers the dashboard. Each host says it, in `GET /api/host`, and the dashboard reads
 * it and shows only what is offered. Nothing in the dashboard or the daemon asks which host it runs on: a part
 * of Catervas that one host does not offer is simply not offered there. See section 16 of the page "Plan" in the Catervas workspace.
 */
export interface HostOffers {
  /** Making and running agents, with their harnesses, toolchains, runtimes and saved harness accounts. */
  agents: boolean;
  /** This Catervas's own shelf of connectors and skills, and the catalogs to add from. */
  shelf: boolean;
  /**
   * The Ecosystems section of "Connectors and skills": ready-made bundles of connectors and skills given to an
   * agent in one step. A host that offers it without the shelf shows that page with this section only.
   */
  ecosystems: boolean;
  /** Signing in to GitHub from this Catervas. */
  github: boolean;
  /** A Discord bot for this Catervas. */
  discord: boolean;
  /** Voice typing. */
  voice: boolean;
  /** Jobs that wake up on a schedule. */
  jobs: boolean;
  /**
   * Run code steps in jobs: code that Catervas runs by itself in an agent's environment, with no model (card
   * kcard_00634ff13a). Only a person's own computer has them for now; the cloud follows on a card of its own.
   */
  codeJobs: boolean;
  /** Loops on an agent's Loops tab, which repeat a piece of work round after round, and their limits in Settings. */
  loops: boolean;
  /**
   * What each workspace's agents spent on model use this month, as their programs report it, on the workspace's
   * overview (card kcard_b5862c31bc). The cloud has its own spending limit and amounts on "Model and spending".
   */
  monthSpending: boolean;
  /**
   * The record of what a workspace's agents did, and as which account, on the workspace's Activity tab. The cloud offers
   * it where it has agents' objects, which send each entry to the workspace's object (card kcard_d62c7a2659).
   */
  activity: boolean;
  /**
   * A small mark on each card of the board that says what the card's agent does with it: works on it, waits for the
   * person's answer, or is stuck (card kcard_669f08a4a7). The cloud offers them where it has agents' objects, which
   * tell the workspace's object how each card conversation stands (card kcard_0ca36d0a96).
   */
  cardWorkMarks: boolean;
  /**
   * The Email place. On a person's own computer it holds the workspace's Outlook mailbox, which an Owner signs in to
   * (the person reads and writes email there; agents read it, write drafts and ask to send), and email with the
   * workspace's own domains in the person's Cloudflare account. The workspace owns both; a person cannot connect a
   * private mailbox of their own (owner, 5 December 2026). Catervas Cloud offers only the own domains (6 December 2026).
   */
  email: boolean;
  /** A workspace's export on a schedule into storage the company owns, which an Owner sets on the workspace's settings. */
  exports: boolean;
  /**
   * Handing a workspace over to its client when the work ends: one zip file of the whole workspace to download, then
   * the close of the workspace with its agents and sign-ins, on the workspace's Shared access tab.
   */
  handover: boolean;
  /** Levels of access to connectors: Denied, Ask or Always allow for each category of a connector's tools. */
  connectorAccess: boolean;
  /** Visibility under Apps: how Google finds a workspace's site, read from the workspace's Google Search Console. */
  visibility: boolean;
  /**
   * The Design System under Apps: the look and the voice of a workspace's project, with live previews of what its
   * agent makes. Only a person's own computer has it for now; the cloud follows on card kcard_aa0d84a057.
   */
  designSystem: boolean;
  /** The first-use question and its checklist. */
  firstUse: boolean;
  /** This Catervas's own settings: backups and the health check. */
  settings: boolean;
  /** One live connection, `/api/stream`, that sends every change as it happens. Without it, changes show on reload. */
  live: boolean;
  /**
   * One live connection for each workspace, `/api/groups/<id>/stream`, that sends what changes in that workspace
   * as it happens. The cloud host offers this in place of the single connection, because each workspace there is
   * kept apart from the others.
   */
  workspaceLive: boolean;
  /** The workspace's own model key and monthly spending limit, which only the cloud host keeps. */
  workspaceKeys: boolean;
  /**
   * The Model center in a workspace's Settings: any number of keys and subscriptions, and the order its agents use
   * them in (owner, 12 December 2026). Only a person's own computer has it for now; the cloud keeps one workspace key.
   */
  modelCenter: boolean;
  /**
   * Agents that the host runs on its own machines, as the cloud does: each is made in a workspace, there is no
   * choice of where it runs, and none is made from a saved file.
   */
  hostedAgents: boolean;
  /**
   * A sign-in of its own in front of the host, as the cloud has, which a person can end from the dashboard. A
   * Catervas on a person's own machine has no people to sign in or out.
   */
  signOut: boolean;
  /** A new workspace made with its own agent, named after it, and a page called "Welcome". */
  workspaceStarter: boolean;
  /**
   * Apps of the person's own with Microsoft, Google, Slack and GitHub, which they register by numbered steps the
   * dashboard shows when they first press a sign-in button. A Catervas on a person's own machine carries no app of
   * its own with those services; the cloud keeps Catervas's own instead, and offers none of this.
   */
  ownApps: boolean;
  /**
   * A notice when a newer release of Catervas exists, with its release note and the command that installs it. Only a
   * Catervas on a person's own computer is updated by the person; the cloud is updated by whoever runs it.
   */
  updates: boolean;
}

/** What a Catervas on a person's own machine offers: everything. */
export const EVERYTHING_OFFERED: HostOffers = {
  agents: true,
  shelf: true,
  ecosystems: true,
  github: true,
  discord: true,
  voice: true,
  jobs: true,
  codeJobs: true,
  loops: true,
  monthSpending: true,
  activity: true,
  cardWorkMarks: true,
  email: true,
  exports: true,
  handover: true,
  connectorAccess: true,
  visibility: true,
  designSystem: true,
  firstUse: true,
  settings: true,
  live: true,
  // Everything is on the one connection above.
  workspaceLive: false,
  // A Catervas on a person's own machine uses the person's own model account, so it has no workspace key or limit.
  workspaceKeys: false,
  modelCenter: true,
  // A person's own machine runs agents on that machine, where the person chooses how.
  hostedAgents: false,
  signOut: false,
  workspaceStarter: true,
  ownApps: true,
  updates: true,
};
