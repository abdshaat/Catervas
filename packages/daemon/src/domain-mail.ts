import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type WebSocket from "ws";
import { CLOUDFLARE_MAIL_HOST, CLOUDFLARE_SCOPES, CloudflareApi, cloudflareSender, type CloudflareSend, type CloudflareZone } from "./cloudflare-api.js";
import { CatervasError } from "./errors.js";
import { parseMail, type ParsedMail } from "./mail-parse.js";
import type { ConnectorSignIn } from "./oauth.js";
import type { Store } from "./store.js";
import type { DomainEmailRow, MailAliasRow, MailBoxRow, MailDestinationRow, MailDomainRow } from "./store-workspace.js";
import type { Secrets } from "./vault.js";

/*
 * Email with a workspace's own domains (owner, 5 December 2026; changed 8 December 2026). An Owner signs the workspace
 * in to their own Cloudflare account, where the DNS of the domain already is, through Catervas's sign-in relay.
 * Catervas then:
 *
 * 1. makes the workspace's mailbox at the Catervas mail Worker (mail.catervas.com), one Worker in Catervas's own
 *    Cloudflare account for every workspace, and gets the workspace's Catervas address, in+<tag>@in.catervas.com, with
 *    a key only this workspace holds;
 * 2. adds that address as a forward address of the person's account. Cloudflare sends a confirmation email to it,
 *    which arrives in the mailbox; Catervas shows its link, and the person opens it once, because Cloudflare's check
 *    for robots keeps a program from opening it;
 * 3. switches on Cloudflare's email service (Email Routing) for each domain the Owner adds, which writes the domain's
 *    mail records itself; and
 * 4. makes one Email Routing rule for each alias, which forwards the alias's mail to the Catervas address.
 *
 * The Worker keeps each email in the workspace's mailbox, with the alias it was sent to, and tells Catervas at once
 * over a WebSocket. Catervas fetches the email, keeps it in the workspace's database, and deletes it from the mailbox.
 * While Catervas is offline the mailbox keeps the email, for 30 days at most. So the mail passes through Catervas's
 * Worker, and the person's sign-in needs no permission for Workers: the owner refused "Workers Admin" for everyone,
 * which placing a program in the person's account needed.
 *
 * The Cloudflare sign-in belongs to the workspace, as the Outlook mailbox's does: it is kept under the connector name
 * "email-cloudflare" with the workspace's id as its holder, which no agent has. Only an Owner reaches it (access.ts),
 * and no agent tool ever uses it. Mail keeps arriving when the sign-in ends, because the mailbox needs only its own
 * key; only adding or changing domains and aliases needs the sign-in.
 *
 * Agents read the mail of the aliases an Owner lets them read, through the workspace connection (email-mcp.ts).
 *
 * Catervas Cloud has no part that runs all the time, so it keeps no connection open. There the mailbox sends a notice
 * of each new email to an address of the cloud instead (`push`), and the cloud collects the email then. It also
 * collects what waits when a domain is added and, at most once a minute, when the Email section of Settings is opened, in case a
 * notice did not arrive.
 */

/** Where the Catervas mail Worker answers. CATERVAS_MAIL_URL changes it, for a test copy. */
export const CATERVAS_MAIL_URL = process.env.CATERVAS_MAIL_URL || "https://mail.catervas.com";

/** The start of every confirmation link Cloudflare sends for a new forward address. */
const CONFIRM_LINK = /https:\/\/dash\.cloudflare\.com\/email_fwdr\/verify\?token=[A-Za-z0-9_-]{20,600}/;

/** The connector name the workspace's Cloudflare sign-in is kept under. */
export const CLOUDFLARE_CONNECTOR = "email-cloudflare";

/** Cloudflare allows 200 Email Routing rules on each domain, and Catervas makes one for each alias. */
export const MOST_ALIASES = 200;

const PAGE = 50;
/** How often Catervas says it is still there, so that a connection that died unnoticed is found. */
const PING_MS = 30_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 5 * 60_000;
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

export interface DomainAliasView {
  id: string;
  address: string;
  /** The agents that may read this alias's mail; null for every agent of the workspace. */
  readers: string[] | null;
  total: number;
  unread: number;
}

export interface MailDomainView {
  id: string;
  name: string;
  status: MailDomainRow["status"];
  note: string | null;
  accountName: string;
  /** True while Catervas is connected to the workspace's mailbox at the Catervas mail Worker. */
  live: boolean;
  /**
   * While the person has not confirmed the workspace's Catervas address in this domain's Cloudflare account: the
   * address, and Cloudflare's confirmation link once it arrived. Null once confirmed.
   */
  confirm: { address: string; link: string | null } | null;
  aliases: DomainAliasView[];
}

export interface DomainMailView {
  groupId: string;
  /** Whether this copy of Catervas can sign in to Cloudflare: catervas.com offers Catervas's Cloudflare app. */
  offered: boolean;
  signedIn: boolean;
  /** True when the sign-in stopped being accepted by itself, so that an Owner has to sign in again. */
  ended: boolean;
  domains: MailDomainView[];
}

