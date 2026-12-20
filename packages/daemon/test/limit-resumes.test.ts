import { expect, it } from "vitest";
import { LimitResumes } from "../src/limit-resumes.js";

it("stops after three consecutive refusals, not three timer checks, and permits a fresh turn", () => {
  let value: string | null = null;
  const store = { hostSetting: () => value, setHostSetting: (_: string, next: string) => { value = next; } };
  const wait = () => new LimitResumes(store).wait("thread", "agent", "workspace", "key");
  const queue = new LimitResumes(store);
  for (let i = 0; i < 2; i++) {
    expect(wait()).toBe(true);
    expect(wait()).toBe(true);
    expect(queue.claim("thread")).toBe(true);
    expect(queue.claim("thread")).toBe(false);
  }
  expect(wait()).toBe(false);
  expect(queue.pending()).toEqual([]);
  queue.clear("thread");
  expect(wait()).toBe(true);
});
