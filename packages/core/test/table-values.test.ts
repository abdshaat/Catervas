import { describe, expect, it } from "vitest";
import { webAddress } from "../src/index.js";

describe("web addresses", () => {
  it("take ordinary web addresses, and give the address a link goes to", () => {
    expect(webAddress("example.com")).toBe("https://example.com/");
    expect(webAddress("http://localhost:3000/x")).toBe("http://localhost:3000/x");
    expect(webAddress("https://catervas.com/guide?a=1")).toBe("https://catervas.com/guide?a=1");
  });

  it("refuse anything that is not a web address", () => {
    for (const text of ["javascript:alert(1)", "JavaScript:alert(1)", "file:///etc/passwd", "ftp://example.com", "data:text/html,hi", "not a url", "intranet", "mailto:a@b.co"]) {
      expect(webAddress(text), text).toBeNull();
    }
  });
});
