import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LinkOptions, LiveMessage, PairedComputer } from "@catervas/remote";
import { Phone, type PhoneThread } from "../../src/phone";

/* What a phone reads while an agent works. Its list of threads can be long and its line slow. */

const { ComputerLink } = vi.hoisted(() => {
  /** A connection to a computer that this test plays. An answer takes `slow` milliseconds. */
  class ComputerLink {
    static asked: string[] = [];
    static threads: unknown[] = [];
    static slow = 10;
    static last: ComputerLink;
    constructor(_computer: PairedComputer, readonly options: LinkOptions) {
      ComputerLink.last = this;
    }
    start(): void {
      this.options.onState("online");
    }
    stop(): void {}
    wake(): void {}
    follow(): void {}
    leave(): void {}
    async call(_method: string, path: string): Promise<unknown> {
      ComputerLink.asked.push(path);
      const answer = path === "/api/groups" ? [{ id: "grp_1", name: "Docs", colour: "blue" }] : path.endsWith("/threads") ? { threads: [...ComputerLink.threads] } : [];
      await new Promise((resolve) => setTimeout(resolve, ComputerLink.slow));
      return answer;
    }
  }
  return { ComputerLink };
});
vi.mock("@catervas/remote", async (original) => ({ ...(await original<object>()), ComputerLink }));

const row = (sessionId: string, title: string, lastActiveAt = 1) => ({ agentId: "ag_1", sessionId, agentName: "Agent", title, lastActiveAt, state: { settled: false, reason: "working" }, settledByPersonAt: null, requests: [] }) as unknown as PhoneThread;
const hear = (message: object) => ComputerLink.last.options.onLive({ type: "threads", groupId: "grp_1", agentId: "ag_1", ...message } as LiveMessage);
const reads = () => ComputerLink.asked.filter((path) => path.endsWith("/threads")).length;
const titles = () => phone.get().threads.grp_1?.map((thread) => thread.title).sort();
let phone: Phone;

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(ComputerLink, { asked: [], slow: 10, threads: [row("one", "One"), row("two", "Two")] });
  phone = new Phone({ read: async () => ({ account: null, computers: [{ id: "cmp_1", name: "Computer" } as PairedComputer] }), write: async () => undefined }, () => ({}) as never, { accounts: "", returnTo: "", open: async () => null, ask: async () => new Response() });
  await phone.begin();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(titles()).toEqual(["One", "Two"]);
  ComputerLink.asked = [];
});
afterEach(() => {
  phone.wakeful(false);
  vi.useRealTimers();
});

it("shows a changed thread from its news, and does not read all the others again for it", async () => {
  hear({ sessionId: "two", thread: row("two", "Two, changed") });
  expect(titles()).toEqual(["One", "Two, changed"]);
  hear({ sessionId: "three", thread: row("three", "Three") });
  hear({ sessionId: "one", thread: null });
  expect(titles()).toEqual(["Three", "Two, changed"]);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(reads()).toBe(0);
});

it("reads the whole list one time a minute while threads change, for a change that gave no news", async () => {
  for (let second = 0; second < 180; second++) {
    hear({ sessionId: "two", thread: row("two", `Two ${second}`) });
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(reads()).toBeGreaterThanOrEqual(2);
  expect(reads()).toBeLessThanOrEqual(3);
  ComputerLink.threads = [row("one", "One, with no news")];
  hear({ sessionId: "two", thread: row("two", "Two") });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(titles()).toEqual(["One, with no news"]);
});

it("reads the list a second later for news without the thread, as from an older computer, also while it waits for the minute", async () => {
  hear({ sessionId: "two", thread: row("two", "Two, changed") });
  ComputerLink.threads = [row("one", "One, new")];
  hear({ sessionId: "one" });
  await vi.advanceTimersByTimeAsync(1_100);
  expect(reads()).toBe(1);
  expect(titles()).toEqual(["One, new"]);
});

it("keeps the news that came while the list was on its way", async () => {
  ComputerLink.slow = 3_000;
  hear({ sessionId: "one" });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(reads()).toBe(1);
  hear({ sessionId: "two", thread: row("two", "Two, newer") });
  await vi.advanceTimersByTimeAsync(3_000);
  expect(titles()).toEqual(["One", "Two, newer"]);
});

it("reads the list for news of a workspace whose list it does not have yet", async () => {
  hear({ groupId: "grp_2", sessionId: "two", thread: row("two", "Two") });
  await vi.advanceTimersByTimeAsync(1_100);
  expect(ComputerLink.asked).toContain("/api/groups/grp_2/threads");
  expect(phone.get().threads.grp_2).toHaveLength(2);
});

it("reads the lists soon after an agent goes, comes, gets a new name or moves, and not for each of its other changes", async () => {
  const agent = (more: object) => hear({ type: "agent", agent: { id: "ag_1", name: "Agent", groupId: "grp_1", state: "running", ...more } });
  agent({});
  await vi.advanceTimersByTimeAsync(1_100);
  expect(reads()).toBe(1);
  agent({ state: "stopped" });
  agent({ state: "running" });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(reads()).toBe(1);
  // The list still waits for its minute after the news of a thread.
  hear({ sessionId: "two", thread: row("two", "Two, changed") });
  ComputerLink.threads = [row("one", "One")];
  agent({ name: "New name" });
  await vi.advanceTimersByTimeAsync(1_100);
  expect(reads()).toBe(2);
  expect(titles()).toEqual(["One"]);
  ComputerLink.threads = [];
  hear({ type: "removed" });
  await vi.advanceTimersByTimeAsync(1_100);
  expect(reads()).toBe(3);
  expect(titles()).toEqual([]);
});
