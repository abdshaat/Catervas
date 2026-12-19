/**
 * What this Catervas offers the dashboard, in `GET /api/host`. The dashboard reads it and shows only what is offered.
 * A Catervas on a person's own computer offers everything (`EVERYTHING_OFFERED`).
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
   * kcard_00634ff13a).
   */
  codeJobs: boolean;
  /** Loops on an agent's Loops tab, which repeat a piece of work round after round, and their limits in Settings. */
  loops: boolean;
  /**
   * What each workspace's agents spent on model use this month, as their programs report it, on the workspace's
   * overview (card kcard_b5862c31bc).
   */
  monthSpending: boolean;
  /**
   * The record of what a workspace's agents did, and as which account, on the workspace's Activity tab (card
   * kcard_d62c7a2659).
   */
  activity: boolean;
  /**
   * A small mark on each card of the board that says what the card's agent does with it: works on it, waits for the
   * person's answer, or is stuck (card kcard_669f08a4a7).
   */
  cardWorkMarks: boolean;
  /** A workspace's export on a schedule into storage the company owns, which an Owner sets on the workspace's settings. */
  exports: boolean;
  /**
   * Handing a workspace over to its client when the work ends: one zip file of the whole workspace to download, then
   * the close of the workspace with its agents and sign-ins, on the workspace's Shared access tab.
   */
  handover: boolean;
  /** Levels of access to connectors: Denied, Ask or Always allow for each category of a connector's tools. */
  connectorAccess: boolean;
  /**
   * The Design System under Apps: the look and the voice of a workspace's project, with live previews of what its
   * agent makes.
   */
  designSystem: boolean;
  /** The first-use question and its checklist. */
  firstUse: boolean;
  /** This Catervas's own settings: backups and the health check. */
  settings: boolean;
  /** One live connection, `/api/stream`, that sends every change as it happens. Without it, changes show on reload. */
  live: boolean;
  /**
   * The Model center in a workspace's Settings: any number of keys and subscriptions, and the order its agents use
   * them in (owner, 12 December 2026).
   */
  modelCenter: boolean;
  /** A new workspace made with its own agent, named after it, and a page called "Welcome". */
  workspaceStarter: boolean;
  /**
   * Apps of the person's own with Microsoft, Google, Slack and GitHub, which they register by numbered steps the
   * dashboard shows when they first press a sign-in button. A Catervas on a person's own machine carries no app of
   * its own with those services.
   */
  ownApps: boolean;
  /**
   * A notice when a newer release of Catervas exists, with its release note and the command that installs it.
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
  exports: true,
  handover: true,
  connectorAccess: true,
  designSystem: true,
  firstUse: true,
  settings: true,
  live: true,
  modelCenter: true,
  workspaceStarter: true,
  ownApps: true,
  updates: true,
};
