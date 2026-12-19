import {
  GroupSpec,
  personName,
  sameEmail,
  type InvitationView,
  type MemberView,
  type PersonRecord,
  type Role,
} from "@catervas/core";
import { CatervasError } from "../../daemon/src/errors.js";
import { newId } from "../../daemon/src/names.js";
import type { Person } from "../../daemon/src/sockets.js";

/** How long an invitation waits for its person to sign in: seven days (owner, 28 November 2026). */
export const INVITATION_LASTS = 7 * 24 * 60 * 60 * 1000;

/**
 * The condition, in SQL, that an invitation has not ended at the time bound to its `?`. An invitation made before
 * invitations had an end, which the migration gave one, would count from when it was made.
 */
export const STILL_OPEN = `COALESCE(expires_at, created_at + ${INVITATION_LASTS}) > ?`;

/**
 * The kinds of thing a call can name by its id alone, whose workspace the account database keeps. Rows of the kinds
 * "folder" and "board", written before folders and whiteboards left Catervas, may still be in the database, and
 * nothing reads them.
 */
export type PlaceKind = "item" | "job" | "run";

/** An invitation to Catervas Cloud itself, with no workspace. */
export interface CloudInvitationView {
  email: string;
  invitedBy: string;
  createdAt: number;
  expiresAt: number;
}

/** A workspace as the account database lists it. */
export interface WorkspaceEntry {
  spec: GroupSpec;
  createdAt: number;
}

/**
 * The account database: one D1 database shared by every workspace, made by `migrations/`. It keeps the people,
 * the workspaces, who is in each and in what role, the people asked to join, each workspace's agents, and the
 * workspace of each thing a call can name by its id alone.
 *
 * It follows the rules of the daemon's `AccountData` (`packages/daemon/src/store-account.ts`), which keeps the
 * same rows on one machine: an invitation becomes a membership when its person first signs in, a known address
 * joins at once, and the last Owner of a workspace can be neither removed nor made a Member. D1 is reached over
 * the network and takes no `BEGIN`, so every method waits for its answer, and changes that must happen together
 * are sent as one batch, which D1 makes all or none of. A rule that depends on what is there, such as the last
 * Owner, is written into the statement itself, so that two calls at once cannot both pass it.
 */
export class Accounts {
  constructor(private readonly db: D1Database) {}

  // People.

  async person(id: string): Promise<PersonRecord | undefined> {
    const row = await this.db.prepare(`SELECT * FROM people WHERE id = ?`).bind(id).first<PersonRow>();
    return row ? personOf(row) : undefined;
  }

