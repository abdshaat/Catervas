import { expect, it } from "vitest";
import { personLine, personName, personOpening, roleMay } from "../src/people.js";

it("resolves blank names without changing the role of the sender", () => {
  expect(personName({ name: " Ada ", email: null })).toBe("Ada");
  expect(personName({ name: " ", email: "a@example.com" })).toBe("a@example.com");
  expect(personName({ name: null, email: null }, "member")).toBe("Member");
  expect(personName({ name: null, email: null }, "owner")).toBe("Owner");
  const text = personLine("Lee", "member") + "First\n\nSecond";
  expect(personOpening(text)).toEqual({ name: "Lee", role: "member", body: "First\n\nSecond", note: "" });
  expect(personOpening("Quoted:\n" + text)).toBeNull();
  const note = "(The people of the workspace are listed here.)";
  expect(personOpening(personLine("Lee", "owner") + "Body\n\n" + note)).toEqual({ name: "Lee", role: "owner", body: "Body", note });
});

it("allows a member to answer but reserves administrative changes for the owner", () => {
  expect(roleMay("member", "answer")).toBe(true);
  for (const right of ["delete-workspace", "manage-people", "manage-connections", "terminal"] as const) {
    expect(roleMay("member", right)).toBe(false);
    expect(roleMay("owner", right)).toBe(true);
  }
});
