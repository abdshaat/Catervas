import { expect, it } from "vitest";
import { catervasOpening, catervasOpenings } from "../src/goal.js";

it("separates only trailing notices and preserves a quoted note in the message", () => {
  const body = "One\n\n(Ada marked this urgent.)\n\nTwo";
  const note = "(Bo marked this urgent.)\n\n(The people of the workspace: Ada and Bo)";
  expect(catervasOpening(catervasOpenings.notice() + "\n\n" + body + "\n\n" + note)).toEqual({
    from: null, label: "From Catervas", body, note,
  });
  expect(catervasOpening(catervasOpenings.several(2) + "\n" + body + "\n\n" + note)).toMatchObject({
    body: body + "\n\n" + note, note: "",
  });
  expect(catervasOpening(body)).toBeNull();
});

it("preserves a notice even when it is the only paragraph", () => {
  expect(catervasOpening("From Catervas:\n(Ada marked this urgent.)")).toMatchObject({
    body: "", note: "(Ada marked this urgent.)",
  });
});
