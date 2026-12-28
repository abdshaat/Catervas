import { describe, expect, it } from "vitest";
import { Once } from "../src/once.js";

describe("running an action once at a time", () => {
  it("starts it once for two requests made together, and gives both the same result", async () => {
    const once = new Once();
    let started = 0;
    let finish: (value: string) => void = () => undefined;
    const action = () => {
      started += 1;
      return new Promise<string>((resolve) => (finish = resolve));
    };
    const first = once.run("duplicate:a", action);
    const second = once.run("duplicate:a", action);
    expect(started).toBe(1);
    finish("copy");
    expect(await first).toBe("copy");
    expect(await second).toBe("copy");
  });

  it("starts it again once the first has finished, and keeps other actions apart", async () => {
    const once = new Once();
    let started = 0;
    const action = async () => (started += 1);
    await once.run("duplicate:a", action);
    await Promise.all([once.run("duplicate:a", action), once.run("duplicate:b", action)]);
    expect(started).toBe(3);
  });

  it("is free again after an action that failed", async () => {
    const once = new Once();
    await expect(once.run("delete:a", async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(await once.run("delete:a", async () => "gone")).toBe("gone");
  });
});