export interface DomainEmailSummary {
  id: string;
  address: string;
  from: { name: string | null; email: string | null };
  subject: string;
  receivedAt: number;
  preview: string;
  unread: boolean;
  attachments: number;
}

export interface DomainEmailView extends DomainEmailSummary {
  to: Array<{ name: string | null; email: string }>;
  cc: Array<{ name: string | null; email: string }>;
  sentAt: number | null;
  text: string;
  attachmentList: Array<{ name: string; type: string; size: number }>;
}

export interface DomainEmailList {
  emails: DomainEmailSummary[];
  /** Pass as `before` for the next page; null when this was the last. */
  next: number | null;
}

/** One live connection to a workspace's mailbox at the Catervas mail Worker. */
interface Link {
  box: MailBoxRow;
  socket: WebSocket | null;
  live: boolean;
  retryMs: number;
  retry: NodeJS.Timeout | null;
  ping: NodeJS.Timeout | null;
  collecting: Promise<void> | null;
  again: boolean;
  closed: boolean;
}

export interface DomainMailOptions {
  signIn: ConnectorSignIn;
  vault: Secrets;
  store: Store;
  /** Whether catervas.com offers Catervas's Cloudflare app now. */
  offered: () => Promise<boolean>;
  /** How Catervas reaches Cloudflare's API with the workspace's sign-in; tests give a stand-in. */
  cloudflare?: (groupId: string) => CloudflareSend;
  /** How Catervas reaches the Catervas mail Worker and Cloudflare over HTTP; tests give a stand-in. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Where the Catervas mail Worker answers; tests give a stand-in's address. */
  mailUrl?: string;
  /**
   * How Catervas opens a WebSocket to the workspace's mailbox. The daemon gives the `ws` one, and tests a stand-in.
   * Left out, as in the cloud, no connection is opened.
   */
  socket?: (url: string, key: string) => WebSocket;
  /**
   * The address of this Catervas where the mailbox sends a notice of each new email, for one workspace, with a secret
   * token in it. Given where Catervas keeps no connection open (the cloud); then `socket` is not used.
   */
  push?: (groupId: string, token: string) => string;
  /** Keep the host running until work started in the background has ended (the cloud's objects). */
  keepAlive?: (work: Promise<unknown>) => void;
  /**
   * The most bytes one kept email's row may hold. A cloud object's database takes rows of 2 MB at most, so there a
   * larger email is kept without its raw form, and its text is cut. Left out, as on a computer, every email is whole.
   */
  mostRowBytes?: number;
  now?: () => number;
}

/** In push mode, how long after one look at the waiting mail the Email section of Settings's opening looks again. */
const LOOK_AGAIN_MS = 60_000;
/** How long after one look at an unconfirmed forward address the Email section of Settings's opening looks again. */
const CONFIRM_AGAIN_MS = 20_000;

/**
 * "changed" for anything the Email section of Settings shows, and "arrived" only when new mail was kept, which wakes the jobs that
 * watch an address (email-jobs.ts).
 */
export class DomainMail extends EventEmitter<{ changed: [groupId: string]; arrived: [groupId: string] }> {
  private readonly links = new Map<string, Link>();
  /** In push mode, when each workspace's mailbox was last looked at. */
  private readonly looked = new Map<string, number>();
  /** When each workspace's unconfirmed forward addresses were last looked at in Cloudflare. */
  private readonly confirmLooked = new Map<string, number>();
  private readonly mailUrl: string;
  /** The workspaces adding a domain now, whose confirmation email can arrive before its forward address is saved. */
  private readonly adding = new Set<string>();
  private readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly now: () => number;
  private stopped = false;

  constructor(private readonly options: DomainMailOptions) {
    super();
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.mailUrl = (options.mailUrl ?? CATERVAS_MAIL_URL).replace(/\/$/, "");
  }

  /** True when this connector name is a workspace's Cloudflare sign-in for its email domains. */
  static isConnector(connector: string): boolean {
    return connector === CLOUDFLARE_CONNECTOR;
  }

  /** Connect to every workspace's mailbox, as Catervas starts. */
  start(): void {
    for (const box of this.options.store.allMailBoxes()) this.connect(box);
  }

  /** Close every connection, as Catervas stops. */
  stop(): void {
    this.stopped = true;
    for (const link of this.links.values()) this.close(link);
    this.links.clear();
  }

  /* ---------- The view ---------- */

