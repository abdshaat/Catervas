import { RemoteError, type LinkState, type LiveMessage } from "@catervas/remote";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatKey, Desk, forgetChoices, isNews } from "../src/dashboard/desk";

type Call = { method: string; path: string; body?: unknown; once?: string };
const GROUP = { id: "grp_1", name: "Catervas", colour: "teal" };
const AGENT = { id: "ag_1", name: "Catervas-agent", groupId: "grp_1", state: "running", pendingPermissions: [], chatQuestions: [] };
const THREAD = { agentId: "ag_1", sessionId: "ses_1", agentName: "Catervas-agent", title: "First", lastAt: 1, state: { settled: false, reason: "idle", detail: null }, requests: [] };
const said = (seq: number, role: "user" | "assistant", text: string) => ({ seq, sessionId: "ses_1", ts: seq, event: { type: "message.delta", role, text } });

/** The browser's storage, in memory. */
function storage(): Storage {
  const kept = new Map<string, string>();
  return {
    get length() { return kept.size; },
    key: (at) => [...kept.keys()][at] ?? null,
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
    removeItem: (name) => void kept.delete(name),
    clear: () => kept.clear(),
  };
}

/** A main computer that answers as the test says, and notes each call. */
function computer(answers: Record<string, (call: Call) => unknown> = {}, receipts = storage(), choices = storage(), can: string[] | undefined = undefined) {
  const calls: Call[] = [];
  const followed: string[] = [];
  let state!: (state: LinkState) => void;
  let live!: (message: LiveMessage) => void;
  const usual: typeof answers = {
    "GET /api/groups": () => [GROUP],
    "GET /api/agents": () => [AGENT],
    "GET /api/groups/grp_1/threads": () => ({ threads: [THREAD] }),
    "GET /api/agents/ag_1/sessions/ses_1/history": () => ({ events: [said(1, "user", "Hello")], more: false }),
  };
  const link = {
    hello: { can },
    call: async (method: string, path: string, body?: unknown, once?: string) => {
      const call: Call = { method, path, ...(body !== undefined && { body }), ...(once !== undefined && { once }) };
      calls.push(call);
      const key = `${method} ${path.replace(/receipts\/.*/, "receipts")}`;
      const answer = answers[key] ?? usual[key];
      if (!answer) throw new RemoteError(403, "A browser cannot do this.");
      return answer(call);
    },
    // As the computer does, it says that it follows an agent once the browser is connected.
    follow: (agentId: string) => {
      followed.push(agentId);
      if (desk.get().link === "online") queueMicrotask(() => live({ type: "subscribed", agentId, from: 0 } as LiveMessage));
    },
    leave: vi.fn(),
    wake: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  const desk = new Desk({
    session: "web_1",
    computer: "cmp_1",
    name: () => "Home PC",
    connect: (onState, onLive) => ((state = onState), (live = onLive), link as never),
    choices,
    receipts,
  });
  const online = () => {
    state("online");
    for (const agentId of new Set(followed)) live({ type: "subscribed", agentId, from: 0 } as LiveMessage);
  };
  return { desk, calls, followed, online, receipts, choices, state: (next: LinkState) => state(next), live: (message: unknown) => live(message as LiveMessage), posts: () => calls.filter((call) => call.method === "POST") };
}
const settled = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("what a browser reads of the main computer", () => {
  it("reads the lists and the threads of each workspace once it is connected", async () => {
    const { desk, online } = computer();
    desk.start();
    expect(desk.get().loaded).toBe(false);
    online();
    await settled();
    expect(desk.get()).toMatchObject({ link: "online", loaded: true, older: false, groups: [GROUP], threads: { grp_1: [THREAD] } });
  });

  it("follows a thread that the address opened before there was a connection, and reads it at once", async () => {
    const { desk, online, followed } = computer();
    void desk.openChat("ag_1", "ses_1");
    desk.start();
    expect(followed).toEqual(["ag_1"]);
    online();
    await settled();
    expect(desk.get().chats[chatKey("ag_1", "ses_1")]).toMatchObject({ read: true, loading: false });
  });

  it("shows the threads of an older Catervas, and says that it is older", async () => {
    const { state: _state, requests: _requests, agentName: _name, ...old } = THREAD;
    const { desk, online } = computer({ "GET /api/groups/grp_1/threads": () => ({ threads: [old] }) });
    desk.start();
    online();
    await settled();
    expect(desk.get().older).toBe(true);
    expect(desk.get().threads.grp_1).toEqual([{ ...THREAD, agentName: "Catervas-agent" }]);
  });

  it("knows an older Catervas by its refusal of the artifacts", async () => {
    const { desk, online } = computer();
    desk.start();
    online();
    await settled();
    await desk.readArtifacts("grp_1");
    expect(desk.get().older).toBe(true);
  });

  it("forgets a deleted workspace, and does not take its refusal for an older Catervas", async () => {
    let groups = [GROUP, { ...GROUP, id: "grp_2" }];
    let there = true;
    const { desk, online, live } = computer({
      "GET /api/groups": () => groups,
      "GET /api/groups/grp_2/threads": () => ({ threads: [] }),
      "GET /api/groups/grp_2/jobs": () => { if (!there) throw new RemoteError(403, "A browser cannot do this."); return []; },
    });
    desk.start();
    online();
    await settled();
    await desk.readJobs("grp_2");
    expect(desk.get().jobs).toEqual({ grp_2: [] });
    groups = [GROUP];
    there = false;
    live({ type: "groups", groups: [] });
    await vi.advanceTimersByTimeAsync(1_000);
    await desk.readJobs("grp_2");
    expect(desk.get()).toMatchObject({ older: false, jobs: {} });
    expect(Object.keys(desk.get().threads)).toEqual(["grp_1"]);
  });

  it("asks for a few lists of threads at a time, and again for one that did not come", async () => {
    const groups = Array.from({ length: 24 }, (_, at) => ({ ...GROUP, id: `grp_${at}` }));
    let open = 0;
    let most = 0;
    let fails = true;
    const lists = Object.fromEntries(groups.map(({ id }) => [`GET /api/groups/${id}/threads`, async () => {
      most = Math.max(most, (open += 1));
      await Promise.resolve();
      open -= 1;
      if (id === "grp_7" && fails) { fails = false; throw new RemoteError(500, "Something went wrong."); }
      return { threads: [] };
    }]));
    const { desk, online } = computer({ "GET /api/groups": () => groups, ...lists });
    desk.start();
    online();
    await settled();
    expect(most).toBeLessThanOrEqual(5);
    expect(Object.keys(desk.get().threads)).toHaveLength(23);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(Object.keys(desk.get().threads)).toHaveLength(24);
  });

  it("does not ask for older turns again at once after a failure, nor without a connection", async () => {
    const history = "GET /api/agents/ag_1/sessions/ses_1/history";
    let asked = 0;
    const { desk, online, state } = computer({
      [history]: () => ({ events: [said(90, "user", "New")], more: true, before: 80 }),
      [`${history}?before=80`]: () => { asked += 1; throw new RemoteError(500, "Something went wrong."); },
    });
    desk.start();
    online();
    await settled();
    void desk.openChat("ag_1", "ses_1");
    await settled();
    for (let times = 0; times < 3; times++) {
      desk.earlier("ag_1", "ses_1");
      await settled();
    }
    expect(asked).toBe(1);
    await vi.advanceTimersByTimeAsync(6_000);
    desk.earlier("ag_1", "ses_1");
    await settled();
    expect(asked).toBe(2);
    desk.closeProblem();
    state("computer-away");
    await vi.advanceTimersByTimeAsync(6_000);
    desk.earlier("ag_1", "ses_1");
    await settled();
    expect(asked).toBe(2);
    expect(desk.get().problem).toBeNull();
  });

  it("reads older turns from where the computer says, also when a browser is shown none of them", async () => {
    const history = "GET /api/agents/ag_1/sessions/ses_1/history";
    const { desk, online } = computer({
      [history]: () => ({ events: [said(90, "user", "New")], more: true, before: 80 }),
      [`${history}?before=80`]: () => ({ events: [], more: true, before: 40 }),
      [`${history}?before=40`]: () => ({ events: [said(3, "user", "Old")], more: false, before: 3 }),
    });
    desk.start();
    online();
    await settled();
    void desk.openChat("ag_1", "ses_1");
    await settled();
    desk.earlier("ag_1", "ses_1");
    await settled();
    const chat = desk.get().chats[chatKey("ag_1", "ses_1")]!;
    expect(chat.events.map((each) => each.seq)).toEqual([3, 90]);
    expect(chat.more).toBe(false);
  });

  it("keeps nothing when the browser was removed", async () => {
    const { desk, online, state } = computer();
    desk.start();
    online();
    await settled();
    void desk.openChat("ag_1", "ses_1");
    await settled();
    desk.write("ag_1", "half a message");
    desk.answers.set("ask_1", [{ picked: [], own: "half an answer" }]);
    state("removed");
    expect(desk.get()).toMatchObject({ link: "removed", loaded: false, groups: [], agents: [], threads: {}, chats: {} });
    expect(Object.keys(desk.get().drafts).length).toBe(0);
    expect(desk.answers.size).toBe(0);
  });
});

describe("what a browser does on the main computer", () => {
  const PROMPT = "POST /api/agents/ag_1/sessions/ses_1/prompt";
  const RECEIPT = "GET /api/dashboard/receipts";

  it("gives each action an id, and forgets the id after the answer", async () => {
    const receipts = storage();
    const { desk, online, posts } = computer({ [PROMPT]: () => (expect(receipts.length).toBe(1), { ok: true }) }, receipts);
    desk.start();
    online();
    await settled();
    expect(await desk.send("ag_1", "ses_1", "Hello")).toBe(true);
    expect(posts()).toEqual([{ method: "POST", path: "/api/agents/ag_1/sessions/ses_1/prompt", body: { text: "Hello" }, once: expect.stringMatching(/^[a-f0-9-]{36}$/) }]);
    expect(receipts.length).toBe(0);
  });

  it("asks what became of a message whose answer was lost, and never sends it a second time", async () => {
    const lost = () => { throw new RemoteError(504, "No reply."); };
    const { desk, online, posts } = computer({ [PROMPT]: lost, [RECEIPT]: () => ({ found: true, status: 200, thread: null }) });
    desk.start();
    online();
    await settled();
    expect(await desk.send("ag_1", "ses_1", "Hello")).toBe(true);
    expect(posts()).toHaveLength(1);
    expect(desk.get().problem).toBeNull();
  });

  it("gives the words back when they did not arrive, and sends them again under the same id", async () => {
    let arrives = false;
    const { desk, online, posts } = computer({
      [PROMPT]: () => { if (!arrives) throw new RemoteError(503, "The connection was lost."); return { ok: true }; },
      [RECEIPT]: () => ({ found: false }),
    });
    desk.start();
    online();
    await settled();
    expect(await desk.send("ag_1", "ses_1", "Hello")).toBe(false);
    expect(desk.get().problem).toBe("This did not reach Home PC. Send it again.");
    arrives = true;
    expect(await desk.send("ag_1", "ses_1", "Hello")).toBe(true);
    const [first, second] = posts();
    expect(second!.once).toBe(first!.once);
  });

  it("says that it does not know when the computer cannot tell", async () => {
    const { desk, online, receipts } = computer({ [PROMPT]: () => { throw new RemoteError(504, "No reply."); }, [RECEIPT]: () => ({ found: true, status: null }) });
    desk.start();
    online();
    await settled();
    const sent = desk.send("ag_1", "ses_1", "Hello");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await sent).toBe(false);
    expect(desk.get().problem).toContain("Possibly Home PC did this already.");
    expect(receipts.length).toBe(0);
  });

  it("asks after a reload about an action of before, whose id is all that stayed", async () => {
    const receipts = storage();
    receipts.setItem("catervas-receipts/web_1", "0b0e7a52-6f0e-4d57-9a53-3f5a4dd1a111");
    const { desk, online, calls } = computer({ [RECEIPT]: () => ({ found: false }) }, receipts);
    desk.start();
    online();
    await settled();
    expect(calls.some((call) => call.path === "/api/dashboard/receipts/0b0e7a52-6f0e-4d57-9a53-3f5a4dd1a111")).toBe(true);
    expect(desk.get().problem).toContain("Before this page loaded again, you sent something.");
    expect(receipts.length).toBe(0);
  });

  it("sends nothing while the computer is away", async () => {
    const { desk, online, state, posts } = computer({ [PROMPT]: () => ({ ok: true }) });
    desk.start();
    online();
    await settled();
    state("computer-away");
    expect(await desk.send("ag_1", "ses_1", "Hello")).toBe(false);
    expect(posts()).toEqual([]);
    expect(desk.get().problem).toContain("Home PC is not connected now.");
  });
});

