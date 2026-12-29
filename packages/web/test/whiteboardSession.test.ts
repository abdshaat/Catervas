import { expect, it, vi } from "vitest";
import { changeWhiteboard } from "@catervas/core";
import { DrawingSession } from "../src/whiteboardSession";
import { call } from "../src/store";

vi.mock("../src/store", () => ({ call: vi.fn(), HttpError: class extends Error {} }));
const reply = (revision: number, label: string) => ({ revision, name: "Plan", content: changeWhiteboard({ nodes: [{ id: "n", label }] }) });

it("protects the revision while a name field is open, then refreshes on close", async () => {
  const drawing = new DrawingSession("one");
  vi.mocked(call).mockResolvedValueOnce(reply(1, "Original")).mockResolvedValueOnce(reply(2, "Other editor"));
  await drawing.load();
  const done = drawing.beginLabel();
  await drawing.load(2);
  expect(drawing.revision).toBe(1);
  done();
  await vi.waitFor(() => expect(drawing.revision).toBe(2));
  expect(drawing.board?.nodes[0]?.label).toBe("Other editor");
});
it("retries an interrupted restore at the same revision", async () => {
  const drawing = new DrawingSession("two");
  vi.mocked(call)
    .mockResolvedValueOnce(reply(3, "Current"))
    .mockRejectedValueOnce(new Error("Lost connection"))
    .mockResolvedValueOnce(reply(4, "Earlier"));
  await drawing.load();
  await drawing.save(1);
  expect(drawing.error).toBe("Lost connection");
  await drawing.retry();
  expect(call).toHaveBeenLastCalledWith("PUT", drawing.path, { revision: 3, restore: 1 });
  expect(drawing.board?.nodes[0]?.label).toBe("Earlier");
  expect(drawing.error).toBe("");
});
it("forgets a stale conflict if another editor restores the common base", async () => {
  const drawing = new DrawingSession("three");
  vi.mocked(call).mockResolvedValueOnce(reply(1, "First")).mockRejectedValueOnce(new Error("Offline"));
  await drawing.load();
  drawing.edit(reply(1, "Local").content);
  await vi.waitFor(() => expect(drawing.writing).toBe(false));
  vi.mocked(call).mockResolvedValueOnce(reply(2, "Second"));
  await drawing.load(2);
  expect(drawing.conflict?.revision).toBe(2);
  vi.mocked(call).mockResolvedValueOnce(reply(3, "First")).mockResolvedValueOnce(reply(4, "Local"));
  await drawing.load(3);
  await vi.waitFor(() => expect(drawing.revision).toBe(4));
  expect(drawing.board?.nodes[0]?.label).toBe("Local");
  expect(drawing.conflict).toBeUndefined();
});
