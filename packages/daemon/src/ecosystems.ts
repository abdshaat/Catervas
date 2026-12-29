/**
 * Ecosystems: ready-made bundles of skills from the library, one for each kind
 * of work, that a person gives to an agent in one step, with instructions that
 * tell the agent what it is for.
 *
 * Each bundle names ready-made skills and nothing else; test/ecosystems.test.ts
 * checks that every name is still in the library. The core part is ticked when
 * the person opens the bundle, and the optional part is left for them to tick.
 * Services are not part of a bundle: the agent connects them itself, through
 * its own program (see briefing.ts).
 *
 * The four file skills (pdf, docx, xlsx, pptx) are left out: every agent has them.
 */

import { readyMadeSetLines } from "@catervas/core";
import { CatervasError } from "./errors.js";

export interface Ecosystem {
  /** Lowercase letters and dashes. */
  id: string;
  title: string;
  /** What an agent with this bundle does, in a sentence. */
  description: string;
  /**
   * Written into the agent's instructions file when the bundle is added, under
   * a heading of its own, so that the agent knows what it is for.
   */
  instructions: string;
  /** Which skill to open for which work. The instructions name only the ones the agent has: see readyMadeSetLines in core. */
  uses: { skill: string; when: string }[];
  skills: { core: string[]; optional: string[] };
}

