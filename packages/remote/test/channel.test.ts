import { describe, expect, it } from "vitest";
import { Initiator, PROLOGUE, Responder, SecureChannel, makeKeyPair, type Transport } from "../src/index.js";

function transports(): { phone: Transport; computer: Transport } {
  const setup = { pattern: "IK" as const, prologue: PROLOGUE };
  const computer = makeKeyPair();
  const first = new Initiator(setup, makeKeyPair(), computer.publicKey);
  const second = new Responder(setup, computer);
  second.read(first.write(new Uint8Array(0)));
  const { message, transport } = second.write(new Uint8Array(0));
  return { phone: first.read(message).transport, computer: transport };
}

/** The frames the phone sends, and the computer's end to read them with. */
function pair(limit = 1024 * 1024) {
  const { phone, computer } = transports();
  const frames: Uint8Array[] = [];
  return { frames, from: new SecureChannel(phone, (frame) => frames.push(frame), limit), to: new SecureChannel(computer, () => {}, limit) };
}

describe("text over the encrypted channel", () => {
  it("carries short, empty and long texts, whatever their letters", () => {
    const { frames, from, to } = pair();
    const long = "Straße, 東京 and 🚀. ".repeat(20_000);
    for (const text of ["hello", "", long]) {
      frames.length = 0;
      from.send(text);
      const read = frames.map((frame) => to.receive(frame));
      expect(read.pop()).toBe(text);
      expect(read.every((each) => each === null)).toBe(true);
      expect(frames.every((frame) => frame.length <= 65_535)).toBe(true);
    }
    expect(frames.length).toBeGreaterThan(5);
  });

  it("shows nothing of a text to whoever carries it", () => {
    const { frames, from } = pair();
    from.send("the secret plan");
    expect(Buffer.from(frames[0]!).includes("secret")).toBe(false);
  });

  it("refuses a frame that was changed, sent twice, left out or put in another order", () => {
    const sent = () => {
      const { frames, from, to } = pair();
      for (const text of ["one", "two", "three"]) from.send(text);
      return { frames, to };
    };
    const changed = sent();
    changed.frames[0]![3]! ^= 1;
    expect(() => changed.to.receive(changed.frames[0]!)).toThrow();
    const twice = sent();
    expect(twice.to.receive(twice.frames[0]!)).toBe("one");
    expect(() => twice.to.receive(twice.frames[0]!)).toThrow();
    const gap = sent();
    gap.to.receive(gap.frames[0]!);
    expect(() => gap.to.receive(gap.frames[2]!)).toThrow();
    const swapped = sent();
    expect(() => swapped.to.receive(swapped.frames[1]!)).toThrow();
  });

  it("stops a text that is longer than allowed before it holds all of it", () => {
    const { frames, from, to } = pair(100_000);
    from.send("x".repeat(400_000));
    expect(to.receive(frames[0]!)).toBeNull();
    expect(() => to.receive(frames[1]!)).toThrow(/too long/);
  });

  it("refuses pieces with next to nothing in them, which would fill the memory below the limit", () => {
    const { phone, computer } = transports();
    const to = new SecureChannel(computer, () => {}, 1024 * 1024);
    const empty = phone.send.encrypt(new Uint8Array(0), new Uint8Array([1]));
    expect(() => to.receive(empty)).toThrow(/not understood/);
  });

  it("does not read a frame sent the other way", () => {
    const { frames, from } = pair();
    from.send("hello");
    expect(() => from.receive(frames[0]!)).toThrow();
  });
});
