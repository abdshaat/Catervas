import { describe, expect, it } from "vitest";
import { listMark } from "../src/index.js";

describe("the mark of a list", () => {
  const rows = [{ id: "a", state: { settled: false }, requests: [{ words: "Write the page" }] }, { id: "b", state: { settled: true }, requests: [] }];

  it("is the same for the same rows, in any order and after a way over the network", () => {
    expect(listMark(JSON.parse(JSON.stringify(rows)))).toBe(listMark(rows));
    expect(listMark([...rows].reverse())).toBe(listMark(rows));
    expect(listMark([{ id: "a", gone: undefined }])).toBe(listMark([{ id: "a" }]));
  });

  it("differs for any changed, added, missing or doubled row", () => {
    const others = [
      [rows[0]!],
      [...rows, { id: "c" }],
      [rows[0]!, rows[0]!],
      [{ ...rows[0]!, state: { settled: true } }, rows[1]!],
      [{ ...rows[0]!, requests: [{ words: "Write the pagf" }] }, rows[1]!],
      [{ ...rows[0]!, added: 1 }, rows[1]!],
      [],
    ];
    expect(new Set([rows, ...others].map(listMark)).size).toBe(others.length + 1);
  });
});
