import { env } from "cloudflare:test";
import { ANOTHER_SITE, fromAnotherSite } from "../src/worker.js";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { PERSON_HEADER } from "../src/workspace-object.js";
import { INVITATIONS_PER_DAY, ONLY_FIRST_OWNERS_INVITE, signInFirst } from "../src/worker.js";
import { invitedPhase } from "./worker.js";

type Answer = { status: number; body: any };

/** The Worker of test/worker.ts, as Cloudflare runs it. */
const worker = (exports as unknown as { default: Fetcher }).default;

/** A call to the Worker as one of the stand-in people, or as nobody. */
async function call(who: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: {
      ...(who !== null && { [STAND_IN_HEADER]: who }),
      ...(body !== undefined && { "content-type": "application/json" }),
      ...headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

let made = 0;
/** A workspace Ada made, with Bo invited as a Member. Cy is in no workspace of hers. */
async function workspace() {
  const made_ = await call("ada", "POST", "/api/groups", { name: `Shared ${++made}` });
  expect(made_.status).toBe(201);
  const id = made_.body.id as string;
  expect((await call("ada", "POST", `/api/groups/${id}/invitations`, { email: "Bo@example.com", role: "member" })).status).toBe(201);
  return id;
}

describe("the Worker", () => {
  // Gap 2 of the cloud audit: an invited person made a workspace and invited anyone, who could invite more.
  // The owner's rule of 6 December 2026: each invited person starts alone, with the onboarding, and joins workspaces
  // later. It replaces gap 2's first answer, under which only the first Owners made workspaces.
  it("lets only first Owners invite a new person, who signs in alone, gets the onboarding and makes a workspace", async () => {
    const id = await workspace();
    invitedPhase.firstOwners = new Set(["ada"]);
    invitedPhase.startsAlone = true;
    try {
      // Bo, not a first Owner, cannot bring a new person in.
      expect(await call("bo", "POST", "/api/cloud-invitations", { email: "dee@example.com" })).toMatchObject({ status: 403, body: { error: ONLY_FIRST_OWNERS_INVITE } });
      expect((await call("bo", "GET", "/api/me")).body).toMatchObject({ mayMakeWorkspaces: true, mayInviteToCloud: false });
      expect((await call("ada", "GET", "/api/me")).body).toMatchObject({ mayInviteToCloud: true });
      // A workspace takes only people who already signed in.
      expect(await call("ada", "POST", `/api/groups/${id}/invitations`, { email: "Dee@example.com", role: "member" })).toMatchObject({ status: 400, body: { error: signInFirst("dee@example.com") } });
      const asked = await call("ada", "POST", "/api/cloud-invitations", { email: "Dee@example.com" });
      expect(asked.status).toBe(201);
      expect(asked.body.map((each: { email: string }) => each.email)).toContain("dee@example.com");

      // Dee signs in: alone, let in for good, and the invitation is used up.
      expect((await call("dee", "GET", "/api/me")).body).toMatchObject({ workspaces: [], mayMakeWorkspaces: true, mayInviteToCloud: false });
      const admitted = await env.ACCOUNTS.prepare(`SELECT admitted_at FROM people WHERE id = 'dee'`).first<{ admitted_at: number | null }>();
      expect(admitted?.admitted_at).toBeGreaterThan(0);
      expect(((await call("ada", "GET", "/api/cloud-invitations")).body as { email: string }[]).map((each) => each.email)).not.toContain("dee@example.com");
      expect(await call("ada", "POST", "/api/cloud-invitations", { email: "dee@example.com" })).toMatchObject({ status: 409 });

      // The onboarding is Dee's own: the question waits, and Dee's answer is not Ada's.
      expect((await call("dee", "GET", "/api/first-use")).body).toMatchObject({ asked: false, use: null, replies: {} });
      expect((await call("dee", "PUT", "/api/first-use", { use: "other", asked: true })).body).toMatchObject({ asked: true, use: "other" });
      expect((await call("dee", "GET", "/api/first-use")).body).toMatchObject({ asked: true, use: "other" });
      expect((await call("ada", "GET", "/api/first-use")).body.use).not.toBe("other");

      // Dee makes their own workspace, and then joins Ada's when Ada adds them.
      expect((await call("dee", "POST", "/api/groups", { name: `Dee's own ${++made}` })).status).toBe(201);
      expect((await call("ada", "POST", `/api/groups/${id}/invitations`, { email: "dee@example.com", role: "member" })).status).toBe(201);
      expect(((await call("dee", "GET", "/api/me")).body.workspaces as unknown[]).length).toBe(2);
    } finally {
      invitedPhase.firstOwners = null;
      invitedPhase.startsAlone = false;
    }
  });

  it("limits how many people one person invites in a day", async () => {
    const made_ = await call("cy", "POST", "/api/groups", { name: `Cy invites ${++made}` });
    const id = made_.body.id as string;
    const at = Date.now();
    // Earlier invitations by Cy today, kept in the account database as the Worker keeps them.
    const already = INVITATIONS_PER_DAY - 1;
    await env.ACCOUNTS.batch(
      Array.from({ length: already }, (_, n) =>
        env.ACCOUNTS.prepare(`INSERT INTO invitations (id, workspace_id, email, role, invited_by, created_at, expires_at) VALUES (?, ?, ?, 'member', 'cy', ?, ?)`).bind(
          `inv_cy${id}${n}`,
          id,
          `earlier${n}-${id}@example.com`,
          at - 1000,
          at + 86_400_000,
        ),
      ),
    );
    // One more is still allowed, and the next is refused until a day has passed.
    expect((await call("cy", "POST", `/api/groups/${id}/invitations`, { email: `last-${id}@example.com`, role: "member" })).status).toBe(201);
    const refused = await call("cy", "POST", `/api/groups/${id}/invitations`, { email: `one-too-many-${id}@example.com`, role: "member" });
    expect(refused.status).toBe(429);
    expect(refused.body.error).toContain(`${INVITATIONS_PER_DAY} people`);
    // Invitations sent more than a day ago do not count.
    await env.ACCOUNTS.prepare(`UPDATE invitations SET created_at = ? WHERE invited_by = 'cy' AND workspace_id = ?`).bind(at - 2 * 86_400_000, id).run();
    expect((await call("cy", "POST", `/api/groups/${id}/invitations`, { email: `next-day-${id}@example.com`, role: "member" })).status).toBe(201);
  });

  it("checks only the caller in a workspace of 1500 people, and its object keeps the whole list", async () => {
    const id = await workspace();
    // Bo signs in once, so the invitation becomes a membership.
    expect((await call("bo", "GET", `/api/groups/${id}/kanban`)).status).toBe(200);
    // 1500 more people in the account database. Until 3 December 2026 every call sent all of them in one header,
    // which passes Cloudflare's limit of 128 KB at about 1,100 to 1,500 people.
    const at = Date.now();
    const rows = Array.from({ length: 1500 }, (_, n) => `crowd${id}-${n}`);
    for (let from = 0; from < rows.length; from += 100) {
      await env.ACCOUNTS.batch(
        rows.slice(from, from + 100).flatMap((person) => [
          env.ACCOUNTS.prepare(`INSERT INTO people (id, email, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`).bind(person, `${person}@example.com`, null, at, at),
          env.ACCOUNTS.prepare(`INSERT INTO memberships (workspace_id, person_id, role, created_at) VALUES (?, ?, 'member', ?)`).bind(id, person, at),
        ]),
      );
    }
    expect((await call("ada", "GET", `/api/groups/${id}/kanban`)).status).toBe(200);
    // Ada's call named only Ada, and the workspace's object still knows Bo.
    const kept = await env.WORKSPACES.get(env.WORKSPACES.idFromName(id)).peopleList();
    expect(kept.map((person) => person.id).sort()).toEqual(["ada", "bo"]);
    // Someone outside the workspace is still refused.
    expect((await call("cy", "GET", `/api/groups/${id}/kanban`)).status).toBe(403);
  });

  it("gives each new workspace of a person the colour the fewest of their workspaces have", async () => {
    const colours = ["teal", "violet", "moss", "plum", "indigo", "ochre", "slate", "clay"];
    const before = ((await call("cy", "GET", "/api/groups")).body as { colour: string }[]).map((each) => each.colour);
    const count = (list: string[], colour: string) => list.filter((each) => each === colour).length;
    const fewest = Math.min(...colours.map((colour) => count(before, colour)));
    const expected = colours.find((colour) => count(before, colour) === fewest);
    const first = await call("cy", "POST", "/api/groups", { name: "Cy colour one" });
    expect(first.status).toBe(201);
    expect(first.body.colour).toBe(expected);
    const second = await call("cy", "POST", "/api/groups", { name: "Cy colour two" });
    expect(second.body.colour).not.toBe(first.body.colour);
    // A colour chosen on the New workspace card is kept, even one another workspace already has.
    const chosen = await call("cy", "POST", "/api/groups", { name: "Cy colour three", colour: first.body.colour });
    expect(chosen).toMatchObject({ status: 201, body: { colour: first.body.colour } });
  });

  it("refuses a call from nobody, and knows who a signed-in caller is", async () => {
    expect(await call(null, "GET", "/api/groups")).toMatchObject({ status: 401, body: { signedOut: true } });
    expect(await call("nobody-known", "GET", "/api/groups")).toMatchObject({ status: 401 });
    expect(await call(null, "GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
    // It says what it offers: agents, jobs, and the workspace's model key and limit, and not the shelf or Discord.
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ agents: true, workspaceKeys: true, hostedAgents: true, signOut: true, jobs: true, shelf: false, discord: false });
    // The only program an agent can run on there is Cato (Goose), ready to use (owner, 12 December 2026).
    expect((await call("ada", "GET", "/api/harnesses")).body).toMatchObject([{ id: "goose", installed: true, supported: true, container: true }]);
    expect((await call("ada", "GET", "/api/me")).body).toMatchObject({ personId: "ada", email: "ada@example.com", name: "Ada", ownsThisCatervas: false, severalPeople: true });
  });

  it("makes a workspace with its maker as Owner, and lists it only for its people", async () => {
    const id = await workspace();
    expect((await call("ada", "GET", "/api/groups")).body.map((group: { id: string }) => group.id)).toContain(id);
    // Bo was invited, and is let in the first time he calls.
    expect((await call("bo", "GET", "/api/groups")).body.map((group: { id: string }) => group.id)).toContain(id);
    expect((await call("cy", "GET", "/api/groups")).body.map((group: { id: string }) => group.id)).not.toContain(id);
    const me = await call("bo", "GET", "/api/me");
    expect(me.body.workspaces).toContainEqual({ groupId: id, role: "member" });
    const members = await call("bo", "GET", `/api/groups/${id}/members`);
    expect(members.body.members.map((member: { name: string; role: string }) => [member.name, member.role])).toEqual([
      ["Ada", "owner"],
      ["Bo", "member"],
    ]);
    expect(members.body.you).toEqual({ personId: "bo", role: "member" });
  });

  it("moves cards to another workspace across the two storages, only for an Owner of both", async () => {
    const from = await workspace();
    const to = await workspace();
    await call("bo", "GET", "/api/me");
    const card = (await call("ada", "POST", `/api/groups/${from}/kanban/cards`, { title: "Travels", priority: "high" })).body;
    const sub = (await call("ada", "POST", `/api/groups/${from}/kanban/cards`, { title: "Travels too", parentId: card.id })).body;
    await call("ada", "POST", `/api/groups/${from}/kanban/cards/${sub.id}/comments`, { body: "A comment." });
    const file = await worker.fetch(`https://catervas.test/api/groups/${from}/kanban/cards/${card.id}/files?name=notes.txt`, {
      method: "POST",
      headers: { [STAND_IN_HEADER]: "ada", "content-type": "application/octet-stream" },
      body: "Notes",
    });
    expect(file.status).toBe(201);
    // Bo is only a Member of both, so he may not move them.
    expect((await call("bo", "POST", `/api/groups/${from}/kanban/move-to-workspace`, { toGroupId: to, cardIds: [card.id] })).status).toBe(403);
    const moved = await call("ada", "POST", `/api/groups/${from}/kanban/move-to-workspace`, { toGroupId: to, cardIds: [card.id] });
    expect(moved).toEqual({ status: 200, body: { moved: 2, toGroupId: to } });
    expect((await call("ada", "GET", `/api/groups/${from}/kanban`)).body.cards).toEqual([]);
    const there = (await call("ada", "GET", `/api/groups/${to}/kanban/cards/${card.id}`)).body;
    expect(there).toMatchObject({ title: "Travels", priority: "high" });
    expect(there.subCardList.map((each: { id: string }) => each.id)).toEqual([sub.id]);
    expect(there.files.map((each: { name: string }) => each.name)).toEqual(["notes.txt"]);
    const bytes = await worker.fetch(`https://catervas.test/api/groups/${to}/files/${there.files[0].id}`, { headers: { [STAND_IN_HEADER]: "ada" } });
    expect(await bytes.text()).toBe("Notes");
    expect((await call("ada", "GET", `/api/groups/${to}/kanban/cards/${sub.id}`)).body.comments.map((each: { body: string }) => each.body)).toEqual(["A comment."]);
  });

  it("passes a Member's work to the workspace's object, and keeps a stranger out", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const card = await call("bo", "POST", `/api/groups/${id}/kanban/cards`, { title: "Bo's card" });
    expect(card.status).toBe(201);
    const board = await call("ada", "GET", `/api/groups/${id}/kanban`);
    expect(board.body.cards.map((each: { title: string }) => each.title)).toEqual(["Bo's card"]);
    expect(board.body.cards[0].createdByPerson).toMatchObject({ id: "bo", name: "Bo" });

    expect(await call("cy", "GET", `/api/groups/${id}/kanban`)).toMatchObject({ status: 403, body: { error: "You are not in this workspace." } });
    // A stranger cannot pass as someone else by writing the Worker's own header.
    const spoof = await call("cy", "GET", `/api/groups/${id}/kanban`, undefined, { [PERSON_HEADER]: JSON.stringify({ id: "ada" }) });
    expect(spoof.status).toBe(403);
  });

  it("finds the workspace of a page by its id, and checks the caller there", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const page = await call("ada", "POST", `/api/groups/${id}/items`, { kind: "page", name: "Plan" });
    expect(page.status).toBe(201);
    expect((await call("bo", "GET", `/api/items/${page.body.id}`)).body).toMatchObject({ id: page.body.id, name: "Plan" });
    expect((await call("cy", "GET", `/api/items/${page.body.id}`)).status).toBe(403);
    expect((await call("ada", "GET", "/api/items/item_none")).status).toBe(404);
  });

  it("searches the words inside a workspace's pages for its people only (card kcard_c288074ce2)", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const page = await call("ada", "POST", `/api/groups/${id}/items`, { kind: "page", name: "Billing" });
    const saved = await call("ada", "PUT", `/api/items/${page.body.id}/content`, {
      content: { markdown: "## Refunds\n\nA refund is paid within 14 days.", blocks: null },
      revision: page.body.revision,
    });
    expect(saved.status).toBe(200);
    const found = await call("bo", "GET", `/api/groups/${id}/pages/search?words=refund`);
    expect(found.body.pages).toEqual([{ id: page.body.id, name: "Billing", path: "Billing", line: { section: "Refunds", text: "A refund is paid within 14 days." } }]);
    expect((await call("cy", "GET", `/api/groups/${id}/pages/search?words=refund`)).status).toBe(403);
  });

  it("leaves what needs an Owner to an Owner", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const rename = await call("bo", "PATCH", `/api/groups/${id}`, { name: "Bo's now" });
    expect(rename.status).toBe(403);
    expect(rename.body.error).toMatch(/^Only an Owner of this workspace can do that/);
    expect((await call("bo", "POST", `/api/groups/${id}/invitations`, { email: "dee@example.com" })).status).toBe(403);
    expect((await call("bo", "DELETE", `/api/groups/${id}`)).status).toBe(403);
    // The Owner renames it, and the account database lists the new name.
    expect((await call("ada", "PATCH", `/api/groups/${id}`, { name: "Renamed" })).status).toBe(200);
    expect((await call("bo", "GET", "/api/groups")).body.find((group: { id: string }) => group.id === id).name).toBe("Renamed");
  });

  it("takes a removed person out at once, and gives their cards back to nobody", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const card = await call("ada", "POST", `/api/groups/${id}/kanban/cards`, { title: "For Bo", assignee: "person:bo" });
    expect(card.status).toBe(201);
    expect((await call("ada", "DELETE", `/api/groups/${id}/members/bo`)).status).toBe(200);
    expect((await call("bo", "GET", `/api/groups/${id}/kanban`)).status).toBe(403);
    const board = await call("ada", "GET", `/api/groups/${id}/kanban`);
    expect(board.body.cards[0].assignee).toBeNull();
    // The last Owner stays.
    expect((await call("ada", "DELETE", `/api/groups/${id}/members/ada`)).status).toBe(409);
  });

  it("lets a person mark a card given to them done from Waiting on you, once", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    const card = await call("ada", "POST", `/api/groups/${id}/kanban/cards`, { title: "Check the logo", assignee: "person:bo" });
    const done = await call("bo", "POST", `/api/groups/${id}/kanban/cards/${card.body.id}/answer`, { text: "Looks good." });
    expect(done.status).toBe(200);
    expect(done.body.ask.answer).toMatchObject({ text: "Looks good.", person: { id: "bo" } });
    expect((await call("ada", "POST", `/api/groups/${id}/kanban/cards/${card.body.id}/answer`, {})).status).toBe(409);
  });

  it("lets a Member leave, but not take anyone else out", async () => {
    const id = await workspace();
    await call("bo", "GET", "/api/me");
    expect((await call("bo", "DELETE", `/api/groups/${id}/members/ada`)).status).toBe(403);
    expect((await call("bo", "DELETE", `/api/groups/${id}/members/bo`)).status).toBe(200);
    expect((await call("bo", "GET", "/api/groups")).body.some((group: { id: string }) => group.id === id)).toBe(false);
    expect((await call("bo", "GET", `/api/groups/${id}/kanban`)).status).toBe(403);
    // A stranger cannot use the same address to touch the workspace.
    expect((await call("cy", "DELETE", `/api/groups/${id}/members/cy`)).status).toBe(403);
  });

  it("opens a dashboard's live connection to the workspace's object through the Worker", async () => {
    const id = await workspace();
    const response = await worker.fetch(`https://catervas.test/api/groups/${id}/stream`, {
      headers: { upgrade: "websocket", [STAND_IN_HEADER]: "ada" },
    });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    socket.accept();
    const heard: { type: string }[] = [];
    socket.addEventListener("message", (event: MessageEvent) => {
      heard.push(JSON.parse(event.data as string));
    });
    await call("ada", "POST", `/api/groups/${id}/kanban/cards`, { title: "Live" });
    const end = Date.now() + 3000;
    while (!heard.some((news) => news.type === "kanban") && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(heard.some((news) => news.type === "kanban")).toBe(true);
    socket.close();
    // A stranger is not let in.
    const refused = await worker.fetch(`https://catervas.test/api/groups/${id}/stream`, { headers: { upgrade: "websocket", [STAND_IN_HEADER]: "cy" } });
    expect(refused.status).toBe(403);
  });

  // Found by the complete test of staging on 2026-11-21 (fault D6): the host kept this connection but said it had
  // none, so the dashboard never opened it, and another person's change showed only after a reload.
  it("says it offers a live connection for each workspace, and tells open dashboards when the people change", async () => {
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ live: false, workspaceLive: true });
    const id = await workspace();
    const open = async (who: string) => {
      const response = await worker.fetch(`https://catervas.test/api/groups/${id}/stream`, { headers: { upgrade: "websocket", [STAND_IN_HEADER]: who } });
      expect(response.status).toBe(101);
      const socket = response.webSocket!;
      socket.accept();
      const heard: { type: string; groupId?: string }[] = [];
      let closed: number | null = null;
      socket.addEventListener("message", (event: MessageEvent) => heard.push(JSON.parse(event.data as string)));
      socket.addEventListener("close", (event: CloseEvent) => (closed = event.code));
      return { socket, heard, closed: () => closed };
    };
    const wait = async (check: () => boolean) => {
      const end = Date.now() + 3000;
      while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
      return check();
    };
    // Bo is a Member already: he is known to the host, so the invitation made him one at once.
    await call("bo", "GET", "/api/me");
    const members = (await call("ada", "GET", `/api/groups/${id}/members`)).body.members as { personId: string; role: string }[];
    expect(members.map((each) => each.personId).sort()).toEqual(["ada", "bo"]);
    const ada = await open("ada");
    const bo = await open("bo");
    // Bo's card shows in Ada's dashboard without a reload, and Ada's in Bo's.
    await call("bo", "POST", `/api/groups/${id}/kanban/cards`, { title: "From Bo" });
    expect(await wait(() => ada.heard.some((news) => news.type === "kanban"))).toBe(true);
    await call("ada", "POST", `/api/groups/${id}/kanban/cards`, { title: "From Ada" });
    expect(await wait(() => bo.heard.some((news) => news.type === "kanban"))).toBe(true);
    // Bo is made an Owner: both open dashboards are told that the people changed, and read them again.
    expect((await call("ada", "PUT", `/api/groups/${id}/members/bo`, { role: "owner" })).status).toBe(200);
    expect(await wait(() => ada.heard.some((news) => news.type === "people" && news.groupId === id))).toBe(true);
    expect(await wait(() => bo.heard.some((news) => news.type === "people" && news.groupId === id))).toBe(true);
    // Removed, Bo's connection is closed with the code that tells his dashboard not to try again.
    expect((await call("ada", "DELETE", `/api/groups/${id}/members/bo`)).status).toBe(200);
    expect(await wait(() => bo.closed() === 4003)).toBe(true);
    ada.socket.close();
  });

  it("says what it does not offer yet, and deletes a workspace with everything in it", async () => {
    const id = await workspace();
    expect(await call("ada", "GET", "/api/doctor")).toMatchObject({ status: 404, body: { error: "This is not offered by Catervas in the cloud yet." } });
    expect((await call("ada", "GET", "/api/agents/ag_none")).status).toBe(404);
    expect((await call("ada", "GET", "/api/nothing/here")).status).toBe(404);
    expect((await call("ada", "DELETE", `/api/groups/${id}`)).status).toBe(204);
    expect((await call("ada", "GET", "/api/groups")).body.map((group: { id: string }) => group.id)).not.toContain(id);
    expect((await call("ada", "GET", `/api/groups/${id}/kanban`)).status).toBe(404);
  });
});

