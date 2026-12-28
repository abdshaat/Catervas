import { RemoteError } from "@catervas/remote";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base64, LOST, PIECE, Sending, type BoxFile } from "../src/dashboard/sending";

/** A main computer that keeps the pieces it gets, and the files of the message boxes as the page shows them. */
function boxes() {
  const kept = new Map<string, Buffer>();
  const calls: { agent: string; at: number }[] = [];
  const shown: Record<string, BoxFile[]> = {};
  const told: string[] = [];
  let fault: (() => unknown) | null = null;
  const link = {
    call: async (_method: string, path: string, body: { name: string; size: number; at: number; data: string }) => {
      const [, , , agent, , id] = path.split("/") as string[];
      calls.push({ agent: agent!, at: body.at });
      const before = fault?.();
      if (before instanceof Error) throw before;
      const have = kept.get(id!) ?? Buffer.alloc(0);
      if (body.at === have.length) kept.set(id!, Buffer.concat([have, Buffer.from(body.data, "base64")]));
      const now = kept.get(id!)!.length;
      if (fault && before === "lost answer") throw new RemoteError(504, "No reply.");
      return now === body.size ? { id } : { have: now };
    },
  };
  const files = new Sending({
    connected: async () => link as never,
    changed: (place, box) => void (shown[place] = box),
    tell: (problem) => void told.push(problem),
    prepare: async (file) => ({ file, small: "data:image/jpeg;base64,AA==" }),
  });
  return { files, kept, calls, told, box: (place = "box") => shown[place] ?? [], fail: (next: typeof fault) => void (fault = next) };
}
const file = (name: string, length: number, letter = "a") => new File([letter.repeat(length)], name);
const until = (check: () => void) => vi.waitFor(check, { timeout: 60_000, interval: 50 });

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => void vi.useRealTimers());

describe("the files of a message box", () => {
  it("writes bytes as the computer reads them", () => {
    for (const length of [0, 1, 2, 3, 257]) {
      const bytes = Uint8Array.from({ length }, (_, at) => (at * 251) % 256);
      expect(base64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });

  it("go in pieces, whole, and are ready after the last one", async () => {
    const { files, kept, calls, box } = boxes();
    files.add("box", "ag_1", [file("long.txt", PIECE * 2 + 7)]);
    await until(() => expect(box()[0]).toMatchObject({ name: "long.txt", state: "ready", done: 1 }));
    expect(calls.map((call) => call.at)).toEqual([0, PIECE, PIECE * 2]);
    const { ids } = files.take("box");
    expect(kept.get(ids[0]!)!.toString()).toBe("a".repeat(PIECE * 2 + 7));
    expect(box()).toEqual([]);
  });

  it("go on from what the computer has after a lost answer", async () => {
    const { files, kept, box, fail } = boxes();
    let times = 0;
    fail(() => (++times === 1 ? "lost answer" : null));
    files.add("box", "ag_1", [file("a.txt", PIECE + 5)]);
    await until(() => expect(box()[0]!.state).toBe("ready"));
    expect([...kept.values()][0]!.length).toBe(PIECE + 5);
  });

  it("say what the computer refuses, and can be sent again after a lost connection only", async () => {
    const { files, box, fail } = boxes();
    fail(() => new RemoteError(400, "This is not a PDF file."));
    files.add("box", "ag_1", [file("plan.pdf", 5)]);
    await until(() => expect(box()[0]).toMatchObject({ state: "failed", problem: "This is not a PDF file." }));
    files.remove("box", box()[0]!.key);
    fail(() => new RemoteError(504, "No reply."));
    files.add("box", "ag_1", [file("b.txt", 5)]);
    await until(() => expect(box()[0]).toMatchObject({ state: "failed", problem: LOST }));
    fail(null);
    files.again("box", box()[0]!.key);
    await until(() => expect(box()[0]!.state).toBe("ready"));
  });

  it("take only kinds and sizes that Catervas accepts, once each, with a name of their own", async () => {
    const { files, box, told } = boxes();
    files.add("box", "ag_1", [file("run.exe", 3)]);
    files.add("box", "ag_1", [file("large.txt", 20 * 1024 * 1024 + 1)]);
    expect(told).toHaveLength(2);
    expect(box()).toEqual([]);
    const [one, two] = [file("image.jpg", 3), file("image.jpg", 4)];
    files.add("box", "ag_1", [one, two]);
    files.add("box", "ag_1", [one]);
    await until(() => expect(box().map((each) => [each.name, each.state])).toEqual([["image.jpg", "ready"], ["image 2.jpg", "ready"]]));
  });

  it("go again for another agent, because the computer keeps each file for one", async () => {
    const { files, calls, box } = boxes();
    files.add("box", "ag_1", [file("a.txt", 5)]);
    await until(() => expect(box()[0]!.state).toBe("ready"));
    files.give("box", "ag_2");
    expect(box()[0]!.state).not.toBe("ready");
    await until(() => expect(box()[0]!.state).toBe("ready"));
    expect(calls.map((call) => call.agent)).toEqual(["ag_1", "ag_2"]);
  });

  it("come back when the message was refused, and go to the computer again when it let go of them", async () => {
    const { files, calls, box } = boxes();
    files.add("box", "ag_1", [file("a.txt", 5)]);
    await until(() => expect(box()[0]!.state).toBe("ready"));
    const first = files.take("box");
    first.back();
    expect(box()[0]!.state).toBe("ready");
    expect(files.take("box").ids).toEqual(first.ids);
    first.back(true);
    await until(() => expect(box()[0]!.state).toBe("ready"));
    expect(files.take("box").ids).not.toEqual(first.ids);
    expect(calls).toHaveLength(2);
  });
});
