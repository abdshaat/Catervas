/**
 * Ready-made spaces: a new workspace that starts set up for one kind of work, instead of empty (card kcard_f85a081cd1,
 * suggestion 3 of the Linear, ClickUp and Notion research). The owner chose the four kinds on 8 December 2026:
 * Software product, Financial management, Content generation and Marketing.
 *
 * A space gives a new workspace:
 *
 * - two starter pages, which the workspace's agent reads and fills with the person;
 * - the core part of one ecosystem (ecosystems.ts) for the workspace's first agent, which needs no sign-in or key;
 * - one job, saved switched off, which the person switches on from Schedule. Workspace jobs are always made switched
 *   off, as the Jobs screen and the agent tools make them.
 *
 * Since threads (19 December 2026) a space has no board columns: the board left Catervas. The pages are made even
 * when the first agent cannot be made. The ecosystem and the job need that agent,
 * so a workspace without one goes without them. test/ready-made-spaces.test.ts checks that every name here exists.
 */

import { READY_MADE_SPACE_IDS, type ReadyMadeSpaceId } from "@catervas/core";
import type { WorkspaceItems } from "./items.js";
import type { JobSave } from "./job-book.js";

export { READY_MADE_SPACE_IDS, type ReadyMadeSpaceId };

export interface ReadyMadePage {
  name: string;
  emoji: string;
  markdown: string;
}

export interface ReadyMadeSpace {
  id: ReadyMadeSpaceId;
  title: string;
  /** What the space suits, in one line for the person. */
  line: string;
  /** The ecosystem whose core part the first agent gets. */
  ecosystem: string;
  pages: ReadyMadePage[];
  /** Made switched off, run by the workspace's first agent. */
  jobs: JobSave[];
}

/** One step of a job, in the shape the job book takes. */
const task = (title: string, instructions: string): JobSave["steps"][number] => ({ key: "work", kind: "task", title, instructions });

