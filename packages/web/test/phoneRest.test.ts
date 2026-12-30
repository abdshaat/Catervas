import { describe, expect, it } from "vitest";
import { makeRests } from "../src/phoneRest";

describe("when an approval on a phone takes an answer", () => {
  it("is not in the first moment, because a card can come up under a finger", () => {
    const rests = makeRests();
    expect(rests.left(1_000, 1_100)).toBe(400);
    expect(rests.left(1_000, 1_500)).toBe(0);
  });

  it("is not right after another answer, because the next card moves under the same finger", () => {
    const rests = makeRests();
    // This card is there for a long time already.
    expect(rests.left(0, 10_000)).toBe(0);
    rests.begin(10_000);
    expect(rests.left(0, 10_300)).toBe(1_200);
    expect(rests.left(0, 11_000)).toBe(500);
    expect(rests.left(0, 11_500)).toBe(0);
  });

  it("starts again when the answered card leaves later, such as on a slow line", () => {
    const rests = makeRests();
    rests.begin(10_000);
    rests.begin(13_000);
    expect(rests.left(0, 13_500)).toBe(1_000);
  });

  it("tells every card about an answer, until the card is gone", () => {
    const rests = makeRests();
    let heard = 0;
    const gone = rests.heard(() => heard++);
    rests.begin(1);
    gone();
    rests.begin(2);
    expect(heard).toBe(1);
  });
});
