import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentQueue } from "../src/agent-queue.js";

const queue = () => new AgentQueue("A notice", () => undefined);

describe("the work of each agent, one thing at a time", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the order for one agent, and lets another agent's work go on meanwhile", async () => {
    const work = queue();
    const done: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const first = work.add("ag_1", async () => {
      await held;
      done.push("first");
    });
    const second = work.add("ag_1", async () => void done.push("second"));
    await work.add("ag_2", async () => void done.push("other agent"));
    expect(done).toEqual(["other agent"]);
    release();
    await Promise.all([first, second]);
    expect(done).toEqual(["other agent", "first", "second"]);
  });

  it("logs an error and goes on with the work behind it", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const work = queue();
    const failed = work.add("ag_1", async () => {
      throw new Error("no room");
    });
    expect(await work.add("ag_1", async () => "after")).toBe("after");
    expect(await failed).toBeUndefined();
    expect(logged.mock.calls[0]![0]).toMatch(/^A notice met an error: Error: no room/);
  });

  it("leaves out the work that has not begun when it is closed", async () => {
    const work = queue();
    const begun = vi.fn(async () => undefined);
    const waiting = work.add("ag_1", begun);
    work.close();
    await waiting;
    expect(begun).not.toHaveBeenCalled();
  });
});
