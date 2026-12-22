import { expect, it, vi } from "vitest";
import { PersonalMail, mailKey, type MailScope } from "../src/personal-mail.js";
import { mailRequest, mailTool, operation, readDraftEdit } from "../src/mail-provider.js";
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
  const task = box.use(scope, "t", { action: "search", query: "hello" }, () => true);
  expect(box.reviews(scope, "t")).toMatchObject([{ action: "search", query: "hello" }]);
  expect(box.reviews(scope, "other")[0]).toBeUndefined();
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

it("keeps an email of the agent in draft until the person sends it, even with full access", async () => {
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
    // The agent does not wait: its reply ends while the email is in draft.
    expect(await client.ask(agent.id, thread, "workspace-tool personal_mail " + JSON.stringify(input))).toContain("on a card in the chat");
    expect(api.mock.calls.filter(([url]) => url.includes("gmailmcp"))).toHaveLength(0);
    type Shown = { gmail: { drafts: Array<{ drafts: Array<{ id: string; body: string; state: string }> }> } };
    const drafts = async (of = thread) => (await client.call<Shown>("GET", path + "?thread=" + of)).gmail.drafts[0]?.drafts;
    expect(await drafts()).toMatchObject([{ body: input.body, state: "waiting" }]);
    expect(await drafts("another")).toBeUndefined();
    const press = { provider: "gmail", action: "send-drafts", thread, ids: [(await drafts())![0]!.id] };
    // Two presses at the same moment send one email.
    await Promise.allSettled([client.call("POST", path, press), client.call("POST", path, press)]);
    await vi.waitFor(async () => expect(await drafts()).toBeUndefined(), { timeout: 5000 });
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
  // A draft needs no permission to send. The send itself does.
  await box.use(scope, "t", { action: "send", to: ["kim@example.org"], subject: "Hello", body: "Hello" }, () => true);
  await box.drafts.send(scope, "t", box.drafts.of(scope, "t")!.drafts.map((each) => each.id), (draft) => box.deliver(scope, draft, () => true));
  expect(box.drafts.of(scope, "t")!.drafts).toMatchObject([{ state: "failed", problem: "This mailbox does not allow sending yet." }]);
  expect(http).not.toHaveBeenCalled();
  http
    .mockResolvedValueOnce(Response.json({ access_token: "new", expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ result: { structuredContent: { threads: [] } } }));
  const search = box.use(scope, "t", { action: "search", query: "kim" }, () => true);
  expect(http).not.toHaveBeenCalled();
  box.answer(scope, "t", box.reviews(scope, "t")[0]!.idOfReview, true);
  await search;
  expect(http.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: "Bearer new" });
});