  /**
   * A person has made a call. A person not seen before is kept, and every invitation sent to their email address
   * becomes a membership. Their name and email address are brought up to date when the call gives them, and the
   * last time they were seen is written at most once a minute. A person already known costs one query on most calls:
   * waiting invitations to their address are looked for only once a minute, as an invitation to a known address
   * becomes a membership at once (see `invite`), and the person is read again only when something was written.
   */
  async arrive(person: Person, at = Date.now()): Promise<PersonRecord> {
    const email = person.email ? sameEmail(person.email) : null;
    const name = person.name ?? null;
    const known = await this.db.prepare(`SELECT * FROM people WHERE id = ?`).bind(person.id).first<PersonRow>();
    const steps: D1PreparedStatement[] = [];
    if (!known) {
      steps.push(
        this.db
          .prepare(`INSERT INTO people (id, email, name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
          .bind(person.id, email, name, at, at),
      );
    }
    const stale = known !== null && (known.last_seen_at ?? 0) < at - 60_000;
    if (known && ((email && email !== known.email) || (name && name !== known.name) || stale)) {
      steps.push(
        this.db
          .prepare(`UPDATE people SET email = COALESCE(?, email), name = COALESCE(?, name), last_seen_at = ? WHERE id = ?`)
          .bind(email, name, at, person.id),
      );
    }
    if (email && (!known || known.email !== email || (stale && (await this.hasInvitations(email))))) {
      // Only an invitation that has not ended yet becomes a membership. Every invitation to the address is then
      // taken away, the ended ones too, since the person is known from now on and is added at once when asked again.
      steps.push(
        this.db
          .prepare(
            `INSERT OR IGNORE INTO memberships (workspace_id, person_id, role, created_at, invited_by)
             SELECT workspace_id, ?, role, ?, invited_by FROM invitations WHERE email = ? AND ${STILL_OPEN}`,
          )
          .bind(person.id, at, email, at),
        this.db.prepare(`DELETE FROM invitations WHERE email = ?`).bind(email),
        // An invitation to Catervas Cloud itself, still open, lets the person in from now on, with no workspace.
        this.db
          .prepare(`UPDATE people SET admitted_at = COALESCE(admitted_at, ?) WHERE id = ? AND EXISTS (SELECT 1 FROM cloud_invitations WHERE email = ? AND expires_at > ?)`)
          .bind(at, person.id, email, at),
        this.db.prepare(`DELETE FROM cloud_invitations WHERE email = ?`).bind(email),
      );
    }
    if (steps.length === 0) return personOf(known!);
    await this.db.batch(steps);
    const row = await this.db.prepare(`SELECT * FROM people WHERE id = ?`).bind(person.id).first<PersonRow>();
    return personOf(row!);
  }

  private async hasInvitations(email: string): Promise<boolean> {
    const found = await this.db
      .prepare(`SELECT 1 AS found FROM invitations WHERE email = ?1 UNION ALL SELECT 1 FROM cloud_invitations WHERE email = ?1 LIMIT 1`)
      .bind(email)
      .first();
    return found !== null;
  }

  // Invitations to Catervas Cloud itself, with no workspace (owner, 6 December 2026: each invited person starts alone).

  /** The people asked to Catervas Cloud who have not signed in yet, oldest first, the ended ones too. */
  async cloudInvitations(): Promise<CloudInvitationView[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM cloud_invitations ORDER BY created_at, email`)
      .all<{ email: string; invited_by: string; created_at: number; expires_at: number }>();
    return results.map((row) => ({ email: row.email, invitedBy: row.invited_by, createdAt: row.created_at, expiresAt: row.expires_at }));
  }

  /**
   * Ask a new person to Catervas Cloud, for seven days. They sign in, see the onboarding and make their own first
   * workspace. A person who already has an account is not asked again: they are invited to a workspace instead.
   */
  async inviteToCloud(email: string, invitedBy: string, at = Date.now()): Promise<void> {
    const address = sameEmail(email);
    if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new CatervasError(400, "That is not an email address.");
    const known = await this.db.prepare(`SELECT id FROM people WHERE email = ?`).bind(address).first<{ id: string }>();
    if (known) throw new CatervasError(409, `${address} already has an account here. Invite them to a workspace on its Members tab.`);
    await this.db
      .prepare(
        `INSERT INTO cloud_invitations (email, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET invited_by = excluded.invited_by, created_at = excluded.created_at, expires_at = excluded.expires_at`,
      )
      .bind(address, invitedBy, at, at + INVITATION_LASTS)
      .run();
  }

  /** Take back an invitation to Catervas Cloud. False when there was none for that address. */
  async cancelCloudInvitation(email: string): Promise<boolean> {
    const { meta } = await this.db.prepare(`DELETE FROM cloud_invitations WHERE email = ?`).bind(sameEmail(email)).run();
    return meta.changes > 0;
  }

  /** Whether a person with this address has signed in here before. */
  async knownAddress(email: string): Promise<boolean> {
    return (await this.db.prepare(`SELECT 1 AS found FROM people WHERE email = ?`).bind(sameEmail(email)).first()) !== null;
  }

  /** A person's answers to the onboarding, as JSON, or null before they answered anything. */
  async firstUseOf(personId: string): Promise<string | null> {
    const row = await this.db.prepare(`SELECT first_use FROM people WHERE id = ?`).bind(personId).first<{ first_use: string | null }>();
    return row?.first_use ?? null;
  }

  async saveFirstUse(personId: string, json: string): Promise<void> {
    await this.db.prepare(`UPDATE people SET first_use = ? WHERE id = ?`).bind(json, personId).run();
  }

  /** A person's role in a workspace, or undefined when they are not in it. */
  async roleIn(workspaceId: string, personId: string): Promise<Role | undefined> {
    const row = await this.db
      .prepare(`SELECT role FROM memberships WHERE workspace_id = ? AND person_id = ?`)
      .bind(workspaceId, personId)
      .first<{ role: Role }>();
    return row?.role;
  }

  /** The workspaces a person belongs to, with their role in each. */
  async workspacesOf(personId: string): Promise<{ groupId: string; role: Role }[]> {
    const { results } = await this.db
      .prepare(`SELECT workspace_id, role FROM memberships WHERE person_id = ? ORDER BY created_at, workspace_id`)
      .bind(personId)
      .all<{ workspace_id: string; role: Role }>();
    return results.map((row) => ({ groupId: row.workspace_id, role: row.role }));
  }

  // Workspaces.

  /** Make a workspace, with whoever made it as its first Owner. */
  async createWorkspace(spec: GroupSpec, by: string, at = Date.now()): Promise<WorkspaceEntry> {
    await this.db.batch([
      this.db
        .prepare(`INSERT INTO workspaces (id, name, spec, created_by, created_at) VALUES (?, ?, ?, ?, ?)`)
        .bind(spec.id, spec.name, JSON.stringify(spec), by, at),
      this.db.prepare(`INSERT INTO memberships (workspace_id, person_id, role, created_at) VALUES (?, ?, 'owner', ?)`).bind(spec.id, by, at),
    ]);
    return { spec, createdAt: at };
  }

  /** Keep a workspace's changed settings. */
  async saveWorkspace(spec: GroupSpec): Promise<void> {
    const { meta } = await this.db
      .prepare(`UPDATE workspaces SET name = ?, spec = ? WHERE id = ?`)
      .bind(spec.name, JSON.stringify(spec), spec.id)
      .run();
    if (meta.changes === 0) throw new CatervasError(404, "There is no such workspace.");
  }

  async workspace(id: string): Promise<WorkspaceEntry | undefined> {
    const row = await this.db.prepare(`SELECT spec, created_at FROM workspaces WHERE id = ?`).bind(id).first<WorkspaceRow>();
    return row ? workspaceOf(row) : undefined;
  }

  /** The workspaces a person is in, oldest first. */
  async workspacesFor(personId: string): Promise<WorkspaceEntry[]> {
    const { results } = await this.db
      .prepare(
        `SELECT w.spec, w.created_at FROM workspaces w JOIN memberships m ON m.workspace_id = w.id
         WHERE m.person_id = ? ORDER BY w.created_at, w.id`,
      )
      .bind(personId)
      .all<WorkspaceRow>();
    return results.map(workspaceOf);
  }

  /** Forget a workspace, with its memberships, invitations, agents and places. Its object is emptied apart. */
  async deleteWorkspace(id: string): Promise<void> {
    await this.db.prepare(`DELETE FROM workspaces WHERE id = ?`).bind(id).run();
  }

  // The people of a workspace.

  /** The people in a workspace: the Owners first, then by when they joined. */
  async members(workspaceId: string): Promise<MemberView[]> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.email, p.name, p.last_seen_at, m.role, m.created_at, m.invited_by FROM memberships m
         JOIN people p ON p.id = m.person_id
         WHERE m.workspace_id = ? ORDER BY m.role = 'member', m.created_at, p.id`,
      )
      .bind(workspaceId)
      .all<{
        id: string;
        email: string | null;
        name: string | null;
        last_seen_at: number | null;
        role: Role;
        created_at: number;
        invited_by: string | null;
      }>();
    return results.map((row) => ({
      personId: row.id,
      email: row.email,
      name: personName(row, row.role),
      role: row.role,
      since: row.created_at,
      lastSeenAt: row.last_seen_at,
      invitedBy: row.invited_by,
    }));
  }

  /** The people asked to join a workspace who have not signed in yet, oldest first. */
  async invitations(workspaceId: string): Promise<InvitationView[]> {
    // Ended invitations are listed too, so that an Owner sees that one ended and can ask the address again.
    const { results } = await this.db
      .prepare(`SELECT * FROM invitations WHERE workspace_id = ? ORDER BY created_at, id`)
      .bind(workspaceId)
      .all<InvitationRow>();
    return results.map(invitationOf);
  }

  /**
   * How many people a person invited since a moment, in every workspace: the invitations still waiting and the
   * memberships they brought, which an invitation becomes when its person signs in. An invitation asked again counts
   * from when it was last asked.
   */
  async invitationsSentSince(personId: string, since: number): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM invitations WHERE invited_by = ?1 AND created_at > ?2)
              + (SELECT COUNT(*) FROM memberships WHERE invited_by = ?1 AND created_at > ?2)
              + (SELECT COUNT(*) FROM cloud_invitations WHERE invited_by = ?1 AND created_at > ?2) AS sent`,
      )
      .bind(personId, since)
      .first<{ sent: number }>();
    return row?.sent ?? 0;
  }

