import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentManager } from "../src/manager.js";
import { startDaemon } from "../src/index.js";
import { Relay, type RelayStyle } from "../src/relay.js";
import { splitMessage } from "../src/discord-format.js";
import { FakeDiscord } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

/*
 * A reply longer than one message of Slack or Discord is several messages, and each update of them takes a moment.
 * Every word that came in that moment asked for one more update. They went out one after the other, so a long reply
 * was still being updated many seconds after the agent had finished it.
 */

afterEach(() => void vi.useRealTimers());

const style: RelayStyle = { service: "Chat", limit: 2000, split: splitMessage, note: (text) => text, strong: (text) => text, render: (text) => text };

/** A chat service in which every call takes `ms`, and may fail. */
function chat(ms: () => number, fails: (what: "send" | "edit") => boolean | Error = () => false) {
  const shown: string[] = [];
  const problems: string[] = [];
  let calls = 0;
  const call = async (what: "send" | "edit") => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, ms()));
    const failed = fails(what);
    if (failed) throw failed === true ? new Error("the service is busy") : failed;
  };
  const relay = new Relay(
    { get: () => ({ name: "A", state: "running", pendingPermissions: [] }) } as unknown as AgentManager,
    "ag",
    {
      send: async ({ content }) => (await call("send"), String(shown.push(content) - 1)),
      edit: async (id, { content }) => (await call("edit"), void (shown[Number(id)] = content)),
      upload: async (file) => (await call("send"), shown.push(`file ${file.name}`), null),
    },
    style,
    (text) => problems.push(text),
  );
  relay.sessionId = "s";
  let seq = 0;
  const event = (each: Record<string, unknown>) => relay.onEvent({ seq: ++seq, ts: 0, sessionId: "s", event: each } as never);
  return { relay, shown, problems, calls: () => calls, say: (text: string) => event({ type: "message.delta", role: "assistant", text }), event };
}

const words = (shown: string[]) => shown.join(" ").split(/\s+/).filter(Boolean);

