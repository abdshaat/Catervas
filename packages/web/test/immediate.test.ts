import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let store: typeof import("../src/store").store;
const old = { id: "old", live: true, createdAt: 1 };
const agent = { id: "a", name: "Alex", state: "running", group: { id: "g" } };
const list = "/api/agents/a/sessions";
let finish: (response: Response) => void;
let calls: string[];

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  store = (await import("../src/store")).store;
  Object.assign(store.snapshot(), {
    agents: [agent], sessions: { a: [old] }, selectedSession: { a: "old" },
    groups: [{ id: "g", name: "West", items: [{ id: "p", name: "Page" }] }],
    notices: { g: [{ id: "n" }] },
    threads: { g: [{ agentId: "a", sessionId: "old", state: { settled: false }, requests: [] }] },
  });
  calls = [];
  const held = new Promise<Response>((resolve) => { finish = resolve; });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + url);
    if (init.method === "GET") return Response.json(url === list ? [old] : { threads: [], notices: [] });
    if (url.endsWith("/prompt") || url.endsWith("/saved")) return Response.json({});
    return held;
  });
});
afterEach(() => vi.unstubAllGlobals());

it("opens the requested Customize section and clears the delete question on a fresh visit", () => {
  store.openSettings("a", "manage", { confirmDelete: true });
  expect(store.snapshot()).toMatchObject({
    selectedAgentId: "a", agentTab: "customize", settingsPanel: { agentId: "a", section: "manage", confirmDelete: true },
  });
  store.closeSettings();
  expect(store.snapshot().settingsPanel).toBeNull();
  store.openSettings("a", "manage");
  expect(store.snapshot().settingsPanel).toEqual({ agentId: "a", section: "manage" });
});

it("refuses a new chat for a missing, jobs-only or retired agent before it sends a request", async () => {
  Object.assign(store.snapshot(), { agents: [{ ...agent, jobsOnly: true }, { ...agent, id: "b", retired: "retired" }] });
  for (const id of ["a", "b", "missing"]) await store.newChat(id);
  expect(store.snapshot().selectedSession).toEqual({ a: "old" });
  expect(calls).toEqual([]);
});

