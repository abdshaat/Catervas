import { expect, it } from "vitest";
import { firstPage } from "../src/firstPage";

// Until 2026-12-03 a fresh session opened on the old Home of every agent (Home.tsx), while the rail's Home opens
// the Home of the workspace on screen. The owner reported it as a bug: a new session must show the workspace's Home.
it("opens on the Home of the workspace on screen, on Home for agents in no workspace, and else where the first agent is made", () => {
  expect(firstPage(2, "grp_1")).toEqual({ page: "groups", groupId: "grp_1" });
  expect(firstPage(2, null)).toEqual({ page: "home" });
  expect(firstPage(0, "grp_1")).toEqual({ page: "agents" });
  expect(firstPage(0, null)).toEqual({ page: "agents" });
});
