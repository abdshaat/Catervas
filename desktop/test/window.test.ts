import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { readHello } from "../src/connection.js";
import { isSignIn, localPorts, outsideLink, Ports } from "../src/links.js";
import { Obstacle } from "../src/runtime.js";
import { permits, signedHeaders } from "../src/session.js";
import { shown, type Bar } from "../src/setup/words.js";
import { openDoor, type Door } from "../src/socks.js";

const close: (() => void)[] = [];
afterEach(() => {
  for (const each of close.splice(0)) each();
});

/** One request through the door, as Chromium makes it. Gives the door's answer and what came back. */
function through(door: Door, host: string, port: number): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(door.port, "127.0.0.1", () => socket.write(Buffer.from([5, 1, 0])));
    let bytes = Buffer.alloc(0);
    let asked = false;
    socket.on("data", (data) => {
      bytes = Buffer.concat([bytes, data]);
      if (!asked && bytes.length >= 2) {
        asked = true;
        bytes = bytes.subarray(2);
        const name = Buffer.from(host);
        const address = net.isIPv4(host) ? Buffer.from([1, ...host.split(".").map(Number)]) : Buffer.from([3, name.length, ...name]);
        socket.write(Buffer.concat([Buffer.from([5, 1, 0]), address, Buffer.from([port >> 8, port & 255]), Buffer.from("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")]));
      }
    });
    socket.on("error", reject);
    socket.on("close", () => resolve({ code: bytes[1] ?? -1, text: bytes.subarray(10).toString() }));
  });
}

async function website(text: string): Promise<number> {
  const server = http.createServer((_request, response) => response.end(text));
  close.push(() => server.close());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as net.AddressInfo).port;
}

describe("the way out of the window", () => {
  it("leads to the dashboard and to nothing else", async () => {
    const dashboard = await website("the dashboard");
    const other = await website("another program");
    const door = await openDoor(async (port) => net.connect(port, "127.0.0.1"), () => dashboard);
    close.push(door.close);
    for (const host of ["127.0.0.1", "localhost"]) {
      const answer = await through(door, host, dashboard);
      expect(answer.code).toBe(0);
      expect(answer.text).toContain("the dashboard");
    }
    expect((await through(door, "127.0.0.1", other)).code).toBe(2);
    expect((await through(door, "example.com", 443)).code).toBe(2);
    expect((await through(door, "example.com", dashboard)).code).toBe(2);
  });

  it("says so when Catervas does not answer", async () => {
    const door = await openDoor(() => Promise.reject(new Error("closed")), () => 4777);
    close.push(door.close);
    expect((await through(door, "127.0.0.1", 4777)).code).toBe(5);
  });
});

