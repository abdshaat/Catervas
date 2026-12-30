import { describe, expect, it } from "vitest";
import { queueOf } from "../src/phoneQueue";

const card = (key: string, words = key) => ({ key, words });
const keys = (list: ReturnType<typeof queueOf>) => list.map((each) => `${each.card.key}${each.waits ? "" : " left"}`);

describe("the list of what waits, while a person reads it", () => {
  it("begins in the order that it was given", () => {
    expect(keys(queueOf([], [card("b"), card("a")]))).toEqual(["b", "a"]);
  });

  it("puts a new card after the others, so that none of them moves", () => {
    // The newest comes first in what waits.
    expect(keys(queueOf([card("b"), card("a")], [card("c"), card("b"), card("a")]))).toEqual(["b", "a", "c"]);
  });

  it("keeps the place of a card that somebody answered elsewhere", () => {
    expect(keys(queueOf([card("b"), card("a")], [card("a")]))).toEqual(["b left", "a"]);
  });

  it("shows a card as it is now", () => {
    expect(queueOf([card("a", "old")], [card("a", "new")])[0]!.card).toEqual(card("a", "new"));
  });
});
