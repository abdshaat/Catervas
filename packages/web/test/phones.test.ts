import { describe, expect, it } from "vitest";
import type { PhonesView } from "@catervas/daemon";
import { newDeviceWords } from "../src/catervasAccountLogic";
import { browsersLine, deviceLine, phoneSeen, phonesLine, qrPath, timeLeft } from "../src/phonesLogic";

const view: PhonesView = { offered: true, linked: true, on: true, askFirst: false, email: "sam@example.com", online: true, phones: [], limit: 5, pairingUntil: null, removalWaits: false, browsers: { offered: true, on: true, online: true, known: [] } };
const phone = { id: "phn_1", name: "Sam's phone", platform: "ios" as const, addedAt: 0, lastSeenAt: null, connected: false, way: "account" as const, allowed: true, code: "4831 0927 5512 7740 0318" };

describe("the words of Phones in Settings", () => {
  it("says what to do next, or what does not work", () => {
    expect(phonesLine({ ...view, linked: false, on: false })).toContain("Sign in to your Catervas account first");
    expect(phonesLine({ ...view, on: false })).toBe("Phones: off. No phone can reach this computer.");
    expect(phonesLine(view)).toBe("Phones: on. In the Catervas app on your phone, sign in as sam@example.com. This computer then shows there.");
    expect(phonesLine({ ...view, phones: [phone], online: false })).toContain("cannot reach catervas.com");
    expect(phonesLine({ ...view, phones: [phone] })).toContain("while it is awake and online");
  });

  it("says when a phone was last used", () => {
    const now = Date.UTC(2026, 11, 21, 12);
    expect(phoneSeen({ ...phone, connected: true }, now)).toBe("Connected now");
    expect(phoneSeen(phone, now)).toBe("Not used yet");
    expect(phoneSeen({ ...phone, allowed: false }, now)).toBe("Waits for your yes. Allow it only if the phone shows all of 4831 0927 5512 7740 0318");
    expect(phoneSeen({ ...phone, way: "browser", allowed: false }, now)).toContain("only if the browser shows all of 4831 0927 5512 7740 0318");
    expect(phoneSeen({ ...phone, lastSeenAt: now - 20_000 }, now)).toBe("Used a moment ago");
    expect(phoneSeen({ ...phone, lastSeenAt: now - 5 * 60_000 }, now)).toBe("Used 5 min ago");
    expect(phoneSeen({ ...phone, lastSeenAt: now - 3 * 3_600_000 }, now)).toBe("Used 3 h ago");
    expect(phoneSeen({ ...phone, lastSeenAt: now - 4 * 86_400_000 }, now)).toBe("Last used on 17 December 2026");
  });

  it("says whether a browser can come, and when a device came first", () => {
    expect(browsersLine(view.browsers)).toContain("can control your agents");
    expect(browsersLine({ ...view.browsers, on: false, online: null })).toContain("No browser at catervas.com can reach this computer");
    expect(browsersLine({ ...view.browsers, online: false })).toContain("cannot reach catervas.com now");
    const now = Date.UTC(2026, 11, 25, 12);
    expect(deviceLine({ ...phone, connected: true, addedAt: Date.UTC(2026, 11, 24, 12) }, now)).toBe("Connected now. Added on 24 December 2026.");
  });

  it("tells the person at the computer of a new device, and what to do if it is a stranger's", () => {
    expect(newDeviceWords({ name: "Chrome on Windows", waits: false })).toMatch(/^Chrome on Windows connected to this computer for the first time\. If you do not know it, remove it/);
    expect(newDeviceWords({ name: "Chrome on Windows", waits: true })).toMatch(/asks to control this computer.*to allow or remove it/);
  });

  it("counts down the time of a code and stops at zero", () => {
    expect(timeLeft(249_000, 0)).toBe("4:09");
    expect(timeLeft(0, 5_000)).toBe("0:00");
  });
});

describe("the drawing of the code", () => {
  it("has the three corner marks inside a quiet border of four", () => {
    const { size, path } = qrPath(`catervas-pair:1:${"A".repeat(330)}`);
    const dark = new Set([...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((each) => `${each[1]},${each[2]}`));
    const top = 4;
    const far = size - 5;
    for (const [x, y] of [[top, top], [far, top], [top, far]]) expect(dark.has(`${x},${y}`)).toBe(true);
    expect([...dark].every((each) => each.split(",").every((at) => Number(at) >= 4 && Number(at) <= far))).toBe(true);
    // The whole code is large enough on a screen: each square is more than two points of its 240.
    expect(240 / size).toBeGreaterThan(2);
  });
});
