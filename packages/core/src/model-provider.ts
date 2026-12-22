/**
 * The provider contract of the Model center (MVP epic, card kcard_1e473866d4). Every model access that Catervas
 * advertises has an adapter with the same four checks, and each check says what it proved. A successful login is
 * never taken for a successful tool call: `authentication` and `toolUse` are separate results, because a key that
 * signs in can still fail to call a tool, and an agent needs tools.
 *
 * Nothing here holds a secret. A check result carries a short detail that is cleaned of the secret before it leaves
 * the adapter, and evidence refers to a run, never to a credential.
 */

/** How an integration talks to its provider. A new protocol joins this list with its own adapter. */
export const MODEL_PROTOCOLS = ["anthropic-messages", "openai-chat", "openrouter", "google-gemini", "oauth-subscription", "openai-compatible-custom"] as const;
export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number];

/** The four things that must be shown for an advertised integration. */
export const CAPABILITY_CHECKS = ["authentication", "toolUse", "renewal", "isolation"] as const;
export type CapabilityCheck = (typeof CAPABILITY_CHECKS)[number];

/**
 * passed: shown with a real call. failed: tried and refused. unsupported: the provider or its terms do not allow it
 * (for example a consumer subscription that forbids third-party access). untested: nobody has run it yet.
 */
export type CheckStatus = "passed" | "failed" | "unsupported" | "untested";

export interface CheckResult {
  check: CapabilityCheck;
  status: CheckStatus;
  /** Plain words for the person, without the secret. At most 240 characters. */
  detail: string;
  /** When it was tried, in milliseconds, or null when it was not. */
  at: number | null;
}

/** The versioned record of what one integration can do in one workspace. */
export interface ModelCapability {
  version: 1;
  workspaceId: string;
  /** The Model center source it describes (or the custom endpoint's id). */
  sourceId: string;
  protocol: ModelProtocol;
  results: Record<CapabilityCheck, CheckResult>;
  /** True only when authentication and toolUse passed. Renewal and isolation must not have failed. */
  usable: boolean;
}

/** What an adapter does. Each method returns a plain outcome and never throws for a refusal. */
export interface ProviderAdapter {
  protocol: ModelProtocol;
  /** Sign in with the secret. Proves the secret is valid and nothing more. */
  authenticate(secret: string): Promise<AdapterOutcome>;
  /** Make one real call that uses a tool, and check the tool was called with the right arguments. */
  callTool(secret: string): Promise<AdapterOutcome>;
  /** For a sign-in that expires: renew it, or report the expiry. Adapters with a plain key say "unsupported". */
  renew(secret: string): Promise<AdapterOutcome>;
  /** Show that this workspace's secret is not used for, or visible to, another workspace. */
  isolation(secret: string, otherWorkspaceSecret: string | null): Promise<AdapterOutcome>;
}

export interface AdapterOutcome {
  status: Exclude<CheckStatus, "untested">;
  detail: string;
}

const DETAIL_MAX = 240;

/** The text with the secret, and any long run of the secret's characters, replaced, and cut short. */
export function cleanOfSecret(text: string, secret: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  if (secret.length >= 6) out = out.split(secret).join("[secret]");
  // A shortened echo of the key, such as "sk-ant-api03-abcd…", is also hidden.
  if (secret.length >= 12) out = out.split(secret.slice(0, 12)).join("[secret]");
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,})/g, "[secret]");
  return out.slice(0, DETAIL_MAX);
}

export function untestedResults(): Record<CapabilityCheck, CheckResult> {
  const none = (check: CapabilityCheck): CheckResult => ({ check, status: "untested", detail: "Not tested yet.", at: null });
  return { authentication: none("authentication"), toolUse: none("toolUse"), renewal: none("renewal"), isolation: none("isolation") };
}

/** Whether the results make the integration usable by an agent: signed in, and a real tool call worked. */
export function isUsable(results: Record<CapabilityCheck, CheckResult>): boolean {
  return (
    results.authentication.status === "passed" &&
    results.toolUse.status === "passed" &&
    results.renewal.status !== "failed" &&
    results.isolation.status !== "failed"
  );
}

/**
 * Run the four checks of an adapter. A login that fails skips the tool call, which then stays untested, so that a
 * bad key is rejected once and clearly. An adapter that throws counts as failed with a cleaned message. The secret
 * never appears in the result.
 */