export const READY_MADE_SPACES: ReadyMadeSpace[] = [
  {
    id: "software",
    title: "Software product",
    line: "An app, website or open source project.",
    ecosystem: "software-development",
    pages: [
      {
        name: "Product brief",
        emoji: "🧭",
        markdown: [
          "# Product brief",
          "",
          "Fill in this page with your agent. The agent reads it before it plans or changes the product.",
          "",
          "## What the product is",
          "",
          "One or two sentences on what it does and for whom.",
          "",
          "## Where the code is",
          "",
          "The GitHub repository, and how to run the product and its tests.",
          "",
          "## What comes next",
          "",
          "The next three things to build or fix.",
        ].join("\n"),
      },
      {
        name: "Release notes",
        emoji: "📦",
        markdown: ["# Release notes", "", "Each release or each week gets a short part here: what changed and what people will see."].join("\n"),
      },
    ],
    jobs: [
      {
        name: "Weekly progress summary",
        schedule: { days: [5], time: "16:00" },
        steps: [
          task(
            "Sum up the week",
            "Read the board of this workspace and the pull requests of its GitHub repository from the last seven days. Add a short part to the page \"Release notes\": what was finished, what waits for review and what is stuck.",
          ),
        ],
      },
    ],
  },
  {
    id: "finance",
    title: "Financial management",
    line: "Invoices, bills, bookkeeping and reports.",
    ecosystem: "accounting",
    pages: [
      {
        name: "Money overview",
        emoji: "💰",
        markdown: [
          "# Money overview",
          "",
          "Fill in this page with your agent. The agent reads it before it works on your money.",
          "",
          "## Accounts and tools",
          "",
          "The bank accounts, the accounting service (such as QuickBooks or Xero) and the time-tracking service you use.",
          "",
          "## Who pays and who is paid",
          "",
          "Your clients, your regular bills and when each is due.",
          "",
          "## Rules",
          "",
          "What the agent may prepare alone, and what always needs your yes. The agent never pays, sends or files anything without your yes.",
        ].join("\n"),
      },
      {
        name: "Month-end checklist",
        emoji: "🗓️",
        markdown: [
          "# Month-end checklist",
          "",
          "- Send the invoices for last month's work.",
          "- Chase the invoices that are late.",
          "- Match the bank account against the books.",
          "- Write a short report: money in, money out and what is owed.",
        ].join("\n"),
      },
    ],
    jobs: [
      {
        name: "Monday money check",
        schedule: { days: [1], time: "09:00" },
        steps: [
          task(
            "Check what is due",
            "Read the page \"Money overview\". Using the services connected to you, find the invoices that are late and the bills due this week. Ask the person about each one that needs them with ask_the_person. If no service is connected, ask the person which service to connect.",
          ),
        ],
      },
    ],
  },
  {
    id: "content",
    title: "Content generation",
    line: "Articles, newsletters, guides and other writing.",
    ecosystem: "writing",
    pages: [
      {
        name: "Content brief",
        emoji: "✍️",
        markdown: [
          "# Content brief",
          "",
          "Fill in this page with your agent. The agent reads it before it writes.",
          "",
          "## Who reads it",
          "",
          "The readers, what they already know and what they want.",
          "",
          "## Topics",
          "",
          "The subjects you write about, and the ones you never write about.",
          "",
          "## Where it is published",
          "",
          "The places, such as a blog or a newsletter, and how often.",
        ].join("\n"),
      },
      {
        name: "Style guide",
        emoji: "📝",
        markdown: [
          "# Style guide",
          "",
          "How the writing sounds: the voice, the length of a piece, words to use and words to avoid. Add an example of a piece you like.",
        ].join("\n"),
      },
    ],
    jobs: [
      {
        name: "Weekly content ideas",
        schedule: { days: [1], time: "09:00" },
        steps: [
          task(
            "Suggest ideas",
            "Read the pages \"Content brief\" and \"Style guide\". Write five ideas for a piece on a page \"Content ideas\", each with a title and two lines on its angle and its reader.",
          ),
        ],
      },
    ],
  },
  {
    id: "marketing",
    title: "Marketing",
    line: "Campaigns, social posts and adverts for one brand.",
    ecosystem: "marketing",
    pages: [
      {
        name: "Marketing brief",
        emoji: "📣",
        markdown: [
          "# Marketing brief",
          "",
          "Fill in this page with your agent. The agent reads it before it plans or writes.",
          "",
          "## The brand",
          "",
          "What it sells, to whom, and why people choose it.",
          "",
          "## Channels",
          "",
          "Where you reach people, such as a newsletter, LinkedIn or Instagram, and how often you post.",
          "",
          "## Goals",
          "",
          "What this quarter's marketing must achieve, and the numbers you watch.",
        ].join("\n"),
      },
      {
        name: "Brand voice",
        emoji: "🎨",
        markdown: [
          "# Brand voice",
          "",
          "How the brand sounds and looks: its tone, its colours, words to use and words to avoid. Add a post you like.",
        ].join("\n"),
      },
    ],
    jobs: [
      {
        name: "Weekly content plan",
        schedule: { days: [1], time: "09:00" },
        steps: [
          task(
            "Plan the week",
            "Read the pages \"Marketing brief\" and \"Brand voice\". Write a plan of three posts for this week as a page in this workspace, with a draft of each post. Publish nothing.",
          ),
        ],
      },
    ],
  },
];

export function readyMadeSpace(id: ReadyMadeSpaceId): ReadyMadeSpace {
  return READY_MADE_SPACES.find((space) => space.id === id)!;
}

/**
 * Give a new workspace a space's starter pages: the part that needs no agent. The pages sit at the top level, after
 * the Welcome page.
 */
export function layOutSpace(items: WorkspaceItems, groupId: string, space: ReadyMadeSpace): void {
  for (const page of space.pages) items.createPage(groupId, page.name, null, page.markdown, null, page.emoji);
}