  async view(groupId: string): Promise<DomainMailView> {
    if (this.options.push) this.lookSoon(groupId);
    const signedIn = this.options.signIn.isSignedIn(groupId, CLOUDFLARE_CONNECTOR);
    if (signedIn) this.confirmSoon(groupId);
    const box = this.options.store.mailBox(groupId);
    const destinations = new Map(this.options.store.mailDestinations(groupId).map((each) => [each.accountId, each]));
    const legacy = new Map(this.options.store.mailReceivers(groupId).map((each) => [each.accountId, each]));
    const counts = new Map(this.options.store.domainEmailCounts(groupId).map((each) => [each.address, each]));
    const aliases = this.options.store.mailAliases(groupId);
    const live = box !== null && (this.options.push ? true : this.links.get(groupId)?.live === true);
    return {
      groupId,
      offered: await this.options.offered().catch(() => false),
      signedIn,
      ended: !signedIn && this.options.signIn.hasLapsed(groupId, CLOUDFLARE_CONNECTOR),
      domains: this.options.store.mailDomains(groupId).map((domain) => {
        const destination = destinations.get(domain.accountId);
        // A domain set up the earlier way, with a receiving program in the person's account, which Catervas no longer
        // collects from.
        const earlier = !destination && legacy.has(domain.accountId);
        return {
          id: domain.id,
          name: domain.name,
          status: earlier ? "problem" : domain.status,
          note: earlier ? "This domain uses Catervas's earlier way of receiving email. Remove it and add it again." : domain.note,
          accountName: destination?.accountName ?? legacy.get(domain.accountId)?.accountName ?? domain.accountId,
          live,
          confirm: destination && !destination.verifiedAt && box ? { address: box.address, link: destination.confirmLink } : null,
          aliases: aliases
            .filter((alias) => alias.domainId === domain.id)
            .map((alias) => ({
              id: alias.id,
              address: alias.address,
              readers: alias.readers,
              total: counts.get(alias.address)?.total ?? 0,
              unread: counts.get(alias.address)?.unread ?? 0,
            })),
        };
      }),
    };
  }

  /* ---------- The Cloudflare sign-in ---------- */

  /** Start the workspace's Cloudflare sign-in. Answers with the page to open. */
  async begin(groupId: string): Promise<string> {
    if (!(await this.options.offered().catch(() => false))) {
      throw new CatervasError(503, "Cloudflare sign-in is not ready on catervas.com yet.");
    }
    return this.options.signIn.begin(groupId, CLOUDFLARE_CONNECTOR, { url: "https://api.cloudflare.com/", cloudflare: { scopes: [...CLOUDFLARE_SCOPES] } });
  }

  /** The sign-in finished. */
  completed(groupId: string): void {
    this.emit("changed", groupId);
  }

