import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { GroupSpec, buildWorkflow } from "@catervas/core";
import { describe, expect, it } from "vitest";
import { ROUTE_ACCESS } from "../../daemon/src/access.js";
import { Accounts } from "../src/accounts.js";
import { workspaceRoutes } from "../src/workspace-routes.js";
import type { AgentMirror } from "../src/agents-door.js";
import type { Workspace } from "../src/workspace.js";
import { CAP_WORDS, PEOPLE_HEADER, PERSON_HEADER } from "../src/workspace-object.js";
import { StandInBox } from "./stand-in-box.js";
import { organisations } from "./worker.js";

let made = 0;
const ada = { id: "ada", email: "ada@example.com", name: "Ada" };
const people = [{ id: "ada", name: "Ada", role: "owner" as const }];

/** A new workspace in the account database and in its own object, as the Worker makes one. */
async function setUp(namespace: DurableObjectNamespace = env.WORKSPACES) {
  const id = `grp_obj${++made}`;
  const accounts = new Accounts(env.ACCOUNTS);
  await accounts.arrive(ada);
  const spec = GroupSpec.parse({ id, ownerId: ada.id, name: `Workspace ${made}` });
  await accounts.createWorkspace(spec, ada.id);
  const stub = (namespace as typeof env.WORKSPACES).get(namespace.idFromName(id));
  await stub.setUp(spec, people);
  /** A call as the Worker passes it on, already checked, from Ada. */
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await stub.fetch(`https://workspace${path}`, {
      method,
      headers: {
        [PERSON_HEADER]: JSON.stringify(ada),
        [PEOPLE_HEADER]: JSON.stringify(people),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? undefined : (JSON.parse(text) as Record<string, any>) };
  };
  return { id, spec, stub, call, accounts };
}

describe("a workspace's object", () => {
  it("keeps pages and tells the account database which workspace each one is in", async () => {
    const { id, call, accounts } = await setUp();
    const made = await call("POST", `/api/groups/${id}/items`, { kind: "page", name: "Plan" });
    expect(made.status).toBe(201);
    const pageId = made.body!.id as string;
    expect(await accounts.placeOf("item", pageId)).toBe(id);
    const saved = await call("PUT", `/api/items/${pageId}/content`, { content: { markdown: "# Plan\n\nFirst words.", blocks: null }, revision: made.body!.revision });
    expect(saved.status).toBe(200);
    expect((await call("GET", `/api/items/${pageId}`)).body).toMatchObject({ id: pageId, name: "Plan" });
    expect((await call("GET", `/api/items/${pageId}/versions`)).status).toBe(200);
    // Another workspace's object knows nothing of it.
    const other = await setUp();
    expect((await other.call("GET", `/api/items/${pageId}`)).status).toBe(404);
  });

  it("keeps the board of cards, with the person who made each card", async () => {
    const { id, call } = await setUp();
    const card = await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Write the guide" });
    expect(card.status).toBe(201);
    const board = await call("GET", `/api/groups/${id}/kanban`);
    expect(board.body!.cards.map((each: { title: string }) => each.title)).toEqual(["Write the guide"]);
    expect(board.body!.cards[0].createdByPerson).toMatchObject({ id: "ada" });
    // A call for another workspace is refused by this one.
    expect((await call("GET", `/api/groups/grp_other/kanban`)).status).toBe(404);
  });

  it("keeps sub-cards, with the database's own rules for them, and files attached to cards", async () => {
    const { id, stub, call } = await setUp();
    const parent = (await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Plan the launch", priority: "high" })).body!;
    const sub = await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Write the post", parentId: parent.id, startDate: "2026-12-01" });
    expect(sub.status).toBe(201);
    expect(sub.body).toMatchObject({ parentId: parent.id, startDate: "2026-12-01" });
    const read = (await call("GET", `/api/groups/${id}/kanban/cards/${parent.id}`)).body!;
    expect(read.subCardList.map((each: { title: string }) => each.title)).toEqual(["Write the post"]);
    expect(read.history.map((line: { what: string }) => line.what)).toEqual([`added the sub-card "Write the post"`]);
    // A third level, but no fourth.
    const third = await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Pick the photo", parentId: sub.body!.id });
    expect(third.status).toBe(201);
    expect((await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Too deep", parentId: third.body!.id })).status).toBe(400);
    // The object's own database refuses what the code would have refused, written to it directly.
    const refusals = await runInDurableObject(stub, async (_instance, state) => {
      const tried = (sql: string, ...values: (string | number)[]) => {
        try {
          state.storage.sql.exec(sql, ...values);
          return "kept";
        } catch (error) {
          return (error as Error).message;
        }
      };
      const card = `INSERT INTO kanban_cards (id, owner_id, group_id, column_id, title, position, created_at, updated_at) VALUES (?, 'ada', ?, ?, 'x', 0, 0, 0)`;
      const inside = `INSERT INTO kanban_sub_cards (card_id, parent_id) VALUES (?, ?)`;
      tried(card, "kcard_raw1", "grp_elsewhere", parent.columnId);
      tried(card, "kcard_raw2", id, parent.columnId);
      tried(card, "kcard_raw3", id, parent.columnId);
      tried(card, "kcard_raw4", id, parent.columnId);
      tried(inside, "kcard_raw4", "kcard_raw3");
      const wait = `INSERT INTO kanban_card_waits (card_id, waits_for) VALUES (?, ?)`;
      tried(wait, "kcard_raw2", parent.id);
      const waitCircle = tried(wait, parent.id, "kcard_raw2");
      const refused = {
        waitCircle,
        otherWorkspace: tried(inside, "kcard_raw1", parent.id),
        fourthLevel: tried(inside, "kcard_raw2", third.body!.id),
        itself: tried(inside, parent.id, parent.id),
        circle: tried(inside, parent.id, third.body!.id),
      };
      // Deleting a card deletes the cards under it at every level, in the cloud's own storage too.
      tried(`DELETE FROM kanban_cards WHERE id = ?`, "kcard_raw3");
      const left = state.storage.sql.exec(`SELECT COUNT(*) AS n FROM kanban_cards WHERE id IN ('kcard_raw3', 'kcard_raw4')`).one().n;
      return { ...refused, left };
    });
    expect(refusals.otherWorkspace).toContain("same workspace");
    expect(refusals.fourthLevel).toContain("three levels deep");
    expect(refusals.itself).toContain("inside itself");
    expect(refusals.circle).toContain("one of its own sub-cards");
    expect(refusals.left).toBe(0);
    expect(refusals.waitCircle).toContain("in a circle");
    // A file attached to a card, sent as it is.
    const attached = await stub.fetch(`https://workspace/api/groups/${id}/kanban/cards/${parent.id}/files?name=notes.txt`, {
      method: "POST",
      headers: { [PERSON_HEADER]: JSON.stringify(ada), [PEOPLE_HEADER]: JSON.stringify(people), "content-type": "application/octet-stream" },
      body: "Launch notes",
    });
    expect(attached.status).toBe(201);
    expect(((await attached.json()) as { files: { name: string }[] }).files.map((file) => file.name)).toEqual(["notes.txt"]);
    // Deleting the card deletes its sub-card too.
    expect((await call("DELETE", `/api/groups/${id}/kanban/cards/${parent.id}`)).status).toBe(200);
    expect((await call("GET", `/api/groups/${id}/kanban/cards/${sub.body!.id}`)).status).toBe(404);
  });

  it("receives moved cards once, however often the step is run, and removes the originals only once they are there", async () => {
    const left = await setUp();
    const right = await setUp();
    const card = (await left.call("POST", `/api/groups/${left.id}/kanban/cards`, { title: "Half moved" })).body!;
    await left.call("POST", `/api/groups/${left.id}/kanban/cards`, { title: "Its sub-card", parentId: card.id });
    const mover = { personId: "ada", name: "Ada" };
    const packed = await left.stub.packCardsForMove([card.id], false);
    if (!("value" in packed)) throw new Error("Not packed.");
    const pack = packed.value as never as Parameters<typeof right.stub.receiveMovedCards>[0];
    // Refused while the other workspace holds nothing of it.
    expect(await left.stub.removeMovedCards(pack, { written: [], present: [] }, right.id, "Right", mover)).toMatchObject({ refused: { status: 500 } });
    // The move stops after the copy, and is run again: there is still one copy.
    const first = await right.stub.receiveMovedCards(pack, mover);
    const again = await right.stub.receiveMovedCards(pack, mover);
    if (!("value" in first) || !("value" in again)) throw new Error("Not received.");
    expect(first.value.written).toHaveLength(2);
    expect(again.value.written).toEqual([]);
    const board = (await right.call("GET", `/api/groups/${right.id}/kanban`)).body!;
    expect(board.cards.map((each: { title: string }) => each.title).sort()).toEqual(["Half moved", "Its sub-card"]);
    expect(await left.stub.removeMovedCards(pack, again.value, right.id, "Right", mover)).toEqual({ value: null });
    expect((await left.call("GET", `/api/groups/${left.id}/kanban`)).body!.cards).toEqual([]);
  });

  it("keeps no whiteboard, folder or spreadsheet, and gives none kept from before", async () => {
    const { id, stub, call, accounts } = await setUp();
    // A whiteboard, a folder and a spreadsheet as an earlier Catervas kept them, written straight into the database.
    await runInDurableObject(stub, async (instance) => {
      const store = (instance as unknown as { workspace: Workspace }).workspace.store;
      store.createBoard("brd_kept", id, ada.id, "Old plans");
      store.insertFolder({ id: "fld_kept", groupId: id, parentId: null, name: "Research" }, ada.id);
      store.insertItem({ id: "sht_kept", groupId: id, folderId: null, kind: "spreadsheet", name: "Costs", content: JSON.stringify({ kind: "tables", tables: [] }), updatedBy: null }, ada.id);
    });
    const gone: [string, string, unknown?][] = [
      ["POST", `/api/groups/${id}/boards`, {}],
      ["GET", "/api/boards/board/brd_kept"],
      ["PUT", "/api/boards/board/brd_kept", { doc: { items: [], arrows: [], workflows: [] }, version: 0 }],
      ["PATCH", "/api/boards/board/brd_kept", { name: "New" }],
      ["DELETE", "/api/boards/board/brd_kept"],
      ["POST", `/api/groups/${id}/folders`, { name: "Designs" }],
      ["PATCH", "/api/folders/fld_kept", { name: "New" }],
      ["DELETE", "/api/folders/fld_kept"],
      ["GET", "/api/items/sht_kept"],
      ["PATCH", "/api/items/sht_kept", { name: "New" }],
      ["DELETE", "/api/items/sht_kept"],
    ];
    for (const [method, path, body] of gone) expect((await call(method, path, body)).status, `${method} ${path}`).toBe(404);
    expect((await call("POST", `/api/groups/${id}/items`, { kind: "spreadsheet", name: "New costs" })).status).toBe(400);
    // The workspace lists only its pages, and the account database is told of no spreadsheet.
    const page = await call("POST", `/api/groups/${id}/items`, { kind: "page", name: "Plan" });
    expect(await accounts.placeOf("item", page.body!.id)).toBe(id);
    expect(await accounts.placeOf("item", "sht_kept")).toBeUndefined();
    const mine = (await stub.listedView()) as unknown as Record<string, unknown>;
    expect(mine).not.toHaveProperty("boards");
    expect(mine).not.toHaveProperty("folders");
    expect((mine.items as { name: string }[]).map((each) => each.name)).toEqual(["Plan"]);
  });

  it("answers 404 to the routes of a job named by a whiteboard and to its drawing, and tells the jobs' time zone", async () => {
    const { id, stub, call } = await setUp();
    // A job of the workspace, written into its database: this workspace has no agent to run one made through its route.
    const jobId = "w_morning";
    await runInDurableObject(stub, async (instance) => {
      const store = (instance as unknown as { workspace: Workspace }).workspace.store;
      let next = 0;
      const workflow = buildWorkflow(
        { name: "Morning check", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, steps: [{ key: "a", kind: "task", title: "Look", instructions: "Look." }] },
        { id: jobId, x: 0, y: 0, runnerId: null },
        (prefix) => `${prefix}_${++next}`,
      );
      store.insertJob({ id: jobId, ownerId: ada.id, owner: { groupId: id }, workflow, effort: "low", enabled: false, now: Date.now() });
    });
    for (const [method, path, body] of [
      ["PUT", `/api/jobs/board/brd_kept/${jobId}`, { on: true }],
      ["POST", `/api/jobs/board/brd_kept/${jobId}/run`],
      ["GET", `/api/jobs/board/brd_kept/${jobId}/runs`],
      ["PUT", `/api/jobs/${jobId}/drawing`, { board: "brd_kept" }],
      ["DELETE", `/api/jobs/${jobId}/drawing`],
    ] as [string, string, unknown?][]) {
      expect((await call(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
    const detail = (await call("GET", `/api/jobs/${jobId}`)).body!;
    expect(detail).not.toHaveProperty("drawing");
    expect(detail).not.toHaveProperty("whiteboards");
    const statuses = (await stub.jobStatuses()) as unknown as { jobId: string; timeZone: string }[];
    expect(statuses.find((each) => each.jobId === jobId)?.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("keeps pictures' bytes in R2", async () => {
    const { id, stub } = await setUp();
    // The smallest GIF picture there is.
    const gif = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="), (c) => c.charCodeAt(0));
    const sent = await stub.fetch(`https://workspace/api/groups/${id}/files?name=dot.gif`, {
      method: "POST",
      headers: { [PERSON_HEADER]: JSON.stringify(ada), "content-type": "image/gif" },
      body: gif,
    });
    expect(sent.status).toBe(201);
    const file = (await sent.json()) as { id: string };
    const read = await stub.fetch(`https://workspace/api/groups/${id}/files/${file.id}`, { headers: { [PERSON_HEADER]: JSON.stringify(ada) } });
    expect(read.headers.get("content-type")).toBe("image/gif");
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(gif);
  });

  it("keeps the workspace's logo through a rename, shows it, and takes it away again", async () => {
    const { id, call, stub } = await setUp();
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const changed = await call("PATCH", `/api/groups/${id}`, { logo: png });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ logo: png });
    expect((await call("PATCH", `/api/groups/${id}`, { name: "Renamed" })).body).toMatchObject({ name: "Renamed", logo: png });
    // The Worker copies the spec into the account database after a change, so the logo goes with it.
    expect(await stub.spec()).toMatchObject({ name: "Renamed", logo: png });
    expect((await call("PATCH", `/api/groups/${id}`, { logo: "data:image/svg+xml;base64,PHN2Zy8+" })).status).toBe(400);
    expect((await call("PATCH", `/api/groups/${id}`, { logo: null })).body).toMatchObject({ logo: null });
    expect((await stub.spec()).logo).toBeNull();
  });

  it("shows a colour for a workspace with none saved, keeps a chosen one, and refuses one that is not of the eight", async () => {
    const { id, call, stub } = await setUp();
    expect(["teal", "violet", "moss", "plum", "indigo", "ochre", "slate", "clay"]).toContain((await stub.view()).colour);
    const changed = await call("PATCH", `/api/groups/${id}`, { colour: "indigo" });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ colour: "indigo" });
    expect((await call("PATCH", `/api/groups/${id}`, { name: "Renamed" })).body).toMatchObject({ name: "Renamed", colour: "indigo" });
    expect(await stub.spec()).toMatchObject({ colour: "indigo" });
    expect((await call("PATCH", `/api/groups/${id}`, { colour: "yellow" })).status).toBe(400);
    expect((await stub.view()).colour).toBe("indigo");
  });

  it("changes the workspace's goal and lists it for the Worker", async () => {
    const { id, call, stub } = await setUp();
    const changed = await call("PATCH", `/api/groups/${id}`, { goal: "Ship the guide" });
    expect(changed.status).toBe(200);
    expect((await stub.spec()).goal).toMatchObject({ text: "Ship the guide", setAt: expect.any(Number) });
    expect(await stub.goalView()).toMatchObject({ groupId: id, text: "Ship the guide", state: "not-started", agent: null });
    expect((await call("GET", `/api/groups/${id}/goal`)).body).toMatchObject({ text: "Ship the guide" });
    // With no agent in the workspace there is nobody to hand the goal to, and the person is told so.
    const start = await call("POST", `/api/groups/${id}/goal/start`);
    expect(start.status).toBe(409);
    expect(start.body!.error).toMatch(/Make the workspace's agent first/);
  });

  it("sets no alarm while nothing is waiting, sets it while a notice waits for an agent, and clears it again", async () => {
    const { id, stub, call } = await setUp();
    const read = () =>
      runInDurableObject(stub, async (_instance, state) => ({
        tick: (state.storage.sql.exec("SELECT at FROM wakeups WHERE scope = 'notices' AND key = 'tick'").toArray()[0]?.at as number | undefined) ?? null,
        alarm: await state.storage.getAlarm(),
      }));
    // An idle workspace is never woken, not even while its agent is in the middle of a reply.
    await stub.agentChanged("ag_bo", mirror("ag_bo", "Bo", { busy: ["ses_bo"], sessions: ["ses_bo"] }));
    await stub.agentTurnNews("ag_bo", { kind: "began", sessionId: "ses_bo" });
    expect(await read()).toEqual({ tick: null, alarm: null });
    // A card is given to Bo, whose conversation about it is in the middle of a reply: the notice waits for the
    // reply to end, and the notices ask to look again later, which the alarm is set for.
    const card = (await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Write the guide" })).body!.id as string;
    await runInDurableObject(stub, (instance) => void (instance as unknown as { workspace: Workspace }).workspace.store.setTeamConversation("ag_bo", `card:${card}`, "ses_bo"));
    expect((await call("PATCH", `/api/groups/${id}/kanban/cards/${card}`, { assignee: "ag_bo" })).status).toBe(200);
    const during = await read();
    expect(during.tick).not.toBeNull();
    expect(during.alarm).toBe(during.tick);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const looked = await read();
    expect(looked.tick).toBeGreaterThanOrEqual(during.tick!);
    expect(looked.alarm).toBe(looked.tick);
    // Bo is deleted: the notice has nowhere to go, and once the notices have found that, the alarm is cleared.
    await stub.agentChanged("ag_bo", null);
    // Each look is made due now, rather than waiting the notices' time.
    for (let look = 0; look < 3 && (await read()).tick !== null; look++) {
      await runInDurableObject(stub, (_instance, state) => void state.storage.sql.exec("UPDATE wakeups SET at = 0 WHERE scope = 'notices'"));
      await runDurableObjectAlarm(stub);
    }
    expect(await read()).toEqual({ tick: null, alarm: null });
  });

  it("tells what an agent does with its card, on the board's marks and on the opened card, and tells open dashboards when it changes", async () => {
    // Card kcard_0ca36d0a96: the same states as on a person's own computer, from what the agents' objects tell.
    const { id, stub, call } = await setUp();
    await stub.agentChanged("ag_cw", mirror("ag_cw", "Cy", { sessions: ["ses_a", "ses_b", "ses_c"] }));
    // No agent's object answers here, so the notices of the cards given to Cy are held, and the conversations stay the cards'.
    await runInDurableObject(stub, (instance) => void (instance as unknown as { workspace: Workspace }).workspace.notices.hold(id, "test"));
    const opened = await stub.fetch(`https://workspace/api/groups/${id}/stream`, { headers: { upgrade: "websocket", [PERSON_HEADER]: JSON.stringify(ada) } });
    const socket = opened.webSocket!;
    socket.accept();
    const heard: { type: string; cardId?: string; groupId?: string }[] = [];
    socket.addEventListener("message", (event) => {
      if (event.data !== "pong") heard.push(JSON.parse(event.data as string));
    });
    const card = async (title: string, sessionId: string | null) => {
      const made = (await call("POST", `/api/groups/${id}/kanban/cards`, { title, assignee: "ag_cw" })).body!.id as string;
      if (sessionId !== null)
        await runInDurableObject(stub, (instance) => void (instance as unknown as { workspace: Workspace }).workspace.store.setTeamConversation("ag_cw", `card:${made}`, sessionId));
      return made;
    };
    const busy = await card("Busy", "ses_a");
    const asking = await card("Asking", "ses_b");
    const failed = await card("Failed", "ses_c");
    const fresh = await card("Fresh", null);
    const marks = async () => (await call("GET", `/api/groups/${id}/kanban/work`)).body!.cards as Record<string, string>;

    // Nothing is going on yet, and no reply has ended: each card with a conversation is idle, and the fresh one has no mark.
    expect(await marks()).toEqual({ [busy]: "idle", [asking]: "idle", [failed]: "idle" });

    // A reply goes on in the first, an approval waits in the second, and the third's reply ended in an error.
    heard.length = 0;
    await stub.agentChanged("ag_cw", mirror("ag_cw", "Cy", { sessions: ["ses_a", "ses_b", "ses_c"], busy: ["ses_a"], askingIn: ["ses_b"], asking: true }));
    await stub.agentTurnNews("ag_cw", { kind: "ended", sessionId: "ses_c", reason: "error" });
    expect(await marks()).toEqual({ [busy]: "working", [asking]: "waiting", [failed]: "stuck" });
    // Each of the three cards is told to open dashboards; the fresh card is not.
    await until(() => [busy, asking, failed].every((cardId) => heard.some((news) => news.type === "cardWork" && news.cardId === cardId && news.groupId === id)));
    expect(heard.some((news) => news.type === "cardWork" && news.cardId === fresh)).toBe(false);

    // The opened card says the same, with the agent and its conversation; a card with no conversation is not started.
    const detail = (cardId: string) => call("GET", `/api/groups/${id}/kanban/cards/${cardId}`);
    expect((await detail(busy)).body!.work).toMatchObject({ state: "working", agent: { id: "ag_cw", name: "Cy" }, sessionId: "ses_a", steps: [], pullRequest: null });
    expect((await detail(failed)).body!.work).toMatchObject({ state: "stuck", sessionId: "ses_c" });
    expect((await detail(fresh)).body!.work).toMatchObject({ state: "not-started", sessionId: null });
    // The pull request the agent named in a comment on its card is shown.
    await runInDurableObject(stub, (instance) => {
      const { kanban } = (instance as unknown as { workspace: Workspace }).workspace;
      kanban.comment(id, busy, "Opened https://github.com/acme/site/pull/12", { id: "ag_cw", name: "Cy" } as never);
    });
    expect((await detail(busy)).body!.work.pullRequest).toBe("https://github.com/acme/site/pull/12");

    // A question asked with ask_in_chat waits in the third: it waits for the person rather than being stuck.
    await stub.agentChanged("ag_cw", mirror("ag_cw", "Cy", { sessions: ["ses_a", "ses_b", "ses_c"] }), {
      id: "ag_cw",
      pendingPermissions: [],
      chatQuestions: [{ id: "q1", sessionId: "ses_c", questions: [], askedAt: 1 }],
    } as never);
    expect(await marks()).toEqual({ [busy]: "idle", [asking]: "idle", [failed]: "waiting" });

    // A card in the finished column has no mark, and the opened card says it is finished.
    const board = (await call("GET", `/api/groups/${id}/kanban`)).body!;
    const done = board.columns.find((column: { name: string }) => column.name === "Done").id as string;
    expect((await call("POST", `/api/groups/${id}/kanban/cards/${busy}/move`, { columnId: done, index: 0 })).status).toBe(200);
    expect(Object.keys(await marks())).not.toContain(busy);
    expect((await detail(busy)).body!.work.state).toBe("finished");
    socket.close(1000);
  });

  it("keeps several agents the person talks to, and sends the goal to the oldest one left", async () => {
    // A workspace may hold several agents that the person talks to (owner, 7 December 2026). Their objects telling the
    // workspace how they stand is never refused, and the oldest is the one the goal goes to.
    const { stub } = await setUp();
    await stub.agentChanged("ag_one", mirror("ag_one", "One"));
    await stub.agentChanged("ag_two", mirror("ag_two", "Two"));
    await stub.agentChanged("ag_rex", mirror("ag_rex", "Rex", { jobsOnly: true }));
    expect((await stub.view()).members).toEqual(["ag_one", "ag_two", "ag_rex"]);
    expect((await stub.goalView()).agent).toEqual({ id: "ag_one", name: "One" });
    // Once the oldest is deleted, the next agent the person talks to has the goal.
    await stub.agentChanged("ag_one", null);
    expect((await stub.view()).members).toEqual(["ag_two", "ag_rex"]);
    expect((await stub.goalView()).agent).toEqual({ id: "ag_two", name: "Two" });
  });

  it("sends each open dashboard what changes, and closes the connection of a person no longer in the workspace", async () => {
    const { id, stub, call } = await setUp();
    const opened = await stub.fetch(`https://workspace/api/groups/${id}/stream`, {
      headers: { upgrade: "websocket", [PERSON_HEADER]: JSON.stringify(ada) },
    });
    expect(opened.status).toBe(101);
    const socket = opened.webSocket!;
    socket.accept();
    const heard: { type: string }[] = [];
    let closed: number | null = null;
    socket.addEventListener("message", (event) => {
      if (event.data !== "pong") heard.push(JSON.parse(event.data as string));
    });
    socket.addEventListener("close", (event) => {
      closed = event.code;
    });

    await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Heard live" });
    await until(() => heard.some((news) => news.type === "kanban"));

    // A ping is answered by Cloudflare itself, without waking the object.
    const pong = new Promise<string>((resolve) => socket.addEventListener("message", (event) => event.data === "pong" && resolve("pong")));
    socket.send("ping");
    expect(await pong).toBe("pong");

    await stub.setPeople([]);
    await until(() => closed !== null);
    expect(closed).toBe(4003);
  });

  it("sends an agent's new events only to the dashboards that follow its chat, and says when none follows", async () => {
    const { id, stub } = await setUp();
    await stub.agentChanged("ag_followed", mirror("ag_followed", "Followed"));
    const open = async () => {
      const opened = await stub.fetch(`https://workspace/api/groups/${id}/stream`, {
        headers: { upgrade: "websocket", [PERSON_HEADER]: JSON.stringify(ada) },
      });
      const socket = opened.webSocket!;
      socket.accept();
      const heard: { type: string; agentId?: string; seq?: number; error?: string }[] = [];
      socket.addEventListener("message", (event) => {
        if (event.data !== "pong") heard.push(JSON.parse(event.data as string));
      });
      return { socket, heard };
    };
    const follower = await open();
    const other = await open();
    const event = (seq: number) => ({ seq, sessionId: "ses_1", ts: seq, event: { type: "message.delta", role: "assistant", text: `part ${seq}` } }) as never;

    // Nobody follows yet: the agent is told so, and stops sending.
    expect(await stub.agentEvents("ag_followed", [event(1)])).toBe(0);

    follower.socket.send(JSON.stringify({ type: "subscribe", agentId: "ag_followed" }));
    await until(() => follower.heard.some((news) => news.type === "subscribed" && news.agentId === "ag_followed"));
    expect(await stub.agentEvents("ag_followed", [event(2), event(3)])).toBe(1);
    await until(() => follower.heard.filter((news) => news.type === "event").length === 2);
    expect(follower.heard.filter((news) => news.type === "event").map((news) => news.seq)).toEqual([2, 3]);
    // The dashboard that does not follow the agent gets none of its chat.
    expect(other.heard.some((news) => news.type === "event")).toBe(false);

    // An agent of another workspace, or none, cannot be followed.
    other.socket.send(JSON.stringify({ type: "subscribe", agentId: "ag_elsewhere" }));
    await until(() => other.heard.some((news) => news.type === "error"));
    expect(other.heard.some((news) => news.type === "subscribed")).toBe(false);
    expect(await stub.agentEvents("ag_elsewhere", [event(4)])).toBe(0);

    // Once the dashboard that followed has gone, none follows.
    follower.socket.close(1000);
    await until(() => true);
    await expect.poll(() => stub.agentEvents("ag_followed", [event(5)])).toBe(0);
  });

  it("is put away while a dashboard is open, and wakes with its rows, its notices and the dashboard's connection", async () => {
    const { id, stub, call } = await setUp();
    await call("POST", `/api/groups/${id}/kanban/cards`, { title: "Before" });
    const opened = await stub.fetch(`https://workspace/api/groups/${id}/stream`, {
      headers: { upgrade: "websocket", [PERSON_HEADER]: JSON.stringify(ada) },
    });
    const socket = opened.webSocket!;
    socket.accept();
    const heard: { type: string; groupId?: string; board?: unknown }[] = [];
    socket.addEventListener("message", (event) => {
      if (event.data !== "pong") heard.push(JSON.parse(event.data as string));
    });

    // Cloudflare puts the object away: its memory is gone, its connection waits without it.
    await evictDurableObject(stub);
    await call("POST", `/api/groups/${id}/kanban/cards`, { title: "After" });
    const board = await call("GET", `/api/groups/${id}/kanban`);
    expect(board.body!.cards.map((each: { title: string }) => each.title).sort()).toEqual(["After", "Before"]);
    // The woken object still reaches the dashboard: it says the board changed, and the dashboard reads it again.
    await until(() => heard.some((news) => news.type === "kanban" && news.groupId === id && news.board === undefined));
    // The woken object has nothing waiting, so it sets no alarm.
    expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).toBeNull();
  });

  it("serves only routes the daemon serves, each checked by the Worker with the daemon's rights table", () => {
    const routes = workspaceRoutes({} as never).routes.map((route) => `${route.method} ${route.path}`);
    expect(routes.length).toBeGreaterThan(30);
    for (const route of routes) expect(ROUTE_ACCESS[route], route).toBeDefined();
  });

  it("counts its running containers, and asks the limits socket before another wakes", async () => {
    const { stub } = await setUp(env.CEILING_WORKSPACES);
    // Agents whose containers run: when a waking is refused, the workspace asks each counted agent, and keeps those that run.
    for (const each of ["ag_1", "ag_2", "ag_3"]) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    expect(await stub.mayWake("ag_1")).toEqual({ allowed: true });
    expect(await stub.mayWake("ag_2")).toEqual({ allowed: true });
    // Already awake is allowed again; a third is past the ceiling the deployment gave.
    expect(await stub.mayWake("ag_1")).toEqual({ allowed: true });
    const third = await stub.mayWake("ag_3");
    expect(third.allowed).toBe(false);
    expect(await stub.containersRunning()).toEqual(["ag_1", "ag_2"]);
    await stub.containerSlept("ag_1");
    expect(await stub.mayWake("ag_3")).toEqual({ allowed: true });
  });

  it("caps the containers awake in one workspace, and leaves another workspace free to wake its own", async () => {
    const one = await setUp(env.CAPPED_WORKSPACES);
    const two = await setUp(env.CAPPED_WORKSPACES);
    for (const each of ["cap_a1", "cap_a2", "cap_a3", "cap_b1"]) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    expect(await one.stub.mayWake("cap_a1")).toEqual({ allowed: true });
    expect(await one.stub.mayWake("cap_a2")).toEqual({ allowed: true });
    const third = await one.stub.mayWake("cap_a3");
    expect(third).toEqual({ allowed: false, reason: CAP_WORDS.workspace(2), full: "workspace" });
    // The refused agent took no place anywhere, in the workspace or the deployment.
    expect(await one.stub.containersRunning()).toEqual(["cap_a1", "cap_a2"]);
    expect(await env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("all")).awake()).not.toContain("cap_a3");
    // Another workspace is not affected.
    expect(await two.stub.mayWake("cap_b1")).toEqual({ allowed: true });
    // A sleep frees the place.
    await one.stub.containerSlept("cap_a1");
    expect(await one.stub.mayWake("cap_a3")).toEqual({ allowed: true });
    for (const [stub, ids] of [[one.stub, ["cap_a2", "cap_a3"]], [two.stub, ["cap_b1"]]] as const) for (const id of ids) await stub.containerSlept(id);
  });

  it("gives back the place of a container that stopped before refusing for the workspace's cap", async () => {
    const { stub } = await setUp(env.CAPPED_WORKSPACES);
    for (const each of ["heal_1", "heal_2", "heal_3"]) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    await stub.mayWake("heal_1");
    await stub.mayWake("heal_2");
    // heal_1's container stopped without telling its workspace.
    StandInBox.for(env.AGENTS.idFromName("heal_1").toString(), env.FILES).running = false;
    expect(await stub.mayWake("heal_3")).toEqual({ allowed: true });
    expect((await stub.containersRunning()).sort()).toEqual(["heal_2", "heal_3"]);
    for (const id of ["heal_1", "heal_2", "heal_3"]) await stub.containerSlept(id);
  });

  it("caps the containers awake in one organisation across its workspaces, and frees the place on sleep", async () => {
    const one = await setUp(env.CAPPED_WORKSPACES);
    const two = await setUp(env.CAPPED_WORKSPACES);
    const other = await setUp(env.CAPPED_WORKSPACES);
    organisations[one.id] = "org_caps";
    organisations[two.id] = "org_caps";
    organisations[other.id] = "org_other";
    for (const each of ["org_a1", "org_a2", "org_b1", "org_b2", "org_c1"]) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    expect(await one.stub.mayWake("org_a1")).toEqual({ allowed: true });
    expect(await one.stub.mayWake("org_a2")).toEqual({ allowed: true });
    expect(await two.stub.mayWake("org_b1")).toEqual({ allowed: true });
    // The fourth in the organisation is refused, though its own workspace has room.
    expect(await two.stub.mayWake("org_b2")).toEqual({ allowed: false, reason: CAP_WORDS.organisation(3), full: "organisation" });
    expect(await two.stub.containersRunning()).toEqual(["org_b1"]);
    const counted = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("organisation:org_caps"));
    expect((await counted.awake()).sort()).toEqual(["org_a1", "org_a2", "org_b1"]);
    // Another organisation is not affected.
    expect(await other.stub.mayWake("org_c1")).toEqual({ allowed: true });
    // A sleep in one workspace frees a place for the other.
    await one.stub.containerSlept("org_a1");
    expect(await counted.awake()).not.toContain("org_a1");
    expect(await two.stub.mayWake("org_b2")).toEqual({ allowed: true });
    for (const [stub, ids] of [[one.stub, ["org_a2"]], [two.stub, ["org_b1", "org_b2"]], [other.stub, ["org_c1"]]] as const) for (const id of ids) await stub.containerSlept(id);
  });

  it("gives back the organisation's place when the deployment's ceiling refuses", async () => {
    const { id, stub } = await setUp(env.CAPPED_WORKSPACES);
    organisations[id] = "org_full_deployment";
    StandInBox.for(env.AGENTS.idFromName("deep_1").toString(), env.FILES).running = true;
    const all = env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("all"));
    // The deployment is full: its ceiling in the tests is 50, taken by agents whose containers run.
    const fillers = Array.from({ length: 50 }, (_, at) => `deep_fill_${at}`);
    for (const each of fillers) {
      StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
      await all.take(each, 1_000);
    }
    try {
      expect(await stub.mayWake("deep_1")).toEqual({ allowed: false, reason: CAP_WORDS.deployment, full: "deployment" });
      expect(await env.CONTAINER_COUNT.get(env.CONTAINER_COUNT.idFromName("organisation:org_full_deployment")).awake()).toEqual([]);
      expect(await stub.containersRunning()).toEqual([]);
    } finally {
      for (const each of fillers) await all.give(each);
    }
  });

  it("applies no cap of its own when the deployment sets none", async () => {
    const { stub } = await setUp();
    const ids = ["free_1", "free_2", "free_3", "free_4"];
    for (const each of ids) StandInBox.for(env.AGENTS.idFromName(each).toString(), env.FILES).running = true;
    for (const each of ids) expect(await stub.mayWake(each)).toEqual({ allowed: true });
    for (const each of ids) await stub.containerSlept(each);
  });

  it("forgets everything of a deleted workspace", async () => {
    const { id, stub, call } = await setUp();
    await call("POST", `/api/groups/${id}/items`, { kind: "page", name: "Plan" });
    await stub.forget();
    const left = await runInDurableObject(stub, (_instance, state) => ({
      rows: state.storage.sql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'groups'").one().n,
    }));
    expect(left.rows).toBe(0);
  });
});

/** How an agent stands, as its object tells its workspace's object: awake and idle unless the test says otherwise. */
function mirror(id: string, name: string, more: Partial<AgentMirror> = {}): AgentMirror {
  return { id, name, state: "running", asleep: false, busy: [], asking: false, harness: { id: "claude-code" }, sessions: [], ...more };
}

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("the people a call names", () => {
  it("are added to the workspace's list or brought up to date, and nobody is taken out", async () => {
    const { stub } = await setUp();
    await stub.setPeople([
      { id: "ada", name: "Ada", role: "owner" },
      { id: "bo", name: "Bo", role: "member" },
    ]);
    // The Worker sends only the caller, here Ada under a new name.
    const response = await stub.fetch("https://workspace/api/groups/x/kanban", {
      headers: { [PERSON_HEADER]: JSON.stringify(ada), [PEOPLE_HEADER]: JSON.stringify([{ id: "ada", name: "Ada Lovelace", role: "owner" }]) },
    });
    await response.text();
    expect(await stub.peopleList()).toEqual([
      { id: "ada", name: "Ada Lovelace", role: "owner" },
      { id: "bo", name: "Bo", role: "member" },
    ]);
  });
});

describe("the count of a workspace's containers running", () => {
  it("gives back, when a waking is refused, the place of an agent whose container no longer runs", async () => {
    const { stub } = await setUp(env.CEILING_WORKSPACES);
    const awake = `ag_up_${made}`;
    StandInBox.for(env.AGENTS.idFromName(awake).toString(), env.FILES).running = true;
    expect(await stub.mayWake(awake)).toEqual({ allowed: true });
    // Counted as running, but its container stopped while nobody gave its place back.
    expect(await stub.mayWake(`ag_gone_${made}`)).toEqual({ allowed: true });
    expect(await stub.mayWake(`ag_new_${made}`)).toEqual({ allowed: true });
    expect(await stub.containersRunning()).toEqual([awake, `ag_new_${made}`]);
  });
});
