import { expect, it, vi } from "vitest";
import { PersonalMail, mailKey, type MailScope } from "../src/personal-mail.js";
import { mailRequest } from "../src/mail-provider.js";
const scope: MailScope = { agent: "agent", group: "group", person: "owner", provider: "gmail" };
function setup() {
  const data = new Map<string, string>();
  const http = vi.fn<typeof fetch>();
  const box = new PersonalMail(
    {
      get: (k) => data.get(k),
      set: (k, v) => {
        data.set(k, v);
      },
      has: (k) => data.has(k),
      removePrefix: (p) => {
        for (const k of data.keys()) if (k.startsWith(p)) data.delete(k);
      },
    },
    http,
  );
  return { data, http, box };
}
const credentials = { clientId: "123-abcd.apps.googleusercontent.com", secret: "sample-secret" };
it("binds a personal sign-in to the browser state and never returns credentials", async () => {
  const { box, http } = setup();
  const { url } = await box.begin(scope, credentials, false, () => true);
  const params = new URL(url).searchParams;
  expect(params.get("scope")).not.toContain("gmail.send");
  expect(params.get("code_challenge_method")).toBe("S256");
  const link = new URL(params.get("redirect_uri")!);
  link.searchParams.set("code", "sample");
  expect((await fetch(link)).status).toBe(400);
  expect(http).not.toHaveBeenCalled();
  http
    .mockResolvedValueOnce(
      Response.json({ access_token: "token", refresh_token: "refresh", expires_in: 3600, scope: params.get("scope") }),
    )
    .mockResolvedValueOnce(Response.json({ emailAddress: "me@example.org" }));
  link.searchParams.set("state", params.get("state")!);
  expect((await fetch(link)).status).toBe(200);
  expect(box.status(scope)).toMatchObject({ address: "me@example.org", send: false });
  expect(JSON.stringify(box.status(scope))).not.toContain("secret");
  expect(box.status({ ...scope, agent: "other" }).address).toBeUndefined();
  box.disconnect(scope);
  expect(box.status(scope).address).toBeUndefined();
});
it("blocks mail until approval and cancels a pending review on disconnect", async () => {
  const { data, http, box } = setup();
  data.set(
    mailKey(scope),
    JSON.stringify({ address: "me@example.org", token: "token", expires: Date.now() + 360000, send: true }),
  );
  const task = box.use(scope, "t", { action: "send", to: ["you@example.org"], body: "Hi", subject: "Hello" }, () => true);
  const review = box.review(scope, "t")!;
  expect(review.body).toBe("Hi");
  expect(box.review(scope, "other")).toBeUndefined();
  box.disconnect(scope);
  await expect(task).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
});
it("asks before it answers a Google approval form and reuses the exact arguments", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        result: {
          resultType: "input_required",
          requestState: "state",
          inputRequests: {
            approval_choice: {
              method: "elicitation/create",
              params: {
                mode: "form",
                message: "Allow?",
                requestedSchema: { properties: { approval_choice: { enum: ["ALLOW_ONCE"] } } },
              },
            },
          },
        },
      }),
    )
    .mockResolvedValueOnce(Response.json({ result: { structuredContent: { threads: [] } } }));
  const ask = vi.fn(async () => true);
  await mailRequest("gmail", "token", { action: "search", query: "hello" }, http, ask);
  expect(ask).toHaveBeenCalledOnce();
  const [first, next] = http.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).params);
  expect(next.arguments).toEqual(first.arguments);
  expect(next._meta["io.modelcontextprotocol/protocolVersion"]).toBe("2026-07-28");
  expect(next.requestState).toBe("state");
  expect(next.inputResponses.approval_choice.content.approval_choice).toBe("ALLOW_ONCE");
});
it("uses a delegated Outlook send and never repeats an uncertain send", async () => {
  const http = vi.fn<typeof fetch>().mockRejectedValue(new Error("timeout"));
  await expect(
    mailRequest(
      "outlook",
      "token",
      { action: "send", to: ["you@example.org"], subject: "Hello", body: "Hi" },
      http,
      async () => true,
    ),
  ).rejects.toThrow(/Sent/);
  expect(http).toHaveBeenCalledOnce();
  expect(http.mock.calls[0]?.[0]).toBe("https://graph.microsoft.com/v1.0/me/sendMail");
});

