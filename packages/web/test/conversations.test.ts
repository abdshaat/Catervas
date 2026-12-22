import { describe, expect, it } from "vitest";
import { bandOf } from "../src/chatLogic.js";

describe("the headings in an agent's list of conversations", () => {
  const now = new Date(2026, 10, 11, 9, 30);
  const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();

  it("puts a conversation from earlier today under Today", () => {
    expect(bandOf(at(11, 0), now)).toBe("Today");
  });
  it("puts one from late last night under Yesterday, not Today", () => {
    expect(bandOf(at(10, 23), now)).toBe("Yesterday");
  });
  it("puts one from up to six days ago under This week", () => {
    expect(bandOf(at(5), now)).toBe("This week");
  });
  it("puts anything older under Earlier", () => {
    expect(bandOf(at(4, 23), now)).toBe("Earlier");
    expect(bandOf(new Date(2025, 0, 1).getTime(), now)).toBe("Earlier");
  });
  it("counts calendar days across the start of a month", () => {
    const first = new Date(2026, 11, 1, 8);
    expect(bandOf(new Date(2026, 10, 30, 20).getTime(), first)).toBe("Yesterday");
  });
});
