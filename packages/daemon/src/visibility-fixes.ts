import { createHash } from "node:crypto";
import { z } from "zod";
import type { AiReport } from "./visibility-ai.js";
import type { ReportRow, VisibilityInspection } from "./visibility.js";

/**
 * Visibility's list of fixes (Phase 3, part 1): what to change first, worked out from the numbers Visibility already
 * keeps, with no call to Google, OpenRouter or a model. Four kinds of evidence make a fix, as the specification asks:
 *
 * - a search that shows the site at positions 8 to 20, the closest to Google's first page, typed by a person and not
 *   sent by a program (machineSearch). A search shown only a few times stays in the list, below the busier ones, so
 *   that a young site still gets fixes; a person or agent rejects one that is no use, and it stays rejected;
 * - a buyer question where no AI answer names the product;
 * - a page of the site that an AI answer cites without naming the product;
 * - a page that Google's URL Inspection says is not in Google's results.
 *
 * A fifth kind, "link-chance", is shown apart, on the Links tab (part 5): a page of another site that AI answers cite
 * while they name competitors and not the product. A short, honest note to that page's owner can earn a mention.
 *
 * The agent can also add fixes of its own (owner, 8 December 2026: every draft and outreach note is written in
 * Visibility): "agent-change", a change to a page or file of the site that the agent found, and "link-chance", a page
 * of another site that the agent found. They are kept in visibility_agent_fixes and stay in the list until a person or
 * the agent marks them done or rejected.
 *
 * A fix has a fixed id made from its kind, its site and its subject, so that a person's choice about it (done or
 * rejected) stays with it from week to week. The list is worked out again at each read; only those choices are kept.
 */

export type FixKind = "near-first-page" | "not-named" | "cited-unnamed" | "indexing" | "link-chance" | "agent-change";
export const FIX_STATES = ["new", "drafted", "approved", "rejected", "shipped"] as const;
export type FixState = (typeof FIX_STATES)[number];

export interface FixEvidence {
  /** near-first-page: the search, and how it did in the last 4 full weeks. */
  query?: string;
  position?: number;
  impressions?: number;
  clicks?: number;
  /** not-named and cited-unnamed: the buyer questions, and the AI assistants that answered. */
  questions?: string[];
  models?: string[];
  /** not-named: the competitors that the answers named instead. */
  competitors?: string[];
  /** cited-unnamed and indexing: the page of the site. */
  page?: string;
  /** indexing: Google's words for the page's state, and the page's report in Search Console. */
  coverage?: string;
  link?: string | null;
  /** A fix the agent added itself: the agent's name. */
  addedBy?: string;
}

export interface VisibilityFix {
  id: string;
  kind: FixKind;
  /** The Search Console site, for the fixes that come from Google; null for the fixes that come from AI answers. */
  siteUrl: string | null;
  /** What the fix is about: a search, a buyer question or a page address. */
  subject: string;
  /** What to do, in a few words. */
  title: string;
  /** Why, in one sentence with the numbers. */
  why: string;
  evidence: FixEvidence;
  /** Higher comes first. Only the order means something. */
  score: number;
  state: FixState;
  changedAt: number | null;
  changedBy: string | null;
  /** True when the newest numbers no longer show the evidence; the fix stays because a person chose something for it. */
  old: boolean;
}

/** A person's choice about a fix, as kept, with the fix as it was then, so that it can still be shown later. */
export interface KeptFix {
  id: string;
  kind: FixKind;
  siteUrl: string | null;
  subject: string;
  title: string;
  why: string;
  evidence: FixEvidence;
  state: FixState;
  changedAt: number;
  changedBy: string | null;
}

/** What a person may set on the Fixes tab. "drafted" and "approved" come from the drafts, in a later part. */
export const FixChoiceInput = z.object({ state: z.enum(["new", "rejected", "shipped"]) });

/** A fix the agent added itself, as kept in visibility_agent_fixes. */
export interface AgentFix {
  id: string;
  kind: "agent-change" | "link-chance";
  siteUrl: string | null;
  subject: string;
  title: string;
  why: string;
  addedBy: string;
  addedAt: number;
}

/** What the agent gives to add a fix of its own (add_visibility_fix). */
export const AgentFixInput = z.object({
  kind: z.enum(["page", "link"]),
  page: z.string().trim().min(1).max(500),
  fix: z.string().trim().min(3).max(120),
  why: z.string().trim().min(3).max(400),
  /** True when a person rejected a fix for the same page in the last weeks and this one is a different idea. */
  newIdea: z.boolean().optional(),
});

/** The agent's own fixes as Visibility lists them; they come after an equal fix that the numbers found. */
export function agentFixes(kept: AgentFix[]): Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[] {
  return kept.map((fix) => ({
    id: fix.id,
    kind: fix.kind,
    siteUrl: fix.siteUrl,
    subject: fix.subject,
    title: fix.title,
    why: fix.why,
    evidence: { page: fix.subject, addedBy: fix.addedBy },
    score: 50,
  }));
}