  /**
   * Ask someone to join a workspace. A person Catervas already knows by that address joins at once; anyone else is
   * kept as an invitation until they first sign in, for seven days. Asking again changes the role and starts the
   * seven days afresh.
   */
  async invite(
    workspaceId: string,
    email: string,
    role: Role,
    invitedBy: string,
    at = Date.now(),
  ): Promise<{ joined: string } | { invitation: InvitationView }> {
    const address = sameEmail(email);
    if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw new CatervasError(400, "That is not an email address.");
    const known = await this.db.prepare(`SELECT id FROM people WHERE email = ?`).bind(address).first<{ id: string }>();
    if (known) {
      const { meta } = await this.db
        .prepare(`INSERT OR IGNORE INTO memberships (workspace_id, person_id, role, created_at, invited_by) VALUES (?, ?, ?, ?, ?)`)
        .bind(workspaceId, known.id, role, at, invitedBy)
        .run();
      if (meta.changes === 0) throw new CatervasError(409, `${address} is already in this workspace.`);
      return { joined: known.id };
    }
    const row = await this.db
      .prepare(
        `INSERT INTO invitations (id, workspace_id, email, role, invited_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, email) DO UPDATE SET role = excluded.role, invited_by = excluded.invited_by,
           created_at = excluded.created_at, expires_at = excluded.expires_at
         RETURNING *`,
      )
      .bind(newId("inv"), workspaceId, address, role, invitedBy, at, at + INVITATION_LASTS)
      .first<InvitationRow>();
    return { invitation: invitationOf(row!) };
  }

