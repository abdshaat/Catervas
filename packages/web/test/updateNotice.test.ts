import { describe, expect, it } from "vitest";
import type { UpdateNews } from "@catervas/daemon";
import { lineToShow, releaseToShow } from "../src/updateNoticeLogic.js";

const news = (latest: string | null): UpdateNews => ({
  current: "0.1.2",
  checks: true,
  checkedAt: 1,
  latest: latest ? { version: latest, notes: "- Pages open faster.", url: null, publishedAt: null, packageUrl: null } : null,
  command: "catervas update",
});

describe("the update notice", () => {
  it("shows a newer release", () => {
    expect(releaseToShow(news("0.1.3"), null)?.version).toBe("0.1.3");
  });

  it("stays away for the release the person put away, and comes back for the next one", () => {
    expect(releaseToShow(news("0.1.3"), "0.1.3")).toBeNull();
    expect(releaseToShow(news("0.1.4"), "0.1.3")?.version).toBe("0.1.4");
  });

  it("says nothing in the app from the Microsoft Store, which the Store updates, but does for a Catervas of the person's own", () => {
    const own = news("0.1.3");
    expect(releaseToShow({ ...own, download: "https://github.com/abdshaat/Catervas/releases" }, null, true)).toBeNull();
    expect(releaseToShow({ ...own, download: "https://github.com/abdshaat/Catervas/releases" }, null)?.version).toBe("0.1.3");
    expect(releaseToShow(own, null, true)?.version).toBe("0.1.3");
  });

  it("shows nothing when there is no newer release, or nothing was read", () => {
    expect(releaseToShow(news(null), null)).toBeNull();
    expect(releaseToShow(null, null)).toBeNull();
  });
});

describe("the line about an update", () => {
  const seen = { first: "0.1.2", pressedAt: null, now: 1_000_000, later: null, put: null, store: false };
  const run = { version: "0.1.3", from: "0.1.2", startedAt: 900_000 };

  it("offers the button only where Catervas can update itself", () => {
    expect(lineToShow({ ...news("0.1.3"), button: true }, seen)).toMatchObject({ kind: "ready", button: true });
    expect(lineToShow(news("0.1.3"), seen)).toMatchObject({ kind: "ready", button: false });
    expect(lineToShow(news(null), seen)).toBeNull();
  });

  it("says that the update runs from the press on, also while Catervas does not answer and after Not now", () => {
    expect(lineToShow(news("0.1.3"), { ...seen, pressedAt: 999_000 })).toEqual({ kind: "running", version: "0.1.3", late: false });
    expect(lineToShow({ ...news("0.1.3"), run: { ...run, phase: "installing" } }, { ...seen, later: "0.1.3" })).toEqual({ kind: "running", version: "0.1.3", late: false });
  });

  it("says what to do when an update takes much longer than usual", () => {
    expect(lineToShow(news("0.1.3"), { ...seen, pressedAt: 1_000_000 - 6 * 60_000 })).toMatchObject({ kind: "running", late: true });
  });

  it("says why an update failed, until the person puts that away", () => {
    const failed = { ...news("0.1.3"), button: true, run: { ...run, phase: "failed" as const, words: "Files were changed." } };
    expect(lineToShow(failed, seen)).toMatchObject({ kind: "failed", version: "0.1.3", words: "Files were changed." });
    expect(lineToShow(failed, { ...seen, put: 900_000 })).toMatchObject({ kind: "ready" });
  });

  it("asks for a reload when another version runs than the one this page came from", () => {
    expect(lineToShow({ ...news(null), current: "0.1.3" }, seen)).toEqual({ kind: "reload", version: "0.1.3" });
    expect(lineToShow({ ...news(null), current: "0.1.3" }, { ...seen, first: null })).toBeNull();
  });
});
