import { Cloud, ExternalLink, Globe, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AgentView, CloudflareZone, DomainMailView, GroupView, MailDomainView } from "@catervas/daemon";
import { store } from "./store";
import { Button, ConfirmButton } from "./ui";

/*
 * Email with the workspace's own domains (owner, 5 December 2026), set up in the Email section of the workspace's
 * Settings since 13 December 2026, when the Email tab left. An Owner signs the workspace in to their own Cloudflare
 * account, where the DNS of the domain already is; Catervas switches on Cloudflare's email service for each domain
 * and makes a rule for each alias. The agents an Owner chooses read the mail of each alias with their email tools,
 * and jobs can wake for each email that arrives. People read no mail here.
 */

const STATUS: Record<MailDomainView["status"], { words: string; dot: string }> = {
  ready: { words: "Ready", dot: "bg-run" },
  "setting-up": { words: "Setting up", dot: "bg-wait" },
  problem: { words: "Needs a look", dot: "bg-fail" },
};

function Pane({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <h4 className="mr-1 text-[14px] font-semibold">{title}</h4>
        <span className="ml-auto" />
        {actions}
      </div>
      <div>{children}</div>
    </section>
  );
}

function Centered({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start">
      <p className="flex items-center gap-2 text-[13.5px] font-medium">
        <span aria-hidden className="text-ink-3">{icon}</span>
        {title}
      </p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">{text}</p>
      {children}
    </div>
  );
}

