import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import fixture from "./fixtures/codemap-shop.json";
import { StandInBox } from "./stand-in-box.js";
import { services } from "./worker.js";

// "Build the code map" in the cloud (card kcard_4822908a4a). The workspace's object builds and saves the map with the
// installed version's builder, and only the read of the repository runs in an agent's container. The fixture holds
// the real reader's read of a small repository and the index and notes the installed version saves for that commit;
// the daemon's test context-codemap-cloud.test.ts keeps it true.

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

const TARBALL = Uint8Array.from(atob(fixture.tarball), (char) => char.charCodeAt(0));

/** A workspace of Ada's, signed in to GitHub as the stand-in account, with one Cato agent unless told otherwise. */
async function workspace(name: string, withAgent = true): Promise<{ groupId: string; agentId: string | null }> {
  const groupId = (await call("ada", "POST", "/api/groups", { name })).body.id as string;
  const agentId = withAgent ? ((await call("ada", "POST", "/api/agents", { name: `${name} agent`, harness: { id: "goose" }, groupId })).body.id as string) : null;
  const begun = await call("ada", "POST", `/api/groups/${groupId}/github/sign-in`);
  services.tokenAsks = 0;
  await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`);
  expect((await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`)).body.status).toBe("done");
  return { groupId, agentId };
}

