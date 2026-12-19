import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Card kcard_81607cadb1: when the work for a client ends, the person downloads the whole workspace as one file for the
 * client, then closes the workspace with its agents and sign-ins.
 */
let client: Client;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

/** The names of the files in a zip, read from its central directory. */
function zipNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    names.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + extra + comment;
  }
  return names;
}

describe("handing a workspace over to its client", () => {
  it("gives the whole workspace as one zip file, then closes it with its agents", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Client A" });
    const ada = await client.createAgent({ name: "Ada", groupId: group.id, approvals: "auto-all" });
    const page = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Brief" });
    const read = await client.call<{ revision: number }>("GET", `/api/items/${page.id}`);
    await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "# Brief\n\nA new shop front.", blocks: null }, revision: read.revision });
    // A thread with a request, which the zip keeps in threads.md (before threads, a card in board.md).
    const session = await client.newSession(ada.id);
    await client.ask(ada.id, session.id, `workspace-tool add_request ${JSON.stringify({ words: "Send the logo files" })}`);

    const response = await fetch(`${client.daemon.url}/api/groups/${group.id}/export/download`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="Client-A-\d{4}-\d{2}-\d{2}\.zip"/);
    const names = zipNames(new Uint8Array(await response.arrayBuffer()));
    expect(names).toEqual(expect.arrayContaining(["threads.md", "manifest.json", "people.csv"]));
    expect(names).not.toContain("board.md");
    expect(names.some((name) => name.startsWith("pages/") && name.endsWith(".md"))).toBe(true);

    await client.call("POST", `/api/groups/${group.id}/close`);
    expect((await client.call<GroupView[]>("GET", "/api/groups")).some((each) => each.id === group.id)).toBe(false);
    expect((await client.call<AgentView[]>("GET", "/api/agents")).some((each) => each.id === ada.id)).toBe(false);
  });
});
