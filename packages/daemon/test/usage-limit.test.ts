import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Card kcard_713cfb9efa: on 12 December 2026 the owner's Claude 5-hour limit ran out while a helper of the agent
 * still waited for a download in the background. Claude Code kept the turn open, so the chat showed "working" for
 * many minutes after no model call could succeed. Claude Code's bridge said so in a usage update; Catervas now
 * reads it, says that the usage limit was reached and ends the turn.
 */
let client: Client;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("a usage limit that the agent program reports while its turn stays open", () => {
  it("ends the turn and says that the usage limit was reached, with when it resets", async () => {
    const ada = await client.createAgent({ name: "Ada", approvals: "auto-all" });
    const session = await client.newSession(ada.id);

    const before = (await client.events(ada.id)).length;
    await client.ask(ada.id, session.id, "limit-hit");
    const own = (await client.events(ada.id)).slice(before).filter((stored) => stored.sessionId === session.id);

    const errors = own.filter((stored) => stored.event.type === "error").map((stored) => (stored.event as { message: string }).message);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/usage limit/i);
    expect(errors[0]).toContain(new Date(1797141600 * 1000).toISOString().slice(0, 16).replace("T", " "));
    const ends = own.filter((stored) => stored.event.type === "turn.end");
    expect(ends.map((stored) => (stored.event as { reason: string }).reason)).toEqual(["error"]);

    // The next message after the limit works as usual, and an "allowed" report says nothing.
    expect(await client.ask(ada.id, session.id, "limit-ok")).toContain("still fine");
    const after = (await client.events(ada.id)).filter((stored) => stored.sessionId === session.id);
    expect(after.filter((stored) => stored.event.type === "error")).toHaveLength(1);
    expect(after.filter((stored) => stored.event.type === "turn.end").map((stored) => (stored.event as { reason: string }).reason)).toEqual(["error", "done"]);
  });

  it("says it once when the program also ends the turn with its own error", async () => {
    const ada = await client.createAgent({ name: "Bea", approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    await client.ask(ada.id, session.id, "limit-then-fail");
    const own = (await client.events(ada.id)).filter((stored) => stored.sessionId === session.id);
    const errors = own.filter((stored) => stored.event.type === "error").map((stored) => (stored.event as { message: string }).message);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/usage limit/i);
    expect(own.filter((stored) => stored.event.type === "turn.end").map((stored) => (stored.event as { reason: string }).reason)).toEqual(["error"]);
  });

  it("lets the turn go on when the account pays for extra usage", async () => {
    const ada = await client.createAgent({ name: "Cy", approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    expect(await client.ask(ada.id, session.id, "limit-overage")).toContain("paid extra");
    const own = (await client.events(ada.id)).filter((stored) => stored.sessionId === session.id);
    expect(own.filter((stored) => stored.event.type === "error")).toHaveLength(0);
    expect(own.filter((stored) => stored.event.type === "turn.end").map((stored) => (stored.event as { reason: string }).reason)).toEqual(["done"]);
  });
});
