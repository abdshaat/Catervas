/**
 * Ecosystems: ready-made bundles of connectors and skills from the library,
 * one for each kind of work, that a person gives to an agent in one step.
 *
 * Each bundle names connectors from CATALOG and skills from the ready-made
 * skills, and nothing else; test/ecosystems.test.ts checks that every name is
 * still in the library. The core part is ticked when the person opens the
 * bundle, and the optional part is left for them to tick, because it depends on
 * which services they already use.
 *
 * Every connector in the core part works the moment it is given: it needs no
 * sign-in, no key and no account, so an agent with only the core part can do
 * the bundle's work at once. A service that needs the person's own account,
 * often a paid one, is in the optional part, and the screen says so beside it.
 * A test checks this, because a bundle whose ticked parts sit unused until
 * someone signs in looks complete but does nothing.
 *
 * The four file skills (pdf, docx, xlsx, pptx) are left out: every agent has them.
 */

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
  connectors: { core: string[]; optional: string[] };
  skills: { core: string[]; optional: string[] };
}

/**
 * An ecosystem as a host lists it in `GET /api/ecosystems`. A host that cannot give some of its parts yet, as the
 * cloud cannot run a program that needs uv, names each such part with why, in words for the person; the screen
 * shows it unticked with those words, and the host refuses it if it is sent anyway.
 */
export interface EcosystemOffer extends Ecosystem {
  notHere?: { connectors: Record<string, string>; skills: Record<string, string> };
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
      "Use an outside service for pictures or video, such as Canva or Replicate, only when you have its connector signed in and the person asked for it; otherwise write the words, describe the picture, or write the script and the shot list.",
      "Never publish, send or spend money without the person's go-ahead: write drafts, and leave new campaigns paused.",
      "Ask before you install a program on the computer, such as ffmpeg or a browser for recording.",
      "Before each piece of work, open the skill that matches it with your Skill tool and follow it: social for a post, image for a picture, video for a video or its script, copywriting for a page or an advert, email-sequence for emails and campaign-plan for a campaign.",
    ].join("\n"),
    connectors: {
      core: ["exa", "fetch", "markitdown"],
      optional: [
        "canva",
        "replicate",
        "cloudinary",
        "buffer",
        "semrush",
        "elevenlabs",
        "hootsuite",
        "meta-ads",
        "klaviyo",
        "brevo",
        "customerio",
        "resend",
        "wordpress",
        "webflow",
        "framer",
        "wix",
        "posthog",
        "mixpanel",
        "bitly",
        "apify",
        "huggingface",
      ],
    },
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
      "Before you change code, open the skill test-driven-development with your Skill tool and follow it; for a bug, open systematic-debugging first; and before you say the work is done, open verification-before-completion.",
    ].join("\n"),
    connectors: {
      core: ["context7", "deepwiki", "grep", "git", "playwright", "chrome-devtools"],
      optional: [
        "sentry",
        "linear",
        "atlassian",
        "gitlab",
        "vercel",
        "netlify",
        "cloudflare",
        "railway",
        "flyio",
        "supabase",
        "neon",
        "dbhub",
        "semgrep",
        "posthog",
        "postman",
        "circleci",
        "buildkite",
        "shadcn",
      ],
    },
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
      "Write in Catervas pages unless you are asked for another place.",
      "Before you write, open the skill that matches the piece with your Skill tool and follow it: doc-coauthoring for a long document and bluf for a short one. Before you hand in a draft, open avoid-ai-writing and copy-editing.",
    ].join("\n"),
    connectors: {
      core: ["fetch", "markitdown", "exa"],
      optional: ["notion", "gitbook", "wordpress", "webflow", "contentful", "sanity", "dropbox", "granola", "gamma"],
    },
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
      "Before you start on a research question, open the skill research with your Skill tool and follow it. Open fact-checking-explainers before you state a finding, and build-evidence-map when your sources disagree.",
    ].join("\n"),
    connectors: {
      core: ["exa", "fetch", "markitdown", "deepwiki", "wolfram", "sequential-thinking", "memory"],
      optional: [
        "tavily",
        "huggingface",
        "firecrawl",
        "perplexity",
        "brave-search",
        "apify",
        "microsoft-learn",
        "aws-knowledge",
        "notion",
      ],
    },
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
      "Before each piece of work, open the skill that matches it with your Skill tool and follow it: billing-run for invoicing, invoice-chase for late payers, close-management, reconciliation and journal-entry for the month-end close, unbilled-work-and-retainers for work not yet billed and retainers, project-profitability for margins and utilization, pass-through-costs for costs billed back to clients, contractor-payments for freelancers, and cash-flow-snapshot for a cash forecast.",
    ].join("\n"),
    connectors: {
      core: ["fetch", "markitdown", "exa"],
      optional: ["harvest", "quickbooks", "stripe", "paypal", "square", "mercury", "ramp", "expensify", "airtable", "notion"],
    },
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
export function chosenEcosystem(ecosystemId: string, chosen: { connectors: string[]; skills: string[] }): Ecosystem {
  const ecosystem = ECOSYSTEMS.find((each) => each.id === ecosystemId);
  if (!ecosystem) throw new CatervasError(404, `There is no ecosystem named "${ecosystemId}".`);
  const offered = {
    connectors: [...ecosystem.connectors.core, ...ecosystem.connectors.optional],
    skills: [...ecosystem.skills.core, ...ecosystem.skills.optional],
  };
  const strayConnector = chosen.connectors.find((name) => !offered.connectors.includes(name));
  if (strayConnector) {
    throw new CatervasError(400, `The ${ecosystem.title} ecosystem has no connector named "${strayConnector}".`);
  }
  const straySkill = chosen.skills.find((name) => !offered.skills.includes(name));
  if (straySkill) throw new CatervasError(400, `The ${ecosystem.title} ecosystem has no skill named "${straySkill}".`);
  return ecosystem;
}

/** The first line of the part of an agent's instructions an ecosystem writes, so it is written only once. */
export function ecosystemHeading(ecosystem: Ecosystem): string {
  return `## ${ecosystem.title} (from the ${ecosystem.title} ecosystem)`;
}