export async function runCapabilityChecks(
  adapter: ProviderAdapter,
  input: { workspaceId: string; sourceId: string; secret: string; otherWorkspaceSecret?: string | null; now?: () => number },
): Promise<ModelCapability> {
  const now = input.now ?? Date.now;
  const results = untestedResults();
  const run = async (check: CapabilityCheck, work: () => Promise<AdapterOutcome>): Promise<void> => {
    let outcome: AdapterOutcome;
    try {
      outcome = await work();
    } catch (error) {
      outcome = { status: "failed", detail: (error as Error).message || "The check stopped with an error." };
    }
    results[check] = { check, status: outcome.status, detail: cleanOfSecret(outcome.detail, input.secret), at: now() };
  };
  await run("authentication", () => adapter.authenticate(input.secret));
  if (results.authentication.status === "passed") {
    await run("toolUse", () => adapter.callTool(input.secret));
    await run("renewal", () => adapter.renew(input.secret));
    await run("isolation", () => adapter.isolation(input.secret, input.otherWorkspaceSecret ?? null));
  }
  return { version: 1, workspaceId: input.workspaceId, sourceId: input.sourceId, protocol: adapter.protocol, results, usable: isUsable(results) };
}

/** The adapters Catervas knows, by protocol. A provider with a distinct protocol joins here and nowhere else. */
export class ProviderRegistry {
  private readonly adapters = new Map<ModelProtocol, ProviderAdapter>();

  register(adapter: ProviderAdapter): void {
    if (this.adapters.has(adapter.protocol)) throw new Error(`An adapter for ${adapter.protocol} is already registered.`);
    this.adapters.set(adapter.protocol, adapter);
  }

  get(protocol: ModelProtocol): ProviderAdapter | undefined {
    return this.adapters.get(protocol);
  }

  protocols(): ModelProtocol[] {
    return [...this.adapters.keys()];
  }
}

/** One row of the compatibility table that Catervas publishes. */
export interface CompatibilityRow {
  integration: string;
  protocol: ModelProtocol;
  /** The access method the provider officially allows, in plain words. */
  officialAccess: string;
  /** True when a consumer subscription alone cannot work because the provider forbids third-party access. */
  subscriptionBlocked: boolean;
  results: Record<CapabilityCheck, CheckStatus>;
}

/** The advertised integrations. Results stay "untested" until a real check has run; nothing is claimed in advance. */
export const ADVERTISED_INTEGRATIONS: readonly Omit<CompatibilityRow, "results">[] = [
  { integration: "Anthropic API key", protocol: "anthropic-messages", officialAccess: "API key from platform.claude.com", subscriptionBlocked: false },
  { integration: "OpenRouter account", protocol: "openrouter", officialAccess: "API key from openrouter.ai/keys", subscriptionBlocked: false },
  { integration: "OpenAI API key", protocol: "openai-chat", officialAccess: "API key from platform.openai.com", subscriptionBlocked: false },
  { integration: "Google API key", protocol: "google-gemini", officialAccess: "API key from aistudio.google.com", subscriptionBlocked: false },
  { integration: "ChatGPT plan", protocol: "oauth-subscription", officialAccess: "Sign-in that OpenAI's own Codex sign-in flow permits", subscriptionBlocked: false },
  { integration: "Claude subscription", protocol: "oauth-subscription", officialAccess: "Token made with claude setup-token, only where Anthropic's terms allow it", subscriptionBlocked: true },
  { integration: "OpenAI-compatible custom endpoint", protocol: "openai-compatible-custom", officialAccess: "Base URL and key that the endpoint's operator gives", subscriptionBlocked: false },
];

/** The table, with the latest results of each integration where there are any. */
export function compatibilityTable(latest: Record<string, ModelCapability | undefined> = {}): CompatibilityRow[] {
  return ADVERTISED_INTEGRATIONS.map((row) => {
    const found = latest[row.integration];
    const status = (check: CapabilityCheck): CheckStatus => found?.results[check].status ?? "untested";
    return { ...row, results: { authentication: status("authentication"), toolUse: status("toolUse"), renewal: status("renewal"), isolation: status("isolation") } };
  });
}
