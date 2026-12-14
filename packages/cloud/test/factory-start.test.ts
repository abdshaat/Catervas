import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";

// Starting a run from an approved spec on the Cloud host (card kcard_ba550eaf53). The tests' Cloud has no GitHub
// account for the workspace and no tested model key, so every approval here is refused, with the reason, and starts no run.
const worker = (exports as unknown as { default: Fetcher }).default;
async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

describe("approving a spec on the Cloud host", () => {
  it("refuses with the reason when GitHub or the model is not ready, an edited spec, and starts no run", async () => {
    const groupId = (await call("ada", "POST", "/api/groups", { name: "Factory start" })).body.id as string;
    const made = await call("ada", "POST", `/api/groups/${groupId}/items`, { kind: "page", name: "Expenses spec" });
    expect(made.status).toBe(201);
    const revision = (made.body.revision ?? 1) as number;
    const body = { page: "Expenses spec", specRevision: revision, repository: "acme/expenses", branch: "factory/expenses", tests: ["pnpm test"] };
    // The spec revision is right, so the first thing missing is the workspace's GitHub account.
    const answer = await call("ada", "POST", `/api/groups/${groupId}/factory/runs`, body);
    expect(answer.status).toBe(409);
    expect(answer.body.error).toContain("No GitHub account is connected");
    // An edited or wrong revision is refused first, with the revision it is at now.
    const stale = await call("ada", "POST", `/api/groups/${groupId}/factory/runs`, { ...body, specRevision: revision + 5 });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toContain("changed after you read it");
    expect((await call("ada", "GET", `/api/groups/${groupId}/factory/runs`)).body).toEqual([]);
  });

  it("is for an Owner: a stranger cannot approve or list", async () => {
    const groupId = (await call("ada", "POST", "/api/groups", { name: "Factory rights" })).body.id as string;
    expect((await call("bob", "POST", `/api/groups/${groupId}/factory/runs`, {})).status).toBeGreaterThanOrEqual(400);
    expect((await call("bob", "GET", `/api/groups/${groupId}/factory/runs`)).status).toBeGreaterThanOrEqual(400);
  });
});
