import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The dashboard opens while its agents still start, as after a restart of the computer. It reads the agents first and
// opens its live connection later, once the list of the installed programs has answered too. An agent that begins to run
// in between is no news for that connection, and it stayed at "Starting" until something else changed it.

let store: typeof import("../src/store").store;
const agent = (state: string, more: object = {}) => ({ id: "a", name: "Alex", state, group: { id: "g" }, ...more });
/** What the service would answer now. */
let now: ReturnType<typeof agent>;
let programs: () => void;
/** While set, an answer about the agents waits on its way. It holds what was true when it was asked. */
let onItsWay: Promise<void> | null;
let calls: string[];
let sockets: { onopen(): void; onmessage(message: { data: string }): void }[];

beforeEach(async () => {
  vi.resetModules();
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("window", { location: { pathname: "/", search: "", protocol: "http:", host: "catervas.test" }, addEventListener() {} });
  vi.stubGlobal("history", { replaceState() {}, pushState() {} });
  sockets = [];
  vi.stubGlobal("WebSocket", class {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this as never); }
    send() {}
  });
  now = agent("starting");
  onItsWay = null;
  calls = [];
  const slow = new Promise<void>((resolve) => { programs = resolve; });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    if (url === "/api/agents") {
      const answer = Response.json([now]);
      await onItsWay;
      return answer;
    }
    if (url === "/api/harnesses") await slow;
    if (url === "/api/groups") return Response.json([{ id: "g", name: "West", members: ["a"], items: [] }]);
    if (url === "/api/agents/a/sessions") return Response.json([{ id: "s", title: "One", live: now.state === "running", resumable: now.state === "running", createdAt: 1 }]);
    if (url.endsWith("/threads")) return Response.json({ threads: [] });
    if (url.endsWith("/notices")) return Response.json({ notices: [] });
    return Response.json(url.endsWith("/prompt") ? {} : []);
  });
  store = (await import("../src/store")).store;
});
afterEach(() => vi.unstubAllGlobals());

const shown = () => store.snapshot().agents[0]?.state;
/** Open the dashboard. The agents are read at once, and the programs answer once `meanwhile` is over. */
async function open(meanwhile: () => void): Promise<void> {
  const started = store.start();
  await vi.waitFor(() => expect(calls).toContain("GET /api/agents"));
  meanwhile();
  programs();
  await started;
  expect(shown()).toBe("starting");
}

it("shows that an agent runs, though it began to run before the live connection was open", async () => {
  await open(() => { now = agent("running"); });
  sockets[0]!.onopen();
  await vi.waitFor(() => expect(shown()).toBe("running"));
});

it("sends the message that waits for such an agent", async () => {
  await open(() => { now = agent("running"); });
  Object.assign(store.snapshot(), { sessions: { a: [{ id: "s", title: "One", live: false, resumable: false, createdAt: 1 }] }, selectedSession: { a: "s" } });
  store.wait("a", "s", "hello");
  sockets[0]!.onopen();
  await vi.waitFor(() => expect(calls.filter((each) => each.endsWith("/prompt"))).toEqual(["POST /api/agents/a/sessions/s/prompt"]));
});

it("keeps the news that came while the agents were read again", async () => {
  await open(() => {});
  let arrive!: () => void;
  onItsWay = new Promise((resolve) => { arrive = resolve; });
  sockets[0]!.onopen();
  await vi.waitFor(() => expect(calls.filter((each) => each === "GET /api/agents")).toHaveLength(2));
  sockets[0]!.onmessage({ data: JSON.stringify({ type: "agent", agent: agent("running") }) });
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(shown()).toBe("running");
});
