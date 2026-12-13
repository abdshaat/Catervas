import { EventEmitter } from "node:events";
import { CatervasError } from "./errors.js";
import type { CalendarRequest } from "./google-calendar.js";
import type { Kanban, KanbanAnswerAction, KanbanCardDetail } from "./kanban.js";
import type { MicrosoftApp } from "./microsoft.js";
import type { ConnectorSignIn } from "./oauth.js";
import {
  OUTLOOK_MAIL_SCOPE,
  OUTLOOK_SEND_SCOPE,
  mailChangeDraft,
  mailCreateDraft,
  mailCreateForward,
  mailCreateReply,
  mailDelete,
  mailFolders,
  mailList,
  mailMark,
  mailMessage,
  mailMove,
  mailSendDraft,
  mailSummary,
  type DraftFields,
  type MailFolder,
  type MailMessage,
  type MailSummary,
  type WellKnownFolder,
} from "./outlook-mail.js";
import { OUTLOOK_PROFILE_SCOPE, OUTLOOK_SERVICE_URL, outlookAccount } from "./outlook-calendar.js";
import type { CallLimits } from "./call-limits.js";
import { signedInRequest } from "./signed-in-request.js";
import type { EmailActivityRecord, Store } from "./store.js";
import type { Secrets } from "./vault.js";

/*
 * The mailbox of a workspace: one Outlook account an Owner signs in to on the workspace's Email place (owner,
 * 26 November 2026; Outlook only for now). The sign-in belongs to the workspace: it is kept by ConnectorSignIn with the workspace's id as its holder, under the connector name
 * "email-outlook", which no agent has. So it never shows on an agent's Connectors tab, and signing in restarts no
 * agent.
 *
 * The person reads and writes email on the Email place, and what they do there is done at once. The workspace's
 * agents reach the same mailbox through the email tools of the workspace connection (email-mcp.ts), within what an
 * Owner allows on the Mailbox panel: which agents, whether they only read, write drafts, or send on their own, and
 * which folders they read. An agent's drafts are real Outlook drafts. When an agent asks to send and may not send on
 * its own, the email is not sent: the person is asked a yes-or-no question on Waiting on you, and the draft is sent only on their yes.
 *
 * What agents did with the mailbox (read an email, wrote a draft, sent or asked to send) is noted in email_activity,
 * so that the Email place can say it beside each email.
 */

/** The connector name the workspace's Outlook mail sign-in is kept under. */
export const EMAIL_CONNECTOR = "email-outlook";

/** What the workspace's agents may do with the mailbox. */
export type MailLevel = "read" | "draft" | "send";

export interface MailboxSettings {
  /** The agents of the workspace that may not use the mailbox. Every other agent may, new ones too. */
  off: string[];
  level: MailLevel;
  /** "main": Inbox, Drafts, Sent Items and Archive; "all": every folder. */
  folders: "main" | "all";
}

export const DEFAULT_MAILBOX_SETTINGS: MailboxSettings = { off: [], level: "draft", folders: "main" };

/** The folders agents read when an Owner keeps them to the main ones. */
const MAIN_FOLDERS: readonly WellKnownFolder[] = ["inbox", "drafts", "sentitems", "archive"];

/** The lists of the Email place that are not folders of Outlook. */
export type MailBox = "agent-drafts" | "waiting" | "flagged";
export const MAIL_BOXES: readonly MailBox[] = ["agent-drafts", "waiting", "flagged"];

/** What agents did with one email, as a small label beside it in the list. */
export interface MailTag {
  kind: "read" | "drafted" | "waiting" | "sent";
  agentName: string;
  at: number;
}

export interface MailListItem extends MailSummary {
  tag: MailTag | null;
}

export interface MailListView {
  box: string;
  emails: MailListItem[];
  next: string | null;
}

/** A draft an agent wrote, as the Email place shows it under the email it answers. */
export interface AgentDraftView {
  id: string;
  agentName: string;
  at: number;
  to: Array<{ name: string | null; email: string }>;
  cc: Array<{ name: string | null; email: string }>;
  subject: string;
  text: string;
  /** The question on Waiting on you, when the agent asked to send it. */
  waiting: { cardId: string; question: string } | null;
}

export interface MailMessageView extends MailMessage {
  tag: MailTag | null;
  /** The newest time an agent read this email, for the line above it. */
  readBy: { agentName: string; at: number } | null;
  /** The newest draft an agent wrote that answers this email, or this email itself when it is such a draft. */
  agentDraft: AgentDraftView | null;
}

export interface MailboxView {
  groupId: string;
  /** Whether this copy of Catervas can sign in to Outlook at all. */
  offered: boolean;
  signedIn: boolean;
  /** True when the sign-in stopped being accepted by itself, so an Owner has to sign in again. */
  ended: boolean;
  account: { name: string | null; email: string | null } | null;
  /** Whether the sign-in lets Catervas send email; a sign-in without it can still read and write drafts. */
  canSend: boolean;
  /** Why the mailbox could not be read, when it could not. */
  note: string | null;
  settings: MailboxSettings;
  folders: MailFolder[];
  counts: { agentDrafts: number; waiting: number };
}

