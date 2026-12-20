import { describe, expect, it } from "vitest";
import { boardArchiveMarkdown } from "../src/board-left.js";

describe("the page Board archive", () => {
  const rows = {
    columns: [
      { id: "c1", name: "To do" },
      { id: "c2", name: "Done" },
    ],
    cards: [
      { id: "k1", columnId: "c1", title: "Write the plan", description: "Two pages.\nWith a table.", assignee: "owner", dueDate: "2026-12-20", createdAt: Date.UTC(2026, 11, 1), parentId: null, askKind: null, answeredAt: null },
      { id: "k2", columnId: "c1", title: "Part one", description: "", assignee: null, dueDate: null, createdAt: Date.UTC(2026, 11, 2), parentId: "k1", askKind: null, answeredAt: null },
      { id: "k3", columnId: "c2", title: "Ship it", description: "", assignee: "ag_1", dueDate: null, createdAt: Date.UTC(2026, 11, 3), parentId: null, askKind: null, answeredAt: null },
    ],
    comments: [{ cardId: "k3", author: "Ada", body: "Done, see PR 4.", createdAt: Date.UTC(2026, 11, 4) }],
  };
  const people = (assignee: string | null) => (assignee === null ? "nobody" : assignee === "owner" ? "the person" : "Cato");

  it("lists the unfinished cards first as a checklist, then every column with its cards, sub-cards and comments", () => {
    const page = boardArchiveMarkdown(rows, people, new Date(Date.UTC(2026, 11, 19)));
    expect(page).toContain("left Catervas on 2026-12-19");
    expect(page).toContain("- [ ] **Write the plan** (To do, given to the person)");
    expect(page).not.toContain("- [ ] **Ship it**");
    expect(page).not.toContain("- [ ] **Part one**");
    expect(page).toContain("## To do");
    expect(page).toContain("  > Two pages.");
    expect(page).toContain("  - **Part one**: given to nobody");
    expect(page).toContain("## Done");
    expect(page).toContain("  - Ada, 2026-12-04: Done, see PR 4.");
  });
});
