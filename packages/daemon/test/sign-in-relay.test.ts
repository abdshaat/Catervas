import { describe, expect, it } from "vitest";
import { ANSWERED_BY, SignInRelay } from "../src/sign-in-relay.js";

/*
 * Every sign-in through catervas.com (owner, 27 November 2026). Catervas on a person's own computer carries no app of
 * its own with GitHub. Catervas's sign-in relay holds it. These tests check what Catervas asks the relay. The whole way
 * of a GitHub sign-in is in github-renewal.test.ts.
 */

const RELAY = "https://relay.example";
const INSTALLATION = "inst-0123456789abcdefABCD";
type Sent = { url: string; init?: RequestInit };

/** A relay that answers each request as told, and keeps what it was sent. */
function relayThat(answer: (sent: Sent) => Response | Promise<Response>, now?: () => number) {
  const sent: Sent[] = [];
  const relay = new SignInRelay(
    RELAY,
    async (url, init) => {
      sent.push({ url, init });
      return answer({ url, init });
    },
    now,
    INSTALLATION,
  );
  return { relay, sent, bodyOf: (index: number) => JSON.parse(String(sent[index]!.init?.body)) as Record<string, unknown> };
}

describe("asking the relay what it is ready for", () => {
  it("answers everyone who asks while the first question is on its way, and asks again only when the answer is old", async () => {
    let clock = 0;
    let release: () => void = () => undefined;
    const { relay, sent } = relayThat(
      async () => {
        await new Promise<void>((settle) => {
          release = settle;
        });
        return Response.json({ github: { clientId: "relay-app" } });
      },
      () => clock,
    );
    const first = relay.apps();
    const second = relay.apps();
    release();
    expect(await first).toEqual({ github: { clientId: "relay-app" } });
    expect((await second).github).toEqual({ clientId: "relay-app" });
    expect(sent).toHaveLength(1);
    clock += 6 * 60_000;
    const later = relay.apps();
    release();
    await later;
    expect(sent).toHaveLength(2);
  });

  it("offers only GitHub, whatever else a relay names", async () => {
    const { relay } = relayThat(() => Response.json({ microsoft: true, google: true, slack: true, github: null, mail: { outlook: "open", gmail: "open" } }));
    expect(await relay.apps()).toEqual({ github: null });
  });

  it("offers nothing while the relay cannot be reached, and keeps what it knew when that happens later", async () => {
    let clock = 1;
    let down = true;
    const { relay, sent } = relayThat(
      () => {
        if (down) throw new Error("no way there");
        return Response.json({ github: { clientId: "relay-app" } });
      },
      () => clock,
    );
    expect((await relay.apps()).github).toBeNull();
    // It is not asked again at once.
    await relay.apps();
    expect(sent).toHaveLength(1);
    down = false;
    clock += 61_000;
    expect((await relay.apps()).github).toEqual({ clientId: "relay-app" });
    down = true;
    clock += 6 * 60_000;
    expect((await relay.apps()).github).toEqual({ clientId: "relay-app" });
  });
});

describe("a sign-in through the relay", () => {
  it("is renewed with this copy's random number", async () => {
    const { relay, sent, bodyOf } = relayThat(() => Response.json({}, { headers: { [ANSWERED_BY]: "provider" } }));
    await relay.renew("github", "RT-1");
    expect(sent[0]!.url).toBe(`${RELAY}/renew`);
    expect(bodyOf(0)).toEqual({ provider: "github", refresh_token: "RT-1", installation: INSTALLATION });
  });
});
