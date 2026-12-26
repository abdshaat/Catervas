import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { LinkOptions, LiveMessage, PairedComputer } from "@catervas/remote";
import { Phone, type State } from "../../src/phone";

/*
 * The phone reads the open thread before the lists of threads. Whatever happens on the way, it must end where it ended
 * when it asked for everything at once. So both ways run through the same random days: answers in any order, calls that
 * fail, connections that end in the middle, words that arrive, and a person who opens and leaves threads meanwhile.
 */
const { ComputerLink, RemoteError } = vi.hoisted(() => {
  class RemoteError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  /** The connection as `ComputerLink` of @catervas/remote behaves, to a computer that this test plays. */
  class ComputerLink {
    static day: Day;
    private online = false;
    private running = false;
    private readonly followed = new Map<string, number | undefined>();
    private readonly waiting = new Set<(error: RemoteError) => void>();
    constructor(
      _computer: PairedComputer,
      private readonly options: LinkOptions,
    ) {
      ComputerLink.day.links.push(this);
    }
    start(): void {
      if (this.running) return;
      this.running = true;
      this.connect();
    }
    stop(): void {
      this.running = false;
      this.drop();
    }
    wake(): void {}
    private connect(): void {
      this.options.onState("connecting");
      setTimeout(() => {
        if (!this.running || this.online) return;
        this.online = true;
        ComputerLink.day.connections += 1;
        for (const [agentId, after] of this.followed) this.subscribe(agentId, after);
        this.options.onState("online");
      }, 100);
    }
    private drop(): void {
      this.online = false;
      for (const reject of this.waiting) reject(new RemoteError(503, "The connection to the computer was lost."));
      this.waiting.clear();
    }
    /** The connection ends, and the phone makes a new one after a second. */
    cut(): void {
      if (!this.online) return;
      this.drop();
      this.options.onState("connecting");
      setTimeout(() => this.running && this.connect(), 1_000);
    }
    /** Something happens after a while, unless the connection ended by then. */
    private later(ms: number, what: () => void): void {
      const { connections } = ComputerLink.day;
      setTimeout(() => this.online && ComputerLink.day.connections === connections && what(), ms);
    }
    private subscribe(agentId: string, after: number | undefined): void {
      const { day } = ComputerLink;
      this.later(day.wait(`follow ${agentId}`), () => {
        const from = after ?? day.events.length;
        for (const event of day.events.slice(from)) this.hear({ type: "event", agentId, ...event });
        this.followed.set(agentId, day.events.length);
        this.options.onLive({ type: "subscribed", agentId, from } as LiveMessage);
      });
    }
    hear(message: Record<string, unknown> & { type: string }): void {
      if (message.type === "event") {
        const last = this.followed.get(String(message.agentId));
        if (!this.online || last === undefined || Number(message.seq) <= last) return;
        this.followed.set(String(message.agentId), Number(message.seq));
      }
      if (this.online) this.options.onLive(message as LiveMessage);
    }
    follow(agentId: string, after?: number): void {
      this.followed.set(agentId, after);
      if (this.online) this.subscribe(agentId, after);
    }
    leave(agentId: string): void {
      this.followed.delete(agentId);
    }
    call(_method: string, path: string): Promise<unknown> {
      if (!this.online) return Promise.reject(new RemoteError(503, "The computer is not connected."));
      const { day } = ComputerLink;
      day.asked.push(path);
      return new Promise((resolve, reject) => {
        this.waiting.add(reject);
        // The computer reads the answer at one moment, and it arrives at another. Answers come in any order, but one
        // that is asked for twice comes in the order of the two questions, or either way could end with the older one.
        const turn = (at: Map<string, number>, ms: number) => {
          const when = Math.max(Date.now() + ms, (at.get(path) ?? 0) + 1);
          at.set(path, when);
          return when - Date.now();
        };
        this.later(turn(day.read, day.wait(path)), () => {
          const answer = day.answer(path);
          this.later(turn(day.sent, day.wait(`back ${path}`)), () => {
            this.waiting.delete(reject);
            if (day.fails(path)) reject(new RemoteError(500, "Something went wrong inside Catervas."));
            else resolve(answer);
          });
        });
      });
    }
  }
  return { ComputerLink, RemoteError };
});
type Link = InstanceType<typeof ComputerLink>;
vi.mock("@catervas/remote", async (original) => ({ ...(await original<object>()), ComputerLink, RemoteError }));

