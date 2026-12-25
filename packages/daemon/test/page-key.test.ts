import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectionIn, fromAnotherUser, isForeign } from "../src/connection-owner.js";
import { LOOK_ROUTES, OpenCodes, lookProof, pageProof, proofIn } from "../src/page-key.js";
import { boot, PNG, tempHome, type Client } from "./helpers.js";

// Security audit of 25 December 2026: a browser gives a cookie of 127.0.0.1 to every port of it.
describe("the dashboard's sign-in", () => {
  const home = tempHome();
  let client: Client;
  let cookie: string;
  let key: string;
  let proof: string;
  let look: string;
  let start: string;
  const url = (route: string) => `${client.daemon.url}${route}`;
  const post = (route: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url(route), { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  beforeAll(async () => {
    // As the start command made it until 25 December 2026.
    fs.chmodSync(home, 0o755);
    client = await boot(home);
    const { code } = await client.call<{ code: string }>("POST", "/api/auth/code");
    const signedIn = await post("/api/auth", { code });
    expect(signedIn.status).toBe(200);
    cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
    key = ((await signedIn.json()) as { page: string }).page;
    ({ start } = (await (await fetch(url("/api/auth"))).json()) as { start: string });
    proof = pageProof(key, start);
    look = lookProof(key, start, "file");
    // A code works once.
    expect((await post("/api/auth", { code })).status).toBe(401);
  });
  afterAll(async () => {
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("needs the cookie and the page's own proof together", async () => {
    const status = async (headers: Record<string, string>) => (await fetch(url("/api/agents"), { headers })).status;
    expect(await status({ cookie })).toBe(401);
    expect(await status({ "x-catervas-page": proof })).toBe(401);
    expect(await status({ cookie, "x-catervas-page": key })).toBe(401);
    expect(await status({ cookie, "x-catervas-page": look })).toBe(401);
    expect(await status({ cookie, "x-catervas-page": proof })).toBe(200);
    // A page on another port of this address added a cookie of the same name, and the browser sends it first.
    expect(await status({ cookie: `catervas_session=${"0".repeat(64)}; ${cookie}`, "x-catervas-page": proof })).toBe(200);
  });

  it("tells nobody the secret or the key without a code or the secret", async () => {
    expect(key).not.toContain(client.daemon.token);
    expect(cookie).not.toContain(key);
    expect((await fetch(url("/api/auth/code"), { method: "POST" })).status).toBe(401);
    expect((await fetch(url("/api/auth/code"), { method: "POST", headers: { cookie } })).status).toBe(401);
    expect((await post("/api/auth", { code: "0".repeat(48) })).status).toBe(401);
  });

  it("opens only pictures, downloads and previews by a proof in the address", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Look" });
    const file = await fetch(url(`/api/groups/${group.id}/files`), { method: "POST", headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "image/png" }, body: PNG });
    const { id } = (await file.json()) as { id: string };
    const picture = (query: string) => fetch(url(`/api/groups/${group.id}/files/${id}${query}`), { headers: { cookie } });
    expect((await picture("")).status).toBe(401);
    expect((await picture(`?look=${proof}`)).status).toBe(401);
    expect((await picture(`?look=${look}`)).status).toBe(200);
    expect((await fetch(url(`/api/groups/${group.id}/files/${id}?look=${look}`))).status).toBe(401);
    expect((await fetch(url(`/api/agents?look=${look}`), { headers: { cookie } })).status).toBe(401);
    expect((await fetch(url(`/api/groups/${group.id}?look=${look}`), { method: "DELETE", headers: { cookie } })).status).toBe(401);
    // What the code of a design preview can see opens previews only.
    for (const kind of ["frame", "export"] as const) expect((await picture(`?look=${lookProof(key, start, kind)}`)).status).toBe(401);
    for (const wrong of [look, lookProof(key, start, "frame")]) expect((await fetch(url(`/api/groups/${group.id}/export/download?look=${wrong}`), { headers: { cookie } })).status).toBe(401);
    for (const route of LOOK_ROUTES.keys()) expect(route.startsWith("/api/groups/:id/")).toBe(true);
  });

  it("opens the live connection only with the proof", async () => {
    const live = (protocols: string[]) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(`${client.daemon.url.replace("http", "ws")}/api/stream`, protocols, { headers: { cookie } });
        socket.on("open", () => (resolve(`open ${socket.protocol}`), socket.close()));
        socket.on("error", () => resolve("refused"));
      });
    expect(await live([])).toBe("refused");
    expect(await live(["catervas", "page.0000"])).toBe("refused");
    expect(await live(["catervas", `page.${proof}`])).toBe("open catervas");
  });

  it("finds the same route behind an address that is written in another way", async () => {
    const raw = (route: string) =>
      new Promise<number>((resolve, reject) => {
        const { port } = new URL(client.daemon.url);
        http.get({ host: "127.0.0.1", port, path: route }, (answer) => (answer.resume(), resolve(answer.statusCode!))).on("error", reject);
      });
    for (const route of ["/%61pi/agents", "/api/%61gents", "/%61pi/stream", "/api/nothing-here"]) expect(await raw(route)).toBe(401);
  });

  it("refuses a page of another site before it reads what an agent's secret guards", async () => {
    for (const route of ["/mcp/workspace/ag_1", "/agent/ag_1/model/anthropic/key_1/v1/messages"]) {
      const refused = await fetch(url(route), { method: "POST", headers: { origin: "https://example.com" }, body: "{}" });
      expect(refused.status).toBe(403);
    }
  });

  it.skipIf(process.platform === "win32")("closes the data folder to the other users of the computer", () => {
    expect(fs.statSync(home).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(home, "auth.json")).mode & 0o777).toBe(0o600);
  });
});