/** Add a domain: sign in to Cloudflare first, then choose a domain of that account or type a subdomain of one. */
export function AddDomain({ group, view, onView }: { group: GroupView; view: DomainMailView; onView: (view: DomainMailView) => void }) {
  const [zones, setZones] = useState<CloudflareZone[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  useEffect(() => {
    if (!view.signedIn) return;
    let current = true;
    void store.loadZones(group.id).then((found) => {
      if (current && found) setZones(found.zones);
    });
    return () => {
      current = false;
    };
  }, [group.id, view.signedIn]);

  if (!view.offered) {
    return (
      <Pane title="Add domain">
        <Centered icon={<Cloud size={15} />} title="Cloudflare sign-in is not ready yet" text="Catervas's Cloudflare app is not set up on catervas.com yet, so this copy of Catervas cannot add a domain." />
      </Pane>
    );
  }
  if (!view.signedIn) {
    return (
      <Pane title="Add domain">
        <Centered
          icon={<Cloud size={15} />}
          title="Bring your own domain"
          text="Sign in to the Cloudflare account where the DNS of your domain is. Catervas switches on Cloudflare's email service for the domain and makes the aliases you add. Each email reaches Catervas within seconds. The agents you choose can read it, and a job can start for it."
        >
          {view.ended && (
            <p role="status" className="mt-4 text-[12.5px] text-fail-ink">
              Cloudflare no longer accepts the earlier sign-in. Sign in again to change domains and aliases. Mail still arrives.
            </p>
          )}
          <div className="mt-3">
            <Button variant="primary" onClick={() => void store.signInCloudflare(group.id)}>
              Sign in to Cloudflare
            </Button>
          </div>
          <p className="mt-2 text-[12px] text-ink-3">Only an Owner of the workspace can add domains. Receiving mail on Cloudflare is free.</p>
        </Centered>
      </Pane>
    );
  }
  const add = async (domain: string) => {
    setBusy(true);
    setRefused(null);
    const answer = await store.addDomain(group.id, domain);
    setBusy(false);
    if (answer.refused) setRefused(answer.refused);
    if (answer.view) {
      onView(answer.view);
      setName("");
    }
  };
  const taken = new Set(view.domains.map((domain) => domain.name));
  return (
    <Pane
      title="Add domain"
      actions={
        <ConfirmButton dense confirmLabel="Sign out of Cloudflare" question="Mail keeps arriving, but domains and aliases cannot change until you sign in again." onConfirm={() => void store.signOutCloudflare(group.id).then((next) => next && onView(next))}>
          Sign out of Cloudflare
        </ConfirmButton>
      }
    >
      <div className="max-w-[620px] space-y-5">
        <p role="note" className="rounded-md border border-wait/40 bg-wait-soft px-3 py-2 text-[12.5px] leading-relaxed text-wait-ink">
          Warning: Use a subdomain, such as agents.acme.com, for a domain that already receives mail through Google Workspace or Microsoft 365. Cloudflare's email
          service replaces the mail records of the domain, and the old mailboxes stop receiving mail. Catervas refuses such a domain to keep that mail safe.
        </p>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== "") void add(name);
          }}
        >
          <input
            aria-label="Domain or subdomain"
            placeholder="agents.acme.com"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-line-mid bg-surface px-3 text-[13.5px] outline-none focus:border-line-strong"
          />
          <Button variant="primary" type="submit" aria-busy={busy} disabled={busy || name.trim() === ""}>
            Add
          </Button>
        </form>
        {refused && (
          <p role="alert" className="rounded-md border border-fail/40 bg-fail-soft px-3 py-2 text-[12.5px] text-fail-ink">
            {refused}
          </p>
        )}
        <div>
          <p className="mb-2 text-[12px] text-ink-3">Domains in your Cloudflare account</p>
          {zones === null ? (
            <p className="text-[12.5px] text-ink-3">Reading…</p>
          ) : zones.length === 0 ? (
            <p className="text-[12.5px] text-ink-3">This Cloudflare account has no active domain. Add one in Cloudflare first.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {zones.map((zone) => (
                <li key={zone.id} className="flex items-center gap-3 px-3 py-2">
                  <Globe size={15} aria-hidden className="text-ink-3" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px]">{zone.name}</span>
                    <span className="block text-[11.5px] text-ink-3">{zone.accountName}</span>
                  </span>
                  <Button dense onClick={() => setName(`agents.${zone.name}`)}>
                    Use a subdomain
                  </Button>
                  <Button dense disabled={busy || taken.has(zone.name)} onClick={() => void add(zone.name)}>
                    {taken.has(zone.name) ? "Added" : "Add"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Pane>
  );
}

/** Who may read an alias: every agent of the workspace, or the ones chosen. */
function ReadersChooser({ members, readers, onChange }: { members: AgentView[]; readers: string[] | null; onChange: (readers: string[] | null) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-[12px] text-ink-3">Agents that read this alias</legend>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={readers === null} onChange={(event) => onChange(event.target.checked ? null : [])} />
        Every agent of the workspace, new ones too
      </label>
      {readers !== null &&
        members.map((agent) => (
          <label key={agent.id} className="ml-5 flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={readers.includes(agent.id)}
              onChange={(event) => onChange(event.target.checked ? [...readers, agent.id] : readers.filter((each) => each !== agent.id))}
            />
            {agent.name}
          </label>
        ))}
    </fieldset>
  );
}

const readersWords = (readers: string[] | null, members: AgentView[]) =>
  readers === null
    ? "Every agent"
    : readers.length === 0
      ? "No agent"
      : readers.map((id) => members.find((agent) => agent.id === id)?.name ?? "a removed agent").join(", ");

/** One domain: its status, its aliases and who reads each, a new alias, and removing the domain. */
export function DomainSettings({
  group,
  view,
  domain,
  members,
  onView,
}: {
  group: GroupView;
  view: DomainMailView;
  domain: MailDomainView;
  members: AgentView[];
  onView: (view: DomainMailView) => void;
}) {
  const [name, setName] = useState("");
  const [readers, setReaders] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const addAlias = async () => {
    setBusy(true);
    setRefused(null);
    const answer = await store.addAlias(group.id, domain.id, name, readers);
    setBusy(false);
    if (answer.refused) setRefused(answer.refused);
    if (answer.view) {
      onView(answer.view);
      setName("");
    }
  };

  return (
    <Pane
      title={domain.name}
      actions={
        <>
          {domain.status !== "ready" && view.signedIn && (
            <Button dense icon={<RefreshCw size={14} aria-hidden />} onClick={() => void store.checkDomains(group.id).then((next) => next && onView(next))}>
              Check again
            </Button>
          )}
          {view.signedIn && (
            <ConfirmButton
              dense
              variant="danger"
              confirmLabel={`Remove ${domain.name}`}
              question="Its aliases stop receiving mail, and the mail kept of them is deleted. Cloudflare's email service stays on for the domain."
              onConfirm={() =>
                void store.removeDomain(group.id, domain.id).then((next) => {
                  if (next) onView(next);
                })
              }
            >
              <Trash2 size={14} aria-hidden /> Remove domain
            </ConfirmButton>
          )}
        </>
      }
    >
      <div className="max-w-[640px] space-y-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-3">
          <span className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${STATUS[domain.status].dot}`} /> {STATUS[domain.status].words}
          </span>
          <span>Cloudflare account: {domain.accountName}</span>
          <span>{domain.live ? "Connected: mail arrives at once" : "Not connected now: mail waits in Catervas's mail service until Catervas connects"}</span>
        </div>
        {domain.confirm && <ConfirmAddress group={group} confirm={domain.confirm} onView={onView} />}
        {domain.status === "setting-up" && (
          <p role="status" className="text-[12.5px] text-ink-2">
            Cloudflare is writing the mail records of {domain.name}. This usually takes a few minutes.
          </p>
        )}
        {domain.note && (
          <p role="status" className="rounded-md border border-fail/40 bg-fail-soft px-3 py-2 text-[12.5px] text-fail-ink">
            {domain.note}
          </p>
        )}
        {!view.signedIn && (
          <p role="status" className="rounded-md border border-line-mid bg-sunken px-3 py-2 text-[12.5px] text-ink-2">
            Mail still arrives. Sign in to Cloudflare again to add or remove aliases.{" "}
            <button type="button" className="underline" onClick={() => void store.signInCloudflare(group.id)}>
              Sign in to Cloudflare
            </button>
          </p>
        )}

        <div>
          <h3 className="mb-2 text-[13px] font-semibold">Aliases</h3>
          {domain.aliases.length === 0 ? (
            <p className="text-[12.5px] text-ink-3">No alias yet. Add one below, such as support or billing.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {domain.aliases.map((alias) => (
                <li key={alias.id} className="px-3 py-2">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-[13.5px]">{alias.address}</span>
                    <span className="text-[12px] text-ink-3">{readersWords(alias.readers, members)}</span>
                    <Button dense variant="quiet" onClick={() => setEditing(editing === alias.id ? null : alias.id)}>
                      Agents
                    </Button>
                    {view.signedIn && (
                      <ConfirmButton
                        dense
                        aria-label={`Remove ${alias.address}`}
                        confirmLabel={`Remove ${alias.address}`}
                        question="Mail to this address is refused from now on, and the mail kept of it is deleted."
                        onConfirm={() => void store.removeAlias(group.id, alias.id).then((next) => next && onView(next))}
                      >
                        <Trash2 size={14} aria-hidden />
                      </ConfirmButton>
                    )}
                  </div>
                  {editing === alias.id && (
                    <div className="mt-2 rounded-md bg-sunken p-3">
                      <ReadersChooser members={members} readers={alias.readers} onChange={(next) => void store.setAliasReaders(group.id, alias.id, next).then((after) => after && onView(after))} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {view.signedIn && (
          <form
            className="space-y-3 rounded-lg border border-line p-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() !== "") void addAlias();
            }}
          >
            <h3 className="text-[13px] font-semibold">New alias</h3>
            <div className="flex items-center gap-2">
              <input
                aria-label="Alias name"
                placeholder="support"
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="h-9 w-[220px] rounded-md border border-line-mid bg-surface px-3 text-[13.5px] outline-none focus:border-line-strong"
              />
              <span className="text-[13.5px] text-ink-3">@{domain.name}</span>
            </div>
            <ReadersChooser members={members} readers={readers} onChange={setReaders} />
            {refused && (
              <p role="alert" className="text-[12.5px] text-fail-ink">
                {refused}
              </p>
            )}
            <Button variant="primary" type="submit" aria-busy={busy} disabled={busy || name.trim() === "" || domain.status === "problem" || domain.confirm !== null}>
              Add alias
            </Button>
          </form>
        )}
      </div>
    </Pane>
  );
}

/**
 * The one step only the person can do: open Cloudflare's confirmation link for the workspace's Catervas address.
 * Cloudflare's check for robots keeps Catervas from opening it. Aliases can be added once Cloudflare says it is done.
 */
function ConfirmAddress({ group, confirm, onView }: { group: GroupView; confirm: { address: string; link: string | null }; onView: (view: DomainMailView) => void }) {
  const [checking, setChecking] = useState(false);
  return (
    <div role="status" className="space-y-2 rounded-md border border-wait/40 bg-wait-soft px-3 py-3 text-[12.5px] leading-relaxed text-wait-ink">
      <p className="font-semibold">Confirm the Catervas address in Cloudflare</p>
      <p>
        Your aliases forward their mail to <span className="font-mono">{confirm.address}</span>. Cloudflare sent a confirmation link for it, and you must open it one time.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {confirm.link ? (
          <a href={confirm.link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-ink hover:bg-primary-hover">
            <ExternalLink size={14} aria-hidden /> Open the confirmation link
          </a>
        ) : (
          <span>The link arrives in a moment…</span>
        )}
        <Button
          dense
          aria-busy={checking}
          disabled={checking}
          onClick={() => {
            setChecking(true);
            void store.checkDomains(group.id).then((next) => {
              setChecking(false);
              if (next) onView(next);
            });
          }}
        >
          I opened the link
        </Button>
      </div>
    </div>
  );
}