/** A real daemon and a stand-in agent with a connected Gmail that can send, as after the person's sign-in. */
async function connected(approvals: "ask" | "auto-all" = "ask") {
  const home = tempHome();
  const real = globalThis.fetch;
  const api = vi.fn(async (url: string, _init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token")
      return Response.json({
        access_token: "sample",
        refresh_token: "renew",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send",
      });
    if (url === "https://gmail.googleapis.com/gmail/v1/users/me/profile") return Response.json({ emailAddress: "alex@example.org" });
    if (url === "https://gmailmcp.googleapis.com/mcp/v1") return Response.json({ result: { structuredContent: { threads: [] } } });
    throw Error("Unexpected provider");
  });
  vi.stubGlobal("fetch", api);
  const client = await boot(home);
  vi.unstubAllGlobals();
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Example" });
  const agent = await client.createAgent({ name: "Sam", groupId: group.id, approvals });
  const path = "/api/agents/" + agent.id + "/personal-mail";
  for (const action of ["connect", "enable"]) {
    const { url } = await client.call<{ url: string }>("POST", path, { provider: "gmail", action, ...credentials });
    const params = new URL(url).searchParams;
    const back = new URL(params.get("redirect_uri")!);
    back.searchParams.set("state", params.get("state")!);
    back.searchParams.set("code", "sample");
    expect((await real(back)).status).toBe(200);
  }
  return {
    client,
    agent,
    path,
    mailCalls: () => api.mock.calls.filter(([url]) => url.includes("gmailmcp")).length,
    waiting: async () => (await client.call<{ pendingPermissions: Array<{ id: string; tool: string; review?: string; options: unknown[]; sessionId: string }> }>("GET", "/api/agents/" + agent.id)).pendingPermissions,
    review: async (thread: string) => (await client.call<{ gmail: { reviews: Array<{ idOfReview: string }> } }>("GET", path + "?thread=" + thread)).gmail.reviews[0],
    end: async () => {
      await client.destroyAll();
      await client.daemon.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}
const search = (words: string) => "catervas ask-first artifact personal_mail " + JSON.stringify({ provider: "gmail", action: "search", query: words });

it("asks the person one time, in the chat, when the agent program asks first too", async () => {
  const at = await connected();
  try {
    const { id: thread } = await at.client.newSession(at.agent.id);
    const reply = at.client.ask(at.agent.id, thread, search("a private subject"));
    await vi.waitFor(async () => expect((await at.waiting()).some((each) => each.review === "email")).toBe(true), { timeout: 8000 });
    const [asked, ...others] = await at.waiting();
    expect(others).toEqual([]);
    expect(asked).toMatchObject({ sessionId: thread, tool: "search your Gmail email", options: [] });
    // The question itself holds nothing of the email: it also goes to Waiting on you, Discord and Slack.
    expect(JSON.stringify(asked)).not.toContain("private subject");
    expect(JSON.stringify(asked)).not.toContain("alex@example.org");
    // Only the card with the email's own details can say yes.
    await expect(at.client.call("POST", `/api/agents/${at.agent.id}/permissions/${asked!.id}`, { optionId: "allow" })).rejects.toThrow("Open the chat");
    expect(at.mailCalls()).toBe(0);
    await at.client.call("POST", at.path, { provider: "gmail", action: "answer", thread, id: (await at.review(thread))!.idOfReview, allow: true });
    await reply;
    expect(at.mailCalls()).toBe(1);
    expect(await at.waiting()).toEqual([]);
    const events = await at.client.events(at.agent.id);
    // The agent program asked too. Catervas answered that itself, and the history says so.
    expect(events.filter((each) => each.event.type === "permission.request").map((each) => each.event)).toMatchObject([{ auto: true }, { review: "email" }]);
    expect(events.filter((each) => each.event.type === "permission.resolved" && each.event.id === asked!.id).map((each) => each.event)).toMatchObject([{ choice: "allow" }]);
  } finally {
    await at.end();
  }
});

it("takes the question away when the person stops the reply, and asks the provider nothing", async () => {
  const at = await connected();
  try {
    const { id: thread } = await at.client.newSession(at.agent.id);
    await at.client.prompt(at.agent.id, thread, "workspace-tool personal_mail " + JSON.stringify({ provider: "gmail", action: "search", query: "x" }));
    await vi.waitFor(async () => expect(await at.waiting()).toHaveLength(1), { timeout: 8000 });
    await at.client.call("POST", `/api/agents/${at.agent.id}/sessions/${thread}/cancel`);
    await vi.waitFor(async () => expect(await at.review(thread)).toBeUndefined(), { timeout: 8000 });
    expect(await at.waiting()).toEqual([]);
    expect(at.mailCalls()).toBe(0);
  } finally {
    await at.end();
  }
});

it("reads without another question in a chat where the person allowed it, and still sends nothing by itself", async () => {
  const { data, http, box } = setup();
  data.set(mailKey(scope), JSON.stringify({ address: "me@example.org", token: "token", expires: Date.now() + 360000, send: true }));
  http.mockImplementation(async () => Response.json({ result: { structuredContent: { threads: [] } } }));
  const valid = () => true;
  const first = box.use(scope, "t", { action: "search", query: "one" }, valid);
  box.answer(scope, "t", box.reviews(scope, "t")[0]!.idOfReview, true, true);
  await first;
  await box.use(scope, "t", { action: "search", query: "two" }, valid);
  await box.use(scope, "t", { action: "read", id: "abc" }, valid);
  expect(http).toHaveBeenCalledTimes(3);
  // Another chat asks, and so does a send in this one.
  const other = box.use(scope, "u", { action: "search", query: "three" }, valid);
  expect(box.reviews(scope, "u")[0]).toBeTruthy();
  box.answer(scope, "u", box.reviews(scope, "u")[0]!.idOfReview, false);
  await expect(other).rejects.toThrow();
  await box.use(scope, "t", { action: "send", to: ["you@example.org"], subject: "Hello", body: "Hi" }, valid);
  expect(http).toHaveBeenCalledTimes(3);
  expect(box.drafts.of(scope, "t")!.drafts).toHaveLength(1);
  box.disconnect(scope);
  // Disconnect ends the permission too.
  data.set(mailKey(scope), JSON.stringify({ address: "me@example.org", token: "token", expires: Date.now() + 360000, send: true }));
  const after = box.use(scope, "t", { action: "search", query: "four" }, valid);
  expect(box.reviews(scope, "t")[0]).toBeTruthy();
  box.disconnect(scope);
  await expect(after).rejects.toThrow();
});

it("names the email that the agent wants to read, from the search before it", async () => {
  const { data, http, box } = setup();
  const outlook: MailScope = { ...scope, provider: "outlook" };
  data.set(mailKey(outlook), JSON.stringify({ address: "me@example.org", token: "token", expires: Date.now() + 360000, send: false }));
  http.mockResolvedValueOnce(Response.json({ value: [{ id: "m1", subject: "Invoice 42", from: { emailAddress: { name: "Kim", address: "kim@example.org" } } }] }));
  const found = box.use(outlook, "t", { action: "search", query: "invoice" }, () => true);
  box.answer(outlook, "t", box.reviews(outlook, "t")[0]!.idOfReview, true);
  await found;
  const known = box.use(outlook, "t", { action: "read", id: "m1" }, () => true);
  expect(box.reviews(outlook, "t")[0]).toMatchObject({ about: { subject: "Invoice 42", from: "Kim" } });
  box.answer(outlook, "t", box.reviews(outlook, "t")[0]!.idOfReview, false);
  await expect(known).rejects.toThrow();
  const unknown = box.use(outlook, "t", { action: "read", id: "m2" }, () => true);
  expect(box.reviews(outlook, "t")[0]!.about).toBeUndefined();
  box.disconnect(outlook);
  await expect(unknown).rejects.toThrow();
});

/** A mailbox that can send, with a provider that answers as told. */
function mailbox() {
  const at = setup();
  const outlook: MailScope = { ...scope, provider: "outlook" };
  at.data.set(mailKey(outlook), JSON.stringify({ address: "me@example.org", identity: "x", token: "token", refresh: "r", expires: Date.now() + 3600000, send: true }));
  const valid = () => true;
  /** A single email, in a reply of its own. */
  const write = async (n: number, more: object = {}) => {
    const answer = await together(n, more);
    at.box.withdraw("agent", "t", true);
    return answer;
  };
  const together = (n: number, more: object = {}) => at.box.use(outlook, "t", { action: "send", to: [`person${n}@example.org`], subject: `Hello ${n}`, body: `Text ${n}`, ...more }, valid);
  const opened: string[] = [], closed: string[] = [], late: string[] = [];
  at.box.host = {
    opened: (_place, thread, _id, mailbox) => void opened.push(mailbox ? `${thread} mailbox` : thread),
    closed: (_place, thread, _id, sent, total, mailbox) => void closed.push(`${thread} ${mailbox ? "mailbox " : ""}${sent}/${total}`),
    answeredLate: (_place, thread, allowed) => void late.push(`${thread}: ${allowed}`),
  };
  const drafts = () => at.box.drafts.of(outlook, "t")?.drafts ?? [];
  const send = (ids = drafts().map((each) => each.id)) => at.box.drafts.send(outlook, "t", ids, (draft) => at.box.deliver(outlook, draft, valid));
  const allowDrafts = () => at.data.set(mailKey(outlook), JSON.stringify({ ...JSON.parse(at.data.get(mailKey(outlook))!), drafts: true }));
  const draft = (n: number, more: object = {}) => at.box.use(outlook, "t", { action: "draft", to: [`person${n}@example.org`], subject: `Hello ${n}`, body: `Text ${n}`, ...more }, valid);
  return { ...at, outlook, valid, write, together, draft, allowDrafts, opened, closed, late, drafts, send };
}

it("puts several emails into the Drafts folder of the mailbox, with no card and nothing sent", async () => {
  const at = mailbox();
  at.allowDrafts();
  at.http.mockImplementation(async () => Response.json({ id: "x", isDraft: true }, { status: 201 }));
  const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => at.draft(n)));
  expect(answers.every((each) => each.includes("Saved in the Drafts folder of Outlook"))).toBe(true);
  expect(at.opened).toEqual([]);
  expect(at.box.batches(at.outlook, "t")).toEqual([]);
  expect(at.http).toHaveBeenCalledTimes(12);
  // Only the address that makes a draft is used, never one that sends.
  expect(new Set(at.http.mock.calls.map(([url]) => String(url)))).toEqual(new Set(["https://graph.microsoft.com/v1.0/me/messages"]));
  expect(new Set(at.http.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).toRecipients[0].emailAddress.address)).size).toBe(12);
});

