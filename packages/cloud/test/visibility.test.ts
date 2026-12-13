import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { services } from "./worker.js";

const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any; text: string; headers: Headers }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    redirect: "manual",
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

/** A workspace of Ada's with Bo in it as a Member. */
async function workspace(name: string): Promise<string> {
  const groupId = (await call("ada", "POST", "/api/groups", { name })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  return groupId;
}

/** The address a sign-in page sends the browser back to, read from the page's own address. */
function returnAddress(url: string, parameter: string): URL {
  const back = new URL(url).searchParams.get(parameter);
  if (!back) throw new Error(`No ${parameter} in ${url}`);
  return new URL(back);
}

// The owner found on 6 December 2026 that Visibility was offered only on a person's own computer, and asked to take
// it to production.
describe("Visibility in the cloud", () => {
  it("is offered, and answers its routes inside the workspace with the same rights as on a person's own computer", async () => {
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ visibility: true });
    const groupId = await workspace("Visibility here");
    const view = await call("bo", "GET", `/api/groups/${groupId}/visibility`);
    expect(view.status).toBe(200);
    // Catervas's relay has no Google app in this test, and the cloud offers no apps of a person's own.
    expect(view.body.google).toMatchObject({ connected: false, way: "none" });
    expect(view.body.ai).toMatchObject({ connected: false });
    // The route to Claude through the workspace's agent is not offered in the cloud.
    expect(view.body.ai.claude.available).toBe(false);

    // A Member writes the brand; only an Owner connects a service.
    const saved = await call("bo", "PUT", `/api/groups/${groupId}/visibility/brand`, { name: "Acme Tea", otherNames: ["acme.example"], competitors: ["Other Tea"] });
    expect(saved.status).toBe(200);
    expect((await call("bo", "POST", `/api/groups/${groupId}/visibility/openrouter`)).status).toBe(403);
    expect((await call("bo", "POST", `/api/groups/${groupId}/visibility/connect`)).status).toBe(403);
    // Someone outside the workspace reaches nothing of it.
    expect((await call("cy", "GET", `/api/groups/${groupId}/visibility`)).status).toBe(403);
  });

  it("connects OpenRouter with the browser coming back inside the workspace, once", async () => {
    const groupId = await workspace("Visibility OpenRouter");
    const begun = await call("ada", "POST", `/api/groups/${groupId}/visibility/openrouter`);
    expect(begun.status).toBe(200);
    expect(begun.body.url).toMatch(/^https:\/\/openrouter\.test\/auth\?/);
    const back = returnAddress(begun.body.url, "callback_url");
    expect(back.origin).toBe("https://catervas.test");
    expect(back.pathname).toMatch(new RegExp(`^/api/groups/${groupId}/visibility/openrouter/back/[\\w-]+$`));

    // Only an Owner's browser completes it, and only with OpenRouter's code.
    expect((await call("bo", "GET", `${back.pathname}?code=good-code`)).status).toBe(403);
    services.openRouterAsks.length = 0;
    const done = await call("ada", "GET", `${back.pathname}?code=good-code`);
    expect(done.status).toBe(200);
    expect(done.text).toContain("OpenRouter is connected to Visibility");
    expect(services.openRouterAsks).toHaveLength(1);
    expect(services.openRouterAsks[0]).toMatchObject({ code: "good-code", code_challenge_method: "S256" });
    expect((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body.ai).toMatchObject({ connected: true, keyWay: "sign-in" });
    // The key never reaches the dashboard.
    expect(JSON.stringify((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body)).not.toContain("sk-or-v1");

    // The same state again is refused: it was good once.
    const again = await call("ada", "GET", `${back.pathname}?code=good-code`);
    expect(again.text).toContain("Not connected");
  });

  it("signs in to Google's Search Console through Catervas's sign-in relay, back to the workspace", async () => {
    services.relayApps = { google: true, cloudflare: false };
    try {
      const groupId = await workspace("Visibility Google");
      expect((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body.google.way).toBe("relay");
      const begun = await call("ada", "POST", `/api/groups/${groupId}/visibility/connect`);
      expect(begun.status).toBe(200);
      const start = new URL(begun.body.url);
      expect(start.origin + start.pathname).toBe("https://auth.catervas.com/start");
      expect(start.searchParams.get("provider")).toBe("google");
      expect(start.searchParams.get("scope")).toContain("webmasters.readonly");
      const back = new URL(start.searchParams.get("return")!);
      expect(back.href).toBe(`https://catervas.test/api/groups/${groupId}/oauth/callback`);

      // The relay sends the browser back with its one-time hand-over code and the state; a Member's browser cannot use it.
      const state = start.searchParams.get("state")!;
      expect((await call("bo", "GET", `${back.pathname}?state=${state}&code=relay-code`)).status).toBe(403);
      services.relayCollects.length = 0;
      const done = await call("ada", "GET", `${back.pathname}?state=${state}&code=relay-code`);
      expect(done.text).toContain("Google Search Console is now signed in");
      expect(services.relayCollects).toHaveLength(1);
      expect((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body.google).toMatchObject({ connected: true });

      // From then on the workspace wakes now and then to read its numbers, with no timer of its own.
      const kept = await wakes(groupId);
      expect(kept.map((wake) => wake.key)).toEqual(["tick"]);
      expect(kept[0]!.at).toBeGreaterThan(Date.now());
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });

  it("connects a person's own WordPress account by a pasted application password, never through an address", async () => {
    const groupId = await workspace("Visibility WordPress");
    const site = await call("ada", "PUT", `/api/groups/${groupId}/visibility/publishing`, { way: "wordpress", siteUrl: "https://wp.test" });
    expect(site.status).toBe(200);
    // WordPress would send the new password back in the address, which the cloud's request log keeps.
    expect((await call("ada", "GET", `/api/groups/${groupId}/visibility/wordpress`)).body).toMatchObject({ browserSignIn: false, me: null });
    const begun = await call("ada", "POST", `/api/groups/${groupId}/visibility/wordpress/connect`);
    expect(begun.status).toBe(400);
    expect(begun.body.error).toContain("application password");

    const pasted = await call("ada", "PUT", `/api/groups/${groupId}/visibility/wordpress/account`, { user: "ada", password: "abcd efgh ijkl mnop qrst uvwx" });
    expect(pasted.status).toBe(200);
    expect(services.wordpressChecks).toContain("ada:abcdefghijklmnopqrstuvwx");
    expect(pasted.body.me).toMatchObject({ name: "Ada Writer", canPublish: true });
    expect(JSON.stringify(pasted.body)).not.toContain("abcd");
    // Each person connects their own account: Bo has none.
    expect((await call("bo", "GET", `/api/groups/${groupId}/visibility/wordpress`)).body.me).toBeNull();
  });

  it("does not wake a workspace that only looked at Visibility", async () => {
    const groupId = await workspace("Visibility looked at");
    expect((await call("ada", "GET", `/api/groups/${groupId}/visibility`)).status).toBe(200);
    expect(await wakes(groupId)).toEqual([]);
  });

  it("reads Google's numbers, asks the AI assistants to the end, and drafts and publishes a post as a pull request", async () => {
    services.relayApps = { google: true, cloudflare: false };
    try {
      const groupId = await workspace("Visibility end to end");
      await call("ada", "POST", "/api/agents", { name: "Writer", harness: { id: "goose" }, groupId });
      await googleSignedIn(groupId);

      // The sites Google lists, chosen, then read: the numbers and the report come from the stand-in Search Console.
      expect((await call("ada", "GET", `/api/groups/${groupId}/visibility/google-sites`)).body).toMatchObject([{ siteUrl: "https://acme.example/" }]);
      services.searchAsks.length = 0;
      const chosen = await call("ada", "PUT", `/api/groups/${groupId}/visibility/sites`, { sites: ["https://acme.example/"] });
      expect(chosen.status).toBe(200);
      // Choosing the sites starts the first reading in the object, without waiting for it.
      const reportPath = `/api/groups/${groupId}/visibility/report?site=${encodeURIComponent("https://acme.example/")}`;
      let report = await call("ada", "GET", reportPath);
      for (let tries = 0; tries < 50 && !JSON.stringify(report.body ?? "").includes("acme tea"); tries++) {
        await new Promise((done) => setTimeout(done, 100));
        report = await call("ada", "GET", reportPath);
      }
      expect(services.searchAsks.some((ask) => ask.endsWith("/searchAnalytics/query"))).toBe(true);
      expect(report.status).toBe(200);
      expect(JSON.stringify(report.body)).toContain("acme tea");

      // Ask now, with OpenRouter connected, a brand and questions, runs to its end in the workspace's object.
      await openRouterConnected(groupId);
      await call("ada", "PUT", `/api/groups/${groupId}/visibility/brand`, { name: "Acme Tea", otherNames: ["acme.example"], competitors: ["Other Tea"] });
      expect((await call("ada", "PUT", `/api/groups/${groupId}/visibility/questions`, { questions: [{ text: "Where can I buy green tea online?", kind: "buying" }] })).status).toBe(200);
      services.openRouterChats = 0;
      expect((await call("ada", "POST", `/api/groups/${groupId}/visibility/ask`)).status).toBe(200);
      for (let tries = 0; tries < 50 && (await call("ada", "GET", `/api/groups/${groupId}/visibility`)).body.ai.running; tries++) await new Promise((done) => setTimeout(done, 100));
      expect(services.openRouterChats).toBeGreaterThan(0);
      const answers = await call("ada", "GET", `/api/groups/${groupId}/visibility/answers`);
      expect(JSON.stringify(answers.body)).toContain("Acme Tea is a good choice");

      // A fix from Google's numbers, drafted by the workspace's agent and published as a pull request through the
      // workspace's own GitHub sign-in.
      const fixes = (await call("ada", "GET", `/api/groups/${groupId}/visibility/fixes`)).body as { id: string; kind: string }[];
      const near = fixes.find((fix) => fix.kind === "near-first-page");
      expect(near).toBeDefined();
      const asked = await call("ada", "POST", `/api/groups/${groupId}/visibility/fixes/${near!.id}/draft`, { kind: "blog" });
      expect(asked.status).toBe(200);
      const draftId = (asked.body.drafts as { id: string }[])[0]!.id;
      const words = Array.from({ length: 180 }, (_, index) => `word${index}`).join(" ");
      await runInDurableObject(stubOf(groupId), async (instance) => {
        const visibility = await (instance as unknown as { visibility(): Promise<{ saveDraft(caller: unknown, args: unknown): unknown }> }).visibility();
        visibility.saveDraft({ groupId, agentName: "Writer" }, { draft: draftId, title: "Green tea online", description: "Where to buy green tea online.", slug: "green-tea-online", markdown: `# Green tea online\n\n${words}` });
      });
      await gitHubSignedIn(groupId);
      const where = await call("ada", "PUT", `/api/groups/${groupId}/visibility/publishing`, { way: "github", repo: "acme/docs", folder: "content/blog" });
      expect(where.status).toBe(200);
      services.gitHubWrites.length = 0;
      const published = await call("ada", "POST", `/api/groups/${groupId}/visibility/drafts/${draftId}/publish`);
      expect(published.status).toBe(200);
      expect(services.gitHubWrites).toEqual(expect.arrayContaining(["POST /git/refs", "PUT /contents/content/blog/green-tea-online.md", "POST /pulls"]));
      expect(JSON.stringify(published.body)).toContain("https://github.test/acme/docs/pull/7");

      // The alarm's look at what is due runs Visibility's own tick, and asks to be woken again.
      await runInDurableObject(stubOf(groupId), async (instance) => {
        const store = (instance as unknown as { workspace: { store: { setWakeup(scope: string, key: string, at: number): void } } }).workspace.store;
        store.setWakeup("visibility", "tick", Date.now() - 1);
        await (instance as unknown as { alarm(): Promise<void> }).alarm();
      });
      const next = await wakes(groupId);
      expect(next.map((wake) => wake.key)).toEqual(["tick"]);
      expect(next[0]!.at).toBeGreaterThan(Date.now() + 5 * 60_000);
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });
});

const stubOf = (groupId: string) => env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));

/** The workspace's Visibility wake-ups, as its object keeps them. */
async function wakes(groupId: string): Promise<{ key: string; at: number }[]> {
  return runInDurableObject(stubOf(groupId), async (instance) =>
    (instance as unknown as { workspace: { store: { wakeups(scope: string): { key: string; at: number }[] } } }).workspace.store.wakeups("visibility"),
  );
}

/** Sign the workspace in to Google through the stand-in relay, as an Owner's browser does. */
async function googleSignedIn(groupId: string): Promise<void> {
  const start = new URL((await call("ada", "POST", `/api/groups/${groupId}/visibility/connect`)).body.url);
  const back = new URL(start.searchParams.get("return")!);
  expect((await call("ada", "GET", `${back.pathname}?state=${start.searchParams.get("state")}&code=relay-code`)).status).toBe(200);
}

/** Connect OpenRouter as an Owner's browser does. */
async function openRouterConnected(groupId: string): Promise<void> {
  const begun = await call("ada", "POST", `/api/groups/${groupId}/visibility/openrouter`);
  const back = returnAddress(begun.body.url, "callback_url");
  expect((await call("ada", "GET", `${back.pathname}?code=good-code`)).status).toBe(200);
}

/** Sign the workspace in to GitHub with the stand-in device code. */
async function gitHubSignedIn(groupId: string): Promise<void> {
  const begun = await call("ada", "POST", `/api/groups/${groupId}/github/sign-in`);
  services.tokenAsks = 0;
  await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`);
  expect((await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`)).body.status).toBe("done");
}
