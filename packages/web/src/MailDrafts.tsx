import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Mail, X } from "lucide-react";
import type { AgentView } from "@catervas/daemon";
import type { ChatItem } from "./chatLogic";
import { Line } from "./MailApproval";
import { loadMailAccounts, mailPath, type Provider } from "./PersonalMail";
import { Button, FIELD } from "./ui";
import { call } from "./store";

/*
 * The emails that the agent wrote in this chat, in one card at the end of the chat (owner, 22 December 2026). The
 * agent does not wait for them. The person reads, changes, sends or discards them whenever they want.
 */

export type MailDraft = {
  id: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  state: "waiting" | "sending" | "sent" | "failed";
  problem?: string;
  asks?: string;
  about?: string;
  /** Goes up at each change. A send and a change name the one that this page showed. */
  version?: number;
};
export type DraftBatch = {
  id: string;
  thread: string;
  drafts: MailDraft[];
  discarded: number;
  /** Several emails that go into the Drafts folder of the mailbox, once the person allowed that. */
  mailbox?: boolean;
};
export type DraftActs = {
  send: (ids: string[]) => void;
  discard: (ids: string[]) => void;
  /** The person starts to change an email, or ends that without a change. The agent leaves it alone meanwhile. */
  hold: (id: string, on: boolean) => void;
  /** `version` is the one that the person started from. */
  edit: (id: string, email: { to: string[]; subject: string; body: string }, version: number | undefined) => Promise<boolean>;
  /** Opens the provider's page that allows sending. */
  allowSending: () => void;
  /** Opens the provider's page that allows drafts. */
  allowDrafts: () => void;
  /** Puts the emails into the Drafts folder again, after a fault. */
  save: () => void;
  /** Shows the emails here, for a person who does not allow drafts. */
  keepInChat: () => void;
};

const NAMES = { gmail: "Gmail", outlook: "Outlook" };
const emails = (n: number) => (n === 1 ? "1 email" : `${n} emails`);

/** What came of the drafts, once none of them waits: "3/4" is three sent of four written. */
export function draftsDone(choice: string | null, service: string): string {
  const mailbox = choice?.startsWith("mailbox ") ?? false;
  const [sent = 0, total = 0] = (choice ?? "").replace("mailbox ", "").split("/").map(Number);
  // The emails went to another place, which says so itself.
  if (total === 0) return "";
  if (mailbox && sent > 0) return `${sent === 1 ? "1 draft is" : `${sent} drafts are`} in your ${service}. You can read and send ${sent === 1 ? "it" : "them"} there.`;
  if (sent === 0) return total === 1 ? "You discarded the draft. Nothing was sent." : `You discarded ${total} drafts. Nothing was sent.`;
  return `You sent ${emails(sent)} from ${service}.${total > sent ? ` You discarded ${total - sent}.` : ""}`;
}

/** The addresses in what a person types: "kim@example.org, Lee <lee@example.org>". */
export function addressesIn(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .flatMap((part) => /<([^<>]+)>/.exec(part)?.[1]?.trim() ?? part.trim().split(/\s+/))
    .filter(Boolean);
}

/** The copies of an email, open and hidden, for each place that shows who gets it. */
function copiesOf(draft: MailDraft): Array<["Cc" | "Bcc", string]> {
  return ([["Cc", draft.cc], ["Bcc", draft.bcc]] as const).flatMap(([name, list]) => (list && list.length > 0 ? [[name, list.join(", ")]] : []));
}