it("saves an email with no address in the Drafts folder, and tells the agent how many have none", async () => {
  const at = mailbox();
  at.allowDrafts();
  at.http.mockImplementation(async () => Response.json({ id: "x", isDraft: true }, { status: 201 }));
  expect(await at.draft(1)).not.toContain("no address");
  expect(await at.draft(2, { to: [] })).toContain("1 of them has no address");
  expect(await at.draft(3, { to: [] })).toContain("2 of them have no address");
  expect(at.http.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).toRecipients.length)).toEqual([1, 0, 0]);
  expect(at.opened).toEqual([]);
  // The next reply counts again from the start.
  at.box.withdraw("agent", "t", true);
  expect(await at.draft(4)).not.toContain("no address");
});

it("takes an email that leaves the address out, and still refuses an address that is none", () => {
  const email = { subject: "S", body: "B" };
  expect(operation.parse({ action: "draft", ...email })).toMatchObject({ to: [] });
  expect(operation.parse({ action: "send", ...email })).toMatchObject({ to: [] });
  expect(operation.safeParse({ action: "draft", to: ["Kim"], ...email }).success).toBe(false);
});

it("tells the agent to write drafts without an address, and never to ask for one", () => {
  const words = mailTool.description!;
  // A real agent asked for the addresses first, and wrote no draft, until the tool said this.
  expect(words).toContain("Never ask for an address");
  expect(words).toContain("or an email to a person whose address you do not know, call draft");
  expect((mailTool.inputSchema as { properties: { to: { description: string } } }).properties.to.description).toContain("Leave it out");
  // Older versions of Claude Code cut the description of a tool after 2,048 characters.
  expect(words.length).toBeLessThan(2048);
});

