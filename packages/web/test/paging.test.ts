import { describe, expect, it } from "vitest";
import { pageOf } from "../src/paging.js";

const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

describe("one page of a longer list", () => {
  it("shows the first page and says where it sits", () => {
    expect(pageOf(numbers(25), 1, 10)).toEqual({
      items: numbers(10),
      page: 1,
      pages: 3,
      first: 1,
      last: 10,
      total: 25,
    });
  });

  it("shows a shorter last page", () => {
    const last = pageOf(numbers(25), 3, 10);
    expect(last.items).toEqual([21, 22, 23, 24, 25]);
    expect([last.first, last.last]).toEqual([21, 25]);
  });

  it("has one page when everything fits exactly", () => {
    expect(pageOf(numbers(10), 1, 10).pages).toBe(1);
    expect(pageOf(numbers(11), 1, 10).pages).toBe(2);
  });

  it("goes back to the last page when the list got shorter", () => {
    const page = pageOf(numbers(12), 5, 10);
    expect(page.page).toBe(2);
    expect(page.items).toEqual([11, 12]);
  });

  it("goes to the first page for a page number below 1 or not a number", () => {
    expect(pageOf(numbers(12), 0, 10).page).toBe(1);
    expect(pageOf(numbers(12), -3, 10).page).toBe(1);
    expect(pageOf(numbers(12), Number.NaN, 10).page).toBe(1);
  });

  it("gives one empty page for an empty list", () => {
    expect(pageOf([], 1, 10)).toEqual({ items: [], page: 1, pages: 1, first: 0, last: 0, total: 0 });
  });
});
