/**
 * An agent has no model account of its own (owner, 13 December 2026; MVP epic, card kcard_f6982c9a1b): every key,
 * sign-in and endpoint comes from the workspace's Model center. This checks a request body for an agent, wherever it
 * hides one, so that the service can refuse it however the request arrived, and not only through the dashboard.
 */
const CREDENTIAL_NAME = /(api[_-]?key|apikey|auth[_-]?token|access[_-]?token|refresh[_-]?token|oauth|secret|password|bearer|credential|harnessAccountId|base[_-]?url|endpoint)/i;

export const OWN_MODEL_ACCOUNT_REFUSAL = "An agent has no model account of its own. Add the key to the workspace's Model center, in its Settings.";

/** The name of the first field in the body that gives an agent its own model credential or endpoint, or null. Values are never read out. */
export function ownModelCredentialIn(body: unknown, depth = 0): string | null {
  if (body === null || typeof body !== "object" || depth > 4) return null;
  for (const [name, value] of Object.entries(body as Record<string, unknown>)) {
    const set = value !== null && value !== undefined && value !== "" && value !== false;
    if (set && CREDENTIAL_NAME.test(name)) return name;
    const inner = Array.isArray(value) ? null : ownModelCredentialIn(value, depth + 1);
    if (inner !== null) return inner;
  }
  return null;
}