it("leaves the address out for Google when there is none", async () => {
  const { data, http, box } = setup();
  data.set(mailKey(scope), JSON.stringify({ ...credentials, address: "me@example.org", identity: "x", token: "token", refresh: "r", expires: Date.now() + 3600000, send: true, drafts: true }));
  http.mockImplementation(async () => Response.json({ result: { structuredContent: { id: "d" } } }));
  await box.use(scope, "t", { action: "draft", to: [], subject: "S", body: "B" }, () => true);
  expect(JSON.parse(String(http.mock.calls[0]![1]!.body)).params.arguments).toEqual({ subject: "S", body: "B" });
});

it("never sends an email with no address, and refuses a reply without one", async () => {
  const at = mailbox();
  await at.write(1, { to: [] });
  await at.send();
  expect(at.http).not.toHaveBeenCalled();
  expect(at.drafts()).toMatchObject([{ state: "failed", problem: "Add an address first." }]);
  await expect(at.draft(2, { to: [], replyTo: "m1" })).rejects.toThrow("address of the sender");
  await expect(at.write(3, { to: [], replyTo: "m1" })).rejects.toThrow("address of the sender");
});

it("treats a second send in one reply as several emails, and takes the first one off its card", async () => {
  const at = mailbox();
  at.allowDrafts();
  at.http.mockImplementation(async () => Response.json({ id: "x" }, { status: 201 }));
  expect(await at.together(1)).toContain("on a card in the chat");
  expect(at.opened).toEqual(["t"]);
  expect(at.http).not.toHaveBeenCalled();
  expect(await at.together(2)).toContain("Drafts folder");
  expect(await at.together(3)).toContain("Drafts folder");
  expect(at.closed).toEqual(["t 0/0"]);
  expect(at.drafts()).toEqual([]);
  expect(at.http.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).subject)).toEqual(["Hello 1", "Hello 2", "Hello 3"]);
  // One email in the next reply has its card again.
  at.box.withdraw("agent", "t", true);
  expect(await at.together(4)).toContain("on a card in the chat");
  expect(at.http).toHaveBeenCalledTimes(3);
});

