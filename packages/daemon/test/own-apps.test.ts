import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OwnAppView } from "../src/own-apps.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The Catervas people install themselves carries no app of its own with GitHub (owner, 27 November 2026). The person
 * registers an app of their own by the steps the dashboard shows, pastes its ID, and Catervas signs in with it from then
 * on, without a restart. The apps for Microsoft, Google and Slack left with Catervas's connectors on 25 December 2026.
 */

let client: Client;
const apps = () => client.call<OwnAppView[]>("GET", "/api/own-apps");

beforeAll(async () => {
  client = await boot(tempHome(), undefined, { signInRelay: null });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("a copy of Catervas with no app of its own", () => {
  it("has no app with GitHub until the person registers one", async () => {
    expect(await apps()).toEqual([{ provider: "github", ready: false, clientId: null, fixed: false, relay: false }]);
  });

  it("still offers the sign-in, and says an app of the person's own is needed first", async () => {
    expect((await client.call<{ available: boolean }>("GET", "/api/github")).available).toBe(true);
    await expect(client.call("POST", "/api/github/sign-in")).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("needs an app of your own with GitHub"),
    });
  });

  it("says that Catervas's own app can be used where the sign-in relay offers it", async () => {
    let asked = 0;
    const relay = http.createServer((_request, response) => {
      asked++;
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ github: { clientId: "relay-app" } }));
    });
    await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
    const relayed = await boot(tempHome(), undefined, { signInRelay: `http://127.0.0.1:${(relay.address() as AddressInfo).port}` });
    try {
      // A start, and a look at what the dashboard and the setup check show, ask catervas.com nothing.
      await relayed.call("GET", "/api/github");
      expect(await relayed.call("GET", "/api/doctor")).toContainEqual({ level: "ok", text: "GitHub sign-in goes through catervas.com when you press Connect GitHub." });
      expect(asked).toBe(0);
      expect(await relayed.call<OwnAppView[]>("GET", "/api/own-apps")).toMatchObject([{ provider: "github", ready: false, relay: true }]);
      expect(asked).toBe(1);
    } finally {
      await relayed.daemon.close();
      relay.closeAllConnections();
      await new Promise((resolve) => relay.close(resolve));
    }
  });
});

describe("registering an app of the person's own", () => {
  it("refuses an ID that does not look like GitHub's, with what it should look like", async () => {
    await expect(client.call("PUT", "/api/own-apps/github", { clientId: "" })).rejects.toMatchObject({ status: 400 });
    await expect(client.call("PUT", "/api/own-apps/github", { clientId: "1234.5678" })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("about 20 letters and digits"),
    });
    expect((await apps())[0]!.ready).toBe(false);
  });

  it("knows no other service, also not one whose connectors left", async () => {
    for (const provider of ["yahoo", "microsoft", "google", "slack"]) {
      await expect(client.call("PUT", `/api/own-apps/${provider}`, { clientId: "Ov23liAbCdEf12345678" })).rejects.toMatchObject({ status: 404 });
    }
  });

  it("lets GitHub sign-in begin once its app is saved, and forgets the app when asked", async () => {
    const saved = await client.call<OwnAppView>("PUT", "/api/own-apps/github", { clientId: " Ov23liAbCdEf12345678 " });
    expect(saved).toMatchObject({ provider: "github", ready: true, clientId: "Ov23liAbCdEf12345678" });
    await client.call("DELETE", "/api/own-apps/github");
    expect((await apps())[0]).toMatchObject({ ready: false, clientId: null });
  });
});

describe("an app given as a setting when Catervas starts", () => {
  it("wins over a saved one and cannot be changed from the dashboard", async () => {
    const fixed = await boot(tempHome(), undefined, { signInRelay: null, github: { clientId: "given-as-a-setting" } });
    try {
      expect(await fixed.call<OwnAppView[]>("GET", "/api/own-apps")).toMatchObject([{ provider: "github", ready: true, fixed: true, clientId: "given-as-a-setting" }]);
      await expect(fixed.call("PUT", "/api/own-apps/github", { clientId: "Ov23liAbCdEf12345678" })).rejects.toMatchObject({ status: 409 });
      await expect(fixed.call("DELETE", "/api/own-apps/github")).rejects.toMatchObject({ status: 409 });
    } finally {
      await fixed.daemon.close();
    }
  });
});