describe("the proof of a page", () => {
  it("is of one start of Catervas only", () => {
    expect(pageProof("key", "one")).not.toBe(pageProof("key", "two"));
    expect(pageProof("key", "one")).not.toBe(lookProof("key", "one", "file"));
  });
  it("is read from the header or from the protocols of a WebSocket, and never from the address", () => {
    expect(proofIn({ "x-catervas-page": "abc" })).toBe("abc");
    expect(proofIn({ "sec-websocket-protocol": "catervas, page.def" })).toBe("def");
    expect(proofIn({ "sec-websocket-protocol": "catervas" })).toBeUndefined();
  });
});

describe("the codes of the dashboard's link", () => {
  it("end after ten minutes, and the oldest ends when there are many", () => {
    let now = 0;
    const codes = new OpenCodes(() => now);
    const late = codes.make();
    now = 10 * 60_000;
    expect(codes.take(late)).toBe(false);
    const first = codes.make();
    const rest = Array.from({ length: 20 }, () => codes.make());
    expect(codes.take(first)).toBe(false);
    expect(codes.take(rest[0]!)).toBe(true);
    expect(codes.take(rest[0]!)).toBe(false);
  });
});

describe("the user at the other end of a connection", () => {
  const table = [
    "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
    "   0: 0100007F:12A9 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 1",
    "   1: 0100007F:C350 0100007F:12A9 01 00000000:00000000 00:00000000 00000000  1001        0 2",
    "   2: 0100007F:C351 0100007F:12A9 06 00000000:00000000 00:00000000 00000000     0        0 0",
  ].join("\n");
  const here = { address: "127.0.0.1", port: 0x12a9 };
  it("is read from Linux's table of connections", () => {
    expect(connectionIn(table, { address: "127.0.0.1", port: 0xc350 }, here)).toEqual({ uid: 1001, state: "01" });
    expect(connectionIn(table, { address: "::ffff:127.0.0.1", port: 0xc350 }, here)).toEqual({ uid: 1001, state: "01" });
    expect(connectionIn(table, { address: "127.0.0.1", port: 0xc399 }, here)).toBeNull();
  });
  it("is found from every address of this computer, not only from 127.0.0.1", () => {
    const others = [
      table,
      "   3: 0200007F:C352 0100007F:12A9 01 00000000:00000000 00:00000000 00000000  1001        0 4",
      "   4: 0500A8C0:C353 0100007F:12A9 01 00000000:00000000 00:00000000 00000000  1002        0 5",
      "   5: 0000000000000000FFFF00000300007F:C354 0000000000000000FFFF00000100007F:12A9 01 00000000:00000000 00:00000000 00000000  1003        0 6",
    ].join("\n");
    expect(connectionIn(others, { address: "127.0.0.2", port: 0xc352 }, here)?.uid).toBe(1001);
    expect(connectionIn(others, { address: "192.168.0.5", port: 0xc353 }, here)?.uid).toBe(1002);
    expect(connectionIn(others, { address: "127.0.0.3", port: 0xc354 }, here)?.uid).toBe(1003);
    // The same port of another address is another connection.
    expect(connectionIn(others, { address: "127.0.0.1", port: 0xc352 }, here)).toBeNull();
  });
  it("is another user, unless it is this one or the system", () => {
    expect(isForeign({ uid: 1001, state: "01" }, 1000)).toBe(true);
    expect(isForeign({ uid: 1000, state: "01" }, 1000)).toBe(false);
    expect(isForeign({ uid: 0, state: "01" }, 1000)).toBe(false);
    expect(isForeign(connectionIn(table, { address: "127.0.0.1", port: 0xc351 }, here), 1000)).toBe(true);
  });
  it.skipIf(process.platform !== "linux")("counts as another user when Linux does not name them", () => {
    const socket = () => ({ remoteAddress: "127.0.0.9", remotePort: 0xc399, localAddress: "127.0.0.1", localPort: 0x12a9 }) as never;
    expect(fromAnotherUser(socket(), () => table, false)).toBe(true);
    // Under Windows, a browser can reach Linux without a program of Linux in between.
    expect(fromAnotherUser(socket(), () => table, true)).toBe(false);
    // A Linux that gives no table says nothing of anybody.
    const none = () => {
      throw new Error("no such file");
    };
    expect(fromAnotherUser(socket(), none, false)).toBe(false);
  });
  it.skipIf(process.platform !== "linux")("is asked once for each connection", () => {
    let reads = 0;
    const socket = { remoteAddress: "127.0.0.1", remotePort: 0xc350, localAddress: "127.0.0.1", localPort: 0x12a9 } as never;
    const read = () => (reads++, table.replace(" 1001 ", ` ${process.getuid!() + 1} `));
    expect(fromAnotherUser(socket, read)).toBe(true);
    expect(fromAnotherUser(socket, read)).toBe(true);
    expect(reads).toBe(1);
  });
});