it("refreshes the known workspace once after a burst of thread changes", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const events = store as unknown as { receive(message: unknown): void };
    for (const groupId of ["g", "unread", "g"]) events.receive({ type: "threads", groupId });
    const reads = () => calls.filter((call) => call.endsWith("/threads"));
    expect(reads()).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(reads()).toEqual(["GET /api/groups/g/threads"]);
    expect(store.snapshot().threads.g).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("opens before the list and creation reply, then sends only to the saved thread", async () => {
  const opened = store.newChat("a");
  const id = store.snapshot().selectedSession.a!;
  expect(id).not.toBe("old");
  expect(store.snapshot().sessions.a![0]?.id).toBe(id);
  await store.peek(["a"]);
  expect(store.snapshot().sessions.a![0]?.id).toBe(id);
  const sent = store.send("a", "hello", id);
  expect(calls.some(c => c.endsWith("/prompt"))).toBe(false);
  finish(Response.json({ ...old, id: "saved" }));
  await opened;
  expect(await sent).toBe(true);
  expect(calls.filter(c => c.endsWith("/prompt"))).toEqual(["POST " + list + "/saved/prompt"]);
});

it("opens Home messages before the service responds", async () => {
  const sending = store.promptFromHome("a", "hello");
  expect(store.snapshot().selectedAgentId).toBe("a");
  expect(store.snapshot().selectedSession.a).not.toBe("old");
  finish(Response.json({ ...old, id: "saved" }));
  await sending;
});

it("deletes a new thread before creation finishes without sending its queued words", async () => {
  const opened = store.newSession("a");
  const id = store.snapshot().selectedSession.a!;
  expect(id).not.toBe("old");
  store.wait("a", id, "do not send");
  const deleting = store.deleteSession("a", id);
  expect(store.snapshot().selectedSession.a).toBe("old");
  finish(Response.json({ ...old, id: "saved" }));
  await Promise.all([opened, deleting]);
  expect(calls).toContain("DELETE " + list + "/saved");
  expect(calls.some(c => c.endsWith("/prompt"))).toBe(false);
});

it("hides a deletion through refreshes and restores it after refusal", async () => {
  const deleting = store.deleteSession("a", "old");
  expect(store.snapshot().sessions.a).toEqual([]);
  expect(store.snapshot().threads.g).toEqual([]);
  await store.peek(["a"]);
  expect(store.snapshot().sessions.a).toEqual([]);
  finish(Response.json({ error: "refused" }, { status: 403 }));
  await deleting;
  expect(store.snapshot().sessions.a).toEqual([old]);
  expect(store.snapshot().selectedSession.a).toBe("old");
  expect(store.snapshot().threads.g).toHaveLength(1);
});

it("hides a dismissed notice before the follow-up read", async () => {
  const dismiss = store.dismissNotice("g", "n");
  expect(store.snapshot().notices.g).toEqual([]);
  finish(Response.json({}));
  await dismiss;
});

it("moves a thread to Settled before the service confirms", async () => {
  const settle = store.settleThread("a", "old");
  expect(store.snapshot().threads.g![0]?.state.settled).toBe(true);
  finish(Response.json({}));
  await settle;
});

it("shows independent edits immediately and reverses only the refused one", async () => {
  const rename = store.renameGroup("g", "East");
  expect(store.snapshot().groups[0]?.name).toBe("East");
  const first = finish;
  vi.stubGlobal("fetch", async () => Response.json({}));
  const edit = store.renameItem("p", "Plan");
  expect(store.snapshot().groups[0]?.items[0]?.name).toBe("Plan");
  await edit;
  first(Response.json({ error: "refused" }, { status: 409 }));
  await rename;
  expect(store.snapshot().groups[0]?.name).toBe("West");
  expect(store.snapshot().groups[0]?.items[0]?.name).toBe("Plan");
});

it("previews a page deletion and all children, then restores on refusal", async () => {
  const page = { id: "p", kind: "page", name: "Plan" };
  store.snapshot().groups[0]!.items = [page, { ...page, id: "child", parentId: "p" }] as never;
  const remove = store.deletePages(["p"], ["Plan"]);
  expect(store.snapshot().groups[0]?.items).toEqual([]);
  finish(Response.json({ error: "refused" }, { status: 403 }));
  expect(await remove).toBe(false);
  expect(store.snapshot().groups[0]?.items).toHaveLength(2);
});

it("moves a document before the save and rolls back after failure", async () => {
  const page = { id: "p", kind: "page", name: "Plan" };
  store.snapshot().groups[0]!.items = [page, { ...page, id: "parent" }] as never;
  const move = store.movePage("g", "p", "parent", null);
  expect(store.snapshot().groups[0]?.items[0]?.parentId).toBe("parent");
  finish(Response.json({ error: "refused" }, { status: 409 }));
  expect(await move).toBe(false);
  expect(store.snapshot().groups[0]?.items[0]?.parentId).toBeUndefined();
});

it("shows a goal and an agent name without a round trip", async () => {
  store.snapshot().goals.g = { text: "Old" } as never;
  const goal = store.setGoal("g", "New");
  expect(store.snapshot().goals.g?.text).toBe("New");
  vi.stubGlobal("fetch", async () => Response.json({}));
  const renamed = store.update("a", { name: "Jo" });
  expect(store.snapshot().agents[0]?.name).toBe("Jo");
  await renamed;
  finish(Response.json({ error: "refused" }, { status: 403 }));
  await goal;
  expect(store.snapshot().goals.g?.text).toBe("Old");
});

it("keeps the newest choice when a stopped agent opens two threads", async () => {
  store.snapshot().agents = [{ ...agent, state: "stopped" }] as never;
  const replies: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/start")) return Response.json(agent);
    return new Promise(resolve => replies.push(resolve));
  });
  const first = store.newSession("a");
  const second = store.newSession("a");
  await vi.waitFor(() => expect(replies).toHaveLength(2));
  replies[1]!(Response.json({ ...old, id: "two" }));
  await second;
  replies[0]!(Response.json({ ...old, id: "one" }));
  await first;
  expect(store.snapshot().selectedSession.a).toBe("two");
  expect(store.snapshot().sessions.a!.map(row => row.id)).toEqual(["two", "one", "old"]);
});

