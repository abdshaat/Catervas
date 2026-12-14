import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DEFAULT_WORKFLOWS, itemLine } from "@catervas/core";
import { ContextCenter } from "../../daemon/src/context/context-center.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Workspace } from "../src/workspace.js";

/*
 * The Context center in the cloud (card kcard_9aa680d95e): the same routes as the installed version, answered from the
 * workspace's own storage, with the same answers and refusals (daemon test/context-center.test.ts), and closed to
 * anyone who is not in the workspace.
 */

const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

let made = 0;
/** A workspace of Ada's with Bo in it as a Member. */
async function workspace(): Promise<string> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Context ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  return groupId;
}

const listUrl = (groupId: string) => `/api/workspaces/${groupId}/context`;
const fileUrl = (groupId: string, fileId: string) => `/api/workspaces/${groupId}/context/files/${fileId}`;
async function idOf(groupId: string, kind: string, name = kind): Promise<string> {
  const list = await call("ada", "GET", listUrl(groupId));
  return (list.body.files as { id: string; kind: string; name: string }[]).find((file) => file.kind === kind && file.name === name)!.id;
}

/** The Context center over the workspace object's own storage, as the routes use it, for what no route does yet. */
async function inObject<T>(groupId: string, work: (context: ContextCenter) => T): Promise<T> {
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
  return runInDurableObject(stub, (instance) => work(new ContextCenter((instance as unknown as { workspace: Workspace }).workspace.store.context)));
}

const FILE_KEYS = ["describesCommit", "id", "items", "kind", "name", "old", "repository", "structure", "text", "updatedAt", "updatedBy", "version", "workspace"];
const SUMMARY_KEYS = ["characters", "describesCommit", "id", "kind", "limit", "name", "old", "repository", "updatedAt", "updatedBy", "version"];

