import { expect, it } from "vitest";
import { agentsAtWork } from "../src/catervas.js";

it("asks before it quits about each agent that writes a reply or waits for an answer", () => {
  const agent = (name: string, activity: string) => ({ name, activity });
  expect(agentsAtWork([agent("Rowan", "busy"), agent("Hazel", "idle"), agent("Linden", "awaiting-approval")])).toEqual(["Rowan", "Linden"]);
});