it("shows progress for a job run without reporting success and ignores background reads", async () => {
  const progress = await import("../src/requestProgress");
  const run = store.runJobById("job");
  expect(progress.pending()).toBe(true);
  await store.peek(["a"]);
  expect(progress.pending()).toBe(true);
  finish(Response.json({ error: "refused" }, { status: 409 }));
  expect(await run).toBe(false);
  expect(progress.pending()).toBe(false);
});

it("recovers text after reload as a draft without resending it", async () => {
  const data = new Map<string,string>();
  const storage = { setItem: (key: string, value: string) => data.set(key, value),
    getItem: (key: string) => data.get(key) ?? null, removeItem: (key: string) => data.delete(key) };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  const opening = store.newSession("a");
  const local = store.snapshot().selectedSession.a!;
  store.wait("a", local, "first message");
  finish(Response.json({ error: "offline" }, { status: 503 }));
  await opening;
  vi.resetModules();
  const reloaded = (await import("../src/store")).store;
  reloaded.snapshot().agents = [agent] as never;
  await reloaded.peek(["a"]);
  expect(reloaded.snapshot().sessions.a?.[0]?.id).toBe(local);
  const { readChatDraft, chatDraftKey } = await import("../src/chatDrafts");
  expect(readChatDraft(chatDraftKey("a", local))).toBe("first message");
  expect(calls.filter(call => call.endsWith("/prompt"))).toEqual([]);
});

it("starts the dashboard without waiting for an optional catalogue", async () => {
  vi.stubGlobal("window", { location: { pathname: "/", search: "", protocol: "http:", host: "catervas.test" }, addEventListener() {} });
  vi.stubGlobal("history", { replaceState() {}, pushState() {} });
  // The live connection never opens, and the question about a newer release is never answered.
  vi.stubGlobal("WebSocket", class {});
  let release!: (result: Response) => void;
  const slow = new Promise<Response>(resolve => { release = resolve; });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/update") return new Promise<Response>(() => {});
    if (url === "/api/skill-catalog") return slow;
    return Response.json([]);
  });
  const started = store.start();
  await vi.waitFor(() => expect(store.snapshot().phase).toBe("ready"));
  release(Response.json([{ name: "A" }]));
  await started;
  await vi.waitFor(() => expect(store.snapshot().skillCatalog).toHaveLength(1));
});

it("deduplicates rapid clicks on Run", async () => {
  const first = store.runJobById("j");
  const second = store.runJobById("j");
  expect(calls).toEqual(["POST /api/jobs/j/run"]);
  finish(Response.json({}));
  expect(await Promise.all([first, second])).toEqual([true, true]);
});

it("keeps a submitted message visible while the service decides and clears it on refusal", async () => {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) =>
    init.method === "GET" ? Response.json([old]) : new Promise<Response>(resolve => { finish = resolve; }));
  const sent = store.send("a", "check", "old");
  expect(store.snapshot().submitting["a old"]?.text).toBe("check");
  finish(Response.json({ error: "refused" }, { status: 403 }));
  expect(await sent).toBe(false);
  expect(store.snapshot().submitting["a old"]).toBeUndefined();
});

it("offers a retry after a failed creation and preserves the queued message", async () => {
  const opening = store.newChat("a");
  const id = store.snapshot().selectedSession.a!;
  store.wait("a", id, "try again");
  finish(Response.json({ error: "offline" }, { status: 503 }));
  await opening;
  expect(store.snapshot().failedThreads[id]).toBe(true);
  expect(store.snapshot().waiting["a " + id]?.[0]?.text).toBe("try again");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    requests.push(init.method + " " + url);
    const saved = { ...old, id: "saved" };
    return Response.json(init.method === "GET" ? [saved, old] : saved);
  });
  await store.retryThread("a", id);
  expect(requests.filter(row => row.endsWith("/prompt"))).toEqual(["POST " + list + "/saved/prompt"]);
  expect(store.snapshot().failedThreads[id]).toBeUndefined();
});

it("shows the new effort before the service returns and rolls back a refusal", async () => {
  const edit = store.setSessionOption("a", "old", "effort", "high");
  expect(store.snapshot().sessions.a![0]?.choices?.effort).toBe("high");
  finish(Response.json({ error: "not available" }, { status: 409 }));
  await edit;
  expect(store.snapshot().sessions.a![0]?.choices).toBeUndefined();
});