describe("a long reply in a chat service", () => {
  it("is complete soon after its end, with an update for each moment and not for each word", async () => {
    vi.useFakeTimers();
    const { relay, shown, calls, say, event } = chat(() => 60);
    const said: string[] = [];
    for (let i = 0; i < 1500; i += 1) {
      said.push(`word${i}`);
      say(`word${i} `);
      await vi.advanceTimersByTimeAsync(2);
    }
    event({ type: "turn.end", reason: "end_turn" });
    let done = false;
    void relay.settled().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(300);
    expect(done).toBe(true);
    expect(words(shown)).toEqual(said);
    expect(calls()).toBeLessThan(30);
  });

  it("loses no word and changes no order, whatever comes and however long the service takes", async () => {
    vi.useFakeTimers();
    for (let seed = 1; seed <= 60; seed += 1) {
      let state = seed * 7919;
      const pick = (below: number) => Math.floor(((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) * below);
      const { relay, shown, problems, say, event } = chat(() => pick(900));
      const said: string[] = [];
      for (let i = 0; i < 150; i += 1) {
        const word = `w${i}`;
        const kind = pick(40);
        if (kind === 0) {
          event({ type: "turn.end", reason: "end_turn" });
        } else if (kind === 1) {
          relay.post({ content: `posted${i}` });
        } else {
          const text = pick(6) === 0 ? `${word} ${"x".repeat(pick(1500))}` : word;
          said.push(...text.split(" ").filter(Boolean));
          say(`${text}${pick(8) === 0 ? "\n\n" : " "}`);
        }
        if (pick(3) === 0) await vi.advanceTimersByTimeAsync(pick(700));
      }
      event({ type: "turn.end", reason: "end_turn" });
      await vi.advanceTimersByTimeAsync(600_000);
      await relay.settled();
      expect(problems).toEqual([]);
      // A word longer than what is left of a message is cut in two, so the text is compared without its spaces.
      expect(words(shown.filter((each) => !each.startsWith("posted"))).join(""), `seed ${seed}`).toBe(said.join(""));
    }
  });

  it("is made good at its end when the update before that one failed", async () => {
    vi.useFakeTimers();
    const { relay, shown, problems, say, event } = chat(() => 200, (what) => what === "edit" && problems.length === 0);
    say("one");
    event({ type: "error", message: "first" });
    await vi.advanceTimersByTimeAsync(100);
    // This update waits for the one before it, and then fails.
    event({ type: "error", message: "second" });
    event({ type: "turn.end", reason: "end_turn" });
    await vi.advanceTimersByTimeAsync(5000);
    await relay.settled();
    expect(problems).toHaveLength(1);
    expect(shown).toEqual(["one\nSomething went wrong: first\nSomething went wrong: second"]);
  });

  describe("when the service refuses the last update", () => {
    /** A reply of 900 words, of which the service refuses every call from `from` on for `ms`. */
    const refused = async (ms: number, error: boolean | Error = true) => {
      vi.useFakeTimers();
      const start = Date.now();
      const from = 1790;
      const chatted = chat(() => 60, () => Date.now() - start >= from && Date.now() - start < from + ms && error);
      const said = Array.from({ length: 900 }, (_, i) => `word${i}`);
      for (const word of said) {
        chatted.say(`${word} `);
        await vi.advanceTimersByTimeAsync(2);
      }
      chatted.event({ type: "turn.end", reason: "end_turn" });
      return { ...chatted, said };
    };

    it("sends it again until it is there, and what is written next comes after it", async () => {
      const { relay, shown, problems, said } = await refused(1500);
      relay.post({ content: "next" });
      await vi.advanceTimersByTimeAsync(5000);
      expect(words(shown)).toEqual([...said, "next"]);
      expect(problems.length).toBeLessThanOrEqual(1);
    });

    it("gives up after a few tries, and says so once for this update", async () => {
      const { relay, calls, problems } = await refused(10_000_000);
      await vi.advanceTimersByTimeAsync(20_000);
      const [tries, said] = [calls(), problems.length];
      await relay.settled();
      await vi.advanceTimersByTimeAsync(1_000_000);
      expect(calls()).toBe(tries);
      expect(problems).toHaveLength(said);
      expect(said).toBeLessThanOrEqual(2);
    });

    it("does not try again when the channel is gone", async () => {
      const { calls } = await refused(10_000_000, Object.assign(new Error("gone"), { status: 404 }));
      await vi.advanceTimersByTimeAsync(500);
      const tries = calls();
      await vi.advanceTimersByTimeAsync(1_000_000);
      expect(calls()).toBe(tries);
    });

    it("writes nothing more once Catervas left the chat, also when the last update was on its way then", async () => {
      // The update that is refused goes out a moment after the end, so it is on its way after 20 ms and waits after 500.
      for (const after of [20, 500]) {
        const { relay, calls } = await refused(1000);
        await vi.advanceTimersByTimeAsync(after);
        const tries = calls();
        relay.close();
        await vi.advanceTimersByTimeAsync(100);
        await relay.settled();
        await vi.advanceTimersByTimeAsync(1_000_000);
        expect(calls()).toBe(tries);
        expect(vi.getTimerCount()).toBe(0);
        vi.useRealTimers();
      }
    });
  });

  it("sends no further message of a long text once Catervas left the chat", async () => {
    vi.useFakeTimers();
    const { relay, shown, say, event } = chat(() => 60);
    say(Array.from({ length: 900 }, (_, i) => `word${i}`).join(" "));
    event({ type: "turn.end", reason: "end_turn" });
    await vi.advanceTimersByTimeAsync(80);
    relay.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown.length).toBe(2);
  });

  it("sends a new message only once at the end, whatever the error, because the service can hold it already", async () => {
    vi.useFakeTimers();
    for (const error of [new Error("fatal_error"), Object.assign(new Error("server"), { status: 500 }), new TypeError("fetch failed")]) {
      const { calls, problems, say, event } = chat(() => 60, () => error);
      say("short");
      event({ type: "turn.end", reason: "end_turn" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls()).toBe(1);
      expect(problems).toHaveLength(1);
    }
  });

  it("does not repeat its first messages when a later one fails", async () => {
    vi.useFakeTimers();
    let sent = 0;
    const { shown, say, event } = chat(() => 60, (what) => what === "send" && ++sent === 3);
    const said = Array.from({ length: 900 }, (_, i) => `word${i}`);
    say(said.join(" "));
    await vi.advanceTimersByTimeAsync(1000);
    // The next update brings what is missing.
    event({ type: "turn.end", reason: "end_turn" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(words(shown)).toEqual(said);
  });
});

describe("a long reply in Discord", () => {
  it("has an update for each moment and not for each word, and loses nothing", async () => {
    const discord = new FakeDiscord();
    let calls = 0;
    let refused = true;
    const factory: typeof discord.factory = (token, handlers) => {
      const real = discord.factory(token, handlers);
      const slow = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A) => {
        calls += 1;
        await sleep(100);
        // Refuse the last update of the second reply once.
        if (!refused && JSON.stringify(args).includes("chunk 60")) {
          refused = true;
          throw new Error("the service is busy");
        }
        return call(...args);
      };
      return { ...real, send: slow(real.send), edit: slow(real.edit) };
    };
    const home = tempHome();
    const client = new Client(await startDaemon({ home, port: 0, discord: factory }));
    try {
      await client.call("PUT", "/api/discord", { token: "bot-secret" });
      await client.call("POST", "/api/discord/owner", { ownerId: "owner" });
      const agent = await client.createAgent({ name: "Long" });
      const session = await client.newSession(agent.id);
      const text = await client.ask(agent.id, session.id, "stream 900 4");
      const whole = () => (discord.names().includes("long") ? discord.texts("long").join(" ") : "");
      const last = text.trim().split(/\s+/).at(-1)!;
      for (let tries = 0; !whole().trimEnd().endsWith(last) && tries < 500; tries += 1) await sleep(20);
      expect(words([whole()]).slice(-words([text]).length)).toEqual(words([text]));
      expect(calls).toBeLessThan(25);

      // Discord refuses the last update of the next reply, which has a message there since its first second and a half.
      refused = false;
      await client.ask(agent.id, session.id, "stream 60 40");
      for (let tries = 0; !whole().trimEnd().endsWith("chunk 60") && tries < 200; tries += 1) await sleep(20);
      expect(refused).toBe(true);
      expect(whole().trimEnd().endsWith("chunk 60")).toBe(true);
    } finally {
      await client.destroyAll();
      await client.daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 20_000);

  it("is not tried again in a server that has another owner now", async () => {
    const discord = new FakeDiscord();
    let calls = 0;
    let last = Infinity;
    let onItsWay = () => {};
    const leaving = new Promise<void>((resolve) => (onItsWay = resolve));
    const factory: typeof discord.factory = (token, handlers) => {
      const real = discord.factory(token, handlers);
      const edit: typeof real.edit = async (...args) => {
        calls += 1;
        // Only the last update is refused.
        if (!args[2].content.includes("chunk 60") || calls > last) return real.edit(...args);
        last = calls;
        onItsWay();
        await sleep(100);
        throw new Error("the service is busy");
      };
      return { ...real, edit };
    };
    const home = tempHome();
    const client = new Client(await startDaemon({ home, port: 0, discord: factory }));
    try {
      await client.call("PUT", "/api/discord", { token: "bot-secret" });
      await client.call("POST", "/api/discord/owner", { ownerId: "owner" });
      const agent = await client.createAgent({ name: "Long" });
      const session = await client.newSession(agent.id);
      // The reply takes long enough to have a message in Discord before its end.
      await client.ask(agent.id, session.id, "stream 60 40");
      await leaving;
      discord.update({ id: "server-1", name: "Home", ownerId: "stranger" });
      const before = calls;
      await sleep(1500);
      expect(calls).toBe(before);
    } finally {
      await client.destroyAll();
      await client.daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 20_000);

  it("sends no further message of a long text once the server has another owner", async () => {
    const discord = new FakeDiscord();
    const sent: string[] = [];
    const factory: typeof discord.factory = (token, handlers) => {
      const real = discord.factory(token, handlers);
      const send: typeof real.send = async (...args) => {
        const { content } = args[1];
        if (!content.includes("chunk")) return real.send(...args);
        sent.push(content);
        discord.update({ id: "server-1", name: "Home", ownerId: "stranger" });
        await sleep(50);
        return real.send(...args);
      };
      return { ...real, send };
    };
    const home = tempHome();
    const client = new Client(await startDaemon({ home, port: 0, discord: factory }));
    try {
      await client.call("PUT", "/api/discord", { token: "bot-secret" });
      await client.call("POST", "/api/discord/owner", { ownerId: "owner" });
      const agent = await client.createAgent({ name: "Long" });
      const session = await client.newSession(agent.id);
      await client.ask(agent.id, session.id, "stream 900 0");
      await sleep(500);
      expect(sent).toHaveLength(1);
    } finally {
      await client.destroyAll();
      await client.daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 20_000);
});