describe("requests from other sites", () => {
  // Gap 8 of the cloud audit: the Worker never looked at which site a request came from.
  it("refuses a change or a live connection from a page on another site, and passes its own pages and programs", async () => {
    const at = (method: string, headers: Record<string, string>) => new Request("https://catervas.test/api/groups", { method, headers });
    expect(fromAnotherSite(at("POST", { origin: "https://hostile.example" }))).toBe(true);
    expect(fromAnotherSite(at("DELETE", { origin: "null" }))).toBe(true);
    expect(fromAnotherSite(at("GET", { upgrade: "websocket", origin: "https://hostile.example" }))).toBe(true);
    expect(fromAnotherSite(at("POST", { "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(fromAnotherSite(at("POST", { origin: "https://catervas.test" }))).toBe(false);
    expect(fromAnotherSite(at("GET", { upgrade: "websocket", origin: "https://catervas.test" }))).toBe(false);
    expect(fromAnotherSite(at("POST", {}))).toBe(false);
    expect(fromAnotherSite(at("GET", { origin: "https://hostile.example" }))).toBe(false);
    const refused = await call("ada", "POST", "/api/groups", { name: "From a hostile page" }, { origin: "https://hostile.example" });
    expect(refused).toEqual({ status: 403, body: { error: ANOTHER_SITE } });
    expect((await call("ada", "POST", "/api/groups", { name: `From its own page ${++made}` }, { origin: "https://catervas.test" })).status).toBe(201);
  });
});
