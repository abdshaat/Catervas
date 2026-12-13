import { CatervasError } from "./errors.js";
import type { CalendarRequest } from "./google-calendar.js";

/**
 * Outlook mail, reached through Microsoft Graph, Microsoft's official way for programs to reach Outlook. These are
 * the plain requests the workspace's mailbox makes with the workspace's own Microsoft sign-in (email-sources.ts):
 * the folders, the emails of a folder, one email, drafts, sending a draft, archiving and flagging.
 *
 * Microsoft's reference: https://learn.microsoft.com/graph/api/resources/mail-api-overview
 */

/** Reading the mailbox, and making, changing and deleting drafts. */
export const OUTLOOK_MAIL_SCOPE = "https://graph.microsoft.com/Mail.ReadWrite";
/** Sending an email as the signed-in person. */
export const OUTLOOK_SEND_SCOPE = "https://graph.microsoft.com/Mail.Send";

/** The folders every Outlook mailbox has, by the names Graph knows them by, in the order the Email section of Settings lists them. */
export const MAIL_WELL_KNOWN = ["inbox", "drafts", "sentitems", "archive", "deleteditems", "junkemail"] as const;
export type WellKnownFolder = (typeof MAIL_WELL_KNOWN)[number];

export interface MailAddress {
  name: string | null;
  email: string;
}

export interface MailFolder {
  id: string;
  name: string;
  unread: number;
  total: number;
  /** For a folder every mailbox has, the name Graph knows it by. */
  wellKnown?: WellKnownFolder;
}

/** One email in a list, without its text. */
export interface MailSummary {
  id: string;
  folderId: string;
  conversationId: string | null;
  subject: string;
  from: MailAddress | null;
  to: MailAddress[];
  /** When it arrived, or for a draft when it was last changed, in UTC. */
  at: string | null;
  preview: string;
  read: boolean;
  flagged: boolean;
  draft: boolean;
  attachments: boolean;
}

export interface MailAttachment {
  id: string;
  name: string;
  size: number;
  type: string | null;
}

/** One email in full. `html` is the text as Outlook keeps it, for the person; `text` the same as plain text, for agents. */
export interface MailMessage extends MailSummary {
  cc: MailAddress[];
  replyTo: MailAddress[];
  html: string | null;
  text: string;
  attachmentList: MailAttachment[];
  link: string | null;
}

/** What a draft is made or changed with. A field left out stays as it is. */
export interface DraftFields {
  to?: string[];
  cc?: string[];
  subject?: string;
  body?: string;
}

const SUMMARY_FIELDS =
  "id,parentFolderId,conversationId,subject,from,toRecipients,receivedDateTime,lastModifiedDateTime,bodyPreview,isRead,flag,isDraft,hasAttachments";
const FULL_FIELDS = `${SUMMARY_FIELDS},ccRecipients,replyTo,body,webLink`;
const TEXT = { prefer: 'outlook.body-content-type="text"' };

function address(value: any): MailAddress | null {
  const email = value?.emailAddress?.address;
  if (typeof email !== "string" || email === "") return null;
  const name = value.emailAddress.name;
  return { name: typeof name === "string" && name !== "" && name !== email ? name : null, email };
}

function addresses(value: unknown): MailAddress[] {
  return Array.isArray(value) ? value.map(address).filter((each): each is MailAddress => each !== null) : [];
}

function summary(message: any): MailSummary {
  return {
    id: String(message.id),
    folderId: String(message.parentFolderId ?? ""),
    conversationId: typeof message.conversationId === "string" ? message.conversationId : null,
    subject: typeof message.subject === "string" && message.subject.trim() !== "" ? message.subject : "(no subject)",
    from: address(message.from),
    to: addresses(message.toRecipients),
    at: (message.isDraft ? message.lastModifiedDateTime : message.receivedDateTime) ?? message.receivedDateTime ?? null,
    preview: typeof message.bodyPreview === "string" ? message.bodyPreview.replace(/\s+/g, " ").trim() : "",
    read: message.isRead !== false,
    flagged: message.flag?.flagStatus === "flagged",
    draft: message.isDraft === true,
    attachments: message.hasAttachments === true,
  };
}