describe("what a browser does with files, models and news", () => {
  const PROMPT = "POST /api/agents/ag_1/sessions/ses_1/prompt";
  const commands = (model: string, effort: string, efforts = ["low", "high"]) => ({
    listed: [],
    model: { value: model, choices: ["small", "large"].map((value) => ({ value, name: value })) },
    effort: { value: effort, choices: efforts.map((value) => ({ value, name: value })) },
  });
  const all = ["files", "choices", "steps", "about", "search"];

  it("sends the files of the message box with the words, by their ids, and empties the box", async () => {
    const uploads: Call[] = [];
    const { desk, online, posts } = computer({ [PROMPT]: () => ({ ok: true }) }, storage(), storage(), all);
    const answer = (call: Call) => (uploads.push(call), { id: call.path.split("/").at(-1) });
    desk.start();
    online();
    await settled();
    const { link } = desk as unknown as { link: { call: (method: string, path: string, body?: unknown, once?: string) => Promise<unknown> } };
    const usual = link.call;
    link.call = async (method, path, body, once) => (method === "PUT" ? answer({ method, path, body }) : usual(method, path, body, once));
    desk.files.add("box", "ag_1", [new File(["day,hours"], "hours.csv")]);
    await vi.waitFor(() => expect(desk.get().files.box?.[0]?.state).toBe("ready"));
    expect(await desk.send("ag_1", "ses_1", "Use these", false, desk.files.take("box"))).toBe(true);
    const id = uploads[0]!.path.split("/").at(-1);
    expect(posts().at(-1)!.body).toEqual({ text: "Use these", uploads: [id] });
    expect(desk.get().files.box ?? []).toEqual([]);
  });

  it("keeps what the person writes in each box, and nothing of an empty one", () => {
    const { desk } = computer();
    desk.write("box", "half a sentence");
    desk.write("other", "more");
    desk.write("other", "");
    expect(desk.get().drafts).toEqual({ box: "half a sentence" });
  });

  it("keeps the choice for a new thread when the computer does not say what it offers", async () => {
    const { desk, online, posts } = computer({ "GET /api/agents/ag_1/sessions/ses_1/commands": () => { throw new RemoteError(504, "No reply."); } }, storage(), storage(), all);
    desk.start();
    online();
    await settled();
    await desk.chooseOption("ag_1", null, "effort", "high");
    expect(await desk.applyWanted("ag_1", "ses_1")).toBe(false);
    expect(desk.get().wanted.ag_1).toEqual({ effort: "high" });
    expect(desk.get().problem).toContain("Send the message again");
    expect(posts()).toEqual([]);
  });

  it("offers nothing that an older Catervas cannot do, and asks it for nothing", async () => {
    const { desk, online, calls } = computer();
    desk.start();
    online();
    await settled();
    expect(desk.get().can).toEqual([]);
    expect(await desk.readCommands("ag_1", "ses_1")).toBeNull();
    expect(calls.filter((call) => call.path.endsWith("/commands"))).toEqual([]);
  });

  it("gives a new thread the model first, and the effort only when that model has it", async () => {
    const chosen: unknown[] = [];
    const { desk, online } = computer(
      {
        "GET /api/agents/ag_1/sessions/ses_1/commands": () => commands("small", "low"),
        "PUT /api/agents/ag_1/sessions/ses_1/choice": (call) => (chosen.push(call.body), commands("large", "low", ["low"])),
      },
      storage(),
      storage(),
      all,
    );
    desk.start();
    online();
    await settled();
    await desk.chooseOption("ag_1", null, "effort", "high");
    await desk.chooseOption("ag_1", null, "model", "large");
    expect(chosen).toEqual([]);
    expect(await desk.applyWanted("ag_1", "ses_1")).toBe(true);
    expect(chosen).toEqual([{ what: "model", value: "large" }]);
    expect(desk.get().wanted.ag_1).toBeUndefined();
  });

  it("calls a thread new only when it changed after the first visit and after the person saw it", () => {
    const thread = { ...THREAD, lastActiveAt: 50 } as never;
    expect(isNews(thread, {})).toBe(false);
    expect(isNews(thread, { since: 60 })).toBe(false);
    expect(isNews(thread, { since: 40 })).toBe(true);
    expect(isNews(thread, { since: 40, ses_1: 50 })).toBe(false);
    expect(isNews({ ...THREAD, lastActiveAt: 50, state: { ...THREAD.state, reason: "working" } } as never, { since: 40 })).toBe(false);
  });
});

