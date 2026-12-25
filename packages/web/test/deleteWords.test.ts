import { describe, expect, it } from "vitest";
import { asksForName, workspaceLoss } from "../src/deleteWords.js";

const empty = { items: [], skills: [], github: null };
const item = (kind: string) => ({ id: kind, kind, name: kind, createdAt: 0, updatedAt: 0, updatedBy: null });

describe("what deleting a workspace removes", () => {
  it("names its pages, not only its setup", () => {
    const group = {
      ...empty,
      items: [item("page"), item("page")],
      skills: ["pdf", "docx"],
      github: { id: "g", login: "catervas-bot", name: "", email: "" },
    } as never;
    expect(workspaceLoss(group)).toBe(
      "This deletes for good 2 pages, 2 skills and its link to the GitHub account catervas-bot.",
    );
    expect(asksForName(group)).toBe(true);
  });

  it("says when nothing more is lost, and asks for no name", () => {
    expect(workspaceLoss(empty as never)).toBe("It holds nothing else, so nothing more is lost.");
    expect(asksForName(empty as never)).toBe(false);
  });

  it("asks for no name when only its setup goes, which can be made again", () => {
    expect(asksForName({ ...empty, skills: ["pdf"] } as never)).toBe(false);
  });
});
