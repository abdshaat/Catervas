import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, boot, tempHome } from "./helpers.js";

/** What the dashboard of an older release asks for by name. */
const NAMES = [
  "agents",
  "shelf",
  "ecosystems",
  "github",
  "discord",
  "voice",
  "jobs",
  "codeJobs",
  "loops",
  "monthSpending",
  "activity",
  "exports",
  "handover",
  "designSystem",
  "firstUse",
  "settings",
  "live",
  "modelCenter",
  "workspaceStarter",
  "ownApps",
  "updates",
];

describe("what this Catervas tells the dashboard of an older release that it offers", () => {
  let client: Client;
  beforeAll(async () => {
    client = await boot(tempHome());
  });
  afterAll(async () => {
    await client.daemon.close();
  });

  it("is everything", async () => {
    expect(await client.call("GET", "/api/host")).toEqual(Object.fromEntries(NAMES.map((name) => [name, true])));
  });
});