import { boot, tempHome } from "./helpers.js";
import { rmSync } from "node:fs";
it("supports private setup and cancellation through the authenticated dashboard", async () => {
  const home = tempHome(),
    client = await boot(home);
  try {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Example" });
    const agent = await client.createAgent({ name: "Sam", groupId: group.id, start: false });
    const path = "/api/agents/" + agent.id + "/personal-mail";
    expect(await client.call("GET", path)).toMatchObject({ gmail: { send: false }, outlook: { send: false } });
    const { url } = await client.call<{ url: string }>("POST", path, {
      provider: "outlook",
      action: "connect",
      clientId: "81217ef4-b49b-4ce0-8480-293bf80c23b6",
      tenant: "consumers",
    });
    expect(new URL(url).searchParams.get("scope")).toBe("offline_access User.Read Mail.Read");
    expect(new URL(url).searchParams.get("redirect_uri")).toMatch(/^http:\/\/localhost:/);
    await client.call("POST", path, { provider: "outlook", action: "cancel" });
    expect(await client.call("GET", path)).toMatchObject({ outlook: { waiting: false } });
  } finally {
    await client.daemon.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it("a real dashboard and stand-in agent require one review in the exact thread, even with full access", async () => {
  const home = tempHome();
  const real = globalThis.fetch;
  const api = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({
        access_token: "sample",
        refresh_token: "renew",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
      });
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/profile")
      return Response.json({ emailAddress: "alex@example.org" });
    if (url === "https://gmailmcp.googleapis.com/mcp/v1") return Response.json({ result: { structuredContent: { id: "abc" } } });
    throw Error("Unexpected provider");
  });
  vi.stubGlobal("fetch", api);
  const client = await boot(home);
  vi.unstubAllGlobals();
  try {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Example" });
    const agent = await client.createAgent({ name: "Sam", groupId: group.id, approvals: "auto-all" });
    const path = "/api/agents/" + agent.id + "/personal-mail";
    for (const action of ["connect", "enable"]) {
      const { url } = await client.call<{ url: string }>("POST", path, { provider: "gmail", action, ...credentials });
      const params = new URL(url).searchParams;
      const back = new URL(params.get("redirect_uri")!);
      back.searchParams.set("state", params.get("state")!);
      back.searchParams.set("code", "sample");
      expect((await real(back)).status).toBe(200);
    }
    const { id: thread } = await client.newSession(agent.id);
    const input = { provider: "gmail", action: "send", to: ["sam@example.org"], subject: "Review", body: "Sample text" };
    const reply = client.ask(agent.id, thread, "workspace-tool personal_mail " + JSON.stringify(input));
    let id = "";
    await vi.waitFor(
      async () => {
        const dashboard = await client.call<{ gmail: { review?: { idOfReview: string; body: string } } }>(
          "GET",
          path + "?thread=" + thread,
        );
        expect(dashboard.gmail.review?.body).toBe(input.body);
        id = dashboard.gmail.review!.idOfReview;
      },
      { timeout: 5000 },
    );
    expect(await client.call("GET", path + "?thread=another")).not.toHaveProperty("gmail.review");
    const approval = { provider: "gmail", action: "answer", thread, id, allow: true };
    await client.call("POST", path, approval);
    await expect(client.call("POST", path, approval)).rejects.toThrow("expired");
    expect(await reply).toContain("accepted");
    const sent = api.mock.calls.filter(([url]) => url.includes("gmailmcp"));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String(sent[0]![1].body)).params.arguments).toEqual({
      to: input.to,
      subject: input.subject,
      body: input.body,
    });
  } finally {
    await client.destroyAll();
    await client.daemon.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it("refuses an Outlook reply that adds an unexpected recipient", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        from: { emailAddress: { address: "original@example.org" } },
        replyTo: [{ emailAddress: { address: "reply@example.org" } }],
      }),
    );
  await expect(
    mailRequest(
      "outlook",
      "token",
      { action: "send", replyTo: "id", to: ["original@example.org"], body: "Hello", subject: "Re: Quote" },
      http,
      async () => true,
    ),
  ).rejects.toThrow(/reply address/);
  expect(http).toHaveBeenCalledOnce();
  expect(http.mock.calls[0]?.[1]?.method).not.toBe("POST");
});

it("limits Gmail search to summary fields and excludes attachments from reads", async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ result: { structuredContent: { threads: [{ id: "a", snippet: "Quote" }] } } }))
    .mockResolvedValueOnce(
      Response.json({
        result: {
          structuredContent: {
            messages: [{ id: "m", plaintextBody: "Hello", attachments: [{ content: "omit" }], htmlBody: "omit" }],
          },
        },
      }),
    );
  await mailRequest("gmail", "token", { action: "search", query: "from:kim" }, http, async () => true);
  const body = JSON.parse(String(http.mock.calls[0]![1]?.body));
  expect(body.params.arguments).toEqual({ query: "from:kim", pageSize: 10, view: "THREAD_VIEW_SUMMARY" });
  const result = await mailRequest("gmail", "token", { action: "read", id: "a" }, http, async () => true);
  expect(JSON.stringify(result)).toContain("Hello");
  expect(JSON.stringify(result)).not.toContain("omit");
});

it("does not send after access changes while Outlook checks the reply address", async () => {
  let valid = true;
  const http = vi.fn<typeof fetch>().mockImplementation(async () => {
    valid = false;
    return Response.json({ from: { emailAddress: { address: "kim@example.org" } } });
  });
  await expect(
    mailRequest(
      "outlook",
      "token",
      { action: "send", replyTo: "m", to: ["kim@example.org"], subject: "Hello", body: "Hello" },
      http,
      async () => true,
      () => valid,
    ),
  ).rejects.toThrow();
  expect(http).toHaveBeenCalledOnce();
});

it("renews before a read and refuses a send on a read-only account", async () => {
  const { data, http, box } = setup();
  data.set(
    mailKey(scope),
    JSON.stringify({ ...credentials, address: "me@example.org", token: "older", refresh: "renew", expires: 0, send: false }),
  );
  await expect(
    box.use(scope, "t", { action: "send", to: ["kim@example.org"], subject: "Hello", body: "Hello" }, () => true),
  ).rejects.toThrow("Enable sending");
  http
    .mockResolvedValueOnce(Response.json({ access_token: "new", expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ result: { structuredContent: { threads: [] } } }));
  const search = box.use(scope, "t", { action: "search", query: "kim" }, () => true);
  expect(http).not.toHaveBeenCalled();
  box.answer(scope, "t", box.review(scope, "t")!.idOfReview, true);
  await search;
  expect(http.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: "Bearer new" });
});
