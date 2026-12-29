import { describe, expect, it } from "vitest";
import { greetingFor, messageFor, offeredAgent, placeholderFor, promptableAgents, rememberAgent, rememberedAgent } from "../src/homePromptLogic";

const agent = (id: string, state: string, jobsOnly = false) => ({ id, state, jobsOnly }) as never as { id: string; state: "running" | "stopped"; jobsOnly: boolean };

describe("the message box on Home", () => {
  it("leaves out agents that only run jobs", () => {
    expect(promptableAgents([agent("a", "stopped"), agent("b", "running", true)]).map((each) => each.id)).toEqual(["a"]);
  });

  it("offers the agent chosen last time, then a running one, then the first", () => {
    const list = [agent("a", "stopped"), agent("b", "running"), agent("c", "stopped")];
    expect(offeredAgent(list, "c")?.id).toBe("c");
    expect(offeredAgent(list, "gone")?.id).toBe("b");
    expect(offeredAgent([agent("a", "stopped"), agent("c", "stopped")], null)?.id).toBe("a");
    expect(offeredAgent([], "a")).toBeNull();
  });

  it("keeps the choice in the browser, and copes when storage is blocked", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    rememberAgent("ag_1", storage);
    expect(rememberedAgent(storage)).toBe("ag_1");
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(rememberedAgent(blocked)).toBeNull();
    expect(() => rememberAgent("ag_1", blocked)).not.toThrow();
  });

  it("sends the words as written when the person asks an agent", () => {
    expect(messageFor("ask", "Draft the launch post")).toBe("Draft the launch post");
    expect(placeholderFor("ask", "Writer")).toBe("Ask Writer to do something…");
  });

  it("puts a first line before the words that says what to make", () => {
    expect(messageFor("page", "Our pricing")).toMatch(/^Write a page in this workspace[^\n]*\n\nOur pricing$/);
    expect(messageFor("job", "Check tickets every weekday")).toMatch(/^Set up a job[^\n]*ask me first\.\n\nCheck tickets every weekday$/);
  });

  it("greets by the hour of the day", () => {
    // Before five it is not yet morning, and "Good evening" was wrong for somebody who had just got up.
    expect(greetingFor(0)).toBe("Hello");
    expect(greetingFor(4)).toBe("Hello");
    expect(greetingFor(5)).toBe("Good morning");
    expect(greetingFor(9)).toBe("Good morning");
    expect(greetingFor(14)).toBe("Good afternoon");
    expect(greetingFor(20)).toBe("Good evening");
  });
});