describe("a message that waits for the agent", () => {
  const waiting = { id: "m1", sessionId: "ses_1", text: "And the foo…", files: [{ name: "footer.png", bytes: 12 }], problem: null };
  const at = "/api/agents/ag_1/sessions/ses_1/waiting/m1/take-back";

  it("comes back to the box of its thread with all its words, before what is written there", async () => {
    const { desk, online, posts } = computer({ "GET /api/agents": () => [{ ...AGENT, waitingMessages: [waiting] }], [`POST ${at}`]: () => ({ text: "And the footer", files: waiting.files, choices: [] }) });
    desk.start();
    online();
    await settled();
    desk.write(chatKey("ag_1", "ses_1"), "typed since");
    await (desk as unknown as { takeBackWaiting?: (agent: string, thread: string, id: string) => Promise<void> }).takeBackWaiting?.("ag_1", "ses_1", "m1");
    await settled();
    expect(posts().map((call) => call.path)).toEqual([at]);
    expect(desk.get().drafts[chatKey("ag_1", "ses_1")]).toBe("And the footer\ntyped since");
    // The computer holds the files for a message of its own, so the person hears that they must be added again.
    expect(desk.get().problem).toMatch(/footer\.png/);
  });

  it("stays when the computer sent it in the meantime", async () => {
    const { desk, online } = computer({ [`POST ${at}`]: () => { throw new RemoteError(409, "The message is on its way."); } });
    desk.start();
    online();
    await settled();
    await (desk as unknown as { takeBackWaiting?: (agent: string, thread: string, id: string) => Promise<void> }).takeBackWaiting?.("ag_1", "ses_1", "m1");
    await settled();
    expect(desk.get().drafts).toEqual({});
    expect(desk.get().problem).toBe("The message is on its way.");
  });
});