  /** Forget the Cloudflare sign-in. Mail keeps arriving; domains and aliases cannot change until an Owner signs in again. */
  async signOut(groupId: string): Promise<DomainMailView> {
    await this.options.signIn.signOut(groupId, CLOUDFLARE_CONNECTOR);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** The domains of the signed-in Cloudflare account, for the person to choose from. */
  async zones(groupId: string): Promise<CloudflareZone[]> {
    return this.api(groupId).zones();
  }

  /* ---------- Domains ---------- */

  /**
   * Add a domain, or a subdomain of a domain in the signed-in account. A name that already receives mail elsewhere is
   * refused, because Cloudflare's email service would replace its mail records and that mail would stop.
   */
  async addDomain(groupId: string, given: string): Promise<DomainMailView> {
    const name = given.trim().toLowerCase().replace(/\.$/, "");
    if (!HOSTNAME.test(name)) throw new CatervasError(400, "Type a domain name, such as acme.com or agents.acme.com.");
    if (this.options.store.mailDomains(groupId).some((domain) => domain.name === name)) {
      throw new CatervasError(409, `${name} is already one of this workspace's domains.`);
    }
    const api = this.api(groupId);
    const zone = (await api.zones())
      .filter((each) => name === each.name || name.endsWith(`.${each.name}`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!zone) {
      throw new CatervasError(404, `${name} is not in the Cloudflare account you signed in to. Add it to that account first, or sign in to the account that holds it.`);
    }
    const elsewhere = (await api.mailRecords(zone.id, name)).filter((record) => !CLOUDFLARE_MAIL_HOST.test(record.content));
    if (elsewhere.length > 0) {
      const hosts = [...new Set(elsewhere.map((record) => record.content))].slice(0, 3).join(", ");
      throw new CatervasError(
        409,
        `${name} already receives mail through ${hosts}. Cloudflare's email service would replace those records, and that mail would stop. ` +
          `Use a subdomain instead, such as agents.${name}.`,
      );
    }
    this.adding.add(groupId);
    try {
      const box = await this.ensureMailBox(groupId);
      await this.ensureDestination(groupId, api, zone, box);
    } finally {
      this.adding.delete(groupId);
    }
    // The confirmation email can be in the mailbox already.
    const link = this.links.get(groupId);
    if (link) this.background(this.collect(link));
    await api.enableRouting(zone.id, name);
    const domain: MailDomainRow = {
      id: `mdom_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      groupId,
      accountId: zone.accountId,
      zoneId: zone.id,
      name,
      status: "setting-up",
      note: null,
      createdAt: this.now(),
    };
    this.options.store.addMailDomain(domain);
    await this.checkDomain(api, domain);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** Look again at the mail records of the domains still setting up, and say which are ready. */
  async check(groupId: string): Promise<DomainMailView> {
    const waiting = this.options.store.mailDomains(groupId).filter((domain) => domain.status !== "ready");
    const unconfirmed = this.options.store.mailDestinations(groupId).filter((each) => !each.verifiedAt);
    if (waiting.length > 0 || unconfirmed.length > 0) {
      const api = this.api(groupId);
      for (const domain of waiting) await this.checkDomain(api, domain);
      await this.checkConfirmed(groupId, api);
      this.emit("changed", groupId);
    }
    return this.view(groupId);
  }

  /** Ask Cloudflare whether the person opened the confirmation link of each forward address still waiting for it. */
  private async checkConfirmed(groupId: string, api: CloudflareApi): Promise<boolean> {
    let changed = false;
    for (const each of this.options.store.mailDestinations(groupId).filter((row) => !row.verifiedAt)) {
      const found = await api.destination(each.accountId, each.destinationId);
      if (found?.verified) {
        this.options.store.saveMailDestination({ ...each, verifiedAt: found.verified, confirmLink: null });
        changed = true;
      }
    }
    return changed;
  }

  /** While a forward address waits for its confirmation, look in Cloudflare at most every 20 seconds, as the Email section of Settings shows. */
  private confirmSoon(groupId: string): void {
    if (!this.options.store.mailDestinations(groupId).some((each) => !each.verifiedAt)) return;
    const now = this.now();
    if (now - (this.confirmLooked.get(groupId) ?? 0) < CONFIRM_AGAIN_MS) return;
    this.confirmLooked.set(groupId, now);
    this.background(
      (async () => {
        if (await this.checkConfirmed(groupId, this.api(groupId))) this.emit("changed", groupId);
      })().catch(() => {
        // Looked at again at the next view.
      }),
    );
  }

  private async checkDomain(api: CloudflareApi, domain: MailDomainRow): Promise<void> {
    try {
      const records = await api.mailRecords(domain.zoneId, domain.name);
      const ready = records.length > 0 && records.every((record) => CLOUDFLARE_MAIL_HOST.test(record.content));
      this.options.store.setMailDomainStatus(domain.id, ready ? "ready" : "setting-up", null);
    } catch (error) {
      this.options.store.setMailDomainStatus(domain.id, "problem", (error as Error).message.slice(0, 300));
    }
  }

  /**
   * Remove a domain: the rules Catervas made for its aliases, and the mail kept of them. Cloudflare's email service
   * stays on for the domain, as switching it off could change records the person relies on. When no domain of the
   * workspace uses the account any more, Catervas removes the workspace's forward address from it; Cloudflare keeps an
   * address that was added only minutes ago, which then leads nowhere. When the workspace has no domain left, its
   * mailbox at the Catervas mail Worker goes too.
   */
  async removeDomain(groupId: string, domainId: string): Promise<DomainMailView> {
    const domain = this.domainOf(groupId, domainId);
    const api = this.api(groupId);
    for (const alias of this.options.store.mailAliases(groupId).filter((each) => each.domainId === domain.id)) {
      await api.removeRule(domain.zoneId, alias.ruleId);
      this.options.store.deleteMailAlias(alias.id);
      this.options.store.deleteDomainEmailsOf(groupId, alias.address);
    }
    this.options.store.deleteMailDomain(domain.id);
    const left = this.options.store.mailDomains(groupId);
    if (!left.some((each) => each.accountId === domain.accountId)) {
      const destination = this.options.store.mailDestinations(groupId).find((each) => each.accountId === domain.accountId);
      if (destination) {
        await api.removeDestination(destination.accountId, destination.destinationId);
        this.options.store.deleteMailDestination(groupId, destination.accountId);
      }
      // A receiving program placed the earlier way stays, idle; the person can delete it in Cloudflare.
      this.options.store.deleteMailReceiver(groupId, domain.accountId);
    }
    if (left.length === 0) await this.removeMailBox(groupId);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /* ---------- Aliases ---------- */

  async addAlias(groupId: string, domainId: string, given: { name: string; readers: string[] | null }): Promise<DomainMailView> {
    const domain = this.domainOf(groupId, domainId);
    const local = given.name.trim().toLowerCase();
    if (!LOCAL_PART.test(local)) {
      throw new CatervasError(400, "Use letters, digits, dots, dashes or plus signs for the alias, such as support or billing.");
    }
    const address = `${local}@${domain.name}`;
    const aliases = this.options.store.mailAliases(groupId);
    if (aliases.some((alias) => alias.address === address)) throw new CatervasError(409, `${address} is already an alias.`);
    if (aliases.filter((alias) => alias.domainId === domain.id).length >= MOST_ALIASES) {
      throw new CatervasError(409, `A domain can have at most ${MOST_ALIASES} aliases, which is Cloudflare's limit of rules for each domain.`);
    }
    const box = this.options.store.mailBox(groupId);
    const destination = this.options.store.mailDestinations(groupId).find((each) => each.accountId === domain.accountId);
    if (!box || !destination) throw new CatervasError(409, "This domain uses Catervas's earlier way of receiving email. Remove it and add it again.");
    const api = this.api(groupId);
    if (!destination.verifiedAt && !(await this.checkConfirmed(groupId, api))) {
      throw new CatervasError(409, `Open Cloudflare's confirmation link for ${box.address} first, in the Email section of the workspace's Settings. Then add the alias.`);
    }
    // An address the person already routes in Cloudflare, such as to their own mailbox, is never taken over.
    if ((await api.ruleAddresses(domain.zoneId)).some((rule) => rule.address === address)) {
      throw new CatervasError(409, `${address} already has a rule in Cloudflare that Catervas did not make. Catervas leaves it as it is. Remove that rule in Cloudflare first, or choose another name.`);
    }
    const ruleId = await api.addRule(domain.zoneId, address, box.address);
    const row: MailAliasRow = {
      id: `mali_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      groupId,
      domainId: domain.id,
      address,
      ruleId,
      readers: given.readers === null ? null : [...new Set(given.readers)],
      createdAt: this.now(),
    };
    this.options.store.addMailAlias(row);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** Change which agents may read an alias's mail. Needs no Cloudflare sign-in. */
  setReaders(groupId: string, aliasId: string, readers: string[] | null): Promise<DomainMailView> {
    this.aliasOf(groupId, aliasId);
    this.options.store.setMailAliasReaders(aliasId, readers === null ? null : [...new Set(readers)]);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** Remove an alias: its Cloudflare rule, so that its mail is refused from now on, and the mail kept of it. */
  async removeAlias(groupId: string, aliasId: string): Promise<DomainMailView> {
    const alias = this.aliasOf(groupId, aliasId);
    const domain = this.domainOf(groupId, alias.domainId);
    await this.api(groupId).removeRule(domain.zoneId, alias.ruleId);
    this.options.store.deleteMailAlias(alias.id);
    this.options.store.deleteDomainEmailsOf(groupId, alias.address);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** An agent was removed: it reads no alias any more. */
  forgetAgent(groupId: string, agentId: string): void {
    for (const alias of this.options.store.mailAliases(groupId)) {
      if (alias.readers?.includes(agentId)) this.options.store.setMailAliasReaders(alias.id, alias.readers.filter((each) => each !== agentId));
    }
  }

  /** A workspace was deleted: close its connection. Its rows go with it; its mailbox empties itself within 30 days. */
  forget(groupId: string): void {
    this.disconnect(groupId);
  }

  /* ---------- Reading mail ---------- */

  /**
   * The emails of one alias, or of every alias with "all", newest first. Since 13 December 2026 a person reads no
   * mail in Catervas; this stays for Catervas's own checks and tests.
   */
  list(groupId: string, alias: string, options: { before?: number; search?: string } = {}): DomainEmailList {
    const addresses = alias === "all" ? this.options.store.mailAliases(groupId).map((each) => each.address) : [this.aliasOf(groupId, alias).address];
    return this.page(groupId, addresses, options);
  }

  /* ---------- What agents read ---------- */

  /** The aliases an agent may read. */
  agentAliases(groupId: string, agentId: string): string[] {
    return this.options.store
      .mailAliases(groupId)
      .filter((alias) => alias.readers === null || alias.readers.includes(agentId))
      .map((alias) => alias.address);
  }

  agentList(groupId: string, agentId: string, address: string | null, options: { before?: number; search?: string } = {}): DomainEmailList {
    const allowed = this.agentAliases(groupId, agentId);
    if (allowed.length === 0) throw new CatervasError(403, "No alias of this workspace's own domains is open to you. An Owner chooses which agents read each alias, in the Email section of the workspace's Settings.");
    const wanted = address === null ? allowed : [address.trim().toLowerCase()];
    if (wanted.some((each) => !allowed.includes(each))) {
      throw new CatervasError(403, `You may read only these aliases: ${allowed.join(", ")}.`);
    }
    return this.page(groupId, wanted, options);
  }

  /** One email for an agent. An agent's reading does not mark it read for the person. */
  agentRead(groupId: string, agentId: string, id: string): DomainEmailView {
    const row = this.options.store.domainEmail(groupId, id);
    if (!row || !this.agentAliases(groupId, agentId).includes(row.address)) throw new CatervasError(404, "No email with this id is open to you.");
    return whole(row);
  }

  private page(groupId: string, addresses: string[], options: { before?: number; search?: string }): DomainEmailList {
    const rows = this.options.store.domainEmails(groupId, addresses, { limit: PAGE + 1, before: options.before, search: options.search });
    const more = rows.length > PAGE;
    const shown = rows.slice(0, PAGE);
    return { emails: shown.map(summary), next: more ? shown[shown.length - 1]!.receivedAt : null };
  }

  /* ---------- The mailbox at the Catervas mail Worker ---------- */

  /** The workspace's mailbox, made at its first domain. Its key and push token stay in the vault. */
  private async ensureMailBox(groupId: string): Promise<MailBoxRow> {
    const kept = this.options.store.mailBox(groupId);
    if (kept && this.options.vault.get(boxKey(groupId))) return kept;
    let token: string | null = null;
    if (this.options.push) {
      token = randomBytes(24).toString("base64url");
      this.options.vault.set(pushKey(groupId), token);
    }
    let answer: Response;
    try {
      answer = await this.fetch(`${this.mailUrl}/mailboxes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(token && this.options.push ? { push: this.options.push(groupId, token) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new CatervasError(502, "Catervas could not reach its mail service. Try again in a moment.");
    }
    if (!answer.ok) throw new CatervasError(502, `Catervas's mail service did not make a mailbox (status ${answer.status}). Try again in a moment.`);
    const made = (await answer.json()) as { tag?: unknown; address?: unknown; key?: unknown };
    if (typeof made.tag !== "string" || typeof made.address !== "string" || typeof made.key !== "string") {
      throw new CatervasError(502, "Catervas's mail service answered without a mailbox.");
    }
    this.options.vault.set(boxKey(groupId), made.key);
    const box: MailBoxRow = { groupId, tag: made.tag, address: made.address.toLowerCase(), createdAt: this.now() };
    this.options.store.saveMailBox(box);
    this.disconnect(groupId);
    this.connect(box);
    return box;
  }

  /** Remove the workspace's mailbox, with any email still in it. */
  private async removeMailBox(groupId: string): Promise<void> {
    const box = this.options.store.mailBox(groupId);
    if (!box) return;
    const key = this.options.vault.get(boxKey(groupId));
    this.disconnect(groupId);
    if (key) {
      await this.fetch(`${this.boxUrl(box)}/`, { method: "DELETE", headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    }
    this.options.store.deleteMailBox(groupId);
    this.options.vault.removePrefix(`group/${groupId}/mail-box/`);
  }

  /**
   * The workspace's Catervas address as a forward address of the domain's Cloudflare account. An address the account
   * holds already, from an earlier domain or a removal Cloudflare refused, is used again as it is.
   */
  private async ensureDestination(groupId: string, api: CloudflareApi, zone: CloudflareZone, box: MailBoxRow): Promise<MailDestinationRow> {
    const kept = this.options.store.mailDestinations(groupId).find((each) => each.accountId === zone.accountId);
    if (kept) return kept;
    const found = (await api.destinations(zone.accountId)).find((each) => each.email === box.address) ?? (await api.addDestination(zone.accountId, box.address));
    const row: MailDestinationRow = {
      groupId,
      accountId: zone.accountId,
      accountName: zone.accountName,
      destinationId: found.id,
      verifiedAt: found.verified,
      confirmLink: null,
      createdAt: this.now(),
    };
    this.options.store.saveMailDestination(row);
    return row;
  }

  private boxUrl(box: MailBoxRow): string {
    return `${this.mailUrl}/m/${box.tag}`;
  }

  private connect(box: MailBoxRow): void {
    if (this.stopped) return;
    const link: Link = { box, socket: null, live: false, retryMs: FIRST_RETRY_MS, retry: null, ping: null, collecting: null, again: false, closed: false };
    this.links.set(box.groupId, link);
    this.open(link);
  }

  private open(link: Link): void {
    if (link.closed || this.stopped) return;
    // In push mode no connection is kept: what waits is collected once, and each notice brings the rest.
    if (this.options.push) {
      this.background(this.collect(link));
      return;
    }
    if (!this.options.socket) return;
    const secret = this.options.vault.get(boxKey(link.box.groupId));
    if (!secret) return;
    const url = `${this.boxUrl(link.box).replace(/^http/, "ws")}/socket`;
    let socket: WebSocket;
    try {
      socket = this.options.socket(url, secret);
    } catch {
      this.again(link);
      return;
    }
    link.socket = socket;
    socket.on("open", () => {
      link.live = true;
      link.retryMs = FIRST_RETRY_MS;
      link.ping = setInterval(() => {
        try {
          socket.send("ping");
        } catch {
          // The close that follows tries again.
        }
      }, PING_MS);
      link.ping.unref?.();
      this.emit("changed", link.box.groupId);
      // What arrived while Catervas was away.
      void this.collect(link);
    });
    socket.on("message", (data) => {
      const text = data.toString();
      if (text === "pong") return;
      try {
        if ((JSON.parse(text) as { type?: string }).type === "new") void this.collect(link);
      } catch {
        // Not a notice.
      }
    });
    socket.on("error", () => {
      // The close that follows tries again.
    });
    socket.on("close", () => {
      const was = link.live;
      link.live = false;
      link.socket = null;
      if (link.ping) clearInterval(link.ping);
      link.ping = null;
      if (was) this.emit("changed", link.box.groupId);
      this.again(link);
    });
  }

  private again(link: Link): void {
    if (link.closed || this.stopped || link.retry) return;
    link.retry = setTimeout(() => {
      link.retry = null;
      this.open(link);
    }, link.retryMs);
    link.retry.unref?.();
    link.retryMs = Math.min(link.retryMs * 2, LONGEST_RETRY_MS);
  }

  private disconnect(groupId: string): void {
    const link = this.links.get(groupId);
    if (!link) return;
    this.close(link);
    this.links.delete(groupId);
  }

  private close(link: Link): void {
    link.closed = true;
    if (link.retry) clearTimeout(link.retry);
    if (link.ping) clearInterval(link.ping);
    try {
      link.socket?.close();
    } catch {
      // Already closed.
    }
  }

  /** Fetch what waits in a mailbox. A notice that comes while fetching makes it look once more after. */
  private collect(link: Link): Promise<void> {
    if (link.collecting) {
      link.again = true;
      return link.collecting;
    }
    link.collecting = (async () => {
      do {
        link.again = false;
        await this.collectOnce(link).catch(() => {
          // Tried again at the next notice or the next connection.
        });
      } while (link.again && !link.closed);
    })().finally(() => {
      link.collecting = null;
    });
    return link.collecting;
  }

  /** Collect every waiting email of a workspace now. Used by the tests and after each notice. */
  async collectNow(groupId: string): Promise<void> {
    const link = this.links.get(groupId);
    if (link) await this.collect(link);
  }

  /**
   * The mailbox's notice of a new email, sent to this Catervas's push address, which holds the workspace's push token.
   * The token is compared in constant time; a wrong one is refused. Then the mailbox is collected.
   */
  async pushed(groupId: string, token: string): Promise<boolean> {
    const box = this.options.store.mailBox(groupId);
    const wanted = box ? this.options.vault.get(pushKey(groupId)) : undefined;
    if (!box || !wanted || !sameText(token, wanted)) return false;
    await this.collect(this.linkFor(box));
    return true;
  }

  /** In push mode, look at what waits in the workspace's mailbox, at most once a minute. */
  private lookSoon(groupId: string): void {
    const box = this.options.store.mailBox(groupId);
    if (!box) return;
    const now = this.now();
    if (now - (this.looked.get(groupId) ?? 0) < LOOK_AGAIN_MS) return;
    this.looked.set(groupId, now);
    this.background(this.collect(this.linkFor(box)));
  }

  /** The link of a mailbox, made without a connection where none is kept yet (push mode). */
  private linkFor(box: MailBoxRow): Link {
    const found = this.links.get(box.groupId);
    if (found) return found;
    const link: Link = { box, socket: null, live: false, retryMs: FIRST_RETRY_MS, retry: null, ping: null, collecting: null, again: false, closed: false };
    this.links.set(box.groupId, link);
    return link;
  }

  private background(work: Promise<unknown>): void {
    if (this.options.keepAlive) this.options.keepAlive(work);
    else void work;
  }

  private async collectOnce(link: Link): Promise<void> {
    const { groupId } = link.box;
    const secret = this.options.vault.get(boxKey(groupId));
    if (!secret) return;
    const url = this.boxUrl(link.box);
    const headers = { authorization: `Bearer ${secret}` };
    const listed = await this.fetch(`${url}/mail`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!listed.ok) return;
    const waiting = (await listed.json()) as Array<{ id?: unknown; to?: unknown; at?: unknown }>;
    const aliases = new Set(this.options.store.mailAliases(groupId).map((each) => each.address));
    let kept = false;
    let confirmed = false;
    for (const entry of Array.isArray(waiting) ? waiting : []) {
      if (typeof entry.id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(entry.id)) continue;
      const answer = await this.fetch(`${url}/mail/${entry.id}`, { headers, signal: AbortSignal.timeout(60_000) });
      if (!answer.ok) continue;
      const raw = new Uint8Array(await answer.arrayBuffer());
      const address = (answer.headers.get("x-to") ?? (typeof entry.to === "string" ? entry.to : "")).toLowerCase();
      const parsed = readSafely(raw);
      if (address === "cloudflare") {
        // Cloudflare's own email: the confirmation of a forward address. Its link is shown on the Email section of Settings, not kept
        // as an email. It can arrive before Catervas saved the address it confirms; then it waits in the mailbox, and
        // the next look takes it.
        const taken = this.keepConfirmLink(groupId, parsed.text);
        if (taken === "early") continue;
        confirmed = confirmed || taken === "kept";
      } else if (aliases.has(address)) {
        this.keep(groupId, entry.id, address, raw, parsed, Number(answer.headers.get("x-at") ?? entry.at), answer.headers.get("x-from"));
        kept = true;
      }
      // Email for an alias the workspace no longer has is dropped. Each email leaves the mailbox once it was read here;
      // one kept twice is kept once, by its id.
      await this.fetch(`${url}/mail/${entry.id}`, { method: "DELETE", headers, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    }
    if (kept || confirmed) this.emit("changed", groupId);
    if (kept) this.emit("arrived", groupId);
  }

  /**
   * Keep the link of Cloudflare's confirmation email for the forward addresses still waiting for it. The link must be
   * Cloudflare's own, so that nobody else's email can put another link on the Email section of Settings, and it is shown only while
   * Cloudflare still says the address is not confirmed.
   */
  private keepConfirmLink(groupId: string, text: string): "kept" | "early" | "none" {
    const link = text.match(CONFIRM_LINK)?.[0];
    if (!link) return "none";
    const waiting = this.options.store.mailDestinations(groupId).filter((row) => !row.verifiedAt);
    if (waiting.length === 0) return this.adding.has(groupId) ? "early" : "none";
    for (const each of waiting) this.options.store.saveMailDestination({ ...each, confirmLink: link });
    return "kept";
  }

  private keep(groupId: string, remoteId: string, address: string, raw: Uint8Array, parsed: ParsedMail, at: number, from: string | null): void {
    const most = this.options.mostRowBytes;
    // Where rows are small, the raw form of a large email is left out (nothing reads it back yet), and the text is
    // cut to a size that fits even when every character takes three bytes.
    const keptRaw = most !== undefined && raw.byteLength > most / 2 ? new Uint8Array(0) : raw;
    const room = most === undefined ? Infinity : Math.floor((most - keptRaw.byteLength) / 4);
    const text = parsed.text.length > room ? `${parsed.text.slice(0, room)}\n\n(Catervas kept only the start of this long email.)` : parsed.text;
    this.options.store.addDomainEmail({
      id: `dmail_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      groupId,
      remoteId,
      address,
      messageId: parsed.messageId,
      fromName: parsed.from?.name ?? null,
      fromEmail: parsed.from?.email ?? (from || null),
      recipients: { to: parsed.to, cc: parsed.cc },
      subject: parsed.subject,
      sentAt: parsed.date,
      receivedAt: Number.isFinite(at) && at > 0 ? at : this.now(),
      text,
      attachments: parsed.attachments,
      unread: true,
      raw: keptRaw,
    });
  }

  /* ---------- Helpers ---------- */

  private api(groupId: string): CloudflareApi {
    if (!this.options.signIn.isSignedIn(groupId, CLOUDFLARE_CONNECTOR)) {
      throw new CatervasError(409, "Sign in to Cloudflare first, in the Email section of the workspace's Settings.");
    }
    const send =
      this.options.cloudflare?.(groupId) ??
      cloudflareSender(async (forceRenew) => {
        const token = await this.options.signIn.accessToken(groupId, CLOUDFLARE_CONNECTOR, forceRenew);
        if (!token) {
          this.emit("changed", groupId);
          throw new CatervasError(401, "Cloudflare no longer accepts this workspace's sign-in. Sign in to Cloudflare again, in the Email section of the workspace's Settings.");
        }
        return token;
      }, this.fetch);
    return new CloudflareApi(send);
  }

  // Not named "domain": Cloudflare's EventEmitter has a property of that name, which would hide the method.
  private domainOf(groupId: string, domainId: string): MailDomainRow {
    const domain = this.options.store.mailDomains(groupId).find((each) => each.id === domainId);
    if (!domain) throw new CatervasError(404, "This domain is not in this workspace.");
    return domain;
  }

  private aliasOf(groupId: string, aliasId: string): MailAliasRow {
    const alias = this.options.store.mailAliases(groupId).find((each) => each.id === aliasId);
    if (!alias) throw new CatervasError(404, "This alias is not in this workspace.");
    return alias;
  }
}

/** The most of an email that is read for its text; the raw email is kept whole. */
const MOST_READ = 8 * 1024 * 1024;

/**
 * Read an email without ever stopping the mailbox: an email Catervas cannot read is kept with a note, so that it is
 * deleted from the mailbox and the emails behind it arrive. A stranger can send anything.
 */
function readSafely(raw: Uint8Array): ParsedMail {
  try {
    return parseMail(raw.byteLength > MOST_READ ? raw.subarray(0, MOST_READ) : raw);
  } catch {
    return { messageId: null, from: null, to: [], cc: [], replyTo: null, subject: "(Catervas could not read this email)", date: null, text: "Catervas could not read this email. Its raw form is kept.", attachments: [] };
  }
}

/** Whether two texts are the same, compared in a time that does not depend on where they differ. */
function sameText(given: string, wanted: string): boolean {
  if (given.length !== wanted.length) return false;
  let differ = 0;
  for (let i = 0; i < given.length; i++) differ |= given.charCodeAt(i) ^ wanted.charCodeAt(i);
  return differ === 0;
}

const boxKey = (groupId: string) => `group/${groupId}/mail-box/key`;
const pushKey = (groupId: string) => `group/${groupId}/mail-box/push`;

function summary(row: DomainEmailRow): DomainEmailSummary {
  return {
    id: row.id,
    address: row.address,
    from: { name: row.fromName, email: row.fromEmail },
    subject: row.subject,
    receivedAt: row.receivedAt,
    preview: row.text.replace(/\s+/g, " ").trim().slice(0, 160),
    unread: row.unread,
    attachments: row.attachments.length,
  };
}

function whole(row: DomainEmailRow): DomainEmailView {
  return {
    ...summary(row),
    to: row.recipients.to,
    cc: row.recipients.cc,
    sentAt: row.sentAt,
    text: row.text,
    attachmentList: row.attachments,
  };
}