it("never briefly shows a deleted draft as a saved row", async () => {
  const opening = store.newSession("a");
  const deleting = store.deleteSession("a", store.snapshot().selectedSession.a!);
  const snapshots: string[] = [];
  store.subscribe(() => snapshots.push(...store.snapshot().sessions.a!.map(row => row.id)));
  finish(Response.json({ ...old, id: "saved" }));
  await Promise.all([opening, deleting]);
  expect(snapshots).not.toContain("saved");
});

it("reorders design entries before the server replies and keeps unrelated updates", async () => {
  const { placeEntry } = await import("../src/designSystemApi");
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  expect(placeEntry(rows, "c", "b").map(row => row.id)).toEqual(["a", "c", "b"]);
  expect(placeEntry(rows, "a", null).map(row => row.id)).toEqual(["b", "c", "a"]);
  expect(placeEntry(rows, "a", "removed")).toEqual(rows);
  expect(rows[0]?.id).toBe("a");
});

it("keeps progress for overlapping commands when the first one fails", async () => {
  const { request, pending } = await import("../src/requestProgress");
  const first = finish;
  const initial = request("/one", { method: "POST" });
  vi.stubGlobal("fetch", () => new Promise<Response>(resolve => { finish = resolve; }));
  const next = request("/next", { method: "PATCH" });
  first(Response.json({}, { status: 403 }));
  await initial;
  expect(pending()).toBe(true);
  finish(Response.json({}));
  await next;
  expect(pending()).toBe(false);
});

it("holds a later write to the same workspace without delaying its preview", async () => {
  const first = store.renameGroup("g", "First");
  const resolve = finish;
  vi.stubGlobal("fetch", async () => Response.json({ error: "refused" }, { status: 409 }));
  const second = store.renameGroup("g", "Second");
  expect(store.snapshot().groups[0]?.name).toBe("Second");
  resolve(Response.json({}));
  await Promise.all([first, second]);
  expect(store.snapshot().groups[0]?.name).toBe("First");
});

it("keeps a later selection when an earlier deletion fails", async () => {
  store.snapshot().sessions.a!.push({ ...old, id: "other" } as never, { ...old, id: "last" } as never);
  const remove = store.deleteSession("a", "old");
  store.selectSession("a", "last");
  finish(Response.json({ error: "refused" }, { status: 409 }));
  await remove;
  expect(store.snapshot().selectedSession.a).toBe("last");
});

it("shows a new document immediately and does not take over after the person leaves", async () => {
  const making = store.createItem("g", "page", "New document");
  expect(store.snapshot().page).toBe("item");
  expect(store.snapshot().selectedItem?.groupId).toBe("g");
  store.showPage("library");
  finish(Response.json({ id: "made", name: "New document", kind: "page" }));
  expect(await making).toBe(true);
  expect(store.snapshot().page).toBe("library");
  expect(store.snapshot().groups[0]?.items.map(row => row.id)).toEqual(["p", "made"]);
});

it("removes a restored document from Deleted immediately and reverses a refusal", async () => {
  store.snapshot().groups[0]!.deletedPages = [{ id: "root", rootId: "root" }, { id: "nested", rootId: "root" }] as never;
  const restoring = store.undeletePages(["root"]);
  expect(store.snapshot().groups[0]?.deletedPages).toEqual([]);
  finish(Response.json({ error: "not available" }, { status: 409 }));
  expect(await restoring).toBe(false);
  expect(store.snapshot().groups[0]?.deletedPages).toHaveLength(2);
});

it("does not send the second message until the first prompt and turn finish", async () => {
  const received: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "GET") return Response.json([old]);
    received.push(JSON.parse(String(init.body)).text + " by " + url.split("/").at(-1));
    return new Promise<Response>(resolve => { finish = resolve; });
  });
  const sending = store.send("a", "one", "old");
  store.wait("a", "old", "two");
  expect(received).toEqual(["one by prompt"]);
  finish(Response.json({}));
  await sending;
  // The agent has the first now, so the service keeps the second until the reply ends.
  await vi.waitFor(() => expect(received).toEqual(["one by prompt", "two by waiting"]));
  finish(Response.json({}));
});

