import { useEffect, useState } from "react";
import type { AgentView, DomainMailView, GroupView, MailboxView } from "@catervas/daemon";
import { AddDomain, DomainSettings } from "./EmailDomains";
import { mayManagePeople } from "./people";
import { EmailSymbol } from "./placeSymbols";
import { Section } from "./Settings";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, Switch } from "./ui";

/*
 * The Email section of a workspace's Settings (owner, 13 December 2026, when the Email tab left Catervas). People
 * read no mail in Catervas any more, but the workspace's agents still use its mail with their email tools, and jobs
 * still wake for each email. So what they depend on is set up here, by an Owner, as it was on the tab:
 *
 * - the workspace's Outlook mailbox: the sign-in, which agents may use it, what they may do and which folders they
 *   read. Only where the host offers it: Catervas Cloud answers that it is not offered, and the part is left out.
 * - email with the workspace's own domains (EmailDomains.tsx): the Cloudflare sign-in, the domains and the aliases,
 *   with the agents that read each alias.
 *
 * Both are read again when the stream says the workspace's mail changed, as when a sign-in in another tab ends.
 */
export function EmailSettingsSection({ group }: { group: GroupView }) {
  const { agents, emailChanges, people } = useCatervas();
  const owner = mayManagePeople(people[group.id]);
  const members = agents.filter((agent) => group.members.includes(agent.id));
  const changes = emailChanges[group.id] ?? 0;
  const [mailbox, setMailbox] = useState<MailboxView | null>(null);
  const [domains, setDomains] = useState<DomainMailView | null>(null);

  useEffect(() => {
    if (!owner) return;
    let current = true;
    void store.loadMailbox(group.id).then((next) => {
      if (current && next) setMailbox(next);
    });
    void store.loadDomains(group.id).then((next) => {
      if (current && next) setDomains(next);
    });
    return () => {
      current = false;
    };
  }, [group.id, changes, owner]);

  const outlook = mailbox !== null && (mailbox.offered || mailbox.signedIn);
  return (
    <Section
      title="Email"
      icon={<EmailSymbol size={15} />}
      hint="The mail this workspace's agents read and answer."
      info="Agents read and answer the workspace's email with their email tools, and a job can start when an email arrives. Nobody reads the mail here: open it in Outlook or where your domain's mail goes."
    >
      {!owner ? (
        <p className="text-[12.5px] text-ink-3">Only an Owner of this workspace can set up its email.</p>
      ) : (
        <div className="space-y-4">
          {outlook && <OutlookPart group={group} view={mailbox} members={members} onView={setMailbox} />}
          <div className="space-y-3">
            <h3 className="text-[13px] font-semibold">The workspace's own domains</h3>
            {domains === null ? (
              <p className="text-[12.5px] text-ink-3">Reading…</p>
            ) : (
              <>
                {domains.domains.map((domain) => (
                  <DomainSettings key={domain.id} group={group} view={domains} domain={domain} members={members} onView={setDomains} />
                ))}
                <AddDomain group={group} view={domains} onView={setDomains} />
              </>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

/** The workspace's Outlook mailbox: the sign-in, then which agents may use it, what they may do and which folders. */
function OutlookPart({ group, view, members, onView }: { group: GroupView; view: MailboxView; members: AgentView[]; onView: (view: MailboxView) => void }) {
  if (!view.signedIn) {
    return (
      <div className="space-y-2">
        <h3 className="text-[13px] font-semibold">Outlook mailbox</h3>
        <p className="text-[12.5px] text-ink-3">
          Connect the workspace's Outlook mailbox, so that its agents can read the email, write replies and, with your yes, send them. Each workspace connects its own mailbox, and no
          other workspace can see it.
        </p>
        {view.ended && (
          <p role="status" className="text-[12.5px] text-fail-ink">
            Microsoft no longer accepts the earlier sign-in. Sign in again, so that agents can read the mailbox.
          </p>
        )}
        <Button variant="primary" onClick={() => void store.signInMailbox(group.id)}>
          Sign in with Microsoft
        </Button>
      </div>
    );
  }
  const settings = view.settings;
  const change = async (next: Partial<MailboxView["settings"]>) => {
    const changed = await store.setMailboxSettings(group.id, next);
    if (changed) onView(changed);
  };
  const levels = [
    { id: "read", label: "Read only", text: "Agents can read and search, but not write." },
    { id: "draft", label: "Read and write drafts", text: "Agents write drafts and replies in Outlook. An email goes out only after your yes on Waiting on you." },
    { id: "send", label: "Read, write and send on their own", text: "Emails go out without asking you first." },
  ] as const;
  const own = view.folders.filter((each) => !each.wellKnown).map((each) => each.name);
  return (
    <div aria-label="Outlook mailbox" role="group" className="space-y-3">
      <div>
        <h3 className="text-[13px] font-semibold">Outlook mailbox</h3>
        <p className="text-[12.5px] text-ink-3">Outlook · {view.account?.email ?? view.account?.name ?? "signed in"}</p>
        {!view.canSend && <p className="mt-1 text-[12px] text-fail-ink">This sign-in cannot send email. Sign in again to allow it.</p>}
        {view.note && (
          <p role="status" className="mt-1 text-[12px] text-ink-2">
            {view.note}
          </p>
        )}
      </div>
      <fieldset>
        <legend className="mb-1 text-[13px]">Which agents can use this mailbox</legend>
        {members.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">This workspace has no agents yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {members.map((agent) => {
              const on = !settings.off.includes(agent.id);
              return (
                <li key={agent.id} className="flex max-w-[420px] items-center gap-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                  <Switch
                    on={on}
                    label={`${agent.name} can use the mailbox`}
                    onChange={(next) => void change({ off: next ? settings.off.filter((each) => each !== agent.id) : [...settings.off, agent.id] })}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-[13px]">What they may do</legend>
        {levels.map((level) => (
          <label key={level.id} className="flex items-start gap-2.5 border-t border-line py-2 text-[13px]">
            <input type="radio" name={`level-${group.id}`} className="mt-0.5 size-4" checked={settings.level === level.id} onChange={() => void change({ level: level.id })} />
            <span>
              {level.label}
              <span className="block text-[12px] text-ink-3">{level.text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-[13px]">Folders agents can read</legend>
        <label className="flex items-start gap-2.5 border-t border-line py-2 text-[13px]">
          <input type="radio" name={`folders-${group.id}`} className="mt-0.5 size-4" checked={settings.folders === "main"} onChange={() => void change({ folders: "main" })} />
          <span>Inbox, Drafts, Sent and Archive</span>
        </label>
        <label className="flex items-start gap-2.5 border-t border-line py-2 text-[13px]">
          <input type="radio" name={`folders-${group.id}`} className="mt-0.5 size-4" checked={settings.folders === "all"} onChange={() => void change({ folders: "all" })} />
          <span>
            Every folder
            {own.length > 0 && (
              <span className="block text-[12px] text-ink-3">
                Also {own.slice(0, 4).join(", ")}
                {own.length > 4 ? " and more" : ""}
              </span>
            )}
          </span>
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button dense onClick={() => void store.signInMailbox(group.id)}>
          Sign in again
        </Button>
        <ConfirmButton
          dense
          variant="danger"
          confirmLabel="Disconnect"
          question="Catervas forgets the sign-in. Your email stays in Outlook."
          onConfirm={async () => {
            const next = await store.signOutMailbox(group.id);
            if (next) onView(next);
          }}
        >
          Disconnect
        </ConfirmButton>
      </div>
    </div>
  );
}