describe("the Context center in the cloud", () => {
  it("starts each workspace with an empty project description and memory, and the three default workflows", async () => {
    const groupId = await workspace();
    const list = await call("ada", "GET", listUrl(groupId));
    expect(list.status).toBe(200);
    expect(Object.keys(list.body).sort()).toEqual(["files", "limits", "repeatedFaults", "sizes", "waitingProposals"]);
    expect(list.body.files.map((file: any) => [file.kind, file.name, file.version]).sort()).toEqual(
      [
        ["memory", "memory", 1],
        ["project", "project", 1],
        ["workflow", "fix-bug", 1],
        ["workflow", "new-app", 1],
        ["workflow", "new-feature", 1],
      ].sort(),
    );
    for (const file of list.body.files) expect(Object.keys(file).sort()).toEqual(SUMMARY_KEYS);
    expect(list.body.sizes.alwaysLoaded).toEqual({ characters: 0, limit: 12000 });
    expect(list.body.waitingProposals).toBe(0);
    const bug = await call("ada", "GET", fileUrl(groupId, await idOf(groupId, "workflow", "fix-bug")));
    expect(Object.keys(bug.body).sort()).toEqual(FILE_KEYS);
    expect(bug.body).toMatchObject({ text: DEFAULT_WORKFLOWS["fix-bug"].text, updatedBy: "Catervas", workspace: groupId });
  });

  it("saves, versions and lists a file through the same routes as the installed version", async () => {
    const groupId = await workspace();
    const project = await idOf(groupId, "project");
    const saved = await call("ada", "PUT", fileUrl(groupId, project), { text: "# Alpha\n\nA shop for bicycles.", version: 1 });
    expect(saved.status).toBe(200);
    expect(Object.keys(saved.body).sort()).toEqual(FILE_KEYS);
    expect(saved.body).toMatchObject({ version: 2, text: "# Alpha\n\nA shop for bicycles.", updatedBy: "Ada" });

    // Bo, a Member, may save too: each route needs the right to write, not an Owner.
    const again = await call("bo", "PUT", fileUrl(groupId, project), { text: "# Alpha\n\nA shop for bicycles and parts.", version: 2 });
    expect(again.body).toMatchObject({ version: 3, updatedBy: "Bo" });

    const versions = await call("ada", "GET", `${fileUrl(groupId, project)}/versions`);
    expect(Object.keys(versions.body)).toEqual(["versions"]);
    expect(versions.body.versions.map((version: any) => [version.version, version.text, version.savedBy])).toEqual([
      [3, "# Alpha\n\nA shop for bicycles and parts.", "Bo"],
      [2, "# Alpha\n\nA shop for bicycles.", "Ada"],
      [1, "", "Catervas"],
    ]);
    expect((await call("ada", "GET", fileUrl(groupId, project))).body.text).toBe("# Alpha\n\nA shop for bicycles and parts.");
    const list = await call("ada", "GET", listUrl(groupId));
    expect(list.body.sizes.alwaysLoaded.characters).toBe("# Alpha\n\nA shop for bicycles and parts.".length);
    expect(list.body.files.find((file: any) => file.id === project)).toMatchObject({ version: 3, updatedBy: "Bo" });

    // A save from an editor that opened an older version is refused.
    expect(await call("ada", "PUT", fileUrl(groupId, project), { text: "Late", version: 1 })).toMatchObject({ status: 409 });
  });

  it("saves the memory as items, each with its id, kind and date", async () => {
    const groupId = await workspace();
    const memory = await idOf(groupId, "memory");
    const saved = await call("ada", "PUT", fileUrl(groupId, memory), { items: [{ text: "Never push to main.", kind: "person-rule" }, { text: "The tests need Docker.", kind: "trap" }] });
    expect(saved.body.items).toHaveLength(2);
    expect(saved.body.items[0]).toMatchObject({ text: "Never push to main.", kind: "person-rule", source: "person" });
    expect(saved.body.items[0].id).toMatch(/^ctx_[a-z0-9]{8}$/);
    expect(saved.body.text).toBe(saved.body.items.map(itemLine).join("\n"));
    expect(await call("ada", "PUT", fileUrl(groupId, memory), { items: [{ text: "x", kind: "codemap" }] })).toMatchObject({ status: 400 });
  });

  it("refuses a save over the kind's limit and keeps the old version", async () => {
    const groupId = await workspace();
    const project = await idOf(groupId, "project");
    const before = await call("ada", "GET", fileUrl(groupId, project));
    const refused = await call("ada", "PUT", fileUrl(groupId, project), { text: "x".repeat(4001) });
    expect(refused).toEqual({
      status: 413,
      body: { error: "The project description can hold at most 4,000 characters, and this text has 4,001. Make it shorter and save again." },
    });
    expect(await call("ada", "GET", fileUrl(groupId, project))).toEqual(before);
    expect((await call("ada", "GET", `${fileUrl(groupId, project)}/versions`)).body.versions).toHaveLength(1);
    // A text of exactly the limit is saved.
    expect((await call("ada", "PUT", fileUrl(groupId, project), { text: "y".repeat(4000) })).body.version).toBe(2);
  });

  it("lists, approves and refuses proposals with the same answers", async () => {
    const groupId = await workspace();
    const memory = await idOf(groupId, "memory");
    const base = { file: memory, action: "add", reason: "It failed twice.", evidence: "PR 12", kind: "trap", source: "card kcard_test" };
    const [first, second] = await inObject(groupId, (context) => [
      context.propose(groupId, { ...base, text: "The tests need Docker running." }),
      context.propose(groupId, { ...base, text: "The build needs Node 22." }),
    ]);

    const waiting = await call("ada", "GET", `/api/workspaces/${groupId}/context/proposals?state=waiting`);
    expect(Object.keys(waiting.body)).toEqual(["proposals"]);
    expect(waiting.body.proposals.map((each: any) => each.id).sort()).toEqual([first!.id, second!.id].sort());
    expect((await call("ada", "GET", listUrl(groupId))).body.waitingProposals).toBe(2);

    const approved = await call("bo", "POST", `/api/workspaces/${groupId}/context/proposals/${first!.id}/approve`, {});
    expect(approved.status).toBe(200);
    expect(Object.keys(approved.body).sort()).toEqual(["file", "proposal"]);
    expect(approved.body.proposal).toMatchObject({ id: first!.id, state: "approved", decidedBy: "Bo", appliedVersion: 2 });
    expect(approved.body.file.items.map((item: any) => item.text)).toEqual(["The tests need Docker running."]);
    expect(await call("ada", "POST", `/api/workspaces/${groupId}/context/proposals/${first!.id}/approve`, {})).toMatchObject({ status: 409 });

    const refused = await call("ada", "POST", `/api/workspaces/${groupId}/context/proposals/${second!.id}/refuse`, {});
    expect(Object.keys(refused.body)).toEqual(["proposal"]);
    expect(refused.body.proposal).toMatchObject({ state: "refused", decidedBy: "Ada" });
    expect((await call("ada", "GET", fileUrl(groupId, memory))).body.version).toBe(2);
  });

  it("never reads or saves a file of one workspace through the routes of another", async () => {
    const a = await workspace();
    const b = await workspace();
    const project = await idOf(a, "project");
    expect(await call("ada", "GET", fileUrl(b, project))).toEqual({ status: 404, body: { error: "That context file is not in this workspace." } });
    expect(await call("ada", "PUT", fileUrl(b, project), { text: "Taken over" })).toMatchObject({ status: 404 });
    expect((await call("ada", "GET", fileUrl(a, project))).body.version).toBe(1);
  });

  it("refuses every context route to a person who is not in the workspace", async () => {
    const groupId = await workspace();
    const project = await idOf(groupId, "project");
    await call("cy", "GET", "/api/me");
    const routes: [string, string, unknown?][] = [
      ["GET", listUrl(groupId)],
      ["GET", fileUrl(groupId, project)],
      ["PUT", fileUrl(groupId, project), { text: "Taken over" }],
      ["GET", `${fileUrl(groupId, project)}/versions`],
      ["GET", `/api/workspaces/${groupId}/context/proposals`],
      ["POST", `/api/workspaces/${groupId}/context/proposals/ctxp_none/approve`, {}],
      ["POST", `/api/workspaces/${groupId}/context/proposals/ctxp_none/refuse`, {}],
    ];
    for (const [method, path, body] of routes) {
      expect(await call("cy", method, path, body), `${method} ${path}`).toEqual({ status: 403, body: { error: "You are not in this workspace." } });
    }
    expect((await call("ada", "GET", fileUrl(groupId, project))).body).toMatchObject({ version: 1, text: "" });
  });
});
