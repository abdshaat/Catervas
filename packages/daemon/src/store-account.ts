import {
  ConnectorConfig,
  DEFAULT_OWNER,
  GroupSpec,
  personName,
  sameEmail,
  type ConnectionChange,
  type ConnectionChangeKind,
  type InvitationView,
  type MemberView,
  type PersonRecord,
  type Role,
} from "@catervas/core";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import type { SqlDatabase } from "./sql.js";
import type { GitHubAccount } from "./github.js";
import type {
  HarnessAccount,
} from "./store.js";



/**
 * Account data: what belongs to the person and lists their workspaces, rather than to one workspace or one
 * agent. These are the connectors and named accounts of the shelf, and the workspaces themselves. On one machine it
 * is kept in `catervas.db` with the rest; in the cloud it is the one database shared by every workspace.
 * See "Where the data lives" in section 16 of the page "Plan" in the Catervas workspace.
 */
export class AccountData {
  constructor(private readonly db: SqlDatabase) {}

  /** Commit the receipt and the work that this computer accepted for dispatch together. */
  claimBrowserAction(device: string, action: string, fingerprint: string, work: string | null = null): boolean {
    const now = Date.now();
    return this.db.transaction(() => {
      // A device cannot outlive seven days.
      this.db.prepare(`DELETE FROM browser_actions WHERE started < ?`).run(now - 8 * 86400000);
      const claimed = this.db.prepare(`INSERT OR IGNORE INTO browser_actions(device, action, fingerprint, started) VALUES (?, ?, ?, ?)`)
        .run(device, action, fingerprint, now).changes === 1;
      if (claimed && work !== null) {
        this.db.prepare(`INSERT INTO browser_work(device, action, work) VALUES (?, ?, ?)`).run(device, action, work);
      }
      return claimed;
    });
  }

  /** Only the original request can take work. A restart never replays an unconfirmed action. */
  takeBrowserAction(device: string, action: string): string | null {
    const row = this.db.prepare(`DELETE FROM browser_work WHERE device = ? AND action = ? RETURNING work`)
      .get(device, action) as { work: string } | undefined;
    return row?.work ?? null;
  }

  finishBrowserAction(device: string, action: string, status: number, thread: string | null): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM browser_work WHERE device = ? AND action = ?`).run(device, action);
      this.db.prepare(`UPDATE browser_actions SET status = ?, thread = ? WHERE device = ? AND action = ? AND status IS NULL`)
        .run(status, thread, device, action);
    });
  }

  browserReceipt(device: string, action: string) {
    return this.db.prepare(`SELECT status, thread, fingerprint, work IS NOT NULL AS queued
      FROM browser_actions LEFT JOIN browser_work USING (device, action) WHERE device = ? AND action = ?`)
      .get(device, action) as { status: number | null; thread: string | null; fingerprint: string; queued: number } | undefined;
  }

  listConnectors(): { id: string; config: ConnectorConfig }[] {
    const rows = this.db.prepare(`SELECT id, config FROM connectors ORDER BY name`).all() as {
      id: string;
      config: string;
    }[];
    return rows.map((row) => ({ id: row.id, config: ConnectorConfig.parse(JSON.parse(row.config)) }));
  }

  insertConnector(connector: { id: string; config: ConnectorConfig }): void {
    this.db
      .prepare(
        `INSERT INTO connectors (id, owner_id, name, config, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(connector.id, "owner", connector.config.name, JSON.stringify(connector.config), Date.now());
  }

  deleteConnector(id: string): void {
    this.db.prepare(`DELETE FROM connectors WHERE id = ?`).run(id);
  }

  listAccounts(): GitHubAccount[] {
    const rows = this.db
      .prepare(`SELECT detail FROM accounts WHERE kind = 'github' ORDER BY created_at`)
      .all() as { detail: string }[];
    return rows.map((row) => JSON.parse(row.detail) as GitHubAccount);
  }

