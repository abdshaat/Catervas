import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED, type HostOffers } from "@catervas/core";
import { firstPage, offersLibrary, startReads } from "../src/hostOffers";

const nothing: HostOffers = Object.fromEntries(Object.keys(EVERYTHING_OFFERED).map((key) => [key, false])) as unknown as HostOffers;

describe("what the dashboard reads, by what this Catervas offers", () => {
  it("reads every address where everything is offered, as on a person's own machine", () => {
    expect(Object.values(startReads(EVERYTHING_OFFERED)).every(Boolean)).toBe(true);
    expect(Object.keys(startReads(EVERYTHING_OFFERED))).toHaveLength(15);
  });

  it("reads only the workspaces and their goals where nothing else is offered", () => {
    const reads = startReads(nothing);
    expect(Object.keys(reads).filter((route) => reads[route])).toEqual(["/api/groups", "/api/goals"]);
  });

  // Until 2026-12-03 a fresh session opened on the old Home of every agent (Home.tsx), while the rail's Home opens
  // the Home of the workspace on screen. The owner reported it as a bug: a new session must show the workspace's Home.
  it("opens on the Home of the workspace on screen, on Home for agents in no workspace, and else where the first agent is made", () => {
    expect(firstPage(2, EVERYTHING_OFFERED, "grp_1")).toEqual({ page: "groups", groupId: "grp_1" });
    expect(firstPage(2, EVERYTHING_OFFERED, null)).toEqual({ page: "home" });
    expect(firstPage(0, EVERYTHING_OFFERED, "grp_1")).toEqual({ page: "agents" });
    expect(firstPage(0, nothing, "grp_1")).toEqual({ page: "groups", groupId: "grp_1" });
    expect(firstPage(0, nothing, null)).toEqual({ page: "agents" });
  });

  // Until 2026-11-21 the page "Connectors and skills" needed a shelf, which the cloud has not, so its Ecosystems
  // section never showed there.
  it("shows the page for the Ecosystems section alone, and reads the ready-made lists for it, without a shelf", () => {
    const cloud = { ...nothing, ecosystems: true };
    expect(offersLibrary(cloud)).toBe(true);
    expect(offersLibrary(nothing)).toBe(false);
    const reads = startReads(cloud);
    expect(Object.keys(reads).filter((route) => reads[route])).toEqual(["/api/groups", "/api/catalog", "/api/skill-catalog", "/api/goals"]);
  });
});
