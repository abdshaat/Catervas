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

it("reads the work that another agent handed over as that agent's, not as the person's", () => {
  const sent = [
    "ada, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.",
    "",
    "Review pull request 1.",
    "",
    "Do it, and settle the request with settle_request and its result when it is finished. Catervas then gives the result to ada. If you need the person, ask them with ask_the_person.",
  ].join("\n");
  expect(catervasOpening(sent)).toMatchObject({ from: "ada", label: "Work from ada", body: "Review pull request 1.", note: expect.stringMatching(/^Do it, and settle the request/) });
});

it("reads the news of work that was handed over as Catervas's, not as the person's", () => {
  expect(catervasOpening("From Catervas: bob finished the work you handed over with hand_to_agent.\n- Check: fine")).toMatchObject({ from: null, label: "From Catervas", body: "bob finished the work you handed over with hand_to_agent.\n- Check: fine" });
});

it("preserves a notice even when it is the only paragraph", () => {
  expect(catervasOpening("From Catervas:\n(Ada marked this urgent.)")).toMatchObject({
    body: "", note: "(Ada marked this urgent.)",
  });
});