  saveAccount(account: GitHubAccount): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, owner_id, kind, login, detail, created_at)
         VALUES (?, 'owner', 'github', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET login = excluded.login, detail = excluded.detail`,
      )
      .run(account.id, account.login, JSON.stringify(account), Date.now());
  }

  /** Saved accounts for harnesses: a key or long-lived sign-in that any number of agents may use. */
  listHarnessAccounts(): HarnessAccount[] {
    const rows = this.db
      .prepare(`SELECT detail FROM accounts WHERE kind = 'harness' ORDER BY created_at`)
      .all() as { detail: string }[];
    return rows.map((row) => JSON.parse(row.detail) as HarnessAccount);
  }

  saveHarnessAccount(account: HarnessAccount): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, owner_id, kind, login, detail, created_at)
         VALUES (?, 'owner', 'harness', ?, ?, ?)`,
      )
      .run(account.id, account.label, JSON.stringify(account), account.createdAt);
  }

  deleteAccount(id: string): void {
    this.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
  }

  /** Groups of agents that use one set of connections, in the order the owner put them, then oldest first. */
  listGroups(): { spec: GroupSpec; createdAt: number }[] {
    const rows = this.db
      .prepare(`SELECT spec, created_at FROM groups ORDER BY position IS NULL, position, created_at`)
      .all() as {
      spec: string;
      created_at: number;
    }[];
    return rows.map((row) => ({
      spec: GroupSpec.parse(JSON.parse(row.spec)),
      createdAt: row.created_at,
    }));
  }

  /** Save a group, new or changed. Whoever owns a new one is its first Owner. */
  saveGroup(spec: GroupSpec): void {
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, spec = excluded.spec`,
        )
        .run(spec.id, spec.ownerId, spec.name, JSON.stringify(spec), now);
      const members = this.db.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE group_id = ?`).get(spec.id) as { n: number };
      if (members.n === 0) {
        // An owner named as earlier builds wrote it, such as "local", is this Catervas's one owner.
        const known = this.db.prepare(`SELECT id FROM people WHERE id = ?`).get(spec.ownerId) !== undefined;
        this.db
          .prepare(`INSERT INTO memberships (group_id, person_id, role, created_at) VALUES (?, ?, 'owner', ?)`)
          .run(spec.id, known ? spec.ownerId : DEFAULT_OWNER, now);
      }
    });
  }

  /** Put the groups in this order. The list names every group once. */
  setGroupOrder(ids: string[]): void {
    const place = this.db.prepare(`UPDATE groups SET position = ? WHERE id = ?`);
    this.db.transaction(() => ids.forEach((id, position) => place.run(position, id)));
  }

  deleteGroup(id: string): void {
    this.db.prepare(`DELETE FROM groups WHERE id = ?`).run(id);
  }

  /** Who owns a workspace, or `undefined` when there is none by that id. */
  ownerOfGroup(groupId: string): string | undefined {
    return (this.db.prepare(`SELECT owner_id FROM groups WHERE id = ?`).get(groupId) as { owner_id: string } | undefined)?.owner_id;
  }

  // People in a workspace. See "People in a workspace" in the cloud hosting plan.

  /** A person by their id. */
  person(id: string): PersonRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM people WHERE id = ?`).get(id) as PersonRow | undefined;
    return row && personOf(row);
  }

  /** A person by their email address. */
  personByEmail(email: string): PersonRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM people WHERE email = ?`).get(sameEmail(email)) as PersonRow | undefined;
    return row && personOf(row);
  }

  /**
   * A person has made a call. A person not seen before is kept, and every invitation sent to their email address
   * becomes a membership. Their name and email address are brought up to date when the call gives them.
   */
  arrive(person: { id: string; email?: string | null; name?: string | null }, at = Date.now()): PersonRecord {
    const email = person.email ? sameEmail(person.email) : null;
    return this.db.transaction(() => {
      const known = this.db.prepare(`SELECT * FROM people WHERE id = ?`).get(person.id) as PersonRow | undefined;
      if (!known) {
        this.db
          .prepare(`INSERT INTO people (id, email, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`)
          .run(person.id, email, person.name ?? null, at, at);
      } else if ((email && email !== known.email) || (person.name && person.name !== known.name) || (known.last_seen_at ?? 0) < at - 60_000) {
        // The last time seen is written at most once a minute, so that a busy dashboard does not write at every call.
        this.db
          .prepare(`UPDATE people SET email = COALESCE(?, email), name = COALESCE(?, name), last_seen_at = ? WHERE id = ?`)
          .run(email, person.name ?? null, at, person.id);
      }
      if (email) {
        const waiting = this.db.prepare(`SELECT * FROM invitations WHERE email = ?`).all(email) as InvitationRow[];
        for (const invitation of waiting) {
          const joined = this.db
            .prepare(`INSERT OR IGNORE INTO memberships (group_id, person_id, role, created_at) VALUES (?, ?, ?, ?)`)
            .run(invitation.group_id, person.id, invitation.role, at);
          if (joined.changes > 0) this.keepInviter(invitation.group_id, person.id, invitation.invited_by);
          this.db.prepare(`DELETE FROM invitations WHERE id = ?`).run(invitation.id);
        }
      }
      return personOf(this.db.prepare(`SELECT * FROM people WHERE id = ?`).get(person.id) as PersonRow);
    });
  }

  /** A person's role in a workspace, or undefined when they are not in it. */
  roleIn(groupId: string, personId: string): Role | undefined {
    const row = this.db
      .prepare(`SELECT role FROM memberships WHERE group_id = ? AND person_id = ?`)
      .get(groupId, personId) as { role: Role } | undefined;
    return row?.role;
  }

  /** The workspaces a person belongs to, with their role in each. */
  workspacesOf(personId: string): { groupId: string; role: Role }[] {
    const rows = this.db.prepare(`SELECT group_id, role FROM memberships WHERE person_id = ?`).all(personId) as {
      group_id: string;
      role: Role;
    }[];
    return rows.map((row) => ({ groupId: row.group_id, role: row.role }));
  }

  /** The people in a workspace: the Owners first, then by when they joined. */
  members(groupId: string): MemberView[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.email, p.name, p.last_seen_at, m.role, m.created_at, i.invited_by FROM memberships m
         JOIN people p ON p.id = m.person_id
         LEFT JOIN membership_inviters i ON i.group_id = m.group_id AND i.person_id = m.person_id
         WHERE m.group_id = ? ORDER BY m.role = 'member', m.created_at, p.id`,
      )
      .all(groupId) as MemberRow[];
    return rows.map((row) => ({
      personId: row.id,
      email: row.email,
      name: personName(row, row.role),
      role: row.role,
      since: row.created_at,
      lastSeenAt: row.last_seen_at,
      invitedBy: row.invited_by,
    }));
  }

  /** Keep who added a person to a workspace. */
  private keepInviter(groupId: string, personId: string, invitedBy: string): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO membership_inviters (group_id, person_id, invited_by) VALUES (?, ?, ?)`)
      .run(groupId, personId, invitedBy);
  }

  /** The people asked to join a workspace who have not signed in yet, oldest first. */
  invitations(groupId: string): InvitationView[] {
    const rows = this.db.prepare(`SELECT * FROM invitations WHERE group_id = ? ORDER BY created_at, id`).all(groupId) as InvitationRow[];
    return rows.map(invitationOf);
  }

  /**
   * Ask someone to join a workspace. A person Catervas already knows by that address joins at once; anyone else is
   * kept as an invitation until they first sign in. Asking again changes the role.
   */
  invite(groupId: string, email: string, role: Role, invitedBy: string, at = Date.now()): { joined: string } | { invitation: InvitationView } {
    const address = sameEmail(email);
    if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new CatervasError(400, "That is not an email address.");
    return this.db.transaction(() => {
      const known = this.db.prepare(`SELECT id FROM people WHERE email = ?`).get(address) as { id: string } | undefined;
      if (known) {
        if (this.roleIn(groupId, known.id) !== undefined) throw new CatervasError(409, `${address} is already in this workspace.`);
        this.db.prepare(`INSERT INTO memberships (group_id, person_id, role, created_at) VALUES (?, ?, ?, ?)`).run(groupId, known.id, role, at);
        this.keepInviter(groupId, known.id, invitedBy);
        return { joined: known.id };
      }
      this.db
        .prepare(
          `INSERT INTO invitations (id, group_id, email, role, invited_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(group_id, email) DO UPDATE SET role = excluded.role`,
        )
        .run(newId("inv"), groupId, address, role, invitedBy, at);
      const row = this.db.prepare(`SELECT * FROM invitations WHERE group_id = ? AND email = ?`).get(groupId, address) as InvitationRow;
      return { invitation: invitationOf(row) };
    });
  }

  /** Take back an invitation. False when there was none by that id in the workspace. */
  cancelInvitation(groupId: string, id: string): boolean {
    return this.db.prepare(`DELETE FROM invitations WHERE group_id = ? AND id = ?`).run(groupId, id).changes > 0;
  }

  /** Change a person's role. The last Owner of a workspace cannot be made a Member. */
  setRole(groupId: string, personId: string, role: Role): void {
    this.db.transaction(() => {
      const now = this.roleIn(groupId, personId);
      if (now === undefined) throw new CatervasError(404, "That person is not in this workspace.");
      if (now === "owner" && role === "member" && this.ownerCount(groupId) === 1) {
        throw new CatervasError(409, "This is the workspace's last Owner. Make someone else an Owner first.");
      }
      this.db.prepare(`UPDATE memberships SET role = ? WHERE group_id = ? AND person_id = ?`).run(role, groupId, personId);
    });
  }

  /** Take a person out of a workspace. The last Owner cannot be removed. */
  removeMember(groupId: string, personId: string): void {
    this.db.transaction(() => {
      const now = this.roleIn(groupId, personId);
      if (now === undefined) throw new CatervasError(404, "That person is not in this workspace.");
      if (now === "owner" && this.ownerCount(groupId) === 1) {
        throw new CatervasError(409, "This is the workspace's last Owner, so they cannot be removed. Make someone else an Owner first.");
      }
      this.db.prepare(`DELETE FROM memberships WHERE group_id = ? AND person_id = ?`).run(groupId, personId);
    });
  }

  /** Keep who changed a connection of a workspace or of an agent. */
  noteConnectionChange(owner: { groupId: string } | { agentId: string }, change: Omit<ConnectionChange, "change"> & { change: ConnectionChangeKind }): void {
    this.db
      .prepare(
        `INSERT INTO connection_changes (group_id, agent_id, connector, change, person_id, person_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("groupId" in owner ? owner.groupId : null, "agentId" in owner ? owner.agentId : null, change.connector, change.change, change.personId, change.name, change.at);
  }

  /** The changes people made to the connections of a workspace or of an agent, newest first. */
  connectionChanges(owner: { groupId: string } | { agentId: string }, limit = 100): ConnectionChange[] {
    const [column, value] = "groupId" in owner ? ["group_id", owner.groupId] : ["agent_id", owner.agentId];
    const rows = this.db
      .prepare(`SELECT connector, change, person_id, person_name, at FROM connection_changes WHERE ${column} = ? ORDER BY at DESC, id DESC LIMIT ?`)
      .all(value, limit) as { connector: string; change: ConnectionChangeKind; person_id: string; person_name: string; at: number }[];
    return rows.map((row) => ({ connector: row.connector, change: row.change, personId: row.person_id, name: row.person_name, at: row.at }));
  }

  private ownerCount(groupId: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM memberships WHERE group_id = ? AND role = 'owner'`).get(groupId) as { n: number }).n;
  }
}

interface PersonRow {
  id: string;
  email: string | null;
  name: string | null;
  created_at: number;
  last_seen_at: number | null;
}

interface MemberRow {
  id: string;
  email: string | null;
  name: string | null;
  last_seen_at: number | null;
  role: Role;
  created_at: number;
  invited_by: string | null;
}

interface InvitationRow {
  id: string;
  group_id: string;
  email: string;
  role: Role;
  invited_by: string;
  created_at: number;
}

function personOf(row: PersonRow): PersonRecord {
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

function invitationOf(row: InvitationRow): InvitationView {
  return { id: row.id, email: row.email, role: row.role, invitedBy: row.invited_by, createdAt: row.created_at };
}
