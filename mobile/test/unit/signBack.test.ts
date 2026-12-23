import { describe, expect, it } from "vitest";
import { isSecurePage, readBack } from "../../src/signBack";

describe("the way back from a service", () => {
  it("gives what the service sent, at either name of the computer", () => {
    expect(readBack("http://127.0.0.1:4777/api/oauth/callback?code=a%2Fb&state=xyz")).toEqual({ code: "a/b", state: "xyz" });
    expect(readBack(" http://localhost:4777/api/oauth/callback?state=xyz&code=c&iss=https%3A%2F%2Fservice.example \n")).toEqual({ code: "c", state: "xyz", iss: "https://service.example" });
  });

  it("tells a no from a yes", () => {
    expect(readBack("http://127.0.0.1:4777/api/oauth/callback?error=access_denied&state=xyz")).toBe("refused");
    expect(readBack("http://127.0.0.1:4777/api/oauth/callback?state=xyz")).toBe("refused");
  });

  it.each(["https://service.example/authorize?code=a&state=b", "https://127.0.0.1/api/oauth/callback?code=a&state=b", "http://127.0.0.1.evil.example/api/oauth/callback?code=a&state=b", "http://127.0.0.1:4777/other?code=a&state=b", "no address", ""])("takes %j for another page", (address) => {
    expect(readBack(address)).toBeNull();
  });

  it("opens secure pages only", () => {
    expect(isSecurePage("https://service.example/x")).toBe(true);
    for (const page of ["http://service.example", "javascript:alert(1)", "https://", "data:text/html,x"]) expect(isSecurePage(page)).toBe(false);
  });
});