const GROUPS = ["grp_1", "grp_2", "grp_3"];
const SESSIONS = ["ses_1", "ses_2"];
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

class Day {
  readonly links: Link[] = [];
  readonly asked: string[] = [];
  readonly events: StoredEvent[] = [];
  connections = 0;
  /** When each answer was last read, and when it last arrived. */
  readonly read = new Map<string, number>();
  readonly sent = new Map<string, number>();
  private readonly next: () => number;
  private readonly broken: Set<string>;
  constructor(
    seed: number,
    private readonly slowest: number,
    broken: string[],
  ) {
    this.next = random(seed);
    this.broken = new Set(broken);
    for (const session of SESSIONS) for (let i = 0; i < 3; i++) this.write(session, `before ${i}`);
  }
  write(sessionId: string, text: string): StoredEvent {
    const event = { seq: this.events.length + 1, sessionId, ts: 1, event: { type: "message.delta", role: "assistant", text } } as StoredEvent;
    this.events.push(event);
    return event;
  }
  wait(_what: string): number {
    return Math.floor(this.next() * this.slowest);
  }
  fails(path: string): boolean {
    return [...this.broken].some((each) => path.includes(each));
  }
  answer(path: string): unknown {
    if (path === "/api/groups") return GROUPS.map((id) => ({ id, name: id, colour: "blue", members: [] }));
    if (path === "/api/agents") return [{ id: "ag_1", name: "Agent", groupId: "grp_1", state: "running", retired: null, jobsOnly: false, pendingPermissions: [], chatQuestions: [] }];
    if (path.endsWith("/threads")) return { threads: [{ agentId: "ag_1", sessionId: path, title: `${path} at ${this.events.length}`, requests: [] }] };
    const session = SESSIONS.find((each) => path.includes(`/${each}/`));
    return session ? { events: this.events.filter((each) => each.sessionId === session), more: false } : [];
  }
}

/** The app with one computer, which it shows as soon as it begins. */
const app = () => new Phone({ read: async () => ({ account: null, computers: [{ id: "cmp_1", name: "Computer" } as PairedComputer] }), write: async () => undefined }, () => ({}) as never, { accounts: "", returnTo: "", open: async () => null, ask: async () => new Response() });

/** The reading as it was before: every list at once, and the open thread at the end. */
async function loadAsBefore(this: any): Promise<void> {
  const { link } = this;
  if (!link) return;
  try {
    const [groups, agents] = await Promise.all([link.call("GET", "/api/groups"), link.call("GET", "/api/agents")]);
    if (this.link !== link) return;
    this.set({ groups, agents, loaded: true });
    void this.readSetup(link);
    await Promise.all(groups.map((group: { id: string }) => this.readThreads(group.id)));
    await this.readOpen();
  } catch {
    // The connection ended meanwhile.
  }
}

