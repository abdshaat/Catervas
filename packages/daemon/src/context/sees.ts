import type { RouteRequest, RouteTable } from "../routes.js";
import { CONTEXT_HOME, type ContextHome } from "./delivery.js";

/*
 * "What Cato sees" in the Context center (epic kcard_00f632befa, task kcard_ec7984829a): for a conversation that runs
 * now, the parts of Cato's context and their size, from Goose's own context report.
 *
 * goose-acp 1.62.0 answers the ACP request `_goose/unstable/context/report` with the request it would send the model
 * next, cut into segments, each with its tokens counted by Goose's own tokenizer (o200k). It makes no call to the
 * model (real goose-acp 1.62.0 with a made-up key, 15 December 2026). Goose puts every instruction file into one
 * segment, "Hint files", so the report alone cannot tell the project description, the memory and the code map apart.
 * Catervas divides that segment's count by each file's share of its characters, from the texts it delivered
 * (`CatoSeesHost.delivered`), and the rest of the segment is "Other instruction files" (Catervas's note, AGENTS.md). These
 * three counts are estimates, and the view says so.
 *
 * Nothing here is kept: each call asks Goose again, so a conversation that stopped shows no old numbers.
 */

/** Goose's answer, as goose-acp 1.62.0 sends it (crates/goose-acp-types custom_requests.rs). */
export interface GooseContextReport {
  model?: { provider?: string; modelName?: string; contextLimit?: number };
  totalTokens?: number;
  segments?: { category?: string; label?: string; source?: string; tokenCount?: number; contentPreview?: string }[];
  providerManagesContext?: boolean;
  autoCompactionPending?: boolean;
}

/** A conversation of a Cato agent of the workspace whose program has it open now. */
export interface CatoSeesConversation {
  agentId: string;
  agentName: string;
  sessionId: string;
  title: string | null;
  /** A turn is going in it now. */
  busy: boolean;
}

export type CatoSeesPartKey = "project" | "memory" | "codemap" | "instructions" | "base" | "skills" | "extensions" | "tools" | "conversation" | "other";

/** One row of the view: a part of Cato's context and its tokens. */
export interface CatoSeesPart {
  key: CatoSeesPartKey;
  label: string;
  tokens: number;
  /** The count is Catervas's share of Goose's count for all instruction files, not Goose's own count. */
  estimate?: true;
  /** The file was delivered empty or not at all, so Cato does not read it. */
  empty?: true;
}

export type CatoSeesReport =
  /** The conversation is not open in the agent's program now: no numbers. */
  | { state: "ended" }
  /** The program could not give a report, with the reason in words. */
  | { state: "cannot"; reason: string }
  | {
      state: "report";
      model: string | null;
      contextLimit: number | null;
      totalTokens: number;
      /** The three context files first, then the rest of the request; the tokens add up to `totalTokens`. */
      parts: CatoSeesPart[];
      /** Goose will shorten the conversation before its next call to the model. */
      shortensNext: boolean;
    };

/** The words when Cato runs on a model service that keeps the conversation itself, such as Claude Code. */
export const PROVIDER_KEEPS_CONTEXT =
  "Cato runs on a model service that keeps the conversation itself (a Claude subscription through Claude Code), so Cato cannot count its parts.";
export const NO_REPORT = "Cato's program gave no report for this conversation. It possibly runs a version older than this view.";

const HINTS_LABEL = "Hint files";
const MORE_CHARS = /… \(\+(\d+) more chars\)$/;