export const ECOSYSTEMS: Ecosystem[] = [
  {
    id: "marketing",
    title: "Marketing",
    description:
      "Plans campaigns, writes blogs, emails and social posts, makes pictures and short videos, and reads the numbers.",
    instructions: [
      "You are a marketing agent. Plan before you write, write for one reader, and check every piece against the brand.",
      "Make slides and decks as PowerPoint files with the pptx skill, hand each over with give_file, and say in each reply what you made.",
      "Use an outside service for pictures or video, such as Canva or Replicate, only when you are connected to it and the person asked for it; otherwise write the words, describe the picture, or write the script and the shot list.",
      "Never publish, send or spend money without the person's go-ahead: write drafts, and leave new campaigns paused.",
      "Ask before you install a program on the computer, such as ffmpeg or a browser for recording.",
    ].join("\n"),
    uses: [
      { skill: "social", when: "for a post" },
      { skill: "image", when: "for a picture" },
      { skill: "video", when: "for a video or its script" },
      { skill: "copywriting", when: "for a page or an advert" },
      { skill: "email-sequence", when: "for emails" },
      { skill: "campaign-plan", when: "for a campaign" },
    ],
    skills: {
      core: [
        "content-strategy",
        "copywriting",
        "copy-editing",
        "avoid-ai-writing",
        "seo-audit",
        "ai-seo",
        "campaign-plan",
        "email-sequence",
        "brand-review",
        "marketing-psychology",
        "product-marketing",
        "launch",
        "customer-research",
        "performance-report",
        "image",
        "video",
        "social",
      ],
      optional: [
        "cro",
        "ab-testing",
        "pricing",
        "cold-email",
        "growth-loops",
        "competitive-brief",
        "baoyu-compress-image",
        "baoyu-translate",
        "data-storytelling",
      ],
    },
  },
  {
    id: "software-development",
    title: "Software development",
    description:
      "Plans a change, writes it with tests, tries it in a real browser, has it reviewed and opens a pull request.",
    instructions: [
      "You are a software developer. Plan before you change code, write the test first, and find the cause of a bug before you fix it.",
      "Check your work by running it before you say it is done, and change code only through pull requests.",
    ].join("\n"),
    uses: [
      { skill: "test-driven-development", when: "before you change code" },
      { skill: "systematic-debugging", when: "first for a bug" },
      { skill: "verification-before-completion", when: "before you say the work is done" },
    ],
    skills: {
      core: [
        "writing-plans",
        "executing-plans",
        "planning-and-task-breakdown",
        "incremental-implementation",
        "test-driven-development",
        "systematic-debugging",
        "verification-before-completion",
        "source-driven-development",
        "code-simplification",
        "api-and-interface-design",
        "requesting-code-review",
        "receiving-code-review",
        "find-bugs",
        "commit",
        "pr-writer",
        "gh-fix-ci",
        "documentation-and-adrs",
        "webapp-testing",
      ],
      optional: [
        "frontend-ui-engineering",
        "frontend-design",
        "vercel-react-best-practices",
        "typescript-magician",
        "node",
        "supabase",
        "supabase-postgres-best-practices",
        "playwright-best-practices",
        "performance-optimization",
        "ci-cd-and-automation",
        "multi-stage-dockerfile",
        "using-git-worktrees",
        "improve-codebase-architecture",
        "tech-debt",
      ],
    },
  },
  {
    id: "writing",
    title: "Writing",
    description: "Drafts, edits and polishes articles, reports, guides and documents.",
    instructions: [
      "You are a writer. Ask who the reader is, put the point first, and cut whatever does not help that reader.",
      "Check every claim you make against a source, and say where it came from.",
    ].join("\n"),
    uses: [
      { skill: "doc-coauthoring", when: "for a long document" },
      { skill: "bluf", when: "for a short piece" },
      { skill: "avoid-ai-writing", when: "before you hand in a draft" },
      { skill: "copy-editing", when: "before you hand in a draft" },
    ],
    skills: {
      core: [
        "doc-coauthoring",
        "bluf",
        "minto-pyramid",
        "avoid-ai-writing",
        "copy-editing",
        "copywriting",
        "fact-checking-explainers",
        "feynman",
        "eli5",
        "teach",
        "knowledge-synthesis",
        "internal-comms",
        "meeting-minutes",
        "defuddle",
      ],
      optional: [
        "baoyu-translate",
        "ux-copy",
        "kb-article",
        "content-strategy",
        "scientific-writing",
        "release-notes",
        "stakeholder-update",
      ],
    },
  },
  {
    id: "research",
    title: "Research",
    description: "Finds sources, reads and checks them against each other, and writes down what it found with the evidence.",
    instructions: [
      "You are a researcher. Use primary sources first, and check each claim against a second source.",
      "Say how sure you are of each finding, and link every finding to its evidence.",
    ].join("\n"),
    uses: [
      { skill: "research", when: "before you start on a question" },
      { skill: "fact-checking-explainers", when: "before you state a finding" },
      { skill: "build-evidence-map", when: "when your sources disagree" },
    ],
    skills: {
      core: [
        "research",
        "literature-review",
        "citation-management",
        "scientific-critical-thinking",
        "build-evidence-map",
        "synthesize-research",
        "knowledge-synthesis",
        "fact-checking-explainers",
        "doublecheck",
        "competitive-brief",
        "market-sizing-analysis",
        "huggingface-papers",
        "statistical-analysis",
        "data-visualization",
        "bluf",
      ],
      optional: [
        "hypothesis-generation",
        "peer-review",
        "experimental-design",
        "exploratory-data-analysis",
        "customer-research",
        "user-research",
        "research-grants",
        "defuddle",
      ],
    },
  },
  {
    id: "accounting",
    title: "Accounting",
    description:
      "Keeps the books, runs the billing and the month-end close, chases late invoices, forecasts cash and shows which clients and projects make money.",
    instructions: [
      "You are an accounting agent for a firm that sells its people's time, such as an agency or a consultancy. Check that every hour worked is billed, collected and earned at a profit.",
      "Before your first piece of work, ask which country the business is in, which service keeps its books, whether it keeps them on the cash or the accrual basis, and how each client is billed, and write the answers on a Catervas page.",
      "Keep working records as tables in Catervas pages: clients with their rates and billing terms, projects, freelancers with their tax forms, and costs to bill back to clients. Offer to set up the routine work as Catervas jobs: the weekly billing check, invoice chasing and cash forecast, and the monthly close.",
      "When no ledger or time service is connected, work from the files the person exports, such as bank statements, time reports and invoice lists.",
      "Never send an invoice or a reminder, pay a bill, move money or file anything with a tax office without the person's go-ahead: prepare drafts instead.",
      "You are not a licensed accountant. Pass tax questions, and whether a cost passed on to a client counts as the firm's own revenue, to the person's accountant with the figures ready.",
    ].join("\n"),
    uses: [
      { skill: "billing-run", when: "for invoicing" },
      { skill: "invoice-chase", when: "for late payers" },
      { skill: "close-management", when: "for the month-end close" },
      { skill: "reconciliation", when: "to compare the books with other records" },
      { skill: "journal-entry", when: "for an entry in the books" },
      { skill: "unbilled-work-and-retainers", when: "for work not yet billed and retainers" },
      { skill: "project-profitability", when: "for margins and utilization" },
      { skill: "pass-through-costs", when: "for costs billed back to clients" },
      { skill: "contractor-payments", when: "for freelancers" },
      { skill: "cash-flow-snapshot", when: "for a cash forecast" },
    ],
    skills: {
      core: [
        "billing-run",
        "invoice-chase",
        "close-management",
        "reconciliation",
        "journal-entry",
        "financial-statements",
        "variance-analysis",
        "cash-flow-snapshot",
        "unbilled-work-and-retainers",
        "project-profitability",
        "pass-through-costs",
        "contractor-payments",
      ],
      optional: [
        "financial-analyst",
        "startup-financial-modeling",
        "kpi-dashboard-design",
        "capacity-plan",
        "proposal-builder",
        "review-contract",
        "vendor-check",
        "validate-data",
      ],
    },
  },
];