  /** Take back an invitation. False when there was none by that id in the workspace. */
  async cancelInvitation(workspaceId: string, id: string): Promise<boolean> {
    const { meta } = await this.db.prepare(`DELETE FROM invitations WHERE workspace_id = ? AND id = ?`).bind(workspaceId, id).run();
    return meta.changes > 0;
  }

  /** Change a person's role. The last Owner of a workspace cannot be made a Member. */
  async setRole(workspaceId: string, personId: string, role: Role): Promise<void> {
    const { meta } = await this.db
      .prepare(
        `UPDATE memberships SET role = ?1 WHERE workspace_id = ?2 AND person_id = ?3
         AND NOT (role = 'owner' AND ?1 = 'member'
                  AND (SELECT COUNT(*) FROM memberships WHERE workspace_id = ?2 AND role = 'owner') = 1)`,
      )
      .bind(role, workspaceId, personId)
      .run();
    if (meta.changes > 0) return;
    if ((await this.roleIn(workspaceId, personId)) === undefined) throw new CatervasError(404, "That person is not in this workspace.");
    throw new CatervasError(409, "This is the workspace's last Owner. Make someone else an Owner first.");
  }

  /** Take a person out of a workspace. The last Owner cannot be removed. */
  async removeMember(workspaceId: string, personId: string): Promise<void> {
    const { meta } = await this.db
      .prepare(
        `DELETE FROM memberships WHERE workspace_id = ?1 AND person_id = ?2
         AND NOT (role = 'owner' AND (SELECT COUNT(*) FROM memberships WHERE workspace_id = ?1 AND role = 'owner') = 1)`,
      )
      .bind(workspaceId, personId)
      .run();
    if (meta.changes > 0) return;
    if ((await this.roleIn(workspaceId, personId)) === undefined) throw new CatervasError(404, "That person is not in this workspace.");
    throw new CatervasError(409, "This is the workspace's last Owner, so they cannot be removed. Make someone else an Owner first.");
  }

