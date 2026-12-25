import { describe, expect, it } from "vitest";
import { keyCode, makeKeyPair, toBase64url } from "../src/index.js";

const key = () => toBase64url(makeKeyPair().publicKey);

describe("the code of a device's key", () => {
  it("has twenty digits in groups of four, so that a person can compare it", () => {
    for (let each = 0; each < 20; each++) expect(keyCode(key())).toMatch(/^\d{4}( \d{4}){4}$/);
    // Twenty digits stand for more than 64 bits. Fewer, and somebody can make a second key with the same code.
    expect(Math.log2(10 ** 20)).toBeGreaterThan(64);
  });

  it("is the same for the same key, on the computer and on the device", () => {
    expect(keyCode("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe("8158 5075 3856 7958 1703");
  });

  it("uses every group, so that every part of it helps to tell two keys apart", () => {
    const codes = Array.from({ length: 200 }, () => keyCode(key()).split(" "));
    for (let group = 0; group < 5; group++) expect(new Set(codes.map((code) => code[group])).size).toBeGreaterThan(150);
    expect(new Set(codes.map((code) => code.join(" "))).size).toBe(200);
  });
});