describe("links that leave the window", () => {
  it("open only as ordinary web addresses", () => {
    for (const fine of ["https://github.com/a/b", "http://localhost:21080/", "mailto:ada@example.com"]) expect(outsideLink(fine)?.href).toBe(fine);
    for (const bad of ["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "ms-msdt:/id", "\\\\server\\share", "https://claude.ai@evil.example/", "smb://x", "nonsense"]) expect(outsideLink(bad)).toBeNull();
  });

  it("name the ports that the browser comes back to", () => {
    expect(localPorts(new URL("http://localhost:21080/shop"))).toEqual([21080]);
    expect(localPorts(new URL(`https://claude.com/cai/oauth/authorize?redirect_uri=${encodeURIComponent("http://localhost:36635/callback")}`))).toEqual([36635]);
    // Gmail and Outlook come back through catervas.com to a port that is made for that one sign-in.
    expect(localPorts(new URL(`https://auth.catervas.com/start?return=${encodeURIComponent("http://127.0.0.1:40123/api/oauth/callback")}`))).toEqual([40123]);
    expect(localPorts(new URL("https://example.com/?redirect_uri=https://example.com/back"))).toEqual([]);
    expect(localPorts(new URL("http://localhost:80/"))).toEqual([]);
  });

  it("bring the app back to the front only after a sign-in", () => {
    for (const page of ["https://claude.com/cai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1", "https://github.com/login/device", "https://github.com/apps/catervas/installations/new", "https://accounts.catervas.com/link?return=http%3A%2F%2F127.0.0.1%3A4777%2F"]) expect(isSignIn(new URL(page))).toBe(true);
    for (const page of ["https://github.com/catervas/website/pull/1", "https://example.com/apps/x/installations/new", "http://localhost:21080/"]) expect(isSignIn(new URL(page))).toBe(false);
  });

  it("reach a port inside Linux also where Windows does not", async () => {
    const inside = await website("inside Linux");
    const ports = new Ports(async () => net.connect(inside, "127.0.0.1"));
    close.push(() => ports.close());
    expect(await ports.open(inside, 0)).toBe("already");
    const free = await website("");
    close.pop()!();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await ports.open(free, 0)).toBe("carried");
    expect(await (await fetch(`http://127.0.0.1:${free}/`)).text()).toBe("inside Linux");
  });
});

describe("what Catervas says first", () => {
  const ready = { type: "ready", port: 4777, token: "a".repeat(64), version: "0.1.11", kind: "ready", newer: null, started: true };
  it("is checked before anything rests on it", () => {
    expect(readHello(ready)).toEqual({ port: 4777, token: "a".repeat(64), version: "0.1.11", kind: "ready", newer: null, started: true, returned: false, took: "{}" });
    for (const bad of [null, "ready", {}, { ...ready, port: 0 }, { ...ready, port: "4777" }, { ...ready, token: "short" }, { ...ready, token: "Z".repeat(64) }]) expect(readHello(bad)).toBeNull();
    const problem = readHello({ type: "problem", text: "Catervas did not start.\n EADDRINUSE" });
    expect(problem).toBeInstanceOf(Obstacle);
    expect((problem as Obstacle).message).toBe("Catervas did not start. EADDRINUSE");
  });
});

it("adds the secret only to requests of the window to Catervas's own address", () => {
  const own = { origin: "http://127.0.0.1:4777", token: "b".repeat(64) };
  const signed = { Accept: "*/*", Authorization: `Bearer ${own.token}` };
  for (const url of ["http://127.0.0.1:4777/api/agents", "ws://127.0.0.1:4777/api/stream"]) expect(signedHeaders(url, { Accept: "*/*" }, own)).toEqual(signed);
  for (const url of ["http://127.0.0.1:21080/", "http://localhost:4777/", "http://127.0.0.1:4777.example.com/", "https://127.0.0.1:4777/", "not an address"])
    expect(signedHeaders(url, { Accept: "*/*" }, own)).toEqual({ Accept: "*/*" });
  expect(signedHeaders("http://127.0.0.1:4777/", {}, null)).toEqual({});
});

it("lets only the dashboard use the microphone and copy text, and refuses the rest", () => {
  const home = "http://127.0.0.1:4777";
  expect(permits("media", home, home, ["audio"])).toBe(true);
  expect(permits("media", home, home, ["audio", "video"])).toBe(false);
  expect(permits("media", home, home)).toBe(false);
  expect(permits("clipboard-sanitized-write", home, home)).toBe(true);
  for (const each of ["clipboard-read", "geolocation", "openExternal", "notifications", "usb"]) expect(permits(each, home, home)).toBe(false);
  expect(permits("clipboard-sanitized-write", "http://127.0.0.1:21080", home)).toBe(false);
  expect(permits("clipboard-sanitized-write", home, null)).toBe(false);
});

it("says each moment of the start in few words, with a button only when something stands in the way", () => {
  expect(shown({ at: "copy", host: "Ubuntu", part: 0.4 })).toMatchObject({ title: "Getting Catervas ready", text: "Copying Catervas to Ubuntu…", buttons: [], stuck: false });
  expect(shown({ at: "backup" })).toMatchObject({ title: "Updating Catervas", text: "Catervas prepares your data for the new version. This can take a minute.", bar: null });
  expect(shown({ at: "update" })).toMatchObject({ title: "Updating Catervas", bar: null });
  const problem = shown({ at: "problem", title: "T", text: "Why", help: "install-wsl" });
  expect(problem.buttons.map((button) => button.id)).toEqual(["install-wsl", "quit"]);
  expect(problem).toMatchObject({ bar: "none", stuck: false });
  expect(shown({ at: "problem", title: "T", text: "Why", help: "again" }).stuck).toBe(true);
  expect(shown({ at: "problem", title: "T", text: "Why", help: "restart" }).buttons.map((button) => button.label)).toEqual(["Restart now", "Later"]);
});

it("draws the first start as one line that never goes back", () => {
  const moments = [
    shown({ at: "linux", host: "Ubuntu" }),
    ...[0, 0.25, 0.5, 1].map((part) => shown({ at: "copy", host: "Ubuntu", part })),
    shown({ at: "start", first: true }),
  ].map((each) => each.bar as Bar);
  moments.forEach((bar, index) => {
    expect(bar.at).toBeLessThan(1);
    expect(bar.to).toBeGreaterThanOrEqual(bar.at);
    if (index > 0) expect(bar.at).toBeGreaterThanOrEqual(moments[index - 1]!.at);
  });
});

it("shows no words at a usual start, and all of them at the first one", () => {
  expect(shown({ at: "linux", host: "Ubuntu" }, true)).toMatchObject({ quiet: true, title: "Opening Catervas" });
  expect(shown({ at: "start", first: false }, true).quiet).toBe(true);
  expect(shown({ at: "linux", host: "Ubuntu" }).quiet).toBe(false);
  // A new version of the app copies Catervas again, which takes some seconds.
  expect(shown({ at: "copy", host: "Ubuntu", part: 0 }, true).quiet).toBe(false);
  expect(shown({ at: "start", first: true }, true).quiet).toBe(false);
});
