import { describe, expect, it } from "vitest";
import type { UpdateNews } from "@catervas/daemon";
import { releaseToShow } from "../src/updateNoticeLogic.js";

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

  it("shows nothing when there is no newer release, or nothing was read", () => {
    expect(releaseToShow(news(null), null)).toBeNull();
    expect(releaseToShow(null, null)).toBeNull();
  });
});