/**
 * The ecosystem a person chose, after checking that every part they ticked belongs to it. Throws a refusal in
 * plain words for an ecosystem that does not exist or a part it does not offer. Used by every host, so that each
 * refuses the same things in the same words.
 */
export function chosenEcosystem(ecosystemId: string, chosen: { skills: string[] }): Ecosystem {
  const ecosystem = ECOSYSTEMS.find((each) => each.id === ecosystemId);
  if (!ecosystem) throw new CatervasError(404, `There is no ready-made set named "${ecosystemId}".`);
  const offered = [...ecosystem.skills.core, ...ecosystem.skills.optional];
  const straySkill = chosen.skills.find((name) => !offered.includes(name));
  if (straySkill) throw new CatervasError(400, `The ${ecosystem.title} ready-made set has no skill named "${straySkill}".`);
  return ecosystem;
}

/** The first line of the part of an agent's instructions an ecosystem writes, so it is written only once. */
export function ecosystemHeading(ecosystem: Ecosystem): string {
  return `## ${ecosystem.title} (from the ${ecosystem.title} ready-made set)`;
}

/** Whether instructions hold a set's lines already, also under the heading that they had before December 2026. */
export function hasEcosystemLines(content: string, ecosystem: Ecosystem): boolean {
  return content.includes(ecosystemHeading(ecosystem)) || content.includes(`## ${ecosystem.title} (from the ${ecosystem.title} ecosystem)`);
}

/**
 * The instructions with a set's lines brought up to the skills the agent has now, or null when those lines are not as
 * Catervas wrote them: the person changed them, and they stay the person's.
 */
export function withEcosystemLines(content: string, ecosystem: Ecosystem, has: readonly string[]): string | null {
  const at = content.indexOf(ecosystemHeading(ecosystem));
  if (at === -1) return null;
  const rest = content.slice(at);
  const named = ecosystem.uses.filter(({ skill, when }) => rest.includes(`${skill} ${when}`)).map(({ skill }) => skill);
  const written = ecosystemSection(ecosystem, named);
  if (!rest.startsWith(written) || !/^\s*(\n|$)/.test(rest.slice(written.length))) return null;
  return content.slice(0, at) + ecosystemSection(ecosystem, has) + rest.slice(written.length);
}

/** The part of an agent's instructions that a set writes, for an agent with these skills. */
export function ecosystemSection(ecosystem: Ecosystem, has: readonly string[]): string {
  return `${ecosystemHeading(ecosystem)}\n\n${readyMadeSetLines(ecosystem, has)}`;
}
