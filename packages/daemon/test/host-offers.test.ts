import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { Client, boot, tempHome } from "./helpers.js";

describe("what this Catervas offers the dashboard", () => {
  let client: Client;
  beforeAll(async () => {
    client = await boot(tempHome());
  });
  afterAll(async () => {
    await client.daemon.close();
  });

  it("is everything, on a person's own machine", async () => {
    expect(await client.call("GET", "/api/host")).toEqual(EVERYTHING_OFFERED);
    expect(Object.values(EVERYTHING_OFFERED).every((offered) => offered === true)).toBe(true);
  });
});