function Draft({ draft, open, busy, canSend, toggle, onEditing, acts }: { draft: MailDraft; open: boolean; busy: boolean; canSend: boolean; toggle: (() => void) | undefined; onEditing: (id: string, on: boolean) => void; acts: DraftActs }) {
  const [edit, setEdit] = useState<{ to: string; subject: string; body: string; version: number | undefined } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const free = draft.state === "waiting" || draft.state === "failed";
  const recipients = draft.to.join(", ");
  const noAddress = draft.to.length === 0;
  const change = () => {
    setEdit({ to: recipients, subject: draft.subject, body: draft.body, version: draft.version });
    onEditing(draft.id, true);
    acts.hold(draft.id, true);
  };
  const close = () => {
    setEdit(null);
    onEditing(draft.id, false);
  };
  const head = (
    <>
      {toggle && <ChevronRight size={14} aria-hidden className={`mt-0.5 shrink-0 text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">{draft.subject}</span>
        {/* Never cut short: "Send all" sends an email that was not opened, so its row names every receiver. */}
        <span className="block text-ink-3 [overflow-wrap:anywhere]">{noAddress ? "No address yet" : `To: ${recipients}`}</span>
        {copiesOf(draft).map(([name, list]) => (
          <span key={name} className="block text-ink [overflow-wrap:anywhere]">
            {name}: {list}
          </span>
        ))}
      </span>
      {draft.state !== "waiting" && (
        <span className={`flex shrink-0 items-center gap-1 text-[12px] ${draft.state === "failed" ? "text-fail-ink" : "text-ink-2"}`}>
          {draft.state === "sent" && <Check size={13} aria-hidden />}
          {draft.state === "sent" ? "Sent" : draft.state === "sending" ? "Sending…" : draft.asks ? "Google asks" : "Not sent"}
        </span>
      )}
    </>
  );
  async function save() {
    if (!edit) return;
    if (await acts.edit(draft.id, { to: addressesIn(edit.to), subject: edit.subject, body: edit.body }, edit.version)) close();
  }
  return (
    <li className="border-t border-line first:border-t-0">
      {toggle && (
        <button type="button" aria-expanded={open} className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left text-[13px] hover:bg-sunken" onClick={toggle}>
          {head}
        </button>
      )}
      {open && (
        <div className={`px-4 pb-3.5 text-[13px] ${toggle ? "" : "pt-1"}`}>
          {edit ? (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <label className="block text-ink-3">
                To
                <input className={`${FIELD} mt-1 w-full`} required autoFocus={noAddress} placeholder="name@example.com" value={edit.to} onChange={(event) => setEdit({ ...edit, to: event.target.value })} />
              </label>
              {copiesOf(draft).length > 0 && (
                <div>
                  <dl className="space-y-1">
                    {copiesOf(draft).map(([name, list]) => (
                      <Line key={name} name={name}>{list}</Line>
                    ))}
                  </dl>
                  <p className="mt-1 text-[12px] text-ink-3">They get this email too. To change that, tell the agent, or discard the draft.</p>
                </div>
              )}
              <label className="block text-ink-3">
                Subject
                <input className={`${FIELD} mt-1 w-full`} value={edit.subject} onChange={(event) => setEdit({ ...edit, subject: event.target.value })} />
              </label>
              <label className="block text-ink-3">
                Text
                <textarea className="field mt-1 w-full py-2" rows={Math.min(16, Math.max(6, edit.body.split("\n").length + 1))} value={edit.body} onChange={(event) => setEdit({ ...edit, body: event.target.value })} />
              </label>
              <div className="flex gap-2">
                <Button type="submit" variant="primary" disabled={busy}>
                  Save
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    close();
                    acts.hold(draft.id, false);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <>
              <div className="rounded-lg bg-sunken px-3 py-2.5">
                <dl className="space-y-1">
                  <Line name="To">{noAddress ? <span className="text-ink-3">No address yet</span> : recipients}</Line>
                  {copiesOf(draft).map(([name, list]) => (
                    <Line key={name} name={name}>{list}</Line>
                  ))}
                  {draft.about && <Line name="Reply to">{draft.about}</Line>}
                  <Line name="Subject">
                    <span className="font-medium">{draft.subject}</span>
                  </Line>
                </dl>
                <p className="mt-2.5 max-h-72 overflow-y-auto border-t border-line-mid pt-2.5 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]" tabIndex={0} aria-label="The text of the email">
                  {draft.body}
                </p>
              </div>
              {draft.problem && (
                <p role="alert" className="mt-2 text-fail-ink">
                  {draft.problem}
                  {draft.asks && <span className="mt-1 block whitespace-pre-wrap text-ink">{draft.asks}</span>}
                </p>
              )}
              {free && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {canSend && !noAddress && (
                    <Button variant={toggle ? "plain" : "primary"} disabled={busy} onClick={() => acts.send([draft.id])}>
                      {draft.asks ? "Yes, send" : draft.state === "failed" ? "Send again" : "Send"}
                    </Button>
                  )}
                  <Button variant={noAddress && !toggle ? "primary" : "plain"} disabled={busy} onClick={change}>
                    {noAddress ? "Add the address" : "Edit"}
                  </Button>
                  <Button variant={confirm ? "danger" : "quiet"} disabled={busy} onBlur={() => setConfirm(false)} onClick={() => (confirm ? acts.discard([draft.id]) : setConfirm(true))}>
                    {confirm ? "Discard this draft?" : "Discard"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function DraftsCard({ agentName, service, batch, address, canSend, busy, error, page, acts }: { agentName: string; service: Provider; batch: DraftBatch; address: string | undefined; canSend: boolean; busy: boolean; error: string; page?: string | null; acts: DraftActs }) {
  const [opened, setOpened] = useState<string | null>(null);
  const [editing, setEditing] = useState<readonly string[]>([]);
  const onEditing = (id: string, on: boolean) => setEditing((now) => (on ? [...now, id] : now.filter((each) => each !== id)));
  const waiting = batch.drafts.filter((draft) => draft.state !== "sent");
  const free = waiting.filter((draft) => draft.state === "waiting" && draft.to.length > 0);
  const one = batch.drafts.length === 1;
  const sending = waiting.length > 0 && waiting.every((draft) => draft.state === "sending");
  // An email that the person changes now is not finished, so nothing sends it from under their hands.
  const unsaved = batch.drafts.some((draft) => editing.includes(draft.id));
  return (
    <div role="group" aria-label={`Emails that ${agentName} wrote`} className="panel pop-in overflow-hidden py-0">
      <p className="flex items-start gap-2.5 px-4 pt-3.5 pb-2.5 text-[14px] text-ink">
        <Mail size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1">
          <span className="font-medium" role="status">{sending ? `Catervas sends ${emails(waiting.length)}…` : waiting.length === 1 ? "1 email is in draft" : `${waiting.length} emails are in draft`}</span>
          <span className="block truncate text-[12px] text-ink-3">{address ? `From ${address}` : NAMES[service]}</span>
        </span>
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-wait" />
      </p>
      <ul className={one ? "" : "border-t border-line"}>
        {batch.drafts.map((draft) => (
          <Draft key={draft.id} draft={draft} open={one || opened === draft.id || editing.includes(draft.id)} busy={busy} canSend={canSend} toggle={one ? undefined : () => setOpened(opened === draft.id ? null : draft.id)} onEditing={onEditing} acts={acts} />
        ))}
      </ul>
      {(!canSend || !one || error) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          {!canSend ? (
            <>
              <Button variant="primary" disabled={busy || !address} onClick={acts.allowSending}>
                Allow sending…
              </Button>
              <span className="min-w-0 flex-1 text-[12px] text-ink-3">{address ? `${service === "gmail" ? "Google" : "Microsoft"} asks you one time. The drafts stay here.` : `Connect ${NAMES[service]} under Catervas Skills first. The drafts stay here.`}</span>
            </>
          ) : (
            !one && (
              <>
                {free.length > 1 && (
                  <Button variant="primary" disabled={busy || unsaved} onClick={() => acts.send(free.map((draft) => draft.id))}>
                    Send all {free.length}
                  </Button>
                )}
                <span className="min-w-0 flex-1 text-[12px] text-ink-3">{unsaved ? "Save or cancel your change before you send all." : "Each email shows everyone who gets it. Press one to read it. Nothing goes out before you choose Send."}</span>
              </>
            )
          )}
          {!canSend && <PageLink page={page} />}
          {error && (
            <p role="alert" className="w-full text-[12px] text-fail-ink">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** For a browser that did not open the provider's page by itself, as one that blocks new tabs does. */
function PageLink({ page }: { page: string | null | undefined }) {
  if (!page) return null;
  return (
    <p className="w-full text-[12px] text-ink-2">
      Finish on the page that opened.{" "}
      <a href={page} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        Open the page again
      </a>
    </p>
  );
}

/** Several emails on their way to the Drafts folder: the one permission that is missing, or what went wrong. */
export function MailboxCard({ service, batch, mayDraft, address, busy, error, page, acts }: { service: Provider; batch: DraftBatch; mayDraft: boolean; address: string | undefined; busy: boolean; error: string; page?: string | null; acts: DraftActs }) {
  const company = service === "gmail" ? "Google" : "Microsoft";
  const left = batch.drafts.filter((draft) => draft.state !== "sent");
  const failed = left.find((draft) => draft.state === "failed");
  const saving = left.some((draft) => draft.state === "sending");
  return (
    <div role="group" aria-label={`Emails for your ${NAMES[service]} drafts`} className="panel pop-in px-4 py-3.5">
      <p className="flex items-start gap-2.5 text-[14px] text-ink">
        <Mail size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
        <span className="min-w-0 flex-1 font-medium">{saving ? `Catervas puts ${emails(left.length)} into your ${NAMES[service]} drafts…` : failed ? `${emails(left.length)} ${left.length === 1 ? "is" : "are"} not in your ${NAMES[service]} drafts` : `${emails(left.length)} ${left.length === 1 ? "is" : "are"} ready for your ${NAMES[service]} drafts`}</span>
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-wait" />
      </p>
      {!saving && (
        <>
          <p className="mt-1.5 pl-[26px] text-[13px] text-ink-2">
            {!address
              ? `Connect ${NAMES[service]} under Catervas Skills first. The emails stay here.`
              : failed
                ? failed.problem
                : mayDraft
                  ? `They are not in your ${NAMES[service]} drafts yet.`
                  : `${company} asks you one time. Its page says that Catervas can read and change your email. Catervas only adds drafts.`}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 pl-[26px]">
            {address && (
              <Button variant="primary" disabled={busy} onClick={mayDraft ? acts.save : acts.allowDrafts}>
                {mayDraft ? "Try again" : "Allow drafts…"}
              </Button>
            )}
            <Button disabled={busy} onClick={acts.keepInChat}>
              {left.length === 1 ? "Show it here instead" : "Show them here instead"}
            </Button>
            {!mayDraft && <PageLink page={page} />}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-2 pl-[26px] text-[12px] text-fail-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** The drafts of a chat: the card while some wait, and one quiet line after that. */
export function MailDrafts({ item, agent, sessionId }: { item: Extract<ChatItem, { kind: "permission" }>; agent: AgentView; sessionId: string | null }) {
  const waits = item.choice === undefined;
  const [found, setFound] = useState<{ service: Provider; batch: DraftBatch; address: string | undefined; canSend: boolean; mayDraft: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** The provider's page that waits for the person, by its address. */
  const [page, setPage] = useState<string | null>(null);
  /** Whether the last read failed, so that its words go away when the next one succeeds. */
  const unread = useRef(false);
  const allowing = page !== null;
  const load = useCallback(async () => {
    if (!sessionId) return;
    const accounts = await loadMailAccounts(agent, sessionId);
    const service = (["gmail", "outlook"] as const).find((each) => accounts[each].drafts?.some((batch) => item.id.endsWith(batch.id)));
    if (!service) return;
    const { drafts, address, send, mayDraft, again, waiting, error: refused } = accounts[service];
    setFound({ service, batch: drafts!.find((batch) => item.id.endsWith(batch.id))!, address, canSend: Boolean(address) && send && !again, mayDraft: mayDraft === true && !again });
    // The provider's page is open for as long as Catervas waits for the person to come back from it.
    if (!waiting) setPage(null);
    if (!waiting && refused && !again) setError(refused);
  }, [agent.id, sessionId, item.id]);
  // The agent can add drafts while the card shows, and each email that goes out changes its row.
  const moves = agent.activity !== "idle" || allowing || (found?.batch.drafts.some((draft) => draft.state === "sending") ?? false);
  useEffect(() => {
    if (!waits) return;
    let active = true;
    const read = () =>
      void load().then(
        () => {
          if (active && unread.current) setError("");
          unread.current = false;
        },
        (problem) => {
          if (!active) return;
          unread.current = true;
          // With the reason, such as an invitation to the workspace that is open. The person can do something about it.
          setError(`Catervas cannot show the drafts now. ${(problem as Error).message}`);
        },
      );
    read();
    const timer = window.setInterval(read, moves ? 1200 : 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [load, waits, moves]);
  if (!waits) {
    const done = draftsDone(item.choice ?? null, item.tool.endsWith("Gmail") ? "Gmail" : "Outlook");
    if (done === "") return null;
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {done.startsWith("You discarded") ? <X size={14} aria-hidden /> : <Check size={14} aria-hidden />}
        <span className="min-w-0">{done}</span>
      </p>
    );
  }
  if (!found) return error ? <p role="alert" className="text-[13px] text-ink-2">{error}</p> : null;
  const { service } = found;
  async function act(body: Record<string, unknown>): Promise<{ url?: string } | null> {
    setBusy(true);
    setError("");
    try {
      const answer = await call<{ url?: string }>("POST", mailPath(agent), { provider: service, thread: sessionId, ...body });
      await load().catch(() => undefined);
      return answer;
    } catch (problem) {
      setError((problem as Error).message);
      // What was refused can be out of date on this page, so it shows what is there now.
      await load().catch(() => undefined);
      return null;
    } finally {
      setBusy(false);
    }
  }
  const open = (action: "enable" | "allow-drafts") =>
    void act({ action }).then((answer) => {
      if (!answer?.url) return;
      setPage(answer.url);
      window.open(answer.url, "_blank", "noopener,noreferrer");
    });
  const acts: DraftActs = {
    send: (ids) => void act({ action: "send-drafts", ids, versions: Object.fromEntries(found.batch.drafts.flatMap((each) => (ids.includes(each.id) && each.version !== undefined ? [[each.id, each.version]] : []))) }),
    discard: (ids) => void act({ action: "discard-drafts", ids }),
    hold: (id, on) => {
      if (!on) setError("");
      void call("POST", mailPath(agent), { provider: service, thread: sessionId, action: "hold-draft", id, on }).catch(() => undefined);
    },
    edit: async (id, email, version) => (await act({ action: "edit-draft", id, ...email, ...(version !== undefined && { version }) })) !== null,
    allowSending: () => open("enable"),
    allowDrafts: () => open("allow-drafts"),
    save: () => void act({ action: "save-drafts" }),
    keepInChat: () => void act({ action: "keep-in-chat" }),
  };
  if (found.batch.mailbox) return <MailboxCard service={service} batch={found.batch} mayDraft={found.mayDraft} address={found.address} busy={busy} error={error} page={page} acts={acts} />;
  return <DraftsCard agentName={agent.name} service={service} batch={found.batch} address={found.address} canSend={found.canSend} busy={busy} error={error} page={page} acts={acts} />;
}