it("asks one time for the Drafts folder, and then puts the emails there by itself", async () => {
  const { data, http, box } = setup();
  const saved = { ...credentials, address: "me@example.org", identity: "me@example.org", token: "token", refresh: "renew", expires: Date.now() + 3600000, send: true };
  data.set(mailKey(scope), JSON.stringify(saved));
  const cards: string[] = [];
  box.host = { opened: (_p, _t, _id, mailbox) => void cards.push(`open ${mailbox}`), closed: (_p, _t, _id, sent, total, mailbox) => void cards.push(`closed ${mailbox} ${sent}/${total}`), answeredLate: () => undefined };
  for (const n of [1, 2, 3]) expect(await box.use(scope, "t", { action: "draft", to: [`p${n}@example.org`], subject: `S${n}`, body: "B" }, () => true)).toContain("must allow drafts one time");
  expect(cards).toEqual(["open true"]);
  expect(box.batches(scope, "t")).toMatchObject([{ mailbox: true, drafts: [{}, {}, {}] }]);
  expect(http).not.toHaveBeenCalled();
  const { url } = await box.begin(scope, {}, false, () => true, false, true);
  const params = new URL(url).searchParams;
  // The new permission comes on top of the ones from before.
  expect(params.get("scope")!.split(" ").map((each) => each.split("/").pop())).toEqual(["gmail.readonly", "gmail.send", "gmail.compose"]);
  http
    .mockResolvedValueOnce(Response.json({ access_token: "new", refresh_token: "r2", expires_in: 3600, scope: params.get("scope") }))
    .mockResolvedValueOnce(Response.json({ emailAddress: "me@example.org" }))
    .mockImplementation(async () => Response.json({ result: { structuredContent: { id: "d" } } }));
  const back = new URL(params.get("redirect_uri")!);
  back.searchParams.set("state", params.get("state")!);
  back.searchParams.set("code", "sample");
  expect((await fetch(back)).status).toBe(200);
  await vi.waitFor(() => expect(cards).toEqual(["open true", "closed true 3/3"]));
  expect(http.mock.calls.slice(2).map(([, init]) => JSON.parse(String(init!.body)).params.name)).toEqual(["create_draft", "create_draft", "create_draft"]);
  expect(box.status(scope)).toMatchObject({ send: true, mayDraft: true });
});

it("shows the emails in the chat for a person who does not allow the Drafts folder", async () => {
  const at = mailbox();
  await at.draft(1);
  await at.draft(2);
  at.box.keepInChat(at.outlook, "t");
  expect(at.closed).toEqual(["t mailbox 0/0"]);
  expect(at.drafts().map((each) => each.subject)).toEqual(["Hello 1", "Hello 2"]);
  at.http.mockImplementation(async () => new Response(null, { status: 202 }));
  await at.send();
  expect(at.closed.at(-1)).toBe("t 2/2");
});

it("stops an agent that repeats itself, and renews the sign-in one time for many emails", async () => {
  const at = mailbox();
  at.data.set(mailKey(at.outlook), JSON.stringify({ clientId: "00001111-aaaa-2222-bbbb-3333cccc4444", tenant: "consumers", address: "me@example.org", identity: "x", token: "old", refresh: "r", expires: 0, send: true, drafts: true }));
  at.http.mockImplementation(async (url) => (String(url).includes("/token") ? Response.json({ access_token: "new", expires_in: 3600 }) : Response.json({ id: "x" }, { status: 201 })));
  const all = await Promise.allSettled(Array.from({ length: 55 }, (_, n) => at.draft(n)));
  expect(all.filter((each) => each.status === "fulfilled")).toHaveLength(50);
  expect(at.http.mock.calls.filter(([url]) => String(url).includes("/token"))).toHaveLength(1);
});

it("keeps a reply in its conversation as a draft, and only to the address of the sender", async () => {
  const at = mailbox();
  at.allowDrafts();
  at.http.mockImplementation(async (url) => (String(url).includes("$select") ? Response.json({ from: { emailAddress: { address: "kim@example.org" } } }) : Response.json({ id: "x" }, { status: 201 })));
  await at.draft(1, { to: ["kim@example.org"], replyTo: "m1" });
  expect(String(at.http.mock.calls[1]![0])).toBe("https://graph.microsoft.com/v1.0/me/messages/m1/createReply");
  await expect(at.draft(2, { to: ["other@example.org"], replyTo: "m1" })).rejects.toThrow("reply address");
  expect(at.http).toHaveBeenCalledTimes(3);
});

