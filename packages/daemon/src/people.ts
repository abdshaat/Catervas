import { EventEmitter } from "node:events";
import { personName, type InvitationView, type MemberView, type PersonRecord, type Role } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { Person } from "./sockets.js";
import type { Store } from "./store.js";

/** The people of a workspace, as the Members page shows them. */
export interface MembersView {
  members: MemberView[];
  invitations: InvitationView[];
}

/**
 * The people of each workspace: who they are, in what role, and who has been asked to join. On a person's own
 * machine there is one, the owner, who is the Owner of every workspace. See "People in a workspace" in the cloud
 * hosting plan.
 */
export class People extends EventEmitter<{ changed: [groupId: string] }> {
  constructor(private readonly store: Store) {
    super();
  }

  /** A call came from this person: keep them, and let every invitation to their email address in. */
  arrive(person: Person): PersonRecord {
    const before = this.store.account.workspacesOf(person.id).length;
    const arrived = this.store.account.arrive(person);
    // An invitation that became a membership changes the list of that workspace's people.
    const after = this.store.account.workspacesOf(person.id);
    if (after.length !== before) for (const { groupId } of after) this.emit("changed", groupId);
    return arrived;
  }

  person(id: string): PersonRecord | undefined {
    return this.store.account.person(id);
  }

  roleIn(groupId: string, personId: string): Role | undefined {
    return this.store.account.roleIn(groupId, personId);
  }

  /** The workspaces a person is in, with their role in each. */
  workspacesOf(personId: string): { groupId: string; role: Role }[] {
    return this.store.account.workspacesOf(personId);
  }

  members(groupId: string): MembersView {
    this.mustExist(groupId);
    return { members: this.store.account.members(groupId), invitations: this.store.account.invitations(groupId) };
  }

  invite(groupId: string, email: string, role: Role, by: string): MembersView {
    this.mustExist(groupId);
    this.store.account.invite(groupId, email, role, by);
    this.emit("changed", groupId);
    return this.members(groupId);
  }

  cancelInvitation(groupId: string, id: string): MembersView {
    if (!this.store.account.cancelInvitation(groupId, id)) throw new CatervasError(404, "There is no such invitation.");
    this.emit("changed", groupId);
    return this.members(groupId);
  }

  setRole(groupId: string, personId: string, role: Role): MembersView {
    this.mustExist(groupId);
    this.store.account.setRole(groupId, personId, role);
    this.emit("changed", groupId);
    return this.members(groupId);
  }

  remove(groupId: string, personId: string): MembersView {
    this.mustExist(groupId);
    this.store.account.removeMember(groupId, personId);
    this.emit("changed", groupId);
    return this.members(groupId);
  }

  /** The name to show for a person, by their id. */
  nameOf(personId: string): string {
    const person = this.person(personId);
    return person ? personName(person) : "Owner";
  }

  private mustExist(groupId: string): void {
    if (this.store.account.ownerOfGroup(groupId) === undefined) throw new CatervasError(404, "There is no such workspace.");
  }
}
