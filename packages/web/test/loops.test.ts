import { describe, expect, it } from "vitest";
import type { LoopView } from "@catervas/daemon";
import { agentTabsFor } from "../src/agentTabs";
import { forgetLoop, keepLoop, loopDraftKey, readKeptLoop } from "../src/loopDrafts";
import { answered, draftFromTemplate, fillTemplate, templateAnswers, copyOfLoop, draftOfLoop, emptyLoop, hoursText, limitPart, limitsOf, loopOrder, loopRunLine, loopStateWords, loopToSave, roundLinks, sameLoopDraft, workedWords } from "../src/loops";

const loop = (more: Partial<LoopView> = {}): LoopView => ({
  id: "w_1",
  agentId: "ag_1",
  name: "Clear the board",
  work: "Do the most urgent card.",
  goOn: "Are there still cards in To do?",
  rounds: null,
  minutes: null,
  limits: { rounds: 20, minutes: 120, words: "20 rounds or 2 hours" },
  conversations: "each",
  effort: "agent",
  efforts: null,
  state: "stopped",
  run: null,
  last: null,
  updatedAt: 0,
  version: 1,
  ...more,
});

const run = (more: Partial<NonNullable<LoopView["run"]>> = {}): NonNullable<LoopView["run"]> => ({
  id: "run_1",
  state: "running",
  reason: null,
  round: 3,
  workedMs: 25 * 60_000,
  startedAt: 1,
  endedAt: null,
  stopAfterRound: false,
  waitingFor: null,
  until: { round: 20, workMs: 120 * 60_000 },
  lastSummary: "Moved card 12 to Done.",
  sessionId: "ses_1",
  rounds: [],
  ...more,
});

