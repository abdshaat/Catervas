import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { ProxyProps } from "../src/proxy.js";
import { services } from "./worker.js";

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

/**
 * Since 13 December 2026 a person reads no mail in Catervas (the Email tab left), so the tests read what the workspace
 * kept as its agents do: a new agent of the workspace calls the domain mail tools through the proxy.
 */
async function agentTool(groupId: string, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const created = await call("ada", "POST", "/api/agents", { name: `Reader ${name}`, harness: { id: "goose" }, groupId, approvals: "auto-all" });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const answer = await proxyFor({ agentId: created.body.id as string, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = ((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  return JSON.parse(text);
}

async function call(who: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any; text: string }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    redirect: "manual",
    headers: { ...(who && { [STAND_IN_HEADER]: who }), ...(body !== undefined && { "content-type": "application/json" }), ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, body: parsed, text };
}

/** A workspace of Ada's with Bo in it as a Member. */
async function workspace(name: string): Promise<string> {
  const groupId = (await call("ada", "POST", "/api/groups", { name })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  return groupId;
}

/** The person opens Cloudflare's confirmation link for a Catervas address. */
function confirm(address: string): void {
  for (const each of services.cloudflare.destinations.values()) if (each.email === address) each.verified = "2026-12-09T00:00:00Z";
}

const email = (subject: string) => ["From: Dana <dana@example.com>", "To: support@agents.acme.com", `Subject: ${subject}`, "Content-Type: text/plain", "", `About ${subject}.`, ""].join("\r\n");

// The owner found on 6 December 2026 that email was offered only on a person's own computer, and chose how
// the cloud hears of new mail: the mailbox sends a notice at once. Since 8 December 2026 the mailbox is at the Catervas
// mail Worker, and the person's alias rules forward to the workspace's Catervas address.
describe("email with a workspace's own domains in the cloud", () => {
  it("signs in to Cloudflare through the relay, makes the mailbox with the push address, and collects each email on its notice", async () => {
    services.relayApps = { google: false, cloudflare: true };
    try {
      expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ email: true });
      const groupId = await workspace("Mail here");
      // The Outlook part is not offered in the cloud; the domains part is.
      expect((await call("bo", "GET", `/api/groups/${groupId}/email`)).body).toMatchObject({ offered: false, signedIn: false });
      expect((await call("bo", "GET", `/api/groups/${groupId}/email/domains`)).body).toMatchObject({ offered: true, signedIn: false, domains: [] });

      // Only an Owner signs the workspace in, and the browser comes back inside the workspace.
      expect((await call("bo", "POST", `/api/groups/${groupId}/email/domains/sign-in`)).status).toBe(403);
      const begun = await call("ada", "POST", `/api/groups/${groupId}/email/domains/sign-in`);
      expect(begun.status).toBe(200);
      const start = new URL(begun.body.url);
      expect(start.origin + start.pathname).toBe("https://auth.catervas.com/start");
      expect(start.searchParams.get("provider")).toBe("cloudflare");
      const back = new URL(start.searchParams.get("return")!);
      expect(back.href).toBe(`https://catervas.test/api/groups/${groupId}/oauth/callback`);
      const done = await call("ada", "GET", `${back.pathname}?state=${start.searchParams.get("state")}&code=relay-code`);
      expect(done.text).toContain("Cloudflare");
      expect((await call("ada", "GET", `/api/groups/${groupId}/email/domains`)).body.signedIn).toBe(true);

      // Adding a domain makes the workspace's mailbox at the Catervas mail Worker, told where to send its notices, and
      // adds its Catervas address as a forward address of the person's account, which waits for the person's confirmation.
      const added = await call("ada", "POST", `/api/groups/${groupId}/email/domains`, { name: "agents.acme.com" });
      expect(added.status).toBe(201);
      const box = [...services.mail.boxes.values()].find((each) => each.push?.includes(groupId))!;
      expect(box.push).toMatch(new RegExp(`^https://catervas\\.test/api/mail-in/${groupId}/[\\w-]{16,}$`));
      expect(added.body.domains[0]).toMatchObject({ name: "agents.acme.com", status: "ready", live: true, confirm: { address: box.address, link: null } });
      expect([...services.cloudflare.destinations.values()]).toContainEqual({ email: box.address, verified: null });
      // An alias waits for the confirmation.
      const early = await call("ada", "POST", `/api/groups/${groupId}/email/domains/${added.body.domains[0].id}/aliases`, { name: "support", readers: null });
      expect(early.status).toBe(409);
      expect(early.text).toContain("confirmation link");
      confirm(box.address);
      const alias = await call("ada", "POST", `/api/groups/${groupId}/email/domains/${added.body.domains[0].id}/aliases`, { name: "support", readers: null });
      expect(alias.status).toBe(201);
      expect(alias.body.domains[0].confirm).toBeNull();
      expect([...services.cloudflare.rules.values()]).toContainEqual({ zone: "zone-acme", address: "support@agents.acme.com", forwardTo: box.address });

      // An email arrives: the mailbox keeps it and sends its notice, with no sign-in, only the push token in the path.
      const tag = [...services.mail.boxes.entries()].find(([, each]) => each === box)![0];
      services.mail.waiting.set("m-1", { tag, to: "support@agents.acme.com", from: "dana@example.com", at: Date.now(), raw: email("The invoice") });
      const path = new URL(box.push!).pathname;
      expect((await call(null, "POST", `/api/mail-in/${groupId}/wrong-token-of-enough-length`, { type: "new", id: "m-1" })).status).toBe(401);
      expect((await call(null, "POST", path.replace(groupId, "grp_nothere"), {})).status).toBe(401);
      expect(services.mail.waiting.has("m-1")).toBe(true);
      expect((await call(null, "POST", path, { type: "new", id: "m-1" })).status).toBe(204);
      // Collected and deleted from the mailbox at once.
      expect(services.mail.waiting.has("m-1")).toBe(false);
      const list = await agentTool(groupId, "list_domain_emails", { alias: "support@agents.acme.com" });
      expect(list.emails).toEqual([expect.objectContaining({ subject: "The invoice", alias: "support@agents.acme.com" })]);
      const read = await agentTool(groupId, "read_domain_email", { email: list.emails[0].id });
      expect(read.text).toContain("About The invoice.");
      // Nobody reads the mail through the dashboard any more: the routes for it are gone (13 December 2026).
      const aliasId = (await call("ada", "GET", `/api/groups/${groupId}/email/domains`)).body.domains[0].aliases[0].id as string;
      expect((await call("ada", "GET", `/api/groups/${groupId}/email/aliases/${aliasId}/messages`)).status).toBe(404);
      expect((await call("ada", "GET", `/api/groups/${groupId}/email/domain-messages/${list.emails[0].id}`)).status).toBe(404);
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });

  it("keeps a large email within what a cloud object's row can hold", async () => {
    services.relayApps = { google: false, cloudflare: true };
    try {
      const groupId = await workspace("Large mail");
      const begun = await call("ada", "POST", `/api/groups/${groupId}/email/domains/sign-in`);
      const start = new URL(begun.body.url);
      await call("ada", "GET", `/api/groups/${groupId}/oauth/callback?state=${start.searchParams.get("state")}&code=relay-code`);
      const added = await call("ada", "POST", `/api/groups/${groupId}/email/domains`, { name: "big.acme.com" });
      const [tag, box] = [...services.mail.boxes.entries()].find(([, each]) => each.push?.includes(groupId))!;
      confirm(box.address);
      await call("ada", "POST", `/api/groups/${groupId}/email/domains/${added.body.domains[0].id}/aliases`, { name: "files", readers: null });
      const words = "word ".repeat(700_000);
      services.mail.waiting.set("m-big", { tag, to: "files@big.acme.com", from: "dana@example.com", at: Date.now(), raw: email("A long one").replace("About A long one.", words) });
      expect((await call(null, "POST", new URL(box.push!).pathname, {})).status).toBe(204);
      expect(services.mail.waiting.has("m-big")).toBe(false);
      const list = await agentTool(groupId, "list_domain_emails");
      expect(list.emails).toHaveLength(1);
      const read = await agentTool(groupId, "read_domain_email", { email: list.emails[0].id });
      // The email of 3.5 MB is kept without its raw form, which a row of 2 MB cannot hold, and with the start of its text.
      expect(read.subject).toBe("A long one");
      expect(read.text.length).toBeLessThan(450_000);
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });
});