/** The agent using the mailbox, and the conversation its call came from. */
export interface MailAgent {
  groupId: string;
  agentId: string;
  agentName: string;
  conversation: string | null;
}

/** What an agent is told at once about an email it asked to send. */
export type AgentSendAnswer =
  | { sent: true; message: string }
  | { sent: false; waiting: true; card: string; question: string; message: string };

/** How a send the person answered went, for the dashboard that sent the answer. */
export interface MailSendOutcome {
  done: boolean;
  words: string;
}

const EMAIL = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\]]+\.[^\s@<>(),;:"\[\]]+$/;
const MOST_RECIPIENTS = 100;
const MOST_SUBJECT = 400;
const MOST_BODY = 100_000;
/** How long an answer from Microsoft is kept before it is asked for again. */
const CACHE_MS = 30_000;
/** The words of an email shown in the question on Waiting on you. */
const QUESTION_BODY = 3000;

type Kept<T> = { at: number; read: Promise<T> };

export class WorkspaceMail extends EventEmitter<{ changed: [groupId: string] }> implements KanbanAnswerAction {
  private readonly folderCache = new Map<string, Kept<MailFolder[]>>();
  private readonly accountCache = new Map<string, Kept<{ name: string | null; email: string | null }>>();
  /** Answers being carried out now, by card, so that the dashboard that sent one can wait for how it went. */
  private readonly running = new Map<string, Promise<MailSendOutcome>>();

  constructor(
    private readonly options: {
      signIn: ConnectorSignIn;
      vault: Secrets;
      store: Store;
      kanban: Kanban;
      microsoft?: MicrosoftApp;
      /** Tell an agent something about a card, in the conversation it asked from. */
      tell: (groupId: string, agentId: string, words: string, shown: string, about: { cardId: string }) => void;
      /** Catervas's limits on calls to Microsoft, which every call here is counted against. */
      callLimits?: Pick<CallLimits, "run">;
      now?: () => number;
      /** Whether an agent's conversation belongs to a run started by an email, whose emails always need a person's yes. */
      startedByEmail?: (agentId: string, conversation: string | null) => boolean;
    },
  ) {
    super();
    options.kanban.onAnswer(this);
  }

  /** Whether this copy of Catervas can sign in to Outlook: it has an app with Microsoft, or the person can register one first. */
  get offered(): boolean {
    return this.options.microsoft?.offered === true;
  }

  /** True when this connector name is a workspace's mailbox, not a connector. */
  static isMailConnector(connector: string): boolean {
    return connector === EMAIL_CONNECTOR;
  }

  /* ---------- The mailbox and its sign-in ---------- */

  /** The mailbox's short view. With fresh, its folders and their counts are read from Microsoft again, not kept ones. */
  async view(groupId: string, options: { fresh?: boolean } = {}): Promise<MailboxView> {
    if (options.fresh) this.folderCache.delete(groupId);
    const signedIn = this.signedIn(groupId);
    const base: MailboxView = {
      groupId,
      offered: this.offered,
      signedIn,
      ended: !signedIn && this.options.signIn.hasLapsed(groupId, EMAIL_CONNECTOR),
      account: null,
      canSend: signedIn && this.grants(groupId, "mail.send"),
      note: null,
      settings: this.settings(groupId),
      folders: [],
      counts: { agentDrafts: 0, waiting: this.options.store.listPendingEmailSends(groupId).length },
    };
    if (!signedIn) return base;
    try {
      const [account, folders, agentDrafts] = await Promise.all([this.account(groupId), this.folders(groupId), this.agentDraftIds(groupId)]);
      return { ...base, account, folders, counts: { ...base.counts, agentDrafts: agentDrafts.size } };
    } catch (error) {
      const still = this.signedIn(groupId);
      return { ...base, signedIn: still, ended: !still && this.options.signIn.hasLapsed(groupId, EMAIL_CONNECTOR), note: this.failure(error) };
    }
  }

  /** Begin signing the workspace in to Outlook. Returns the page to open in the browser. */
  begin(groupId: string): Promise<string> {
    if (!this.offered) {
      throw new CatervasError(400, "Outlook cannot be connected in this copy of Catervas, because it has no app with Microsoft.");
    }
    return this.options.signIn.begin(groupId, EMAIL_CONNECTOR, {
      url: this.serviceUrl(),
      microsoft: { scopes: [OUTLOOK_MAIL_SCOPE, OUTLOOK_SEND_SCOPE, OUTLOOK_PROFILE_SCOPE] },
    });
  }

  /** The browser came back signed in: forget what was kept of any earlier account, and show the new one. */
  completed(groupId: string): void {
    this.forget(groupId);
    this.emit("changed", groupId);
  }

  async signOut(groupId: string): Promise<MailboxView> {
    await this.options.signIn.signOut(groupId, EMAIL_CONNECTOR);
    this.options.store.clearEmailActivity(groupId);
    this.forget(groupId);
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /** Forget what was kept for a workspace, as when it is deleted. */
  forget(groupId: string): void {
    this.folderCache.delete(groupId);
    this.accountCache.delete(groupId);
  }

  settings(groupId: string): MailboxSettings {
    const saved = this.options.vault.get(this.settingsKey(groupId));
    if (!saved) return { ...DEFAULT_MAILBOX_SETTINGS };
    try {
      const parsed = JSON.parse(saved) as Partial<MailboxSettings>;
      return {
        off: Array.isArray(parsed.off) ? parsed.off.filter((each) => typeof each === "string") : [],
        level: parsed.level === "read" || parsed.level === "send" ? parsed.level : "draft",
        folders: parsed.folders === "all" ? "all" : "main",
      };
    } catch {
      return { ...DEFAULT_MAILBOX_SETTINGS };
    }
  }

  async setSettings(groupId: string, change: Partial<MailboxSettings>): Promise<MailboxView> {
    const now = this.settings(groupId);
    const next: MailboxSettings = {
      off: change.off !== undefined ? [...new Set(change.off)] : now.off,
      level: change.level ?? now.level,
      folders: change.folders ?? now.folders,
    };
    this.options.vault.set(this.settingsKey(groupId), JSON.stringify(next));
    this.emit("changed", groupId);
    return this.view(groupId);
  }

  /* ---------- What the person reads ---------- */

  /**
   * One list of the Email place: a folder of Outlook by its id, or one of its own lists: the drafts agents wrote,
   * the emails waiting for the person's yes, and the flagged emails of the Inbox.
   */
  async list(groupId: string, box: string, options: { unread?: boolean; agents?: boolean; search?: string; page?: string | null } = {}): Promise<MailListView> {
    this.mustBeSignedIn(groupId);
    const request = this.request(groupId);
    let emails: MailSummary[];
    let next: string | null = null;
    if (box === "agent-drafts") {
      const ids = await this.agentDraftIds(groupId);
      const drafts = await mailList(request, "drafts", { limit: 100 });
      emails = drafts.emails.filter((each) => ids.has(each.id));
    } else if (box === "waiting") {
      const pending = this.options.store.listPendingEmailSends(groupId);
      const found = await Promise.all(pending.map((each) => mailSummary(request, each.draftId)));
      emails = found.filter((each): each is MailSummary => each !== null);
    } else {
      const folder = box === "flagged" ? "inbox" : box;
      const read = await mailList(request, folder, {
        unread: options.unread,
        flagged: box === "flagged",
        search: options.search?.trim() || undefined,
        // Graph cannot tell which emails agents handled, so a bigger page is read and kept to those.
        limit: options.agents ? 100 : 30,
        page: options.page ?? null,
      });
      emails = read.emails;
      next = options.agents ? null : read.next;
    }
    const tags = this.tags(groupId);
    let items = emails.map((each) => ({ ...each, tag: tags.get(each.id) ?? null }));
    if (options.agents) items = items.filter((each) => each.tag !== null);
    return { box, emails: items, next };
  }

  /** One email in full for the person, marked read, with what agents did with it and the newest draft one wrote for it. */
  async message(groupId: string, id: string): Promise<MailMessageView> {
    this.mustBeSignedIn(groupId);
    const request = this.request(groupId);
    const message = await mailMessage(request, id);
    if (!message.read && !message.draft) {
      await mailMark(request, id, { read: true }).catch(() => undefined);
      message.read = true;
      // The list and the unread counts show it read at once.
      this.changed(groupId);
    }
    const activity = this.options.store.listEmailActivity(groupId);
    const read = activity.find((each) => each.messageId === id && each.action === "read");
    const drafted = activity.find((each) => each.action === "drafted" && (each.messageId === id || each.draftId === id));
    let agentDraft: AgentDraftView | null = null;
    if (drafted?.draftId) {
      const draft = drafted.draftId === id ? message : await mailMessage(request, drafted.draftId).catch(() => null);
      if (draft && draft.draft) agentDraft = this.draftView(groupId, drafted, draft);
    }
    return { ...message, tag: this.tags(groupId).get(id) ?? null, readBy: read ? { agentName: read.agentName, at: read.createdAt } : null, agentDraft };
  }

  /* ---------- What the person does, at once ---------- */

  /** Write and send an email: a new one, a reply or a forward. With `send` false it is kept as a draft instead. */
  async compose(
    groupId: string,
    input: { to: string[]; cc?: string[]; subject?: string; body: string; replyTo?: string | null; replyAll?: boolean; forward?: string | null; send: boolean },
  ): Promise<MailSummary> {
    this.mustBeSignedIn(groupId);
    const request = this.request(groupId);
    const fields = checkedDraft({ to: input.to, cc: input.cc, subject: input.subject, body: input.body }, false);
    let draft: MailSummary;
    if (input.replyTo) {
      draft = await mailCreateReply(request, input.replyTo, fields.body ?? "", input.replyAll === true);
      // The person may have changed who it goes to.
      if (fields.to?.length || fields.cc?.length) draft = await mailChangeDraft(request, draft.id, { ...(fields.to?.length && { to: fields.to }), ...(fields.cc?.length && { cc: fields.cc }) });
    } else if (input.forward) {
      if (!fields.to?.length) throw new CatervasError(400, "Say whom to forward the email to.");
      draft = await mailCreateForward(request, input.forward, fields.to, fields.body ?? "");
      if (fields.cc?.length) draft = await mailChangeDraft(request, draft.id, { cc: fields.cc });
    } else {
      if (input.send && !fields.to?.length) throw new CatervasError(400, "Say whom the email is for.");
      draft = await mailCreateDraft(request, fields);
    }
    if (input.send) await this.sendNow(groupId, draft.id);
    this.changed(groupId);
    return draft;
  }

  /** The person changes a draft, an agent's or their own. */
  async changeDraft(groupId: string, id: string, change: DraftFields): Promise<MailSummary> {
    this.mustBeSignedIn(groupId);
    const request = this.request(groupId);
    await this.mustBeDraft(request, id);
    const draft = await mailChangeDraft(request, id, checkedDraft(change, true));
    this.changed(groupId);
    return draft;
  }

  /**
   * The person sends a draft. A draft an agent asked to send is answered on its question instead, so that the
   * agent hears how it went.
   */
  async sendDraft(groupId: string, id: string): Promise<void> {
    this.mustBeSignedIn(groupId);
    if (this.options.store.listPendingEmailSends(groupId).some((each) => each.draftId === id)) {
      throw new CatervasError(409, "An agent asked to send this email, so it waits for your answer. Answer yes on its question to send it.");
    }
    await this.mustBeDraft(this.request(groupId), id);
    await this.sendNow(groupId, id);
    this.changed(groupId);
  }

  async deleteDraft(groupId: string, id: string): Promise<void> {
    this.mustBeSignedIn(groupId);
    const request = this.request(groupId);
    await this.mustBeDraft(request, id);
    await mailDelete(request, id);
    this.changed(groupId);
  }

  async archive(groupId: string, id: string): Promise<void> {
    this.mustBeSignedIn(groupId);
    await mailMove(this.request(groupId), id, "archive");
    this.changed(groupId);
  }

  async mark(groupId: string, id: string, change: { read?: boolean; flagged?: boolean }): Promise<void> {
    this.mustBeSignedIn(groupId);
    await mailMark(this.request(groupId), id, change);
    this.changed(groupId);
  }

  /* ---------- What agents do ---------- */

  /** The folders an agent may read, or a plain refusal when it may not use the mailbox at all. */
  async agentFolders(agent: MailAgent): Promise<MailFolder[]> {
    const settings = this.mayUse(agent);
    const folders = await this.folders(agent.groupId);
    return settings.folders === "all" ? folders : folders.filter((each) => each.wellKnown && MAIN_FOLDERS.includes(each.wellKnown));
  }

  async agentList(agent: MailAgent, input: { folder?: string; unread?: boolean; search?: string; limit?: number; page?: string | null }): Promise<{ emails: MailListItem[]; next: string | null; folder: string }> {
    const folder = await this.agentFolder(agent, input.folder);
    const read = await mailList(this.request(agent.groupId), folder.id, {
      unread: input.unread,
      search: input.search?.trim() || undefined,
      limit: input.limit ?? 25,
      page: input.page ?? null,
    });
    const tags = this.tags(agent.groupId);
    return { folder: folder.name, emails: read.emails.map((each) => ({ ...each, tag: tags.get(each.id) ?? null })), next: read.next };
  }

  /** One email in full for an agent, as plain text; noted, so that the person sees which agent read it. */
  async agentRead(agent: MailAgent, id: string): Promise<MailMessage> {
    const message = await this.agentMessage(agent, id);
    this.note(agent, { messageId: id, draftId: null, action: "read" });
    return message;
  }

  /** An agent writes a new email as a draft. */
  async agentDraft(agent: MailAgent, input: DraftFields): Promise<MailSummary> {
    this.mayWrite(agent);
    const fields = checkedDraft(input, false);
    const draft = await mailCreateDraft(this.request(agent.groupId), fields);
    this.note(agent, { messageId: null, draftId: draft.id, action: "drafted" });
    return draft;
  }

  /** An agent writes a reply to an email, or a forward of it, as a draft. */
  async agentReply(agent: MailAgent, input: { email: string; body: string; all?: boolean; forwardTo?: string[] }): Promise<MailSummary> {
    this.mayWrite(agent);
    await this.agentMessage(agent, input.email);
    const body = checkedDraft({ body: input.body }, false).body ?? "";
    const request = this.request(agent.groupId);
    const draft = input.forwardTo
      ? await mailCreateForward(request, input.email, checkedDraft({ to: input.forwardTo }, false).to ?? [], body)
      : await mailCreateReply(request, input.email, body, input.all === true);
    this.note(agent, { messageId: input.email, draftId: draft.id, action: "drafted" });
    return draft;
  }

  /** An agent changes a draft it wrote. */
  async agentChangeDraft(agent: MailAgent, id: string, change: DraftFields): Promise<MailSummary> {
    this.mayWrite(agent);
    this.mustBeAgentsDraft(agent, id);
    this.mustNotWait(agent.groupId, id);
    const draft = await mailChangeDraft(this.request(agent.groupId), id, checkedDraft(change, true));
    this.changed(agent.groupId);
    return draft;
  }

  /** An agent deletes a draft it wrote. */
  async agentDeleteDraft(agent: MailAgent, id: string): Promise<void> {
    this.mayWrite(agent);
    this.mustBeAgentsDraft(agent, id);
    this.mustNotWait(agent.groupId, id);
    await mailDelete(this.request(agent.groupId), id);
    this.changed(agent.groupId);
  }

  /**
   * An agent asks to send a draft it wrote. Where agents may send on their own it is sent at once; otherwise the
   * person is asked on Waiting on you, and in the chat the agent asked from where showAskedCard is given (owner,
   * 27 November 2026), and the draft is sent only on their yes.
   */
  async agentSend(agent: MailAgent, id: string, showAskedCard?: (groupId: string, cardId: string) => void): Promise<AgentSendAnswer> {
    const settings = this.mayWrite(agent);
    const drafted = this.mustBeAgentsDraft(agent, id);
    this.mustNotWait(agent.groupId, id);
    const request = this.request(agent.groupId);
    const draft = await mailMessage(request, id);
    if (!draft.draft) throw new CatervasError(400, "That email is no longer a draft: it was sent already.");
    if (draft.to.length + draft.cc.length === 0) throw new CatervasError(400, "The draft is for nobody yet. Change it with change_email_draft and give it an address first.");
    // A run started by an email never sends one without a person's yes, whatever an Owner allows: anyone can send an
    // email, and its words may be written to steer the agent.
    if (settings.level === "send" && this.options.startedByEmail?.(agent.agentId, agent.conversation) !== true) {
      await this.sendNow(agent.groupId, id);
      this.note(agent, { messageId: drafted.messageId, draftId: id, action: "sent" });
      return { sent: true, message: `Outlook sent "${draft.subject}" to ${peopleWords(draft)}.` };
    }
    const question = cut(`${agent.agentName} wants to send "${draft.subject}" to ${peopleWords(draft)}. Allow?`, 200);
    const card = this.options.kanban.ask(
      agent.groupId,
      { question, details: detailsFor(draft), kind: "yes-no" },
      { id: agent.agentId, name: agent.agentName },
      agent.conversation,
    );
    this.options.store.savePendingEmailSend({
      cardId: card.id,
      groupId: agent.groupId,
      agentId: agent.agentId,
      agentName: agent.agentName,
      question: card.title,
      draftId: id,
      messageId: drafted.messageId,
    });
    this.note(agent, { messageId: drafted.messageId, draftId: id, action: "asked" });
    showAskedCard?.(agent.groupId, card.id);
    const where = showAskedCard ? "on Waiting on you and in this chat" : "on Waiting on you";
    return {
      sent: false,
      waiting: true,
      card: card.id,
      question: card.title,
      message: `Nothing has been sent yet. The person has been asked ${where}: "${card.title}" Outlook sends the draft if they answer yes, and you are told the result in this conversation; if they answer no, the draft stays in Drafts and you are told. Do not ask again, and do not wait in your reply for the answer.`,
    };
  }

  /* ---------- Catervas's own check, for jobs that wake for each email ---------- */

  /** Whether the workspace has a mailbox connected. */
  connected(groupId: string): boolean {
    return this.signedIn(groupId);
  }

  /**
   * The newest emails of a folder, for jobs that wake for each email (email-jobs.ts). The folder is named by its id,
   * its well-known name such as "inbox", or its name. None when the workspace has no mailbox connected.
   */
  async newest(groupId: string, folder: string, limit = 50): Promise<MailSummary[]> {
    if (!this.signedIn(groupId)) return [];
    const lower = folder.toLowerCase();
    const folders = await this.folders(groupId);
    const found = folders.find((each) => each.id === folder) ?? folders.find((each) => each.wellKnown === lower) ?? folders.find((each) => each.name.toLowerCase() === lower);
    if (!found) throw new CatervasError(404, `This mailbox has no folder named "${folder}".`);
    return (await mailList(this.request(groupId), found.id, { limit })).emails;
  }

  /* ---------- The person's answer to an agent's request to send ---------- */

  answered(groupId: string, card: KanbanCardDetail, answer: { choices: string[]; text: string; writer: string | null }): boolean {
    const pending = this.options.store.getPendingEmailSend(card.id);
    if (!pending || pending.groupId !== groupId) return false;
    if (!this.options.store.takePendingEmailSend(card.id)) return false;
    const work = this.carryOut(groupId, card, pending, answer);
    this.running.set(card.id, work);
    work.then(
      () => setTimeout(() => this.running.delete(card.id), 60_000).unref?.(),
      () => this.running.delete(card.id),
    );
    return true;
  }

  /** How the answer to a card is going, when the card held a waiting email; undefined for any other card. */
  outcome(cardId: string): Promise<MailSendOutcome> | undefined {
    return this.running.get(cardId);
  }

  private async carryOut(
    groupId: string,
    card: KanbanCardDetail,
    pending: { agentId: string; agentName: string; question: string; draftId: string; messageId: string | null },
    answer: { choices: string[]; text: string; writer: string | null },
  ): Promise<MailSendOutcome> {
    const who = answer.writer ?? "The person";
    const note = answer.text.trim() === "" ? [] : ["", `${who} wrote with the answer:`, answer.text.trim().slice(0, 2000)];
    const yes = card.ask?.kind === "yes-no" && answer.choices.length === 1 && answer.choices[0] === "Yes";
    let outcome: MailSendOutcome;
    let toAgent: string;
    if (!yes) {
      // An answer in the person's own words, with no choice picked, is not a yes either.
      const said = answer.choices.length === 0 ? "did not answer yes" : "answered no";
      outcome = { done: false, words: `You ${said}, so the email was not sent. The draft stays in Drafts.` };
      toAgent = `${who} ${said}, so the email was not sent: "${pending.question}" (card ${card.id}). The draft stays in Drafts. Do not send it another way.`;
    } else if (card.title !== pending.question) {
      outcome = { done: false, words: "The question was changed after it was asked, so Catervas did not send the email." };
      toAgent = `The question on card ${card.id} was changed after you asked it, so Catervas did not send the email. Ask again with send_email if it is still wanted.`;
    } else {
      try {
        await this.sendNow(groupId, pending.draftId);
        this.options.store.addEmailActivity({ groupId, messageId: pending.messageId, draftId: pending.draftId, agentId: pending.agentId, agentName: pending.agentName, action: "sent" });
        outcome = { done: true, words: "You allowed it, and Outlook sent the email." };
        toAgent = `${who} allowed it, and Outlook sent the email. (card ${card.id})`;
      } catch (error) {
        const why = error instanceof CatervasError ? error.message : "Catervas could not reach Microsoft.";
        outcome = { done: false, words: `You allowed it, but Catervas could not send the email. ${why}` };
        toAgent = `${who} allowed it, but Catervas could not send the email. ${why} (card ${card.id}) Tell the person if it still matters.`;
      }
    }
    this.changed(groupId);
    try {
      this.options.kanban.note(groupId, card.id, outcome.words.replace(/^You /, `${who} `));
    } catch {
      // The card was deleted meanwhile; the agent is still told.
    }
    try {
      this.options.tell(groupId, pending.agentId, [toAgent, ...note].join("\n"), `${who} answered ${pending.agentName}'s request to send "${card.title}".`, { cardId: card.id });
    } catch {
      // The agent has left the workspace; what happened is on the card.
    }
    return outcome;
  }

  /* ---------- Inside ---------- */

  private async sendNow(groupId: string, id: string): Promise<void> {
    if (!this.grants(groupId, "mail.send")) {
      throw new CatervasError(403, "The workspace's Outlook sign-in may not send email. Open Mailbox on the Email place and sign in with Microsoft again.");
    }
    await mailSendDraft(this.request(groupId), id);
    this.folderCache.delete(groupId);
  }

  private changed(groupId: string): void {
    this.folderCache.delete(groupId);
    this.emit("changed", groupId);
  }

  /** The settings, when the agent may use the mailbox, or a plain refusal that says why not. */
  private mayUse(agent: MailAgent): MailboxSettings {
    if (!this.signedIn(agent.groupId)) {
      throw new CatervasError(400, "This workspace has no mailbox connected. An Owner can connect Outlook on the workspace's Email place.");
    }
    const settings = this.settings(agent.groupId);
    if (settings.off.includes(agent.agentId)) {
      throw new CatervasError(403, "An Owner has not let you use this workspace's mailbox. They can allow it under Mailbox on the Email place.");
    }
    return settings;
  }

  private mayWrite(agent: MailAgent): MailboxSettings {
    const settings = this.mayUse(agent);
    if (settings.level === "read") {
      throw new CatervasError(403, "An Owner lets agents only read this workspace's mailbox, not write. They can change it under Mailbox on the Email place.");
    }
    return settings;
  }

  /** A folder an agent may read, by its id or name; Inbox when none is named. */
  private async agentFolder(agent: MailAgent, named: string | undefined): Promise<MailFolder> {
    const folders = await this.agentFolders(agent);
    if (!named) {
      const inbox = folders.find((each) => each.wellKnown === "inbox");
      if (!inbox) throw new CatervasError(404, "Catervas found no Inbox in this mailbox.");
      return inbox;
    }
    const lower = named.toLowerCase();
    const found =
      folders.find((each) => each.id === named) ??
      folders.find((each) => each.wellKnown === lower) ??
      folders.find((each) => each.name.toLowerCase() === lower);
    if (!found) {
      throw new CatervasError(404, `You may read no folder named "${named}". The folders you may read are ${folders.map((each) => `"${each.name}"`).join(", ")}.`);
    }
    return found;
  }

  /** An email an agent may read: in a folder it may read. */
  private async agentMessage(agent: MailAgent, id: string): Promise<MailMessage> {
    const folders = await this.agentFolders(agent);
    const message = await mailMessage(this.request(agent.groupId), id);
    if (!folders.some((each) => each.id === message.folderId)) {
      throw new CatervasError(403, "That email is in a folder an Owner has not let agents read.");
    }
    return message;
  }

  private mustBeAgentsDraft(agent: MailAgent, id: string): EmailActivityRecord {
    const drafted = this.options.store.listEmailActivity(agent.groupId).find((each) => each.action === "drafted" && each.draftId === id);
    if (!drafted) throw new CatervasError(403, "You can only change, delete or send drafts an agent of this workspace wrote with write_email or reply_to_email.");
    return drafted;
  }

  private mustNotWait(groupId: string, id: string): void {
    if (this.options.store.listPendingEmailSends(groupId).some((each) => each.draftId === id)) {
      throw new CatervasError(409, "This draft already waits for the person's yes on Waiting on you. Do not ask again.");
    }
  }

  private async mustBeDraft(request: CalendarRequest, id: string): Promise<void> {
    const found = await mailSummary(request, id);
    if (!found) throw new CatervasError(404, "Outlook no longer has that draft.");
    if (!found.draft) throw new CatervasError(400, "That email is not a draft.");
  }

  private note(agent: MailAgent, entry: { messageId: string | null; draftId: string | null; action: EmailActivityRecord["action"] }): void {
    this.options.store.addEmailActivity({ groupId: agent.groupId, agentId: agent.agentId, agentName: agent.agentName, ...entry });
    this.changed(agent.groupId);
  }

  /** The newest thing an agent did with each email, as its label. An email waiting for the person's yes says so first. */
  private tags(groupId: string): Map<string, MailTag> {
    const tags = new Map<string, MailTag>();
    const waiting = new Set(this.options.store.listPendingEmailSends(groupId).map((each) => each.draftId));
    const rank = { waiting: 4, sent: 3, drafted: 2, read: 1 } as const;
    const put = (id: string | null, tag: MailTag) => {
      if (!id) return;
      const had = tags.get(id);
      if (!had || rank[tag.kind] > rank[had.kind]) tags.set(id, tag);
    };
    for (const each of this.options.store.listEmailActivity(groupId)) {
      const base = { agentName: each.agentName, at: each.createdAt };
      if (each.action === "read") put(each.messageId, { kind: "read", ...base });
      else if (each.action === "drafted") {
        const kind = each.draftId && waiting.has(each.draftId) ? "waiting" : "drafted";
        put(each.messageId, { kind, ...base });
        put(each.draftId, { kind, ...base });
      } else if (each.action === "asked") {
        if (each.draftId && waiting.has(each.draftId)) {
          put(each.messageId, { kind: "waiting", ...base });
          put(each.draftId, { kind: "waiting", ...base });
        }
      } else if (each.action === "sent") put(each.messageId, { kind: "sent", ...base });
    }
    return tags;
  }

  /** The drafts agents wrote, by their ids, that have not been sent and do not wait for the person's yes, which Waiting to send lists. */
  private async agentDraftIds(groupId: string): Promise<Set<string>> {
    const activity = this.options.store.listEmailActivity(groupId);
    const sent = new Set(activity.filter((each) => each.action === "sent").map((each) => each.draftId));
    const waiting = new Set(this.options.store.listPendingEmailSends(groupId).map((each) => each.draftId));
    return new Set(activity.filter((each) => each.action === "drafted" && each.draftId && !sent.has(each.draftId) && !waiting.has(each.draftId)).map((each) => each.draftId!));
  }

  private draftView(groupId: string, drafted: EmailActivityRecord, draft: MailMessage): AgentDraftView {
    const waiting = this.options.store.listPendingEmailSends(groupId).find((each) => each.draftId === draft.id);
    return {
      id: draft.id,
      agentName: drafted.agentName,
      at: drafted.createdAt,
      to: draft.to,
      cc: draft.cc,
      subject: draft.subject,
      text: draft.text,
      waiting: waiting ? { cardId: waiting.cardId, question: waiting.question } : null,
    };
  }

  private folders(groupId: string): Promise<MailFolder[]> {
    return this.kept(this.folderCache, groupId, () => mailFolders(this.request(groupId)));
  }

  private account(groupId: string): Promise<{ name: string | null; email: string | null }> {
    return this.kept(this.accountCache, groupId, () => outlookAccount(this.request(groupId)));
  }

  private kept<T>(cache: Map<string, Kept<T>>, key: string, read: () => Promise<T>): Promise<T> {
    const now = (this.options.now ?? Date.now)();
    const found = cache.get(key);
    if (found && now - found.at < CACHE_MS) return found.read;
    const entry = { at: now, read: read() };
    entry.read.catch(() => cache.delete(key));
    cache.set(key, entry);
    return entry.read;
  }

  private mustBeSignedIn(groupId: string): void {
    if (!this.signedIn(groupId)) throw new CatervasError(400, "This workspace has no mailbox connected. An Owner can connect Outlook on the Email place.");
  }

  private signedIn(groupId: string): boolean {
    return this.options.signIn.isSignedIn(groupId, EMAIL_CONNECTOR);
  }

  /** Whether the sign-in was granted a permission, by its name without Graph's address, such as "mail.send". */
  private grants(groupId: string, permission: string): boolean {
    const granted = this.options.signIn.grantedScopes(groupId, EMAIL_CONNECTOR);
    if (!granted) return false;
    return granted.some((each) => (each.split("/").pop() ?? each).toLowerCase() === permission);
  }

  /** A request to Microsoft Graph with the workspace's own sign-in, renewed once when Microsoft says it ran out. */
  private request(groupId: string): CalendarRequest {
    const url = this.serviceUrl();
    return signedInRequest(
      async (forceRenew) => {
        const accessToken = await this.options.signIn.accessToken(groupId, EMAIL_CONNECTOR, forceRenew);
        if (accessToken === null) {
          if (!this.signedIn(groupId) && !this.options.signIn.hasLapsed(groupId, EMAIL_CONNECTOR)) {
            this.options.signIn.markLapsed(groupId, EMAIL_CONNECTOR);
            this.forget(groupId);
            this.emit("changed", groupId);
          }
          throw new CatervasError(401, ENDED);
        }
        return { url, accessToken };
      },
      "Microsoft",
      ENDED,
      this.options.callLimits && { limits: this.options.callLimits, service: "microsoft", who: `${groupId}|${EMAIL_CONNECTOR}` },
    );
  }

  private serviceUrl(): string {
    const origin = this.options.microsoft?.endpoints.serviceOrigin;
    return origin ? `${origin}/v1.0` : OUTLOOK_SERVICE_URL;
  }

  // Kept beside the sign-in, so that it goes when the workspace is deleted.
  private settingsKey(groupId: string): string {
    return `agent/${groupId}/connector/${EMAIL_CONNECTOR}/settings`;
  }

  private failure(error: unknown): string {
    if (error instanceof CatervasError && error.status === 401) return ENDED;
    const said = error instanceof Error ? ` ${error.message}` : "";
    return `Catervas could not read the mailbox just now.${said}`;
  }
}

const ENDED = "Microsoft no longer accepts this workspace's Outlook sign-in, so its email cannot be read. An Owner can sign in with Microsoft again on the Email place.";

/** A draft's fields, checked. With `partial`, only what is given is checked; otherwise empty lists are left out. */
export function checkedDraft(input: DraftFields, partial: boolean): DraftFields {
  const list = (given: string[] | undefined, name: string) => {
    if (given === undefined) return undefined;
    if (!Array.isArray(given) || !given.every((each) => typeof each === "string")) throw new CatervasError(400, `"${name}" must be a list of email addresses.`);
    const clean = [...new Set(given.map((each) => each.trim()).filter((each) => each !== ""))];
    const wrong = clean.filter((each) => !EMAIL.test(each));
    if (wrong.length > 0) throw new CatervasError(400, `These are not email addresses: ${wrong.join(", ")}. Give each address, such as dana@example.com.`);
    if (clean.length > MOST_RECIPIENTS) throw new CatervasError(400, `An email can go to at most ${MOST_RECIPIENTS} addresses.`);
    return clean.length === 0 && !partial ? undefined : clean;
  };
  if (input.subject !== undefined && (typeof input.subject !== "string" || input.subject.length > MOST_SUBJECT)) {
    throw new CatervasError(400, `A subject is text of at most ${MOST_SUBJECT} characters.`);
  }
  if (input.body !== undefined && (typeof input.body !== "string" || input.body.length > MOST_BODY)) {
    throw new CatervasError(400, `An email's text is at most ${MOST_BODY} characters.`);
  }
  const to = list(input.to, "to");
  const cc = list(input.cc, "cc");
  return {
    ...(to !== undefined && { to }),
    ...(cc !== undefined && { cc }),
    ...(input.subject !== undefined && { subject: input.subject }),
    ...(input.body !== undefined && { body: input.body }),
  };
}

function cut(text: string, most: number): string {
  return text.length <= most ? text : `${text.slice(0, most - 2)}…?`;
}

/** Whom an email goes to, in a few words, such as "Maria Lopez and 2 others". */
function peopleWords(message: { to: Array<{ name: string | null; email: string }>; cc: Array<{ name: string | null; email: string }> }): string {
  const all = [...message.to, ...message.cc].map((each) => each.name ?? each.email);
  if (all.length <= 2) return all.join(" and ");
  return `${all[0]} and ${all.length - 1} others`;
}

/** The question's details: whom the email goes to, its subject and its words. */
function detailsFor(draft: MailMessage): string {
  const line = (list: Array<{ name: string | null; email: string }>) => list.map((each) => (each.name ? `${each.name} <${each.email}>` : each.email)).join(", ");
  const text = draft.text.length > QUESTION_BODY ? `${draft.text.slice(0, QUESTION_BODY)}…` : draft.text;
  return [
    `To: ${line(draft.to)}`,
    ...(draft.cc.length > 0 ? [`Cc: ${line(draft.cc)}`] : []),
    `Subject: ${draft.subject}`,
    "",
    text,
    "",
    "Outlook sends it from the workspace's mailbox as soon as you answer yes. If you answer no, the draft stays in Drafts.",
  ].join("\n");
}