/** The number of characters as Goose counts them (Unicode scalar values, as Rust's `chars().count()`). */
function chars(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

function tokensOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

const KIND_OF_CATEGORY: Record<string, { key: CatoSeesPartKey; label: string }> = {
  system_prompt: { key: "base", label: "Cato's own instructions" },
  extension_instructions: { key: "extensions", label: "Instructions of Cato's tools" },
  tool_definitions: { key: "tools", label: "Tool descriptions" },
  turn_context: { key: "conversation", label: "The conversation so far" },
  compaction_summary: { key: "conversation", label: "The conversation so far" },
  messages: { key: "conversation", label: "The conversation so far" },
};

/**
 * Turn Goose's report into the view's rows. `delivered` is what Catervas writes into the agent's home folder
 * (`contextHomeFiles`), from which the three context files are found. Pure, for both hosts and the tests.
 */
export function catoSeesReport(raw: unknown, delivered: Pick<ContextHome, "write">): CatoSeesReport {
  if (!raw || typeof raw !== "object") return { state: "cannot", reason: NO_REPORT };
  const report = raw as GooseContextReport;
  if (report.providerManagesContext === true) return { state: "cannot", reason: PROVIDER_KEEPS_CONTEXT };
  const segments = Array.isArray(report.segments) ? report.segments : [];
  const content = (path: string) => delivered.write.find((file) => file.path === path)?.content ?? "";
  const files = [
    { key: "project" as const, label: "Project description", text: content(CONTEXT_HOME.project) },
    { key: "memory" as const, label: "Memory", text: content(CONTEXT_HOME.memory) },
    { key: "codemap" as const, label: "Code map", text: content(CONTEXT_HOME.codemap) },
  ];

  const hints = segments.find((segment) => segment.category === "additional_instructions" && segment.label === HINTS_LABEL);
  const hintTokens = tokensOf(hints?.tokenCount);
  const preview = typeof hints?.contentPreview === "string" ? hints.contentPreview : "";
  const cut = preview.match(MORE_CHARS);
  // Goose cuts its preview at 2,000 characters and says how many more there are, so the length is known either way.
  const hintChars = cut ? chars(preview.slice(0, cut.index)) + Number(cut[1]) : chars(preview);
  const parts: CatoSeesPart[] = [];
  let shared = 0;
  for (const file of files) {
    // A whole preview shows which files Goose read; a cut one cannot, and the file is taken as read.
    const read = file.text !== "" && (cut !== null || preview.includes(file.text.trimEnd()));
    const tokens = read && hintChars > 0 ? Math.min(hintTokens - shared, Math.round((hintTokens * chars(file.text)) / hintChars)) : 0;
    shared += tokens;
    parts.push({ key: file.key, label: file.label, tokens, estimate: true, ...(!read && { empty: true as const }) });
  }
  parts.push({ key: "instructions", label: "Other instruction files", tokens: Math.max(0, hintTokens - shared), estimate: true });

  const rest = new Map<CatoSeesPartKey, CatoSeesPart>();
  const add = (key: CatoSeesPartKey, label: string, tokens: number) => {
    const row = rest.get(key);
    if (row) row.tokens += tokens;
    else rest.set(key, { key, label, tokens });
  };
  for (const segment of segments) {
    if (segment === hints) continue;
    const tokens = tokensOf(segment.tokenCount);
    if (segment.category === "additional_instructions") {
      if (segment.label === "skills") add("skills", "Skills list", tokens);
      else add("instructions", "Other instruction files", tokens);
      continue;
    }
    const kind = KIND_OF_CATEGORY[segment.category ?? ""] ?? { key: "other" as const, label: "Other" };
    add(kind.key, kind.label, tokens);
  }
  const instructions = rest.get("instructions");
  if (instructions) {
    parts[parts.length - 1]!.tokens += instructions.tokens;
    rest.delete("instructions");
  }
  parts.push(...rest.values());
  const totalTokens = tokensOf(report.totalTokens) || parts.reduce((sum, part) => sum + part.tokens, 0);
  const limit = tokensOf(report.model?.contextLimit);
  return {
    state: "report",
    model: typeof report.model?.modelName === "string" && report.model.modelName !== "" ? report.model.modelName : null,
    contextLimit: limit > 0 ? limit : null,
    totalTokens,
    parts,
    shortensNext: report.autoCompactionPending === true,
  };
}

export interface CatoSeesHost {
  /**
   * The Cato agents of this workspace that the caller may see, each with its conversations open now. An agent of
   * another workspace is never given, whatever the caller may see elsewhere.
   */
  conversations(groupId: string, request: RouteRequest): Promise<CatoSeesConversation[]>;
  /**
   * Goose's report for one conversation, or null when the agent is not one of this workspace's Cato agents that the
   * caller may see, or the conversation is not open in its program now. `undefined` is a runner with no answer.
   */
  report(groupId: string, agentId: string, sessionId: string, request: RouteRequest): Promise<unknown | null>;
  /**
   * The three context files as the agent reads them now: on the installed version from its home folder, which Catervas
   * writes only at a start and before a conversation, so that a change since then is not counted; in the cloud, from
   * the store (`contextHomeFiles`), because the files are in the container.
   */
  delivered(groupId: string, agentId: string): Pick<ContextHome, "write">;
}

type Params = { id: string };
type InConversation = Params & { agentId: string; sessionId: string };

/** The routes of "What Cato sees", the same on both hosts. Their rights are in ROUTE_ACCESS (access.ts). */
export function registerCatoSeesRoutes(routes: RouteTable, host: CatoSeesHost): void {
  routes.get<{ Params: Params }>("/api/workspaces/:id/context/sees", async (request) => ({
    conversations: await host.conversations(request.params.id, request),
  }));
  routes.get<{ Params: InConversation }>("/api/workspaces/:id/context/sees/:agentId/:sessionId", async (request): Promise<CatoSeesReport> => {
    const { id, agentId, sessionId } = request.params;
    let raw: unknown;
    try {
      raw = await host.report(id, agentId, sessionId, request);
    } catch (error) {
      return { state: "cannot", reason: `Cato's program did not give its numbers. It said: ${(error as Error).message}` };
    }
    if (raw === null) return { state: "ended" };
    return catoSeesReport(raw, host.delivered(id, agentId));
  });
}
