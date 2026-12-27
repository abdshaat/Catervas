import { expect, it } from "vitest";
import { mailHistoryLine } from "../src/mailHistory";

// Personal email left Catervas on 27 December 2026. A chat from before that day still says what the person answered.
it("says in an old chat what came of a question about an email", () => {
  const line = (choice: string | null | undefined) => mailHistoryLine({ review: "email", tool: "search your Outlook email", choice }, "Sam");
  expect(line("allow")).toEqual({ done: true, words: "You let Sam search your Outlook email." });
  expect(line("reject")).toEqual({ done: false, words: "You did not let Sam search your Outlook email." });
  expect(line(null)).toEqual({ done: false, words: "Nobody answered, so Sam did not search your Outlook email." });
  expect(line(undefined)).toEqual(line(null));
});

it("says in an old chat what came of the emails that the agent wrote", () => {
  const line = (choice: string | null, tool = "send email from Outlook") => mailHistoryLine({ review: "drafts", tool, choice }, "Sam")?.words;
  expect(line("3/4")).toBe("You sent 3 emails from Outlook. You discarded 1.");
  expect(line("0/2", "send email from Gmail")).toBe("You discarded 2 drafts. Nothing was sent.");
  expect(line("mailbox 1/1", "put emails into the drafts of Outlook")).toBe("1 draft went to your Outlook.");
  // The emails went from their card to another place, which says so itself.
  expect(line("0/0")).toBeUndefined();
  // Email left Catervas while they waited.
  expect(line(null)).toBe("Catervas no longer sends email, so these emails were not sent.");
});