it("preserves an unsaved draft if the list response arrives before creation", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const { keepChatDraft, readChatDraft, chatDraftKey } = await import("../src/chatDrafts");
  const opened = store.newChat("a");
  const id = store.snapshot().selectedSession.a!;
  keepChatDraft(chatDraftKey("a", id), "unsent");
  await store.peek(["a"]);
  finish(Response.json({ ...old, id: "saved" }));
  await opened;
  expect(readChatDraft(chatDraftKey("a", "saved"))).toBe("unsent");
  expect(store.snapshot().selectedSession.a).toBe("saved");
});

// Owner, 21 December 2026: a double click on New thread made two empty threads.
describe("New thread pressed more than once", () => {
  const made = () => calls.filter(call => call === "POST " + list).length;
  const rows = () => store.snapshot().sessions.a!.map(row => row.id);
  const ready = () => {
    let count = 0;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(init.method + " " + url);
      if (init.method !== "POST") return Response.json(init.method === "GET" ? [old] : {});
      return Response.json({ ...old, id: "saved-" + ++count });
    });
  };
  const at = (time: number) => vi.spyOn(Date, "now").mockReturnValue(time);
  afterEach(() => vi.restoreAllMocks());

  it("opens one thread for a double click while the service still opens it", async () => {
    const first = store.newChat("a");
    const second = store.newChat("a");
    expect(rows()).toHaveLength(2);
    finish(Response.json({ ...old, id: "saved" }));
    await Promise.all([first, second]);
    expect(made()).toBe(1);
    expect(store.snapshot().selectedSession.a).toBe("saved");
  });

  it("opens one thread when the second click comes just after the service opened it", async () => {
    ready();
    at(10_000);
    await store.newChat("a");
    at(10_400);
    await store.newChat("a");
    expect(made()).toBe(1);
    expect(store.snapshot().selectedSession.a).toBe("saved-1");
  });

  it("counts the short time from the last click, so a run of clicks opens one thread", async () => {
    ready();
    for (const time of [10_000, 10_700, 11_400, 12_100]) {
      at(time);
      await store.newChat("a");
    }
    expect(made()).toBe(1);
  });

  it("opens another thread for a later click", async () => {
    ready();
    at(10_000);
    await store.newChat("a");
    at(11_500);
    await store.newChat("a");
    expect(made()).toBe(2);
    expect(store.snapshot().selectedSession.a).toBe("saved-2");
  });

  it("opens one thread for later clicks while a slow agent still starts", async () => {
    at(10_000);
    const first = store.newChat("a");
    at(15_000);
    const second = store.newChat("a");
    finish(Response.json({ ...old, id: "saved" }));
    await Promise.all([first, second]);
    expect(made()).toBe(1);
  });

  it("opens another thread once a message waits in the first one", async () => {
    void store.newChat("a");
    const id = store.snapshot().selectedSession.a!;
    store.wait("a", id, "hello");
    void store.newChat("a");
    expect(store.snapshot().selectedSession.a).not.toBe(id);
    await vi.waitFor(() => expect(made()).toBe(2));
  });

  it("opens another thread after the person left the first one", async () => {
    ready();
    at(10_000);
    await store.newChat("a");
    store.selectSession("a", "old");
    await store.newChat("a");
    expect(made()).toBe(2);
  });

  it("opens another thread after the person deleted the first one", async () => {
    ready();
    at(10_000);
    await store.newChat("a");
    await store.deleteSession("a", "saved-1");
    await store.newChat("a");
    expect(made()).toBe(2);
    expect(store.snapshot().selectedSession.a).toBe("saved-2");
  });

  it("opens another thread once words are typed in the first one", async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) });
    ready();
    at(10_000);
    await store.newChat("a");
    const { chatDraftKey, keepChatDraft } = await import("../src/chatDrafts");
    keepChatDraft(chatDraftKey("a", "saved-1"), "half a sentence");
    await store.newChat("a");
    expect(made()).toBe(2);
  });

  it("opens one thread for each agent", async () => {
    ready();
    store.snapshot().agents = [agent, { ...agent, id: "b" }] as never;
    at(10_000);
    await store.newChat("a");
    await store.newChat("b");
    expect(calls.filter(call => /^POST .*\/sessions$/.test(call))).toEqual(["POST " + list, "POST /api/agents/b/sessions"]);
  });
});
