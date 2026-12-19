import { env } from "cloudflare:test";
import { GroupSpec } from "@catervas/core";
import { describe, expect, it } from "vitest";
import { Accounts, INVITATION_LASTS } from "../src/accounts.js";

let made = 0;
/** A workspace and its first Owner, under names of their own, so that tests never see each other's rows. */
async function setUp() {
  const n = ++made;
  const accounts = new Accounts(env.ACCOUNTS);
  const owner = await accounts.arrive({ id: `ada${n}`, email: `Ada${n}@Example.com`, name: "Ada" });
  const spec = GroupSpec.parse({ id: `grp_${n}`, ownerId: owner.id, name: `Workspace ${n}` });
  await accounts.createWorkspace(spec, owner.id);
  return { accounts, n, owner, spec };
}

describe("the account database", () => {
  it("keeps a person the first time they call, with their email address written one way", async () => {
    const { accounts, n, owner } = await setUp();
    expect(owner).toMatchObject({ id: `ada${n}`, email: `ada${n}@example.com`, name: "Ada" });
    expect(await accounts.person(owner.id)).toEqual(owner);
    // A later call with a new name brings it up to date.
    expect(await accounts.arrive({ id: owner.id, name: "Ada L." })).toMatchObject({ name: "Ada L.", email: `ada${n}@example.com` });
  });

  it("makes whoever made a workspace its first Owner, and lists it for them only", async () => {
    const { accounts, n, owner, spec } = await setUp();
    expect(await accounts.roleIn(spec.id, owner.id)).toBe("owner");
    expect((await accounts.workspacesFor(owner.id)).map((each) => each.spec.id)).toEqual([spec.id]);
    expect(await accounts.workspacesOf(owner.id)).toEqual([{ groupId: spec.id, role: "owner" }]);
    const bo = await accounts.arrive({ id: `bo${n}`, email: `bo${n}@example.com` });
    expect(await accounts.workspacesFor(bo.id)).toEqual([]);
    expect(await accounts.roleIn(spec.id, bo.id)).toBeUndefined();
  });

  it("turns an invitation into a membership when its person first signs in", async () => {
    const { accounts, n, owner, spec } = await setUp();
    const asked = await accounts.invite(spec.id, `Bo${n}@example.com`, "member", owner.id);
    expect("invitation" in asked && asked.invitation).toMatchObject({ email: `bo${n}@example.com`, role: "member", invitedBy: owner.id });
    // Asking again changes the role, and keeps one invitation.
    await accounts.invite(spec.id, `bo${n}@example.com`, "owner", owner.id);
    expect((await accounts.invitations(spec.id)).map((each) => each.role)).toEqual(["owner"]);

    await accounts.arrive({ id: `bo${n}`, email: `bo${n}@example.com`, name: "Bo" });
    expect(await accounts.roleIn(spec.id, `bo${n}`)).toBe("owner");
    expect(await accounts.invitations(spec.id)).toEqual([]);
    expect((await accounts.members(spec.id)).map((each) => [each.name, each.role, each.invitedBy])).toEqual([
      ["Ada", "owner", null],
      ["Bo", "owner", owner.id],
    ]);
  });

  it("adds a person it already knows at once, and refuses to add them twice", async () => {
    const { accounts, n, owner, spec } = await setUp();
    await accounts.arrive({ id: `cy${n}`, email: `cy${n}@example.com` });
    expect(await accounts.invite(spec.id, `cy${n}@example.com`, "member", owner.id)).toEqual({ joined: `cy${n}` });
    expect(await accounts.roleIn(spec.id, `cy${n}`)).toBe("member");
    expect((await accounts.members(spec.id)).find((each) => each.personId === `cy${n}`)?.invitedBy).toBe(owner.id);
    await expect(accounts.invite(spec.id, `cy${n}@example.com`, "member", owner.id)).rejects.toMatchObject({ status: 409 });
    await expect(accounts.invite(spec.id, "not an address", "member", owner.id)).rejects.toMatchObject({ status: 400 });
  });

  it("ends an invitation that nobody signed in with within seven days, and starts it afresh when asked again", async () => {
    const { accounts, n, owner, spec } = await setUp();
    const at = Date.UTC(2026, 10, 1);
    const asked = await accounts.invite(spec.id, `eve${n}@example.com`, "member", owner.id, at);
    expect("invitation" in asked && asked.invitation.expiresAt).toBe(at + INVITATION_LASTS);
    // Signing in a moment after the seven days lets her into no workspace, and the ended invitation goes.
    await accounts.arrive({ id: `eve${n}`, email: `eve${n}@example.com` }, at + INVITATION_LASTS + 1);
    expect(await accounts.roleIn(spec.id, `eve${n}`)).toBeUndefined();
    expect(await accounts.workspacesFor(`eve${n}`)).toEqual([]);
    expect(await accounts.invitations(spec.id)).toEqual([]);

    // An ended invitation is still listed for the Owners until its person signs in, with when it ended.
    await accounts.invite(spec.id, `fay${n}@example.com`, "member", owner.id, at);
    expect((await accounts.invitations(spec.id)).map((each) => [each.email, each.expiresAt])).toEqual([[`fay${n}@example.com`, at + INVITATION_LASTS]]);
    // Asking the address again, ten days on, gives it seven days from then, and she is let in.
    const later = at + 10 * 24 * 60 * 60 * 1000;
    await accounts.invite(spec.id, `fay${n}@example.com`, "member", owner.id, later);
    expect((await accounts.invitations(spec.id)).map((each) => [each.createdAt, each.expiresAt])).toEqual([[later, later + INVITATION_LASTS]]);
    await accounts.arrive({ id: `fay${n}`, email: `fay${n}@example.com` }, later + INVITATION_LASTS - 1);
    expect(await accounts.roleIn(spec.id, `fay${n}`)).toBe("member");
  });

  it("joins a person to the workspaces whose invitations are still open, and to none whose ended", async () => {
    const { accounts, n, owner, spec } = await setUp();
    const other = GroupSpec.parse({ id: `grp_${n}_b`, ownerId: owner.id, name: `Workspace ${n} B` });
    await accounts.createWorkspace(other, owner.id);
    const at = Date.UTC(2026, 10, 1);
    await accounts.invite(spec.id, `gus${n}@example.com`, "member", owner.id, at);
    await accounts.invite(other.id, `gus${n}@example.com`, "member", owner.id, at + 3 * 24 * 60 * 60 * 1000);
    await accounts.arrive({ id: `gus${n}`, email: `gus${n}@example.com` }, at + INVITATION_LASTS + 1);
    expect((await accounts.workspacesFor(`gus${n}`)).map((each) => each.spec.id)).toEqual([other.id]);
  });

  it("gives an invitation made before invitations ended seven days from when it was made", async () => {
    const { accounts, n, owner, spec } = await setUp();
    const at = Date.UTC(2026, 10, 1);
    await env.ACCOUNTS.prepare(`INSERT INTO invitations (id, workspace_id, email, role, invited_by, created_at) VALUES (?, ?, ?, 'member', ?, ?)`)
      .bind(`inv_old${n}`, spec.id, `hal${n}@example.com`, owner.id, at)
      .run();
    expect((await accounts.invitations(spec.id))[0]?.expiresAt).toBe(at + INVITATION_LASTS);
    await accounts.arrive({ id: `hal${n}`, email: `hal${n}@example.com` }, at + INVITATION_LASTS + 1);
    expect(await accounts.roleIn(spec.id, `hal${n}`)).toBeUndefined();
  });

  it("takes back an invitation", async () => {
    const { accounts, n, owner, spec } = await setUp();
    const asked = await accounts.invite(spec.id, `dee${n}@example.com`, "member", owner.id);
    const id = "invitation" in asked ? asked.invitation.id : "";
    expect(await accounts.cancelInvitation(spec.id, id)).toBe(true);
    expect(await accounts.cancelInvitation(spec.id, id)).toBe(false);
    await accounts.arrive({ id: `dee${n}`, email: `dee${n}@example.com` });
    expect(await accounts.roleIn(spec.id, `dee${n}`)).toBeUndefined();
  });

  it("never lets the last Owner be made a Member or removed", async () => {
    const { accounts, n, owner, spec } = await setUp();
    await expect(accounts.setRole(spec.id, owner.id, "member")).rejects.toMatchObject({ status: 409 });
    await expect(accounts.removeMember(spec.id, owner.id)).rejects.toMatchObject({ status: 409 });
    await expect(accounts.setRole(spec.id, "nobody", "owner")).rejects.toMatchObject({ status: 404 });

    await accounts.arrive({ id: `bo${n}`, email: `bo${n}@example.com` });
    await accounts.invite(spec.id, `bo${n}@example.com`, "member", owner.id);
    await accounts.setRole(spec.id, `bo${n}`, "owner");
    // With a second Owner, the first may step down, and then the second is the last.
    await accounts.setRole(spec.id, owner.id, "member");
    await expect(accounts.removeMember(spec.id, `bo${n}`)).rejects.toMatchObject({ status: 409 });
    await accounts.removeMember(spec.id, owner.id);
    expect((await accounts.members(spec.id)).map((each) => each.personId)).toEqual([`bo${n}`]);
  });

  it("keeps a workspace's settings and its list of agents", async () => {
    const { accounts, spec } = await setUp();
    await accounts.saveWorkspace({ ...spec, name: "Renamed" });
    expect((await accounts.workspace(spec.id))?.spec.name).toBe("Renamed");
    await accounts.addAgent(spec.id, `ag_a_${spec.id}`, "Ada's helper");
    await accounts.addAgent(spec.id, `ag_b_${spec.id}`, "Bo's helper");
    expect((await accounts.agentsOf(spec.id)).map((each) => each.name)).toEqual(["Ada's helper", "Bo's helper"]);
    expect(await accounts.workspaceOfAgent(`ag_a_${spec.id}`)).toBe(spec.id);
    await accounts.removeAgent(`ag_a_${spec.id}`);
    expect(await accounts.workspaceOfAgent(`ag_a_${spec.id}`)).toBeUndefined();
    await expect(accounts.saveWorkspace({ ...spec, id: "grp_none" })).rejects.toMatchObject({ status: 404 });
  });

  it("knows the workspace of a page or job by its id, and forgets everything of a deleted workspace", async () => {
    const { accounts, owner, spec } = await setUp();
    await accounts.notePlaces(spec.id, [
      { id: `item_${spec.id}`, kind: "item" },
      { id: `job_${spec.id}`, kind: "job" },
    ]);
    expect(await accounts.placeOf("item", `item_${spec.id}`)).toBe(spec.id);
    expect(await accounts.placeOf("job", `job_${spec.id}`)).toBe(spec.id);
    expect(await accounts.placeOf("job", `item_${spec.id}`)).toBeUndefined();
    await accounts.addAgent(spec.id, `ag_${spec.id}`, "Helper");

    await accounts.deleteWorkspace(spec.id);
    expect(await accounts.workspace(spec.id)).toBeUndefined();
    expect(await accounts.roleIn(spec.id, owner.id)).toBeUndefined();
    expect(await accounts.placeOf("item", `item_${spec.id}`)).toBeUndefined();
    expect(await accounts.workspaceOfAgent(`ag_${spec.id}`)).toBeUndefined();
  });
});