/** One random day. The same seed gives the same person, computer and line to both ways. */
async function live(seed: number, before: boolean): Promise<{ state: State; day: Day }> {
  const plan = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(plan() * list.length)]!;
  // Calls fail only on days without a cut. After a cut, what is kept from an earlier connection depends on the moment.
  const stable = plan() < 0.4;
  const broken = stable ? ["/history", "grp_2/threads", "/harnesses"].filter(() => plan() < 0.4) : [];
  const day = new Day(seed + 1, pick([20, 300, 1_500, 4_000]), broken);
  ComputerLink.day = day;
  const phone = app();
  if (before) (phone as any).load = loadAsBefore;
  const link = () => day.links.at(-1)!;
  let open: string | null = null;
  const steps: { at: number; what: () => void }[] = [];
  for (let i = 0; i < 6; i++) {
    const at = Math.floor(plan() * 6_000);
    const kind = plan();
    const session = pick(SESSIONS);
    if (kind < 0.35) {
      steps.push({
        at,
        what: () => {
          if (open) phone.closeChat("ag_1", open);
          open = session;
          void phone.openChat("ag_1", session);
        },
      });
    } else if (kind < 0.45) steps.push({ at, what: () => (open && phone.closeChat("ag_1", open), (open = null)) });
    else if (kind < 0.75) {
      steps.push({
        at,
        what: () => {
          link().hear({ type: "event", agentId: "ag_1", ...day.write(session, `at ${at}`) });
          for (const groupId of GROUPS) link().hear({ type: "threads", groupId });
        },
      });
    } else if (stable) continue;
    else if (kind < 0.9) steps.push({ at, what: () => link().cut() });
    else steps.push({ at, what: () => (phone.wakeful(false), phone.wakeful(true)) });
  }
  await phone.begin();
  let now = 0;
  for (const { at, what } of steps.sort((a, b) => a.at - b.at)) {
    await vi.advanceTimersByTimeAsync(at - now);
    now = at;
    what();
  }
  await vi.advanceTimersByTimeAsync(60_000);
  phone.wakeful(false);
  return { state: phone.get(), day };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("ends every random day with the same state as the reading of everything at once", async () => {
  let threads = 0;
  let cuts = 0;
  for (let seed = 1; seed <= 600; seed++) {
    const { state: old } = await live(seed, true);
    const { state: now, day } = await live(seed, false);
    // What went wrong on the way depends on the moment. What the person sees in the end does not.
    expect({ ...now, problem: null }, `day ${seed}`).toEqual({ ...old, problem: null });
    // And it is what the computer has.
    const [chat] = Object.entries(now.chats);
    if (chat && !day.fails("/history")) {
      threads += 1;
      expect(chat[1], `day ${seed}`).toMatchObject({ read: true, loading: false });
      expect(chat[1].events, `day ${seed}`).toEqual(day.events.filter((each) => chat[0].endsWith(each.sessionId!)));
    }
    for (const group of GROUPS) if (!day.fails(`${group}/threads`)) expect(now.threads[group]?.[0]!.title, `day ${seed}`).toBe(`/api/groups/${group}/threads at ${day.events.length}`);
    cuts += day.connections - 1;
  }
  // The days hold enough of what this is about.
  expect(threads).toBeGreaterThan(200);
  expect(cuts).toBeGreaterThan(200);
}, 120_000);

it("asks for the same, in the same order, when no thread waits to be read", async () => {
  const asked = async (before: boolean) => {
    const day = new Day(7, 300, []);
    ComputerLink.day = day;
    const phone = app();
    if (before) (phone as any).load = loadAsBefore;
    const times: number[] = [];
    phone.listen(() => times.push(Date.now()));
    vi.setSystemTime(0);
    await phone.begin();
    await vi.advanceTimersByTimeAsync(5_000);
    phone.wakeful(false);
    return { asked: day.asked, times };
  };
  expect(await asked(false)).toEqual(await asked(true));
});

it("reads the lists after five seconds when the computer never answers for the open thread", async () => {
  const day = new Day(3, 20, []);
  ComputerLink.day = day;
  const wait = day.wait.bind(day);
  day.wait = (what) => (what.startsWith("follow") ? 1e9 : wait(what));
  const phone = app();
  await phone.begin();
  void phone.openChat("ag_1", "ses_1");
  await vi.advanceTimersByTimeAsync(4_000);
  expect(Object.keys(phone.get().threads)).toEqual([]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(Object.keys(phone.get().threads).toSorted()).toEqual(GROUPS);
  // As before, the thread is read at the end all the same.
  expect(phone.get().chats["ag_1/ses_1"]).toMatchObject({ read: true });
  phone.wakeful(false);
});

it("reads the lists at once when the open thread cannot be read", async () => {
  const day = new Day(3, 20, ["/history"]);
  ComputerLink.day = day;
  const phone = app();
  await phone.begin();
  void phone.openChat("ag_1", "ses_1");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(Object.keys(phone.get().threads).toSorted()).toEqual(GROUPS);
  phone.wakeful(false);
});
