import { DEFAULT_OWNER, GroupSpec } from "@catervas/core";
import { checkedOnce } from "./checked-once.js";
import type { SqlDatabase } from "./sql.js";
import type { GitHubAccount } from "./github.js";
import type {
  HarnessAccount,
} from "./store.js";

const readSpec = checkedOnce((value) => GroupSpec.parse(value));

/**
 * Account data: what belongs to the person and lists their workspaces, rather than to one workspace or one
 * agent. These are the named accounts, and the workspaces themselves.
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
    return rows.map((row) => ({ spec: readSpec(row.spec), createdAt: row.created_at }));
  }

  /** One group by its id, or null when there is none. */
  getGroup(id: string): { spec: GroupSpec; createdAt: number } | null {
    const row = this.db.prepare(`SELECT spec, created_at FROM groups WHERE id = ?`).get(id) as { spec: string; created_at: number } | undefined;
    return row ? { spec: readSpec(row.spec), createdAt: row.created_at } : null;
  }

  /** Save a group, new or changed. */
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
        // Nothing reads this row now. An earlier release shows a workspace only to its members, and an update can go
        // back to that release. An owner named as earlier builds wrote it, such as "local", is this Catervas's one owner.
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
}
