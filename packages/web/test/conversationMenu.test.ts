import { describe, expect, it } from "vitest";
import * as menu from "../src/conversationMenu.js";
import { buttonTitle, conversationGroups, foldRounds, isWorking, NEWEST_SHOWN, shownSessions, type ListedSession } from "../src/conversationMenu.js";

const now = new Date(2026, 10, 25, 15, 0);
const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();
const session = (id: string, createdAt: number, status: ListedSession["status"] = "done", title: string | null = id): ListedSession => ({
  id,
  title,
  createdAt,
  status,
});

describe("the menu of an agent's conversations", () => {
  it("puts the conversations the agent is busy in at the top, newest first", () => {
    const groups = conversationGroups(
      [session("old-work", at(20), "working"), session("asks", at(25, 9), "waiting"), session("done", at(25, 10))],
      "",
      now,
    );
    expect(groups.working.map((each) => each.id)).toEqual(["asks", "old-work"]);
  });

  it("does not show a conversation at the top a second time under its day", () => {
    const groups = conversationGroups([session("busy", at(25), "working"), session("quiet", at(25))], "", now);
    expect(groups.bands).toEqual([{ band: "Today", items: [expect.objectContaining({ id: "quiet" })] }]);
  });

  it("puts every other conversation under its day heading, leaving out empty headings", () => {
    const groups = conversationGroups([session("a", at(25)), session("b", at(24)), session("c", at(1)), session("d", at(25, 8), undefined)], "", now);
    expect(groups.working).toEqual([]);
    expect(groups.bands.map((group) => [group.band, group.items.map((each) => each.id)])).toEqual([
      ["Today", ["a", "d"]],
      ["Yesterday", ["b"]],
      ["Earlier", ["c"]],
    ]);
  });

  it("orders the finished conversations by when they were last written in, under that day's heading", () => {
    const groups = conversationGroups(
      [
        session("started-today", at(25, 9)),
        { ...session("started-yesterday", at(24, 9)), lastActiveAt: at(25, 14) },
        { ...session("started-today-early", at(25, 8)), lastActiveAt: at(25, 10) },
        { ...session("started-last-week", at(18)), lastActiveAt: at(24, 20) },
      ],
      "",
      now,
    );
    expect(groups.bands.map((group) => [group.band, group.items.map((each) => each.id)])).toEqual([
      ["Today", ["started-yesterday", "started-today-early", "started-today"]],
      ["Yesterday", ["started-last-week"]],
    ]);
  });

  it("keeps the conversations the agent is busy in by when they were started", () => {
    const groups = conversationGroups(
      [{ ...session("old", at(20), "working"), lastActiveAt: at(25, 14) }, { ...session("new", at(25, 9), "working"), lastActiveAt: at(25, 9) }],
      "",
      now,
    );
    expect(groups.working.map((each) => each.id)).toEqual(["new", "old"]);
  });

  it("keeps only the conversations whose title holds the searched words, at the top and below", () => {
    const groups = conversationGroups(
      [session("1", at(25), "working", "Fix the Login page"), session("2", at(25), "done", "login emails"), session("3", at(25), "done", "Board")],
      "  LOGIN ",
      now,
    );
    expect(groups.working.map((each) => each.id)).toEqual(["1"]);
    expect(groups.bands.flatMap((group) => group.items.map((each) => each.id))).toEqual(["2"]);
  });

  it("searches an untitled conversation by the words shown for it", () => {
    const groups = conversationGroups([session("x", at(25), "done", null)], "new thr", now);
    expect(groups.bands[0]?.items.map((each) => each.id)).toEqual(["x"]);
  });

  it("lists only the newest 20 finished conversations, and says how many older ones are left out", () => {
    const finished = Array.from({ length: 25 }, (_, n) => ({ ...session(`f${n}`, at(1)), lastActiveAt: at(25, 14) - n * 60_000 }));
    const groups = conversationGroups([session("busy", at(2), "working"), ...finished], "", now);
    const listed = groups.bands.flatMap((group) => group.items.map((each) => each.id));
    expect(NEWEST_SHOWN).toBe(20);
    expect(listed).toEqual(finished.slice(0, 20).map((each) => each.id));
    expect(groups.working.map((each) => each.id)).toEqual(["busy"]);
    expect(groups.older).toBe(5);
  });

  it("lists every finished conversation once the person asks for older ones", () => {
    const finished = Array.from({ length: 25 }, (_, n) => ({ ...session(`f${n}`, at(1)), lastActiveAt: at(25, 14) - n * 60_000 }));
    const groups = conversationGroups(finished, "", now, true);
    expect(groups.bands.flatMap((group) => group.items).length).toBe(25);
    expect(groups.older).toBe(0);
  });

  it("searches through the older conversations too", () => {
    const finished = Array.from({ length: 25 }, (_, n) => ({ ...session(`f${n}`, at(1), "done", n === 24 ? "Old invoice" : `Chat ${n}`), lastActiveAt: at(25, 14) - n * 60_000 }));
    const groups = conversationGroups(finished, "invoice", now);
    expect(groups.bands.flatMap((group) => group.items.map((each) => each.id))).toEqual(["f24"]);
    expect(groups.older).toBe(0);
  });

  it("never leaves out a conversation the agent is busy in", () => {
    const busy = Array.from({ length: 22 }, (_, n) => session(`b${n}`, at(25, 9) - n * 60_000, "working"));
    const groups = conversationGroups(busy, "", now);
    expect(groups.working.length).toBe(22);
    expect(groups.older).toBe(0);
  });

  it("counts a conversation waiting for the person's answer as one the agent is busy in, and a finished one not", () => {
    expect(isWorking({ status: "waiting" })).toBe(true);
    expect(isWorking({ status: "working" })).toBe(true);
    expect(isWorking({ status: "done" })).toBe(false);
    expect(isWorking({ status: undefined })).toBe(false);
  });
});

