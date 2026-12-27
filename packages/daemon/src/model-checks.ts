import {
  anthropicAdapter,
  openAiAdapter,
  openRouterAdapter,
  runCapabilityChecks,
  untestedResults,
  type HttpFetch,
  type ModelCapability,
  type ModelSource,
  type ProviderAdapter,
} from "@catervas/core";
import type { ModelCenter } from "./model-center.js";
import { upstreamOf } from "./model-proxy.js";

/** Plain fetch, in the shape the adapters use. */
export const nodeHttp: HttpFetch = async (url, init) => {
  // A development or test copy can name a stand-in on this computer, as for the calls of its agents.
  const response = await fetch(upstreamOf(url), { ...init, signal: AbortSignal.timeout(30_000) });
  return { status: response.status, text: () => response.text() };
};

/** The adapter for a kind of source, or null when Catervas has no check for it yet. A missing check is said, never skipped. */
export function adapterOf(kind: ModelSource["kind"], http: HttpFetch): ProviderAdapter | null {
  if (kind === "anthropic") return anthropicAdapter(http);
  if (kind === "openai") return openAiAdapter(http);
  if (kind === "openrouter") return openRouterAdapter(http);
  return null;
}

/** How long saving a key waits for its maker. */
const SAVE_CHECK_MS = 5_000;

/**
 * Ask a key's maker whether the key signs in, as the first step of the connection test does. It costs no model tokens.
 * "unchecked" means that the maker did not say: it could not be reached, was too slow, or answered with a limit or a
 * fault of its own. Null when Catervas has no test for this kind.
 */
export async function checkKey(kind: ModelSource["kind"], secret: string, http: HttpFetch = nodeHttp): Promise<"passed" | "refused" | "unchecked" | null> {
  const adapter = adapterOf(kind, http);
  if (adapter === null) return null;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"unchecked">((resolve) => (timer = setTimeout(resolve, SAVE_CHECK_MS, "unchecked")));
  const asked = adapter.authenticate(secret).then(
    (outcome) => (outcome.status === "passed" ? "passed" : outcome.refused ? "refused" : "unchecked"),
    () => "unchecked" as const,
  );
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run the connection test of one source of a Model center (an agent's own since 20 December 2026) and keep the result
 * with the source. The secret is read from the vault only here, goes only to its maker's address, and is cleaned from
 * every word of the result. `centerIds` are the Model centers that the isolation check compares with; `workspaceId`
 * names the workspace in the result, the Model center's own id when left out.
 */
export async function testModelSource(
  center: ModelCenter,
  centerId: string,
  centerIds: string[],
  sourceId: string,
  http: HttpFetch = nodeHttp,
  now: () => number = Date.now,
  workspaceId: string = centerId,
): Promise<ModelCapability> {
  const source = center.read(centerId).sources.find((each) => each.id === sourceId);
  const secret = center.secretOf(centerId, sourceId);
  const adapter = source ? adapterOf(source.kind, http) : null;
  let result: ModelCapability;
  if (!source || adapter === null) {
    const results = untestedResults();
    results.authentication = { check: "authentication", status: "unsupported", detail: "Catervas has no connection test for this kind of access yet, so it is not shown to work.", at: now() };
    result = { version: 1, workspaceId, sourceId, protocol: "oauth-subscription", results, usable: false };
  } else {
    // A key that another workspace's agent holds too is flagged by the isolation check.
    const duplicate = center.secretsOfOthers(centerId, centerIds, source.kind).find((other) => other === secret) ?? null;
    result = await runCapabilityChecks(adapter, { workspaceId, sourceId, secret, otherWorkspaceSecret: duplicate, now });
  }
  const signIn = result.results.authentication;
  if (source && signIn.status === "failed" && !signIn.refused) {
    // The maker did not say, so the key is not called wrong. An earlier refusal stands.
    center.setKeyState(centerId, sourceId, source.keyState === "refused" ? "refused" : "unchecked", true);
    return result;
  }
  center.setCapability(centerId, sourceId, result);
  if (signIn.status === "passed" || signIn.refused) center.setKeyState(centerId, sourceId, signIn.refused ? "refused" : null);
  return result;
}
