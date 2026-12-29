import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { startDaemon, type AgentView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/** A person opens a file that the agent wrote, from the thread that tells of it. */

let home: string;
let client: Client;
let agent: AgentView;
let session: string;
let folder: string;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const get = (file: string, more = "", id = session) =>
  fetch(`${client.daemon.url}/api/agents/${agent.id}/sessions/${id}/file?path=${encodeURIComponent(file)}${more}`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
const read = async (file: string) => (await get(file)).json();

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  agent = await client.createAgent({ name: "alice" });
  session = (await client.newSession(agent.id)).id;
  folder = agentPaths(agent.id, home).workspace;
  fs.mkdirSync(path.join(folder, "my notes"), { recursive: true });
  fs.writeFileSync(path.join(folder, "my notes", "read me.md"), "# Hello\n");
  fs.writeFileSync(path.join(folder, "page.html"), "<script>alert(1)</script>");
  fs.writeFileSync(path.join(folder, "dot.png"), PNG);
  fs.writeFileSync(path.join(folder, "data.bin"), Buffer.from([1, 0, 2, 255]));
  fs.writeFileSync(path.join(folder, "large.txt"), "x".repeat(1024 * 1024 + 1));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a file of the agent's project", () => {
  it("is read as it is now, by its path in the project or its full path", async () => {
    const expected = { name: "read me.md", bytes: 8, text: "# Hello\n", picture: null };
    expect(await read("my notes/read me.md")).toEqual(expected);
    expect(await read(path.join(folder, "my notes", "read me.md"))).toEqual(expected);
  });

  it("is given as text or as a picture, and as neither when it is something else or too large to show", async () => {
    expect(await read("page.html")).toMatchObject({ text: "<script>alert(1)</script>", picture: null });
    expect(await read("dot.png")).toMatchObject({ text: null, picture: `data:image/png;base64,${PNG.toString("base64")}` });
    expect(await read("data.bin")).toEqual({ name: "data.bin", bytes: 4, text: null, picture: null });
    expect(await read("large.txt")).toMatchObject({ bytes: 1024 * 1024 + 1, text: null, picture: null });
  });

  it("is downloaded under its name, and never as a page that a browser runs", async () => {
    const answer = await get("page.html", "&download");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-disposition")).toBe(`attachment; filename="page.html"; filename*=UTF-8''page.html`);
    expect(answer.headers.get("content-type")).toBe("application/octet-stream");
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await answer.text()).toBe("<script>alert(1)</script>");
  });

  it("is refused outside the project folder, through a link too, in words for the person", async () => {
    const own = agentPaths(agent.id, home).home;
    fs.writeFileSync(path.join(own, "sign-in.json"), "SECRET");
    fs.writeFileSync(path.join(home, "outside.txt"), "SECRET");
    fs.symlinkSync(path.join(own, "sign-in.json"), path.join(folder, "link.json"));
    fs.symlinkSync(own, path.join(folder, "linked"));
    for (const place of ["../home/sign-in.json", path.join(own, "sign-in.json"), "link.json", "linked/sign-in.json", "../../../outside.txt", "/etc/passwd", "../nothing-there.txt", ""]) {
      for (const more of ["", "&download"]) {
        const answer = await get(place, more);
        expect([place, answer.status]).toEqual([place, 403]);
        expect(await answer.json()).toEqual({ error: "This file is outside the agent's project folder, so Catervas does not open it." });
      }
    }
  });

  it("that is gone, and a folder, say so", async () => {
    const gone = await get("gone.txt");
    expect([gone.status, await gone.json()]).toEqual([404, { error: "This file is no longer in the agent's project folder." }]);
    expect((await get("my notes")).status).toBe(400);
  });

  it("that waits to be written says that it is new or outside without an error, which the browser would log", async () => {
    const asked = async (file: string) => {
      const answer = await get(file, "&asked");
      return [answer.status, await answer.json()];
    };
    expect(await asked("new.txt")).toEqual([200, { missing: "new" }]);
    expect(await asked("/tmp/new.txt")).toEqual([200, { missing: "outside" }]);
    expect(await asked("my notes/read me.md")).toEqual([200, expect.objectContaining({ text: "# Hello\n" })]);
    expect((await get("new.txt", "&asked", "ses_other")).status).toBe(404);
  });

  it("is reached only through a thread of that agent", async () => {
    expect((await get("page.html", "", "ses_other")).status).toBe(404);
    expect((await fetch(`${client.daemon.url}/api/agents/${agent.id}/sessions/${session}/file?path=page.html`)).status).toBe(401);
  });
});
