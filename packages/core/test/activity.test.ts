import { expect, it } from "vitest";
import { catervasToolSentence } from "../src/activity.js";

it("keeps reads and restores out of the deletion record", () => {
  expect(catervasToolSentence("delete_artifact", { artifact: "Costs", restore: true })).toBeNull();
  expect(catervasToolSentence("read_artifact", { artifact: "Costs" })).toBeNull();
  expect(catervasToolSentence("create_artifact", { kind: "document" })).toBeNull();
  expect(catervasToolSentence("delete_artifact", { artifact: " Costs " })).toEqual({ kind: "item", what: 'Deleted "Costs"' });
  expect(catervasToolSentence("create_artifact", { kind: "design_system", name: "Site" })?.kind).toBe("item");
});

it.each([["svg", "SVG"], ["xlsx", "Excel"], ["docx", "Word"], ["pdf", "PDF"]])("records the actual %s export format", (format, label) => {
  expect(catervasToolSentence("export_page", { page: "Costs", format })).toEqual({
    kind: "file", what: 'Gave you "Costs" as a' + (format === "xlsx" || format === "svg" ? "n " : " ") + label + " file",
  });
});

it("shows the skill name without the private directory", () => {
  expect(catervasToolSentence("add_skill", { skill: "private/tools/report" })?.what).toBe('Shared the skill "report"');
});

it("distinguishes a deletion request from a completed job change", () => {
  expect(catervasToolSentence("create_job", { name: "Review" })?.what).toBe('Made the job "Review"');
  expect(catervasToolSentence("update_job", { job: "Review" })?.what).toBe('Changed the job "Review"');
  expect(catervasToolSentence("delete_job", { job: "Review" })?.what).toBe('Asked to delete the job "Review"');
});

it("avoids empty or malformed labels and limits long questions", () => {
  expect(catervasToolSentence("delete_item", { item: null })?.what).toBe("Deleted an item");
  expect(catervasToolSentence("give_file", { path: " ", name: "Report" })?.what).toBe('Gave you the file "Report"');
  expect(catervasToolSentence("ask_the_person", { question: "a".repeat(120) + "extra" })?.what).toMatch(/"a{120}"$/);
  expect(catervasToolSentence("ask_to_sign_in", {})?.what).toBe("Asked you to sign in to a connector");
  expect(catervasToolSentence("ask_in_chat", { question: "Private details" })?.what).not.toContain("Private details");
});