async function until(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("It did not happen in time.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const build = (groupId: string, repository: string, who = "ada") => call(who, "POST", `/api/workspaces/${groupId}/context/codemap/build`, { repository });

beforeEach(() => {
  services.code.set(fixture.repository, { branches: { main: fixture.commit }, tarballs: { [fixture.commit]: TARBALL } });
  services.code.set("acme/other", { branches: { main: "6".repeat(40) }, tarballs: { ["6".repeat(40)]: TARBALL } });
  StandInBox.codemapRead = fixture.read;
  StandInBox.codemapTarballs.length = 0;
  services.seen.length = 0;
});

describe("building the code map in the cloud", () => {
  it("saves the same index and notes as the installed version for the same commit, with the read in the agent's container", async () => {
    const { groupId, agentId } = await workspace("Cloud map");
    await call("ada", "PUT", `/api/groups/${groupId}/github/repositories`, { repositories: [fixture.repository] });
    services.seen.length = 0;
    const box = StandInBox.all.get(env.AGENTS.idFromName(agentId!).toString());
    expect(box?.running ?? false).toBe(false);

    const built = await build(groupId, fixture.repository);
    expect(built.status).toBe(200);
    expect(built.body).toMatchObject({ repository: fixture.repository, branch: "main", commit: fixture.commit, left: [], old: [], counts: fixture.counts });
    expect(built.body.areas.map((area: { area: string }) => area.area)).toEqual(fixture.notes.map((note) => note.name));

    // The agent's container woke for the read, and it sleeps again and gives its place back when idle (one second here).
    const woken = StandInBox.all.get(env.AGENTS.idFromName(agentId!).toString())!;
    expect(woken.starts.length).toBe(1);
    await until(() => !woken.running);
    const workspaceObject = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    await until(async () => !(await workspaceObject.containersRunning()).includes(agentId!));
    // The tarball reached the container whole, as GitHub sent it.
    expect(StandInBox.codemapTarballs).toEqual([TARBALL]);
    // The workspace's own sign-in reached GitHub, for the commit and the tarball, and nothing else was called: no model.
    expect(services.seen.map((seen) => new URL(seen.url).pathname)).toEqual([`/repos/${fixture.repository}/commits/main`, `/repos/${fixture.repository}/tarball/${fixture.commit}`]);
    expect(services.seen.every((seen) => seen.authorization === "Bearer ghu_standInTokenFromTheDeviceFlow")).toBe(true);

    const list = (await call("ada", "GET", `/api/workspaces/${groupId}/context`)).body.files as { id: string; kind: string; repository: string | null }[];
    const read = async (file: { id: string }) => (await call("ada", "GET", `/api/workspaces/${groupId}/context/files/${file.id}`)).body;
    const index = await read(list.find((file) => file.kind === "codemap-index" && file.repository === fixture.repository)!);
    expect({ text: index.text, describesCommit: index.describesCommit }).toEqual(fixture.index);
    const notes = await Promise.all(list.filter((file) => file.kind === "codemap-note" && file.repository === fixture.repository).map(read));
    expect(notes.map((note) => ({ name: note.name, text: note.text, describesCommit: note.describesCommit })).sort((a, b) => a.name.localeCompare(b.name))).toEqual(fixture.notes);

    // Listed with its map, as on the installed version.
    const repositories = (await call("ada", "GET", `/api/workspaces/${groupId}/context/codemap`)).body.repositories;
    expect(repositories).toEqual([expect.objectContaining({ repository: fixture.repository, notes: fixture.notes.length, oldNotes: 0 })]);
  });

  it("refuses a repository the workspace does not connect, before anything is read from GitHub", async () => {
    const { groupId } = await workspace("Not connected");
    // No repository chosen means "every one" for the agents, but the code map waits for the person's choice.
    expect(await build(groupId, fixture.repository)).toMatchObject({ status: 409, body: { error: expect.stringContaining("Choose this workspace's repositories") } });
    await call("ada", "PUT", `/api/groups/${groupId}/github/repositories`, { repositories: [fixture.repository] });
    expect(await build(groupId, "acme/other")).toMatchObject({ status: 403, body: { error: expect.stringContaining("not connected to this workspace") } });
    expect(services.seen.filter((seen) => seen.url.includes("/repos/"))).toEqual([]);
    expect(StandInBox.codemapTarballs).toEqual([]);

    // Signed out of GitHub, nothing can be mapped.
    await call("ada", "DELETE", `/api/groups/${groupId}/github`);
    expect(await build(groupId, fixture.repository)).toMatchObject({ status: 409, body: { error: expect.stringContaining("Connect a GitHub account") } });
  });

  it("lets only people who may change the workspace build, and keeps one workspace's map from another", async () => {
    const { groupId } = await workspace("Rights");
    await call("ada", "PUT", `/api/groups/${groupId}/github/repositories`, { repositories: [fixture.repository] });
    // Cy is in no part of this workspace.
    expect((await build(groupId, fixture.repository, "cy")).status).toBe(403);
    expect(StandInBox.codemapTarballs).toEqual([]);
    const other = await workspace("Elsewhere");
    expect((await build(groupId, fixture.repository)).status).toBe(200);
    const theirs = (await call("ada", "GET", `/api/workspaces/${other.groupId}/context`)).body.files as { kind: string }[];
    expect(theirs.some((file) => file.kind.startsWith("codemap"))).toBe(false);
  });

  it("says why when the workspace has no agent to read in, or the container cannot read the tarball", async () => {
    const empty = await workspace("No agent", false);
    await call("ada", "PUT", `/api/groups/${empty.groupId}/github/repositories`, { repositories: [fixture.repository] });
    expect(await build(empty.groupId, fixture.repository)).toMatchObject({ status: 409, body: { error: expect.stringContaining("no agent") } });

    const { groupId } = await workspace("Bad read");
    await call("ada", "PUT", `/api/groups/${groupId}/github/repositories`, { repositories: [fixture.repository] });
    StandInBox.codemapRead = null;
    expect(await build(groupId, fixture.repository)).toMatchObject({ status: 502, body: { error: expect.stringContaining("cannot read") } });
    // A read that names a file it does not hold is refused, and nothing is saved.
    StandInBox.codemapRead = { files: [], parsed: [["x.ts", { names: [], imports: [] }]] };
    expect(await build(groupId, fixture.repository)).toMatchObject({ status: 502, body: { error: expect.stringContaining("does not hold") } });
    const list = (await call("ada", "GET", `/api/workspaces/${groupId}/context`)).body.files as { kind: string }[];
    expect(list.some((file) => file.kind.startsWith("codemap"))).toBe(false);
  });
});
