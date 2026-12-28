import { describe, expect, it } from "vitest";
import type { Call, Identity } from "../../src/sockets.js";

/**
 * What every piece that says who is calling must do.
 */
export function describeIdentity(
  name: string,
  make: () => { identity: Identity; signedIn: Call; strangers: Call[] },
): void {
  describe(`${name}: who is making a call`, () => {
    it("knows the person behind a signed-in call, and the same person each time", async () => {
      const { identity, signedIn } = make();
      const first = await identity.who(signedIn);
      expect(first).not.toBeNull();
      expect(typeof first!.id).toBe("string");
      expect(await identity.who(signedIn)).toEqual(first);
    });

    it("knows no one behind a call that shows nothing, or the wrong thing", async () => {
      const { identity, strangers } = make();
      expect(await identity.who({ headers: {}, cookies: {} })).toBeNull();
      for (const call of strangers) expect(await identity.who(call)).toBeNull();
    });
  });
}