  // Each workspace's agents.

  async addAgent(workspaceId: string, agentId: string, name: string, at = Date.now()): Promise<void> {
    await this.db
      .prepare(`INSERT INTO agents (id, workspace_id, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name`)
      .bind(agentId, workspaceId, name, at)
      .run();
  }

  async removeAgent(agentId: string): Promise<void> {
    await this.db.prepare(`DELETE FROM agents WHERE id = ?`).bind(agentId).run();
  }

  /** A workspace's agents, oldest first. */
  async agentsOf(workspaceId: string): Promise<{ id: string; name: string }[]> {
    const { results } = await this.db
      .prepare(`SELECT id, name FROM agents WHERE workspace_id = ? ORDER BY created_at, id`)
      .bind(workspaceId)
      .all<{ id: string; name: string }>();
    return results;
  }

  /** The workspace an agent is in, or undefined when there is no such agent. */
  async workspaceOfAgent(agentId: string): Promise<string | undefined> {
    const row = await this.db.prepare(`SELECT workspace_id FROM agents WHERE id = ?`).bind(agentId).first<{ workspace_id: string }>();
    return row?.workspace_id;
  }

  // Where each thing a call can name by its id alone is.

  /** Keep the workspace of things a workspace's object has made. Things already kept are left as they are. */
  async notePlaces(workspaceId: string, places: { id: string; kind: PlaceKind }[]): Promise<void> {
    if (places.length === 0) return;
    await this.db.batch(
      places.map((place) =>
        this.db.prepare(`INSERT OR IGNORE INTO places (id, kind, workspace_id) VALUES (?, ?, ?)`).bind(place.id, place.kind, workspaceId),
      ),
    );
  }

  /** The workspace of a thing of this kind, or undefined when none is kept. */
  async placeOf(kind: PlaceKind, id: string): Promise<string | undefined> {
    const row = await this.db
      .prepare(`SELECT workspace_id FROM places WHERE id = ? AND kind = ?`)
      .bind(id, kind)
      .first<{ workspace_id: string }>();
    return row?.workspace_id;
  }
}

interface PersonRow {
  id: string;
  email: string | null;
  name: string | null;
  created_at: number;
  last_seen_at: number | null;
}

interface InvitationRow {
  id: string;
  workspace_id: string;
  email: string;
  role: Role;
  invited_by: string;
  created_at: number;
  expires_at: number | null;
}

interface WorkspaceRow {
  spec: string;
  created_at: number;
}

function personOf(row: PersonRow): PersonRecord {
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

function invitationOf(row: InvitationRow): InvitationView {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    invitedBy: row.invited_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? row.created_at + INVITATION_LASTS,
  };
}

function workspaceOf(row: WorkspaceRow): WorkspaceEntry {
  return { spec: GroupSpec.parse(JSON.parse(row.spec)), createdAt: row.created_at };
}
