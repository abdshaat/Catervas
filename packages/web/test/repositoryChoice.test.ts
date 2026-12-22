import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceRepositories } from "@catervas/daemon";
import { ChoiceSaver, SAVE_DELAY_MS, orderedNames, repositoryRows, tick } from "../src/repositoryChoice";

const repos = [
  { fullName: "catervas/website", private: false },
  { fullName: "catervas/billing", private: true },
  { fullName: "catervas/handbook", private: false, reason: "You can read it but not change it." },
];

describe("ticking a repository", () => {
  it("keeps the agents to that one when they could use every repository", () => {
    expect(tick(null, "catervas/billing")).toEqual(["catervas/billing"]);
  });

  it("adds and removes one, whatever the capitals of its name", () => {
    expect(tick(["catervas/billing"], "catervas/website")).toEqual(["catervas/billing", "catervas/website"]);
    expect(tick(["catervas/Billing", "catervas/website"], "catervas/billing")).toEqual(["catervas/website"]);
  });

  it("leaves none, not every one, after the last is unticked", () => {
    expect(tick(["catervas/billing"], "catervas/billing")).toEqual([]);
  });
});

describe("the order of the list", () => {
  it("starts with the ticked ones, and keeps a ticked one that GitHub does not list", () => {
    expect(orderedNames([], repos, ["catervas/billing", "catervas/gone"])).toEqual([
      "catervas/billing",
      "catervas/gone",
      "catervas/website",
      "catervas/handbook",
    ]);
  });

  it("does not move a repository when it is ticked or when the list is read again", () => {
    const before = orderedNames([], repos, null);
    expect(orderedNames(before, repos, ["catervas/handbook"])).toEqual(before);
    const more = [{ fullName: "catervas/new", private: false }, ...repos.slice(1)];
    expect(orderedNames(before, more, null)).toEqual(["catervas/billing", "catervas/handbook", "catervas/new"]);
  });
});

describe("the rows of the list", () => {
  const rows = (over: Partial<Parameters<typeof repositoryRows>[0]> = {}) =>
    repositoryRows({ order: repos.map((each) => each.fullName), repos, choice: null, checks: [], refused: new Map(), search: "", ...over });

  it("ticks nothing while the agents can use every repository, because a tick then narrows them to one", () => {
    expect(rows().map((row) => row.ticked)).toEqual([false, false, false]);
  });

  it("says why a repository cannot be used, and does not let it be ticked", () => {
    expect(rows()[2]).toMatchObject({ reason: "You can read it but not change it.", blocked: true });
  });

  it("lets a ticked repository that GitHub refuses today be unticked", () => {
    const row = rows({
      choice: ["catervas/website"],
      checks: [{ fullName: "catervas/website", status: "failed", reason: "It is archived." }],
    })[0];
    expect(row).toMatchObject({ ticked: true, reason: "It is archived.", blocked: false });
  });

  it("shows a refused repository with the reason at its place, to try again", () => {
    expect(rows({ choice: [], refused: new Map([["catervas/website", "GitHub did not answer."]]) })[0]).toMatchObject({
      ticked: false,
      reason: "GitHub did not answer.",
      blocked: false,
    });
  });

  it("finds by name, and offers a whole name that is not listed", () => {
    expect(rows({ search: "BILL" }).map((row) => row.fullName)).toEqual(["catervas/billing"]);
    expect(rows({ search: "other/tool" })).toMatchObject([{ fullName: "other/tool", typed: true, ticked: false }]);
    expect(rows({ search: "catervas/billing" }).map((row) => row.typed)).toEqual([false]);
  });

  it("keeps a refused name that was typed after the search is empty again", () => {
    expect(rows({ refused: new Map([["other/tool", "GitHub does not show it."]]) }).map((row) => row.fullName)).toContain("other/tool");
  });
});

describe("saving each tick", () => {
  type Sent = { choice: string[] | null; answer: (result: { answer: WorkspaceRepositories } | { error: string }) => void };
  let sent: Sent[];
  let saver: ChoiceSaver;
  const saved = (connected: string[] | null, failed: string[] = []): { answer: WorkspaceRepositories } => ({
    answer: {
      account: null,
      chosen: connected !== null,
      connected,
      appSettingsUrl: null,
      repositories: [
        ...(connected ?? []).map((fullName) => ({ fullName, status: "connected" as const, private: false })),
        ...failed.map((fullName) => ({ fullName, status: "failed" as const, reason: "No access." })),
      ],
    },
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const wait = () => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    saver = new ChoiceSaver(null, (choice) => new Promise((answer) => sent.push({ choice, answer })), () => {});
  });
  afterEach(() => vi.useRealTimers());

  it("shows the tick at once and sends quick ticks together", async () => {
    saver.choose(["a/one"]);
    saver.choose(["a/one", "a/two"]);
    expect(saver.view).toMatchObject({ choice: ["a/one", "a/two"], saving: true });
    await wait();
    expect(sent.map((each) => each.choice)).toEqual([["a/one", "a/two"]]);
    sent[0]!.answer(saved(["a/one", "a/two"]));
    await settle();
    expect(saver.view).toMatchObject({ choice: ["a/one", "a/two"], saving: false, saved: true });
  });

  it("sends the latest choice after the one on its way, and the older answer does not undo it", async () => {
    saver.choose(["a/one"]);
    await wait();
    saver.choose(["a/one", "a/two"]);
    await wait();
    expect(sent).toHaveLength(1);
    sent[0]!.answer(saved(["a/one"]));
    await settle();
    expect(saver.view.choice).toEqual(["a/one", "a/two"]);
    expect(sent[1]!.choice).toEqual(["a/one", "a/two"]);
  });

  it("takes the tick back with the reason when GitHub refuses it, and every repository stays in use", async () => {
    saver.choose(["a/closed"]);
    await wait();
    sent[0]!.answer(saved(null, ["a/closed"]));
    await settle();
    expect(saver.view.choice).toBeNull();
    expect(saver.view.refused.get("a/closed")).toBe("No access.");
    expect(saver.view.saved).toBe(false);
  });

  it("does not ask again for a refused one with the next choice", async () => {
    saver.choose(["a/closed"]);
    await wait();
    saver.choose(["a/closed", "a/two"]);
    sent[0]!.answer(saved(null, ["a/closed"]));
    await wait();
    expect(sent[1]!.choice).toEqual(["a/two"]);
  });

  it("goes back to the saved choice when the save fails", async () => {
    saver.choose(["a/one"]);
    await wait();
    sent[0]!.answer({ error: "Catervas could not reach GitHub." });
    await settle();
    expect(saver.view).toMatchObject({ choice: null, saving: false, problem: "Catervas could not reach GitHub." });
  });

  it("does not let an answer read before a tick undo it", async () => {
    const at = saver.version;
    saver.choose(["a/one"]);
    await wait();
    sent[0]!.answer(saved(["a/one"]));
    await settle();
    saver.loaded(saved(null).answer, at);
    expect(saver.view.choice).toEqual(["a/one"]);
    saver.loaded(saved(["a/two"]).answer, saver.version);
    expect(saver.view.choice).toEqual(["a/two"]);
  });

  it("still saves a tick when the window closes before it was sent", () => {
    saver.choose(["a/one"]);
    saver.flush();
    expect(sent.map((each) => each.choice)).toEqual([["a/one"]]);
  });
});