describe("the Loops tab", () => {
  it("sits beside Skills", () => {
    expect(agentTabsFor({ group: { id: "g" } }).slice(1, 3)).toEqual(["skills", "loops"]);
  });

  // F112: the row said Running while the round waited for the person's Yes.
  it("says that a round waits for the person's Yes", () => {
    const waits = loop({ state: "running", run: run({ asks: "perm-1" }) });
    expect(loopStateWords(waits)).toEqual({ words: "Waiting for you", tone: "wait" });
    expect(loopRunLine(waits)).toBe("Round 3 waits for your answer to this step.");
  });

  it("saves a loop's words, and its own limits only when it has them", () => {
    const draft = { ...emptyLoop({ rounds: 20, minutes: 120 }), name: " Board ", work: "Do a card.", goOn: "More?" };
    expect(loopToSave(draft)).toEqual({ save: { name: "Board", work: "Do a card.", goOn: "More?", rounds: null, minutes: null, effort: "agent", conversations: "each" } });
    expect(loopToSave({ ...draft, ownLimits: true, rounds: "5", hours: "1,5" })).toMatchObject({ save: { rounds: 5, minutes: 90 } });
    expect(loopToSave({ ...draft, goOn: " " })).toEqual({ problem: "Write the yes-or-no question the agent answers after each round.", field: "goOn" });
    expect(loopToSave({ ...draft, ownLimits: true, rounds: "0" })).toEqual({ problem: "Rounds must be a whole number from 1 to 500.", field: "rounds" });
    expect(limitsOf("3", "25")).toMatchObject({ problem: expect.stringContaining("at most 24"), field: "hours" });
  });

  it("shows a loop's own limits, or those of Settings, and notices a change", () => {
    const own = draftOfLoop(loop({ rounds: 5, minutes: 90, limits: { rounds: 5, minutes: 90, words: "5 rounds or 90 minutes" } }));
    expect(own).toMatchObject({ ownLimits: true, rounds: "5", hours: "1.5" });
    const follows = draftOfLoop(loop());
    expect(follows).toMatchObject({ ownLimits: false, rounds: "20", hours: "2" });
    expect(sameLoopDraft(follows, { ...follows })).toBe(true);
    expect(sameLoopDraft(follows, { ...follows, goOn: "Any cards left?" })).toBe(false);
    expect(hoursText(100)).toBe("1.67");
  });

  it("starts a new loop with a new conversation for each round, and keeps a saved loop's choice", () => {
    expect(emptyLoop({ rounds: 20, minutes: 120 }).conversations).toBe("each");
    const one = draftOfLoop(loop({ conversations: "one" }));
    expect(one.conversations).toBe("one");
    expect(sameLoopDraft(one, { ...one, conversations: "each" })).toBe(false);
  });

  it("lists the loop that goes or waits apart from the others, and those by when they last ran or changed", () => {
    const old = loop({ id: "old", updatedAt: 1 });
    const ran = loop({ id: "ran", updatedAt: 1, last: run({ state: "done", endedAt: 50 }) });
    const fresh = loop({ id: "fresh", updatedAt: 90 });
    const going = loop({ id: "going", state: "running", run: run() });
    const ids = (list: LoopView[]) => list.map((each) => each.id);
    const order = loopOrder([old, ran, fresh, going]);
    expect(ids(order.going)).toEqual(["going"]);
    expect(ids(order.others)).toEqual(["fresh", "ran", "old"]);
    expect(ids(loopOrder([loop({ id: "asks", state: "asking", run: run() }), old]).going)).toEqual(["asks"]);
  });

  it("says how near a run is to its limit, by its finished rounds or its work, whichever is nearer", () => {
    expect(limitPart(run({ round: 1, workedMs: 0 }))).toBe(0);
    expect(limitPart(run({ round: 11, workedMs: 0 }))).toBe(0.5);
    expect(limitPart(run({ round: 2, workedMs: 90 * 60_000 }))).toBe(0.75);
    expect(limitPart(run({ round: 2, workedMs: 900 * 60_000 }))).toBe(1);
  });

  it("copies a loop under a name of its own, within the longest name a loop can have", () => {
    expect(copyOfLoop(loop({ conversations: "one" }))).toMatchObject({ name: "Clear the board (copy)", work: "Do the most urgent card.", conversations: "one" });
    expect(copyOfLoop(loop({ name: "x".repeat(80) })).name).toHaveLength(80);
  });

  it("keeps the unsaved words of a loop with the version they came from, until they are saved or put back", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
    const key = loopDraftKey("ag_1", "w_1");
    const base = draftOfLoop(loop());
    const draft = { ...base, work: "Do the oldest card." };
    keepLoop(key, base, { draft, version: 4 }, storage);
    expect(readKeptLoop(key, storage)).toEqual({ draft, version: 4 });
    expect(readKeptLoop(loopDraftKey("ag_2", "w_1"), storage)).toBeNull();
    // The words are the same as the saved ones again, so there is nothing to keep.
    keepLoop(key, base, { draft: base, version: 4 }, storage);
    expect(readKeptLoop(key, storage)).toBeNull();
    keepLoop(key, base, { draft, version: null }, storage);
    forgetLoop(key, storage);
    expect(kept.size).toBe(0);
    // Words of another shape, as an older screen kept them, are not used.
    keepLoop(key, base, { draft: { name: "x" } as never, version: 1 }, storage);
    expect(readKeptLoop(key, storage)).toBeNull();
  });

  it("links the newest rounds to their conversations, and none when every round shared one", () => {
    expect(roundLinks(run())).toEqual({ shown: [], hidden: 0 });
    expect(roundLinks(null)).toEqual({ shown: [], hidden: 0 });
    const rounds = Array.from({ length: 10 }, (_, index) => ({ round: index + 1, sessionId: `ses_${index + 1}`, summary: `Did ${index + 1}` }));
    const links = roundLinks(run({ rounds }));
    expect(links.hidden).toBe(2);
    expect(links.shown.map((each) => each.round)).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
    expect(links.shown[0]!.summary).toBe("Did 10");
  });

  it("says in words how a loop stands", () => {
    expect(loopStateWords(loop())).toEqual({ words: "Stopped", tone: "idle" });
    expect(loopRunLine(loop())).toBe("Not run yet. It asks you whether to go on after 20 rounds or 2 hours.");
    expect(loopRunLine(loop({ state: "running", run: run() }))).toBe("Round 3, 25 minutes of work so far. It asks you after round 20 or 2 hours of work.");
    expect(loopStateWords(loop({ state: "running", run: run({ stopAfterRound: true }) })).words).toBe("Stopping after this round");
    const asking = loop({ state: "asking", run: run({ state: "asking", round: 20, waitingFor: "limit" }) });
    expect(loopStateWords(asking).words).toBe("Waiting for you");
    expect(loopRunLine(asking)).toContain("It reached its limit after 20 rounds.");
    const finished = loop({ last: run({ state: "done", round: 4, workedMs: 75 * 60_000, endedAt: 2 }) });
    expect(loopStateWords(finished)).toEqual({ words: "Finished", tone: "done" });
    expect(loopRunLine(finished)).toBe("Finished after 4 rounds and 1 hour 15 minutes of work.");
    expect(workedWords(20_000)).toBe("less than a minute");
  });

  it("fills a template in from its setup answers, keeping its own limits only when it has some", () => {
    const template = {
      id: "builtin-clear-the-board",
      kind: "built-in" as const,
      name: "Clear the board",
      symbol: "board" as const,
      description: "",
      work: 'Take the most urgent card in "{column}".',
      goOn: 'Is there still a card in "{column}"?',
      rounds: null,
      minutes: null,
      effort: "agent",
      questions: [{ key: "column", label: "Which column?", answer: "To do" }],
      needs: "",
    };
    expect(templateAnswers(template)).toEqual({ column: "To do" });
    expect(fillTemplate(template.work, { column: " Backlog " })).toBe('Take the most urgent card in "Backlog".');
    // An empty answer keeps the key, so the person sees what is missing.
    expect(fillTemplate(template.goOn, { column: "" })).toBe('Is there still a card in "{column}"?');
    expect(answered(template, { column: " " })).toBe(false);
    expect(draftFromTemplate(template, { column: "Backlog" }, { rounds: 20, minutes: 120 })).toEqual({
      name: "Clear the board",
      work: 'Take the most urgent card in "Backlog".',
      goOn: 'Is there still a card in "Backlog"?',
      ownLimits: false,
      rounds: "20",
      hours: "2",
      effort: "agent",
      conversations: "each",
    });
    expect(draftFromTemplate({ ...template, rounds: 30 }, {}, { rounds: 20, minutes: 120 })).toMatchObject({ ownLimits: true, rounds: "30", hours: "2" });
  });
});