describe("which conversations an agent lists", () => {
  const all = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("lists all of them for an agent that chats", () => {
    expect(shownSessions(all, false, [])).toEqual(all);
  });
  it("lists only the conversations of runs that are going for an agent that only runs jobs", () => {
    expect(shownSessions(all, true, ["b"])).toEqual([{ id: "b" }]);
  });
});

describe("the words on the button that opens the menu", () => {
  it("names the open conversation", () => {
    expect(buttonTitle([session("a", at(25), "done", "Deploy notes")], "a")).toBe("Deploy notes");
  });
  it("says New thread for one without a title yet, or when none is open", () => {
    expect(buttonTitle([session("a", at(25), "done", null)], "a")).toBe("New thread");
    expect(buttonTitle([session("a", at(25))], null)).toBe("New thread");
  });
});

describe("the rounds of a loop in the list of conversations", () => {
  const round = (id: string, number: number, runId = "run_1", status: ListedSession["status"] = "done") => ({
    ...session(id, at(25, number), status, `Fix the issues, round ${number} · 25 Nov`),
    job: { runId, name: "Fix the issues" },
  });

  it("folds a run's earlier rounds under its newest one, and leaves every other conversation alone", () => {
    const list = [session("chat", at(25)), round("r1", 1), round("r2", 2), round("r3", 3), round("other", 1, "run_2")];
    const { shown, earlier } = foldRounds(list);
    expect(shown.map((each) => each.id)).toEqual(["chat", "r3", "other"]);
    expect(earlier.get("r3")!.map((each) => each.id)).toEqual(["r2", "r1"]);
    expect(earlier.has("other")).toBe(false);
  });

  it("keeps the round that the agent is busy in on top, and does not fold the passes of a job", () => {
    const { shown } = foldRounds([round("r1", 1, "run_1", "working"), round("r2", 2)]);
    expect(shown.map((each) => each.id)).toEqual(["r1"]);
    const passes = [1, 2].map((number) => ({ ...session(`p${number}`, at(25, number), "done", "Reports · 25 Nov"), job: { runId: "run_3", name: "Reports" } }));
    expect(foldRounds(passes).shown).toHaveLength(2);
  });
});

// User test of 28 December 2026: New thread and then another place left an empty thread in every list.
describe("a thread in which nobody wrote", () => {
  const empty = (id: string, more: object = {}) => ({ id, title: null, status: null, createdAt: at(25), lastActiveAt: at(25), pushed: false, pullRequest: null, ...more });
  it("is left out of the lists, unless it is open or holds words that were not sent", () => {
    const list = [empty("left"), empty("open"), empty("draft"), empty("named", { title: "Menu" }), empty("used", { lastActiveAt: at(25) + 1 }), empty("working", { status: "working" as const })];
    expect(menu.usedSessions(list, (id) => id === "open" || id === "draft").map((each) => each.id)).toEqual(["open", "draft", "named", "used", "working"]);
  });
});
