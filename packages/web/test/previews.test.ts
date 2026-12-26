import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The line above the chat stands on the page two times, one for a wide window and one for a phone, and each asks what
// the agent serves at the same moment.

let store: typeof import("../src/store").store;
let asked: string[];
let answer: () => Promise<Response>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("window", { location: { hostname: "localhost" } });
  store = (await import("../src/store")).store;
  asked = [];
  answer = async () => Response.json([{ port: 5000, url: "http://localhost:5000" }]);
  vi.stubGlobal("fetch", (url: string) => {
    asked.push(url);
    return answer();
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The line above the chat asks again after this time. */
const NEXT_TIME = 4_000;

it("sends one question for two askers at the same moment, and a new one the next time", async () => {
  const both = await Promise.all([store.previews("a"), store.previews("a")]);
  expect(both.map((found) => found.map((each) => each.port))).toEqual([[5000], [5000]]);
  expect(asked).toEqual(["/api/agents/a/previews"]);

  vi.advanceTimersByTime(NEXT_TIME);
  await store.previews("a");
  expect(asked).toHaveLength(2);
});

it("asks for each agent on its own, and asks again after a failure", async () => {
  await Promise.all([store.previews("a"), store.previews("b")]);
  expect(asked).toEqual(["/api/agents/a/previews", "/api/agents/b/previews"]);

  vi.advanceTimersByTime(NEXT_TIME);
  answer = () => Promise.reject(new Error("no connection"));
  expect(await Promise.all([store.previews("a"), store.previews("a")])).toEqual([[], []]);

  vi.advanceTimersByTime(NEXT_TIME);
  answer = async () => Response.json([{ port: 5001, url: "http://localhost:5001" }]);
  expect(await store.previews("a")).toHaveLength(1);
});

it("does not wait for a question that never gets its answer, as after the computer slept", async () => {
  answer = () => new Promise(() => {});
  void store.previews("a");

  vi.advanceTimersByTime(NEXT_TIME);
  answer = async () => Response.json([{ port: 5000, url: "http://localhost:5000" }]);
  void store.previews("a");
  expect(asked).toHaveLength(2);
});
