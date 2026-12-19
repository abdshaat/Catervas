import { Users, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { GroupView } from "@catervas/daemon";
import type { Role } from "@catervas/core";
import { Panel } from "./Dashboard";
import { PersonMark } from "./PersonMark";
import { invitationEnded, isLastOwner, lastHereWords, looksLikeEmail, mayManagePeople, MEMBER_REACH, roleWord, type Members } from "./people";
import { store, type CloudInvitation } from "./store";
import { Button, ConfirmButton, FIELD } from "./ui";

/** The words of the two invitation forms, kept together so that the tests can read them. */
export const INVITE_WORDS = {
  cloudTitle: "Invite a new person to Catervas Cloud",
  cloudNote: "Catervas sends no email. Send them this dashboard's address. They have seven days to sign in with this email address.",
  knownOnly: "Only people who already signed in to Catervas Cloud. They join at once.",
};

/** A day such as "5 December", in the reader's own language. */
function dayOf(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

/**
 * The Members tab of a workspace: who is in it, in what role, and who has been
 * asked to join. An Owner adds people, changes their role and removes them; a
 * Member reads the same list without the controls. The last Owner cannot be
 * removed or made a Member, so a workspace is never left without one.
 *
 * Adding someone sends no email in the private release: the person signs in at
 * the dashboard's address, and their invitation becomes a membership then.
 * Where the host ends invitations (the cloud, after seven days), each one says
 * when it ends, and an ended one says so and lets nobody in.
 */
export function MembersView({
  group,
  people,
  now = Date.now(),
  invites = true,
  cloudInvites = false,
  startsAlone = false,
}: {
  group: GroupView;
  people: Members | undefined;
  now?: number;
  /** Whether the caller may invite people to this workspace. */
  invites?: boolean;
  /** Whether the caller may invite a new person to Catervas Cloud itself: only its first Owners. */
  cloudInvites?: boolean;
  /** Whether each invited person starts alone, so that a workspace takes only people who already signed in. */
  startsAlone?: boolean;
}) {
  if (!people) {
    return (
      <Panel title="Members" icon={<Users size={14} aria-hidden />}>
        <p className="px-4 py-5 text-[13px] text-ink-3">Reading who is in {group.name}…</p>
      </Panel>
    );
  }
  const manages = mayManagePeople(people);
  return (
    <div className="max-w-4xl space-y-4">
      {cloudInvites && <CloudInvite now={now} />}
      {manages && invites && <Invite group={group} startsAlone={startsAlone} />}
      <Panel title="Members" icon={<Users size={14} aria-hidden />} count={people.members.length + people.invitations.length}>
        <ul>
          {people.members.map((member) => {
            const you = member.personId === people.you.personId;
            const last = isLastOwner(people, member.personId);
            return (
              <li
                key={member.personId}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,1.6fr)_9rem_minmax(0,1fr)_auto]"
              >
                <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
                  <PersonMark personId={member.personId} name={member.name} size={34} />
                  <div className="min-w-0">
                    <p className="truncate text-[14px]">
                      {member.name}
                      {you && <span className="text-ink-3"> (you)</span>}
                    </p>
                    {member.email && member.email !== member.name && <p className="truncate text-[12px] text-ink-3">{member.email}</p>}
                  </div>
                </div>
                <div>
                  {manages ? (
                    <select
                      aria-label={`Role of ${member.name}`}
                      value={member.role}
                      disabled={last}
                      title={last ? "The last Owner stays an Owner. Make someone else an Owner first." : undefined}
                      className={`${FIELD} w-32`}
                      onChange={(event) => void store.setRole(group.id, member.personId, event.target.value as Role)}
                    >
                      <option value="owner">Owner</option>
                      <option value="member">Member</option>
                    </select>
                  ) : (
                    <span className="text-[13px] text-ink-2">{roleWord(member.role)}</span>
                  )}
                </div>
                <p className="text-right text-[13px] text-ink-3 sm:text-left">
                  <span className="sr-only">Last here: </span>
                  {you ? "Now" : lastHereWords(member.lastSeenAt, now)}
                </p>
                <div className="col-span-2 flex justify-end sm:col-span-1">
                  {(manages || you) && !last && (
                    <ConfirmButton
                      dense
                      confirmLabel={you ? "Leave" : `Remove ${member.name}`}
                      question={
                        you
                          ? `You will no longer see ${group.name}.`
                          : "Their messages keep their name. Their cards go back to nobody."
                      }
                      onConfirm={() => void store.removeMember(group.id, member.personId)}
                    >
                      {you ? "Leave" : "Remove"}
                    </ConfirmButton>
                  )}
                </div>
              </li>
            );
          })}
          {people.invitations.map((invitation) => {
            const ended = invitationEnded(invitation, now);
            return (
            <li
              key={invitation.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,1.6fr)_9rem_minmax(0,1fr)_auto]"
            >
              <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
                <PersonMark personId={invitation.id} name={invitation.email} size={34} invited />
                <div className="min-w-0">
                  <p className="truncate text-[14px]">{invitation.email}</p>
                  <p className="text-[12px] text-ink-3">
                    {invitation.role === "owner" ? "Owner" : "Member"}, added {dayOf(invitation.createdAt)}
                    {invitation.expiresAt !== undefined &&
                      (ended ? `. Ended ${dayOf(invitation.expiresAt)}: add them again to let them in.` : `. Ends ${dayOf(invitation.expiresAt)}.`)}
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex w-fit rounded-full px-2 py-0.5 text-[12px] font-medium ${ended ? "bg-fail-soft text-ink" : "bg-idle-soft text-ink-2"}`}
              >
                {ended ? "Invitation ended" : "Not signed in yet"}
              </span>
              <span className="hidden sm:block" />
              <div className="flex justify-end">
                {manages && (
                  <ConfirmButton
                    dense
                    confirmLabel="Take back"
                    question="They will not be let in when they sign in."
                    onConfirm={() => void store.cancelInvitation(group.id, invitation.id)}
                  >
                    Take back
                  </ConfirmButton>
                )}
              </div>
            </li>
            );
          })}
        </ul>
      </Panel>
      <div className="grid gap-4 sm:grid-cols-2">
        <Panel title="What everyone here can do">
          <ul className="list-disc space-y-1.5 py-3 pr-4 pl-8 text-[13px] text-ink-2">
            <li>Talk to every agent and read every conversation</li>
            <li>Change pages and cards</li>
            <li>Start and stop agents, and answer their questions</li>
          </ul>
          <p className="border-t border-line px-4 py-2.5 text-[12px] text-pretty text-ink-2">
            {MEMBER_REACH}
          </p>
        </Panel>
        <Panel title="Only Owners can">
          <ul className="list-disc space-y-1.5 py-3 pr-4 pl-8 text-[13px] text-ink-2">
            <li>Make, change or delete agents</li>
            <li>Add connections, the GitHub account and the model key</li>
            <li>Add and remove people, and change their role</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}

/** The form an Owner adds someone with: their email address and their role. */
function Invite({ group, startsAlone = false }: { group: GroupView; startsAlone?: boolean }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [busy, setBusy] = useState(false);
  const ready = looksLikeEmail(email);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const done = await store.invite(group.id, email, role);
    setBusy(false);
    if (done) setEmail("");
  };
  return (
    <Panel title="Add someone" icon={<UserPlus size={14} aria-hidden />}>
      <form
        className="flex flex-wrap items-center gap-2 px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor="invite-email" className="sr-only">
          Email address
        </label>
        <input
          id="invite-email"
          type="email"
          autoComplete="off"
          placeholder="Email address"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={`${FIELD} min-w-0 flex-[1_1_16rem]`}
        />
        <label htmlFor="invite-role" className="sr-only">
          Role
        </label>
        <select id="invite-role" value={role} onChange={(event) => setRole(event.target.value as Role)} className={`${FIELD} w-32`}>
          <option value="member">Member</option>
          <option value="owner">Owner</option>
        </select>
        <Button type="submit" variant={ready ? "primary" : "plain"} disabled={!ready || busy}>
          Add to {group.name}
        </Button>
      </form>
      <p className="border-t border-line px-4 py-2.5 text-[12px] text-ink-3">
        {startsAlone
          ? INVITE_WORDS.knownOnly
          : "Catervas sends no email. Send them this dashboard's address. They join when they first sign in with this email address."}
      </p>
    </Panel>
  );
}

/**
 * The form a first Owner of Catervas Cloud invites a new person with: to the cloud itself, with no workspace. The
 * person signs in, sees the onboarding and makes their own first workspace (owner, 6 December 2026).
 */
function CloudInvite({ now }: { now: number }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<CloudInvitation[] | null>(null);
  useEffect(() => {
    void store.cloudInvitations().then((got) => setList(got ?? []));
  }, []);
  const ready = looksLikeEmail(email);
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const got = await store.inviteToCloud(email);
    setBusy(false);
    if (got) {
      setList(got);
      setEmail("");
    }
  };
  return (
    <Panel title={INVITE_WORDS.cloudTitle} icon={<UserPlus size={14} aria-hidden />}>
      <form
        className="flex flex-wrap items-center gap-2 px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor="cloud-invite-email" className="sr-only">
          Email address
        </label>
        <input
          id="cloud-invite-email"
          type="email"
          autoComplete="off"
          placeholder="Email address"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={`${FIELD} min-w-0 flex-[1_1_16rem]`}
        />
        <Button type="submit" variant={ready ? "primary" : "plain"} disabled={!ready || busy}>
          Invite
        </Button>
      </form>
      {list && list.length > 0 && (
        <ul className="border-t border-line">
          {list.map((each) => (
            <li key={each.email} className="flex items-center gap-3 px-4 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{each.email}</span>
              <span className="shrink-0 text-ink-3">{each.expiresAt <= now ? "Ended" : `Ends ${dayOf(each.expiresAt)}`}</span>
              <ConfirmButton
                dense
                confirmLabel="Take back"
                question="They will not be let in when they sign in."
                onConfirm={() => void store.cancelCloudInvitation(each.email).then((got) => got && setList(got))}
              >
                Take back
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-4 py-2.5 text-[12px] text-ink-3">{INVITE_WORDS.cloudNote}</p>
    </Panel>
  );
}
