import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote } from "@catervas/core";
import { startDaemon, type Daemon, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/** Who wrote what: the person's own words stay as typed, and a page says whether the person or an agent changed it. */

let home: string;
let daemon: Daemon;
let owner: Client;
let group: GroupView;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({ home, port: 0, keyStore: null });
  owner = new Client(daemon);
  group = await owner.call<GroupView>("POST", "/api/groups", { name: "Just me" });
}, 30_000);

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a message of the person", () => {
  it("reaches the agent as it was typed, and names the thread", async () => {
    const agent = await owner.createAgent({ groupId: group.id });
    await owner.waitForAgent(agent.id, (view) => view.state === "running");
    const session = await owner.newSession(agent.id);
    await owner.ask(agent.id, session.id, "hello");
    const texts = (await owner.events(agent.id)).flatMap((each) => (each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "user" ? [each.event.text] : []));
    // Since threads every first message in a workspace carries Catervas's note about the thread.
    expect(texts.map((text) => withoutWorkspaceNote(text).body)).toEqual(["hello"]);
    expect((await owner.call<{ id: string; title: string }[]>("GET", `/api/agents/${agent.id}/sessions`)).find((each) => each.id === session.id)?.title).toBe("hello");
  });
});

describe("a page that is saved", () => {
  it("names the owner for the person's save, joins their saves of one sitting, and names an agent for its change", async () => {
    const page = await owner.call<{ id: string; revision: number }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Launch plan" });
    const save = (revision: number, markdown: string) =>
      owner.call<{ revision: number; updatedBy: string | null; updatedByPerson: { id: string; name: string } | null }>("PUT", `/api/items/${page.id}/content`, {
        content: { markdown, blocks: null },
        revision,
      });
    const first = await save(page.revision, "The first line.");
    expect(first).toMatchObject({ updatedBy: null, updatedByPerson: { id: "owner", name: "Owner" } });
    await save(first.revision, "The second line.");
    // The agent's change names the agent, and the page no longer names a person as its last saver.
    daemon.manager.items.writePage(group.id, page.id, "The agent's line.", "Builder");
    const read = await owner.call<{ updatedBy: string | null; updatedByPerson: unknown }>("GET", `/api/items/${page.id}`);
    expect(read).toMatchObject({ updatedBy: "Builder", updatedByPerson: null });
    const versions = await owner.call<{ madeBy: string | null; madeByPerson?: { id: string } }[]>("GET", `/api/items/${page.id}/versions`);
    expect(versions[0]!.madeBy).toBe("Builder");
    expect(versions[1]!.madeByPerson?.id).toBe("owner");
  });
});