describe("the choices that a browser keeps", () => {
  it("keeps ids only, and offers them again", async () => {
    const choices = storage();
    const { desk } = computer({}, storage(), choices);
    desk.chooseAgent("grp_1", "ag_1");
    expect(choices.getItem("catervas-desk/web_1/cmp_1")).toBe('{"space":"grp_1","agents":{"grp_1":"ag_1"}}');
    expect(computer({}, storage(), choices).desk.get().choices).toEqual({ space: "grp_1", agents: { grp_1: "ag_1" } });
  });

  it("takes no choice from a changed store", () => {
    for (const broken of ["{", "null", "[]", '{"space":4}']) {
      const choices = storage();
      choices.setItem("catervas-desk/web_1/cmp_1", broken);
      expect(computer({}, storage(), choices).desk.get().choices.agents).toEqual({});
    }
  });

  it("removes the choices of other sessions, or of all", () => {
    const choices = storage();
    for (const name of ["catervas-desk/web_1/cmp_1", "catervas-desk/web_2/cmp_1", "catervas-theme"]) choices.setItem(name, "x");
    forgetChoices(choices, "web_1");
    expect(choices.length).toBe(2);
    forgetChoices(choices);
    expect(choices.key(0)).toBe("catervas-theme");
    expect(choices.length).toBe(1);
  });
});
