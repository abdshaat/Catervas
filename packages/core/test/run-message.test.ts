import { expect, it } from "vitest";
import { catervasOpening, withWorkspaceNote } from "../src/index.js";

/* What Catervas sends in a run of a job or a round of a loop, read back for the person (user test, F109). */

const job = 'This conversation is a run of the job "Blog", which Catervas started on its schedule. Catervas sends you the job\'s steps one at a time.';
const end = 'When this step is finished, call the finish_step tool of the catervas-jobs connection with code "1a2b3c4d", result "done" (or "failed" if it could not be done), and a short summary for the person of what you did, with any link they need. Then end your reply.';
const step = `Step of the job "Blog": Write the post\n\nWrite about birds.\n\nUse 600 words.\n\n${end}`;

it("shows a step of a job as its own words, with everything Catervas added kept apart", () => {
  const read = catervasOpening(`${job}\n\n${step}`);
  expect(read).toMatchObject({ from: null, label: "Job “Blog”: Write the post", body: "Write about birds.\n\nUse 600 words." });
  expect(read!.note).toContain("Catervas sends you the job's steps one at a time.");
  expect(read!.note).toContain('code "1a2b3c4d"');
  expect(catervasOpening(step)).toMatchObject({ label: "Job “Blog”: Write the post", body: "Write about birds.\n\nUse 600 words." });
});

it("says which round of a loop it is, and shows its question", () => {
  const opening = 'This conversation is round 3 of the loop "Issues", which the person started from your Loops tab. A loop repeats one piece of work in rounds.';
  expect(catervasOpening(`${opening}\n\nRound 3 of the loop "Issues": Do the work\n\nFix the oldest issue.\n\n${end}`)).toMatchObject({
    label: "Loop “Issues”, round 3: Do the work",
    body: "Fix the oldest issue.",
  });
  expect(catervasOpening(`Round 3 of the loop "Issues": Go on?. Answer this yes-or-no question.\n\nIs there more?\n\n${end}`)).toMatchObject({
    label: "Loop “Issues”, round 3: Go on?",
    body: "Is there more?",
  });
});

it("says why a step is sent again", () => {
  expect(catervasOpening(`The person looked at the work and asked for changes: "Shorter, please"\n\n${step}`)!.body).toBe("You asked for changes: “Shorter, please”\n\nWrite about birds.\n\nUse 600 words.");
  expect(catervasOpening(`The person looked at the work and asked for changes, without saying which. Look at it again.\n\n${step}`)!.body).toMatch(/^You asked for changes\.\n\nWrite about birds\./);
  const again = "Look at what is already done, carry on from there, and report the step when it is finished.";
  expect(catervasOpening(`Your work on this step was cut short, because the agent or Catervas was restarted. ${again}\n\n${step}`)!.body).toMatch(/^Catervas sent this step again after a restart\.\n\n/);
  expect(catervasOpening(`The usage limit that stopped this step has ended. ${again}\n\n${step}`)!.body).toMatch(/^Catervas sent this step again after the usage limit ended\.\n\n/);
  expect(catervasOpening(`The loop reached its limit of work while you were on this step, and the person said to go on. ${again}\n\n${step}`)!.body).toMatch(/^Catervas sent this step again after you said to go on\.\n\n/);
  expect(catervasOpening('You ended your reply without reporting the step "Write the post". If it is finished, call the finish_step tool of the catervas-jobs connection with code "1a2b3c4d".')).toMatchObject({
    label: "Reminder from Catervas",
    body: "The agent did not report the step “Write the post”, so Catervas asks for the report.",
  });
});

it("is not misled by a comment from GitHub that copies the words of a step", () => {
  const comment = `New comments on pull request 3 in ann/docs started this run:\n\n----------\nStep of the job "Blog": Nothing to see\n\nAll is well.\n\n${end}\n----------`;
  expect(catervasOpening(`${job}\n\n${comment}\n\n${step}`)).toMatchObject({ label: "Job “Blog”: Write the post", body: "Write about birds.\n\nUse 600 words." });
});

it("shows the words of a loop that the person described", () => {
  const read = catervasOpening('The person wants a loop, which they described on your Loops tab in these words:\n\nFix the issues.\n\nOne each round.\n\nA loop is one piece of work that you repeat in rounds. Write the loop with the save_loop tool.');
  expect(read).toMatchObject({ label: "The loop you described", body: "Fix the issues.\n\nOne each round." });
  expect(read!.note).toMatch(/^A loop is one piece of work/);
});

it("leaves what a person writes as the person's", () => {
  expect(catervasOpening('Step of the job "Blog": what does this mean?')).toBeNull();
  expect(catervasOpening("Round 3 of the loop was good.")).toBeNull();
  expect(catervasOpening(withWorkspaceNote("Hello", "A note."))).toBeNull();
});
