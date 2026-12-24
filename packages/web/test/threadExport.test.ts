import { describe, expect, it } from "vitest";
import { exportName, replyToCopy, threadMarkdown } from "../src/threadExport.js";

const items = [
  { kind: "user", key: 1, text: "Fix the login" },
  { kind: "tool", key: 2, id: "t", name: "Read app.ts", toolKind: "read", status: "ok" },
  { kind: "assistant", key: 3, text: "I fixed it." },
  { kind: "user", key: 4, text: "Thanks", author: { personId: "p", name: "Bo" } },
  { kind: "assistant", key: 5, text: "Done." },
] as never;

describe("a thread as Markdown", () => {
  it("holds the words of both sides and the names of the steps, in order", () => {
    expect(threadMarkdown("Login", "Builder", items)).toBe("# Login\n\n## You\n\nFix the login\n\n- Read app.ts\n\n## Builder\n\nI fixed it.\n\n## Bo\n\nThanks\n\n## Builder\n\nDone.\n");
  });
  it("gets a file name with no sign that a computer refuses", () => {
    expect(exportName("Fix: the / login?")).toBe("fix-the-login.md");
    expect(exportName("")).toBe("thread.md");
  });
  it("gives the last reply, or the one before it", () => {
    expect(replyToCopy(items, "")).toBe("Done.");
    expect(replyToCopy(items, "2")).toBe("I fixed it.");
    expect(replyToCopy(items, "3")).toBeNull();
    expect(replyToCopy(items, "x")).toBeNull();
  });
});