/** Graph's recipients for a list of addresses. */
function recipients(list: string[]) {
  return list.map((email) => ({ emailAddress: { address: email } }));
}

function draftBody(fields: DraftFields) {
  return {
    ...(fields.subject !== undefined && { subject: fields.subject }),
    ...(fields.body !== undefined && { body: { contentType: "text", content: fields.body } }),
    ...(fields.to !== undefined && { toRecipients: recipients(fields.to) }),
    ...(fields.cc !== undefined && { ccRecipients: recipients(fields.cc) }),
  };
}

/** The query of the next page, which Graph gives inside the whole address of that page. */
function nextPage(answer: any): string | null {
  const link = answer?.["@odata.nextLink"];
  if (typeof link !== "string") return null;
  try {
    return new URL(link).search.slice(1) || null;
  } catch {
    return null;
  }
}

/** The mailbox's folders: those every mailbox has, then the person's own folders at the top level. */
export async function mailFolders(request: CalendarRequest): Promise<MailFolder[]> {
  const shape = (folder: any, wellKnown?: WellKnownFolder): MailFolder => ({
    id: String(folder.id),
    name: String(folder.displayName ?? wellKnown ?? ""),
    unread: Number(folder.unreadItemCount ?? 0),
    total: Number(folder.totalItemCount ?? 0),
    ...(wellKnown && { wellKnown }),
  });
  const known = await Promise.all(
    MAIL_WELL_KNOWN.map(async (name) => {
      try {
        return shape(await request("GET", `/me/mailFolders/${name}`), name);
      } catch (error) {
        // A mailbox that never archived anything may have no Archive folder.
        if (error instanceof CatervasError && error.status === 404) return null;
        throw error;
      }
    }),
  );
  const found = known.filter((each): each is MailFolder => each !== null);
  const knownIds = new Set(found.map((each) => each.id));
  const top = await request("GET", "/me/mailFolders", { query: { $top: "100" } });
  const own = ((top?.value ?? []) as any[])
    .filter((folder) => !knownIds.has(String(folder.id)) && folder.isHidden !== true)
    .map((folder) => shape(folder))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...found, ...own];
}

/**
 * The emails of one folder, newest first. `unread` keeps only those not read yet, and `search` asks Outlook to look
 * for words in them. `page` is the "next" an earlier answer gave.
 */
export async function mailList(
  request: CalendarRequest,
  folder: string,
  options: { unread?: boolean; flagged?: boolean; search?: string; limit?: number; page?: string | null } = {},
): Promise<{ emails: MailSummary[]; next: string | null }> {
  const limit = options.limit ?? 30;
  let query: Record<string, string>;
  if (options.page) {
    query = Object.fromEntries(new URLSearchParams(options.page));
  } else {
    query = { $top: String(limit), $select: SUMMARY_FIELDS };
    // Graph refuses to sort while it searches, and sorts a filtered list newest first by itself.
    if (options.search) query.$search = `"${options.search.replace(/"/g, "")}"`;
    else if (options.unread) query.$filter = "isRead eq false";
    else if (options.flagged) query.$filter = "flag/flagStatus eq 'flagged'";
    else query.$orderby = "receivedDateTime desc";
  }
  const answer = await request("GET", `/me/mailFolders/${encodeURIComponent(folder)}/messages`, { query });
  return { emails: ((answer?.value ?? []) as any[]).map(summary), next: nextPage(answer) };
}