/** At most this many fixes of the kind "near-first-page" for each site, so that one busy site does not fill the list. */
export const NEAR_FIXES_PER_SITE = 10;

/**
 * True for a search that a person did not type as words: one that holds Google's operators with a value straight
 * after the colon, such as "-site:x.com" or "inurl:menu", or that is a web address. Programs that watch the web send
 * such searches, and no page can answer them. Only these leave the list of fixes; the agent still reads every search.
 */
export function machineSearch(query: string): boolean {
  const words = query.trim();
  return /(^|\s)-?(site|inurl|allinurl|intitle|allintitle|intext|allintext|inanchor|filetype|ext|related|cache|info|link|before|after):\S/i.test(words) || /^(https?:\/\/|www\.)\S+$/i.test(words);
}

export function fixId(kind: FixKind, siteUrl: string | null, subject: string): string {
  return `fix_${createHash("sha256").update(`${kind}\n${siteUrl ?? ""}\n${subject.trim().toLowerCase()}`).digest("hex").slice(0, 16)}`;
}

const number = (value: number) => Math.round(value).toLocaleString("en-US");

/** A page address without the scheme and host, as people say it: "/pricing". The site's front page is "/". */
export function pathOf(page: string): string {
  try {
    const url = new URL(page);
    return `${url.pathname}${url.search}` || "/";
  } catch {
    return page;
  }
}