it("sends the others when one email fails, and keeps the failed one with the reason", async () => {
  const at = mailbox();
  for (const n of [1, 2, 3]) await at.write(n);
  at.http.mockImplementation(async (_url, init) => new Response(null, { status: String(init!.body).includes("person2") ? 403 : 202 }));
  await at.send();
  expect(at.drafts().map((each) => each.state)).toEqual(["sent", "failed", "sent"]);
  expect(at.drafts()[1]!.problem).toContain("refused access");
  expect(at.closed).toEqual([]);
  at.box.drafts.discard(at.outlook, "t", [at.drafts()[1]!.id]);
  expect(at.closed).toEqual(["t 2/3"]);
});

it("lets the person change a draft, and the agent replace it, before it goes out", async () => {
  const at = mailbox();
  await at.write(1);
  const [{ id }] = at.drafts() as [{ id: string }];
  at.box.drafts.edit(at.outlook, "t", id, { to: ["new@example.org"], subject: "Changed", body: "By the person" });
  expect(at.drafts()).toMatchObject([{ id, to: ["new@example.org"], subject: "Changed", body: "By the person" }]);
  await at.write(2, { draft: id });
  expect(at.drafts()).toMatchObject([{ id, to: ["person2@example.org"], subject: "Hello 2" }]);
  expect(await at.box.use(at.outlook, "t", { action: "drafts" }, at.valid)).toMatchObject([{ draft: id, subject: "Hello 2", state: "in draft" }]);
  at.box.drafts.discard(at.outlook, "t", [id]);
  await expect(at.write(3, { draft: id })).rejects.toThrow("not here any more");
  expect(at.closed).toEqual(["t 0/1"]);
});

it("keeps the drafts through a restart and a new connection, and never sends one twice that was cut off", async () => {
  const at = mailbox();
  await at.write(1);
  await at.write(2);
  at.http.mockImplementation(() => new Promise(() => undefined));
  void at.send([at.drafts()[0]!.id]);
  await vi.waitFor(() => expect(at.http).toHaveBeenCalledOnce());
  // Catervas starts again while the first email goes out.
  const again = new PersonalMail({ get: (k) => at.data.get(k), has: (k) => at.data.has(k), set: (k, v) => void at.data.set(k, v), removePrefix: (p) => { for (const k of [...at.data.keys()]) if (k.startsWith(p)) at.data.delete(k); } }, at.http);
  expect(again.drafts.of(at.outlook, "t")!.drafts).toMatchObject([{ state: "failed", problem: expect.stringContaining("Check Sent") }, { state: "waiting" }]);
  again.disconnect(at.outlook);
  expect(again.drafts.of(at.outlook, "t")!.drafts).toHaveLength(2);
});

it("shows what Google asks before a send, and sends after the person's second yes", async () => {
  const { data, http, box } = setup();
  data.set(mailKey(scope), JSON.stringify({ address: "me@example.org", identity: "x", token: "token", expires: Date.now() + 3600000, send: true }));
  const question = { result: { resultType: "input_required", requestState: "s", inputRequests: { approval_choice: { method: "elicitation/create", params: { mode: "form", message: "Send outside your company?", requestedSchema: { properties: { approval_choice: { enum: ["ALLOW_ONCE"] } } } } } } } };
  http.mockResolvedValueOnce(Response.json(question)).mockResolvedValueOnce(Response.json(question)).mockResolvedValueOnce(Response.json({ result: { structuredContent: { id: "sent" } } }));
  await box.use(scope, "t", { action: "send", to: ["you@example.org"], subject: "Hello", body: "Hi" }, () => true);
  const send = () => box.drafts.send(scope, "t", box.drafts.of(scope, "t")!.drafts.map((each) => each.id), (draft) => box.deliver(scope, draft, () => true));
  await send();
  expect(box.drafts.of(scope, "t")!.drafts).toMatchObject([{ state: "failed", asks: "Send outside your company?" }]);
  await send();
  expect(box.drafts.of(scope, "t")).toBeUndefined();
  expect(http).toHaveBeenCalledTimes(3);
});

