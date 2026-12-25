import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ANSWERED_BY, SignInRelay } from "../src/sign-in-relay.js";

/*
 * Every sign-in through catervas.com (owner, 27 November 2026). Catervas on a person's own computer carries no app of
 * its own with GitHub, Microsoft or Google. Catervas's sign-in relay holds them, for GitHub and for a person's own mail.
 * These tests check what Catervas asks the relay. The whole way of a mail sign-in is in personal-mail-account.test.ts,
 * and that of GitHub in github-renewal.test.ts.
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
        return Response.json({ github: { clientId: "relay-app" }, mail: { outlook: "open", gmail: "testers" } });
      },
      () => clock,
    );
    const first = relay.apps();
    const second = relay.apps();
    release();
    expect(await first).toEqual({ github: { clientId: "relay-app" }, mail: { outlook: "open", gmail: "testers" } });
    expect((await second).github).toEqual({ clientId: "relay-app" });
    expect(sent).toHaveLength(1);
    clock += 6 * 60_000;
    const later = relay.apps();
    release();
    await later;
    expect(sent).toHaveLength(2);
  });

  it("offers only what it knows: no mail from an older relay, and nothing for a service whose connectors left", async () => {
    const { relay } = relayThat(() => Response.json({ microsoft: true, google: true, slack: true, github: null }));
    expect(await relay.apps()).toEqual({ github: null, mail: { outlook: "off", gmail: "off" } });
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
  it("starts with a challenge that only this Catervas can answer, and this copy's random number", () => {
    const { relay } = relayThat(() => new Response());
    const challenge = createHash("sha256").update("verifier").digest("base64url");
    const url = new URL(relay.startUrl("microsoft-mail", ["offline_access", "Mail.Read"], "http://127.0.0.1:4777/back", challenge, "state-1", { connection: "con_1" }));
    expect(url.origin + url.pathname).toBe(`${RELAY}/start`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      provider: "microsoft-mail",
      scope: "offline_access Mail.Read",
      return: "http://127.0.0.1:4777/back",
      challenge,
      state: "state-1",
      installation: INSTALLATION,
      connection: "con_1",
    });
  });

  it("is collected with the verifier, and only an answer of the service itself is taken", async () => {
    let by = "provider";
    const { relay, bodyOf } = relayThat(() => Response.json({ access_token: "AT" }, { headers: { [ANSWERED_BY]: by } }));
    expect(await (await relay.collect("code-1", "verifier")).json()).toEqual({ access_token: "AT" });
    expect(bodyOf(0)).toEqual({ code: "code-1", verifier: "verifier", installation: INSTALLATION });
    by = "relay";
    await expect(relay.collect("code-2", "verifier")).rejects.toMatchObject({ status: 502, message: expect.stringContaining("could not finish this sign-in") });
  });

  it("says in plain words that catervas.com could not be reached to finish it", async () => {
    const { relay } = relayThat(() => {
      throw new Error("no way there");
    });
    await expect(relay.collect("code-1", "verifier")).rejects.toMatchObject({ status: 502, message: expect.stringContaining("could not reach catervas.com") });
  });

  it("is renewed with the same random number: GitHub without a proof, mail only with the account's proof", async () => {
    const { relay, sent, bodyOf } = relayThat(() => Response.json({}, { headers: { [ANSWERED_BY]: "provider" } }));
    await relay.renew("github", "RT-1");
    expect(bodyOf(0)).toEqual({ provider: "github", refresh_token: "RT-1", installation: INSTALLATION });
    let signed = "";
    await relay.renewMail("google-mail", "RT-2", "con_1", (body) => {
      signed = body;
      return { computer: "cmp_1", proof: "proof-1" };
    });
    expect(bodyOf(1)).toEqual({ provider: "google-mail", refresh_token: "RT-2", connection: "con_1", installation: INSTALLATION });
    // The proof is over the very body that is sent.
    expect(signed).toBe(sent[1]!.init?.body);
    expect(sent[1]!.init?.headers).toMatchObject({ "x-catervas-computer": "cmp_1", "x-catervas-proof": "proof-1" });
    // A copy with no linked account asks catervas.com nothing.
    const refused = await relay.renewMail("google-mail", "RT-2", "con_1", () => null);
    expect(refused.status).toBe(403);
    expect(refused.headers.get(ANSWERED_BY)).toBe("relay");
    expect(sent).toHaveLength(2);
  });
});