function listWords(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The fixes that one site's Google numbers give. */
export function googleFixes(siteUrl: string, nearFirstPage: ReportRow[], problems: VisibilityInspection[]): Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[] {
  const fixes: Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[] = [];
  const near = nearFirstPage.filter((row) => !machineSearch(row.key)).slice(0, NEAR_FIXES_PER_SITE);
  const most = Math.max(1, ...near.map((row) => row.impressions));
  for (const row of near) {
    fixes.push({
      id: fixId("near-first-page", siteUrl, row.key),
      kind: "near-first-page",
      siteUrl,
      subject: row.key,
      title: `Bring "${row.key}" to Google's first page`,
      why: `Google shows your site at position ${row.position.toFixed(1)} for this search. It showed it ${number(row.impressions)} times in the last 4 full weeks, for ${number(row.clicks)} clicks.`,
      evidence: { query: row.key, position: row.position, impressions: row.impressions, clicks: row.clicks },
      // The most shown searches first, and of two searches shown as often, the one nearer to position 7.
      score: 30 + 40 * (row.impressions / most) + 10 * ((20 - Math.min(20, row.position)) / 12),
    });
  }
  for (const problem of problems) {
    // NEUTRAL covers pages left out on purpose, such as a page that asks not to be indexed, so those come lower.
    const failed = problem.verdict === "FAIL" || problem.verdict === "PARTIAL";
    // A page that answers "not found" cannot go into Google's results as it is: it is either broken or removed, so
    // the fix says to repair it or send its visitors to a page that exists. Its id stays the same, so a choice stays.
    const missing = /not found|404/i.test(problem.coverage);
    const said = `Google's URL Inspection says: "${problem.coverage || problem.verdict}".`;
    fixes.push({
      id: fixId("indexing", siteUrl, problem.page),
      kind: "indexing",
      siteUrl,
      subject: problem.page,
      title: missing ? `Repair or redirect ${pathOf(problem.page)}, which answers "not found"` : `Get ${pathOf(problem.page)} into Google's results`,
      why: missing ? `${said} If the page was removed on purpose, redirect its address to the closest page that exists, or reject this fix.` : said,
      evidence: { page: problem.page, coverage: problem.coverage, link: problem.link },
      score: failed ? 80 : 45,
    });
  }
  return fixes;
}

/** How much a buyer question counts: a question asked just before buying matters most. */
const QUESTION_WEIGHT: Record<string, number> = { buying: 70, comparing: 65, learning: 45 };

/**
 * The fixes that the newest week of AI answers gives. A question about the brand by name is left out, because its
 * answers name the brand by themselves. `onSite` says whether an address is a page of the workspace's site.
 */
export function aiFixes(report: AiReport, onSite: (url: string) => boolean): Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[] {
  const fixes: Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[] = [];
  const cited = new Map<string, { questions: Set<string>; models: Set<string> }>();
  for (const question of report.questions) {
    if (question.kind === "brand" || question.answers.length === 0) continue;
    const named = question.answers.some((answer) => answer.named.length > 0);
    if (!named) {
      const competitors = [...new Set(question.answers.flatMap((answer) => answer.competitors))];
      const models = question.answers.map((answer) => answer.model);
      fixes.push({
        id: fixId("not-named", null, question.text),
        kind: "not-named",
        siteUrl: null,
        subject: question.text,
        title: `Get named for "${question.text}"`,
        why:
          `None of the ${models.length} AI ${models.length === 1 ? "answer" : "answers"} named your product.` +
          (competitors.length > 0 ? ` ${models.length === 1 ? "It" : "They"} named ${listWords(competitors.slice(0, 4))}${competitors.length > 4 ? " and others" : ""} instead.` : ""),
        evidence: { questions: [question.text], models, competitors },
        score: (QUESTION_WEIGHT[question.kind] ?? 50) + Math.min(10, 2 * competitors.length),
      });
    }
    for (const answer of question.answers) {
      if (answer.named.length > 0) continue;
      for (const citation of answer.citations) {
        if (!onSite(citation.url)) continue;
        const page = citation.url.split("#")[0]!;
        const seen = cited.get(page) ?? { questions: new Set<string>(), models: new Set<string>() };
        seen.questions.add(question.text);
        seen.models.add(answer.model);
        cited.set(page, seen);
      }
    }
  }
  // Pages of other sites that answers cite while they name competitors but not the brand: chances for a link.
  const chances = new Map<string, { questions: Set<string>; models: Set<string>; competitors: Set<string> }>();
  for (const question of report.questions) {
    if (question.kind === "brand") continue;
    for (const answer of question.answers) {
      if (answer.named.length > 0 || answer.competitors.length === 0) continue;
      for (const citation of answer.citations) {
        if (onSite(citation.url) || !/^https?:\/\//i.test(citation.url)) continue;
        const page = citation.url.split("#")[0]!;
        const seen = chances.get(page) ?? { questions: new Set<string>(), models: new Set<string>(), competitors: new Set<string>() };
        seen.questions.add(question.text);
        seen.models.add(answer.model);
        for (const name of answer.competitors) seen.competitors.add(name);
        chances.set(page, seen);
      }
    }
  }
  for (const [page, seen] of chances) {
    const questions = [...seen.questions];
    const competitors = [...seen.competitors];
    let host = page;
    try {
      host = new URL(page).hostname.replace(/^www\./, "");
    } catch {
      // The address stays as it was.
    }
    fixes.push({
      id: fixId("link-chance", null, page),
      kind: "link-chance",
      siteUrl: null,
      subject: page,
      title: `Ask ${host} to mention your product`,
      why: `AI assistants cite this page for ${questions.length === 1 ? `"${questions[0]}"` : `${questions.length} buyer questions`}, and their answers name ${listWords(competitors.slice(0, 3))}${competitors.length > 3 ? " and others" : ""}, but not your product.`,
      evidence: { page, questions, models: [...seen.models], competitors },
      score: 40 + Math.min(20, 5 * questions.length) + Math.min(10, 2 * competitors.length),
    });
  }
  for (const [page, seen] of cited) {
    const questions = [...seen.questions];
    fixes.push({
      id: fixId("cited-unnamed", null, page),
      kind: "cited-unnamed",
      siteUrl: null,
      subject: page,
      title: `Make ${pathOf(page)} name your product clearly`,
      why: `AI assistants cite this page for ${questions.length === 1 ? `"${questions[0]}"` : `${questions.length} buyer questions`}, but their answers do not name your product.`,
      evidence: { page, questions, models: [...seen.models] },
      score: 55 + Math.min(10, 2 * questions.length),
    });
  }
  return fixes;
}

/** The order on the Fixes tab: open fixes first, best first; then the ones a person finished or rejected, newest first. */
const STATE_ORDER: Record<FixState, number> = { approved: 0, drafted: 1, new: 2, shipped: 3, rejected: 4 };

/**
 * Join the fixes worked out now with the choices people made. A fix with a choice whose evidence is gone stays, as it
 * was kept, marked old; a fix with no choice whose evidence is gone simply leaves the list.
 */
export function mergeFixes(found: Omit<VisibilityFix, "state" | "changedAt" | "changedBy" | "old">[], kept: KeptFix[]): VisibilityFix[] {
  const choices = new Map(kept.map((each) => [each.id, each]));
  const seen = new Set<string>();
  const fixes: VisibilityFix[] = [];
  for (const fix of found) {
    if (seen.has(fix.id)) continue;
    seen.add(fix.id);
    const choice = choices.get(fix.id);
    fixes.push({ ...fix, state: choice?.state ?? "new", changedAt: choice?.changedAt ?? null, changedBy: choice?.changedBy ?? null, old: false });
  }
  for (const choice of kept) {
    if (seen.has(choice.id) || choice.state === "new") continue;
    fixes.push({ ...choice, score: 0, old: true });
  }
  return fixes.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || (a.state === "new" ? b.score - a.score : (b.changedAt ?? 0) - (a.changedAt ?? 0)) || a.id.localeCompare(b.id));
}