it("does not hold the agent longer than it can wait, and goes on after a late answer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const at = mailbox();
    at.http.mockImplementation(async () => Response.json({ value: [] }));
    const search = () => at.box.use(at.outlook, "t", { action: "search", query: "kim" }, at.valid);
    const first = search();
    await vi.advanceTimersByTimeAsync(46_000);
    expect(await first).toContain("did not answer yet");
    // The reply of the agent ended. The question stays, and the same call does not ask again.
    at.box.withdraw("agent", "t", true);
    expect(at.box.reviews(at.outlook, "t")).toHaveLength(1);
    expect(await search()).toContain("did not answer yet");
    expect(at.box.reviews(at.outlook, "t")).toHaveLength(1);
    expect(at.http).not.toHaveBeenCalled();
    at.box.answer(at.outlook, "t", at.box.reviews(at.outlook, "t")[0]!.idOfReview, true);
    expect(at.late).toEqual(['t: search the email for "kim"']);
    // The yes holds for one call.
    await search();
    expect(at.http).toHaveBeenCalledOnce();
    void search().catch(() => undefined);
    expect(at.box.reviews(at.outlook, "t")).toHaveLength(1);
    at.box.withdraw("agent", "t");
    expect(at.box.reviews(at.outlook, "t")).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("asks about several reads at once, and one yes for the chat answers them all", async () => {
  const at = mailbox();
  at.http.mockImplementation(async () => Response.json({ id: "m", subject: "S" }));
  const reads = ["a", "b", "c"].map((id) => at.box.use(at.outlook, "t", { action: "read", id }, at.valid));
  expect(at.box.reviews(at.outlook, "t")).toHaveLength(3);
  at.box.answer(at.outlook, "t", at.box.reviews(at.outlook, "t")[1]!.idOfReview, true, true);
  await Promise.all(reads);
  expect(at.http).toHaveBeenCalledTimes(3);
});

it("counts the drafts for the person after the reply ended, and also while the agent is stopped", async () => {
  const at = await connected();
  try {
    const { id: thread } = await at.client.newSession(at.agent.id);
    const input = { provider: "gmail", action: "send", to: ["kim@example.org"], subject: "A private subject", body: "Hi" };
    await at.client.ask(at.agent.id, thread, "workspace-tool personal_mail " + JSON.stringify(input));
    const [asked] = await at.waiting();
    expect(asked).toMatchObject({ sessionId: thread, tool: "send email from Gmail", review: "drafts", options: [] });
    expect(JSON.stringify(asked)).not.toContain("private subject");
    await at.client.call("POST", `/api/agents/${at.agent.id}/stop`);
    await vi.waitFor(async () => expect(await at.waiting()).toMatchObject([{ review: "drafts" }]), { timeout: 8000 });
    const { gmail } = await at.client.call<{ gmail: { drafts: Array<{ drafts: Array<{ id: string }> }> } }>("GET", at.path + "?thread=" + thread);
    await at.client.call("POST", at.path, { provider: "gmail", action: "send-drafts", thread, ids: gmail.drafts[0]!.drafts.map((each) => each.id) });
    await vi.waitFor(async () => expect(await at.waiting()).toEqual([]), { timeout: 8000 });
    expect(at.mailCalls()).toBe(1);
  } finally {
    await at.end();
  }
});

const draftIn = (at: ReturnType<typeof mailbox>, thread: string, n: number) =>
  at.box.use(at.outlook, thread, { action: "draft", to: [`person${n}@example.org`], subject: `Hello ${n}`, body: `Text ${n}` }, at.valid);

it("goes on when the emails of a second chat leave while the first ones are saved", async () => {
  const at = mailbox();
  for (const thread of ["t", "other"]) for (const n of [1, 2]) await draftIn(at, thread, n);
  at.allowDrafts();
  let answer: () => void = () => undefined;
  at.http.mockImplementation(async () => {
    // The person presses "Show them here instead" in the second chat meanwhile.
    if (at.http.mock.calls.length === 1) await new Promise<void>((resolve) => (answer = resolve));
    return Response.json({ id: "x" }, { status: 201 });
  });
  const saving = at.box.saveWaiting(at.outlook, () => true);
  await vi.waitFor(() => expect(at.http).toHaveBeenCalledOnce());
  at.box.keepInChat(at.outlook, "other");
  answer();
  await expect(saving).resolves.toBeUndefined();
  expect(at.http).toHaveBeenCalledTimes(2);
  expect(at.box.drafts.of(at.outlook, "other")?.drafts).toHaveLength(2);
});

it("puts the first email back on its card when the mailbox does not take several", async () => {
  const at = mailbox();
  at.allowDrafts();
  await at.together(1);
  at.http.mockImplementation(async () => new Response(null, { status: 503 }));
  await expect(at.together(2)).rejects.toThrow();
  expect(at.drafts().map((each) => each.subject)).toEqual(["Hello 1"]);
});

it("moves every email into the chat, also above the limit of a card", async () => {
  const at = mailbox();
  for (let n = 0; n < 3; n++) at.box.drafts.add(at.outlook, "t", { to: ["kim@example.org"], subject: `Card ${n}`, body: "x" });
  for (let n = 0; n < 50; n++) await at.draft(n);
  at.box.keepInChat(at.outlook, "t");
  expect(at.drafts()).toHaveLength(53);
});

it("sends only the text that the card showed", async () => {
  const at = mailbox();
  await at.write(1);
  const [seen] = at.drafts();
  at.box.drafts.edit(at.outlook, "t", seen!.id, { to: ["kim@example.org"], subject: "Changed", body: "Not finished" });
  const send = (version: number) => at.box.drafts.send(at.outlook, "t", [seen!.id], async () => ({ sent: true }), { [seen!.id]: version });
  expect(() => send(seen!.version)).toThrow(/changed/i);
  expect(at.drafts()[0]!.state).toBe("waiting");
  // A change over a newer one is refused in the same way.
  expect(() => at.box.drafts.edit(at.outlook, "t", seen!.id, { to: ["kim@example.org"], subject: "Old", body: "Old" }, seen!.version)).toThrow(/changed/i);
  await send(at.drafts()[0]!.version);
  expect(at.closed.at(-1)).toBe("t 1/1");
});

it("leaves an email on its card while the person changes it", async () => {
  const at = mailbox();
  await at.together(1);
  const [first] = at.drafts();
  at.box.drafts.hold(at.outlook, "t", first!.id, true);
  await expect(at.together(3, { draft: first!.id })).rejects.toThrow(/person changes this email now/i);
  await at.together(2);
  expect(at.drafts().map((each) => each.subject)).toEqual(["Hello 1"]);
  at.box.drafts.hold(at.outlook, "t", first!.id, false);
  await at.together(3, { draft: first!.id });
  expect(at.drafts().map((each) => each.subject)).toEqual(["Hello 3"]);
});

it("lets the agent change an email that waits for the Drafts folder", async () => {
  const at = mailbox();
  await at.draft(1);
  const waits = () => at.box.batches(at.outlook, "t").flatMap((each) => each.drafts);
  await at.together(5, { draft: waits()[0]!.id });
  expect(waits().map((each) => each.subject)).toEqual(["Hello 5"]);
});

it("forgets the emails of a deleted chat, and of no other", async () => {
  const at = mailbox();
  for (const thread of ["t", "other"]) {
    at.box.drafts.add(at.outlook, thread, { to: ["kim@example.org"], subject: "Card", body: "x" });
    await draftIn(at, thread, 1);
  }
  at.box.forgetThread(at.outlook, "t");
  expect(at.box.batches(at.outlook, "t")).toEqual([]);
  expect(at.box.batches(at.outlook, "other")).toHaveLength(2);
});

it("says after a restart that a cut-off save is in the Drafts folder, and not in Sent", async () => {
  const at = mailbox();
  await at.draft(1);
  const key = [...at.data.keys()].find((each) => each.endsWith("/mailbox"))!;
  at.data.set(key, at.data.get(key)!.replace('"waiting"', '"sending"'));
  expect(at.box.batches(at.outlook, "t")[0]!.drafts[0]!.problem).toMatch(/Drafts folder/);
});

it("says which part of a changed email is wrong", () => {
  const good = { to: ["kim@example.org"], subject: "Hello", body: "Text" };
  expect(readDraftEdit(good)).toEqual(good);
  // Emoji and Persian words are written with joining characters that nobody sees.
  expect(readDraftEdit({ ...good, subject: "Hello 👨‍👩‍👧 می‌خواهم" }).subject).toContain("👨‍👩‍👧");
  const wrong = (change: object) => () => readDraftEdit({ ...good, ...change });
  expect(wrong({ to: ["kim"] })).toThrow("“kim” is not an email address.");
  expect(wrong({ to: [] })).toThrow("Add an address.");
  expect(wrong({ to: Array.from({ length: 11 }, (_, n) => `a${n}@example.org`) })).toThrow("An email can go to 10 addresses at most.");
  expect(wrong({ subject: " " })).toThrow("Write a subject.");
  expect(wrong({ subject: "x".repeat(501) })).toThrow("The subject can have 500 characters at most.");
  expect(wrong({ subject: "a\nBcc: b@example.org" })).toThrow("The subject holds a character that an email cannot carry.");
  expect(wrong({ body: "" })).toThrow("Write a text.");
  expect(wrong({ body: "x".repeat(20001) })).toThrow("The text can have 20,000 characters at most.");
});