/** One email in full, with its text twice: as Outlook keeps it for the person, and as plain text for agents. */
export async function mailMessage(request: CalendarRequest, id: string): Promise<MailMessage> {
  const path = `/me/messages/${encodeURIComponent(id)}`;
  const [rich, plain, attached] = await Promise.all([
    request("GET", path, { query: { $select: FULL_FIELDS } }),
    request("GET", path, { query: { $select: "body" }, headers: TEXT }),
    request("GET", `${path}/attachments`, { query: { $select: "id,name,size,contentType,isInline" } }).catch(() => ({ value: [] })),
  ]);
  const body = rich?.body;
  const html = body?.contentType === "html" && typeof body.content === "string" ? body.content : null;
  const text = typeof plain?.body?.content === "string" ? plain.body.content.trim() : typeof body?.content === "string" ? body.content.trim() : "";
  return {
    ...summary(rich),
    cc: addresses(rich?.ccRecipients),
    replyTo: addresses(rich?.replyTo),
    html,
    text,
    attachmentList: ((attached?.value ?? []) as any[])
      .filter((each) => each.isInline !== true)
      .map((each) => ({ id: String(each.id), name: String(each.name ?? "attachment"), size: Number(each.size ?? 0), type: typeof each.contentType === "string" ? each.contentType : null })),
    link: typeof rich?.webLink === "string" ? rich.webLink : null,
  };
}

/** One email without its text, or null when Outlook no longer has it. */
export async function mailSummary(request: CalendarRequest, id: string): Promise<MailSummary | null> {
  try {
    return summary(await request("GET", `/me/messages/${encodeURIComponent(id)}`, { query: { $select: SUMMARY_FIELDS } }));
  } catch (error) {
    if (error instanceof CatervasError && (error.status === 404 || error.status === 410)) return null;
    throw error;
  }
}

/** Make a new draft in the Drafts folder. */
export async function mailCreateDraft(request: CalendarRequest, fields: DraftFields): Promise<MailSummary> {
  return summary(await request("POST", "/me/messages", { body: draftBody(fields) }));
}

/**
 * Make a reply to an email as a draft, with the words above the email it answers, as Outlook writes a reply. With
 * `all`, everyone the email was sent to is answered too.
 */
export async function mailCreateReply(request: CalendarRequest, id: string, words: string, all = false): Promise<MailSummary> {
  const path = `/me/messages/${encodeURIComponent(id)}/${all ? "createReplyAll" : "createReply"}`;
  return summary(await request("POST", path, { body: { comment: words } }));
}

/** Make a forward of an email as a draft, to the addresses given, with the words above it. */
export async function mailCreateForward(request: CalendarRequest, id: string, to: string[], words: string): Promise<MailSummary> {
  return summary(await request("POST", `/me/messages/${encodeURIComponent(id)}/createForward`, { body: { comment: words, toRecipients: recipients(to) } }));
}

/** Change a draft; the fields left out stay as they are. */
export async function mailChangeDraft(request: CalendarRequest, id: string, fields: DraftFields): Promise<MailSummary> {
  return summary(await request("PATCH", `/me/messages/${encodeURIComponent(id)}`, { body: draftBody(fields) }));
}

/** Send a draft. Outlook files the sent email in Sent Items. */
export async function mailSendDraft(request: CalendarRequest, id: string): Promise<void> {
  await request("POST", `/me/messages/${encodeURIComponent(id)}/send`);
}

/** Delete an email or a draft. Outlook moves it to Deleted Items. */
export async function mailDelete(request: CalendarRequest, id: string): Promise<void> {
  await request("DELETE", `/me/messages/${encodeURIComponent(id)}`);
}

/** Move an email to another folder, by its id or the name Graph knows it by, such as "archive". Its id changes. */
export async function mailMove(request: CalendarRequest, id: string, folder: string): Promise<MailSummary> {
  return summary(await request("POST", `/me/messages/${encodeURIComponent(id)}/move`, { body: { destinationId: folder } }));
}

/** Mark an email read or not read, or flag it or take its flag away. */
export async function mailMark(request: CalendarRequest, id: string, change: { read?: boolean; flagged?: boolean }): Promise<void> {
  await request("PATCH", `/me/messages/${encodeURIComponent(id)}`, {
    body: {
      ...(change.read !== undefined && { isRead: change.read }),
      ...(change.flagged !== undefined && { flag: { flagStatus: change.flagged ? "flagged" : "notFlagged" } }),
    },
  });
}
