import type { InvitationView, MemberView, Role } from "@catervas/core";

/**
 * People in a workspace, as the dashboard shows them. A person is drawn as a
 * round mark with their initial, so that they never look like an agent, whose
 * mark is a Cato square. None of this shows in a workspace of one person: on a
 * person's own machine nothing changes. See "People in a workspace" in the
 * cloud hosting plan and the page "Stage 2 design: several people in one
 * workspace".
 */

/** The person using this dashboard, as `GET /api/me` gives them. */
export interface Me {
  personId: string;
  email: string | null;
  name: string;
  /** Whether they own this Catervas itself, as the one owner of a Catervas on their own machine does. */
  ownsThisCatervas: boolean;
  workspaces: { groupId: string; role: Role }[];
  /** Whether more than one person can sign in to this Catervas. Missing from a daemon that does not say. */
  severalPeople?: boolean;
  /**
   * Whether they may make workspaces and invite people. The cloud in its invited phase lets only its first Owners do
   * either. Missing from a host that does not say, which lets everyone.
   */
  mayMakeWorkspaces?: boolean;
  mayInvite?: boolean;
  /**
   * Whether they may invite a new person to this Catervas itself, with no workspace. Only the cloud says it, and only
   * its first Owners may; there, a workspace takes only people who already signed in.
   */
  mayInviteToCloud?: boolean;
}

/** Whether this person may make a workspace here. */
export function mayMakeWorkspaces(me: Me | null): boolean {
  return me?.mayMakeWorkspaces !== false;
}

/** Whether this person may invite people here, where they also run the workspace's people. */
export function mayInvite(me: Me | null): boolean {
  return me?.mayInvite !== false;
}

/** A workspace's people, as every Members route answers. */
export interface Members {
  members: MemberView[];
  invitations: InvitationView[];
  /** The caller and their role here, or null for a caller who is not in it. */
  you: { personId: string; role: Role | null };
}

/** Whether a workspace has, or is about to have, more than one person, so that names and the Members tab show. */
export function isShared(people: Members | undefined): boolean {
  if (!people) return false;
  return people.members.length > 1 || people.invitations.length > 0;
}

/** Whether the Members tab shows: in a shared workspace, or wherever more than one person can sign in. */
export function showsMembers(people: Members | undefined, me: Me | null): boolean {
  return isShared(people) || me?.severalPeople === true;
}

/** Whether an invitation has ended without its person signing in. One with no end never ends. */
export function invitationEnded(invitation: Pick<InvitationView, "expiresAt">, now: number): boolean {
  return invitation.expiresAt !== undefined && invitation.expiresAt <= now;
}

/** Whether the caller runs this workspace's people. */
export function mayManagePeople(people: Members | undefined): boolean {
  return people?.you.role === "owner";
}

/** How many Owners a workspace has. The last one cannot be removed or made a Member. */
export function ownerCount(people: Members): number {
  return people.members.filter((member) => member.role === "owner").length;
}

/** Whether this member is the workspace's only Owner. */
export function isLastOwner(people: Members, personId: string): boolean {
  const member = people.members.find((each) => each.personId === personId);
  return member?.role === "owner" && ownerCount(people) === 1;
}

/** The letter on a person's round mark: the first letter of their name, or of their email address. */
export function initialOf(name: string): string {
  const letter = [...name.trim()].find((char) => /\p{L}|\p{N}/u.test(char));
  return (letter ?? "?").toUpperCase();
}

/**
 * The colours of people's round marks. Each is deep enough for a white letter
 * at more than 4.5 to 1, and none is an agent's colour or a state's colour, so
 * that a person's mark is never read as a state.
 */
export const PERSON_TONES = ["#2f6f5e", "#3c5aa8", "#8a4fb0", "#a2482e", "#5f6420", "#1f6a83", "#8c3b5e", "#4a5560"] as const;

/** A person's colour: always the same for the same person, from their id. */
export function personTone(personId: string): string {
  let hash = 0;
  for (const char of personId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_TONES[hash % PERSON_TONES.length]!;
}

/** The word for a role, as the dashboard writes it. */
export function roleWord(role: Role): string {
  return role === "owner" ? "Owner" : "Member";
}

/** When a person was last here, in words. */
export function lastHereWords(at: number | null, now: number): string {
  if (at === null) return "Not yet";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 2) return "Now";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "An hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return days === 1 ? "Yesterday" : `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

/** A rough check that what was typed is an email address, before it is sent. */
export function looksLikeEmail(text: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim());
}

/** Who an approval request is put to first, as the daemon gives it beside each waiting request. */
export type FirstReader =
  | { kind: "person"; personId: string; name: string }
  | { kind: "owners"; people: { personId: string; name: string }[] };

/** Whether a request is put to this person first. */
export function asksYouFirst(askFirst: FirstReader | undefined, youId: string | null): boolean {
  if (!askFirst || youId === null) return false;
  return askFirst.kind === "person" ? askFirst.personId === youId : askFirst.people.some((owner) => owner.personId === youId);
}

/** A list of names in words: "Sara", "Sara and Omar", "Sara, Omar and Lina". */
export function namesInWords(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The sentence over a waiting request in a shared workspace: who is asked first, why, and that anyone may answer. */
export function firstReaderWords(askFirst: FirstReader, youId: string | null, workspace: string): string {
  const anyone = `Anyone in ${workspace} may answer.`;
  if (askFirst.kind === "person") {
    return askFirst.personId === youId
      ? `Asking you first, because your message led to this. ${anyone}`
      : `Asking ${askFirst.name} first, because their message led to this. ${anyone}`;
  }
  const owners = askFirst.people.map((owner) => (owner.personId === youId ? "you" : owner.name));
  return `Asking the Owners first (${namesInWords(owners)}), because no one's message led to this. ${anyone}`;
}

/** The short label for who is asked first, for Waiting on you. */
export function firstReaderLabel(askFirst: FirstReader, youId: string | null): string {
  if (asksYouFirst(askFirst, youId)) return askFirst.kind === "person" ? "Waiting for you" : "Waiting for an Owner";
  return askFirst.kind === "person" ? `${askFirst.name} is asked first` : "The Owners are asked first";
}

/** The line left where a request was answered: who answered and what they chose. */
export function answeredWords(allowed: boolean, by: { personId: string; name: string } | undefined, youId: string | null): string {
  if (!by || by.personId === youId) return allowed ? "You allowed" : "You refused";
  return allowed ? `Allowed by ${by.name}` : `Refused by ${by.name}`;
}

/** The browser's note that this person has read the joining notice of this workspace. */
export function joinedKey(personId: string, groupId: string): string {
  return `catervas.joined.${personId}.${groupId}`;
}

/**
 * Who added this person to the workspace, as the joining notice names them: the inviter's name, or "An Owner" when
 * the inviter has since left. Null when nobody added them: they made the workspace, or joined before Catervas kept
 * who invited whom.
 */
export function inviterWords(list: Members | undefined, personId: string): string | null {
  const invitedBy = list?.members.find((member) => member.personId === personId)?.invitedBy ?? null;
  if (invitedBy === null) return null;
  return list!.members.find((member) => member.personId === invitedBy)?.name ?? "An Owner";
}

/**
 * The shared workspace whose joining notice this person has not read yet, or null. It is shown only to a person
 * someone added: never to whoever made the workspace, nor to the one owner of a Catervas on their own machine.
 */
export function workspaceToWelcome<G extends { id: string }>(
  groups: G[],
  people: Record<string, Members>,
  me: Me | null,
  read: (key: string) => boolean,
): G | null {
  if (!me || me.ownsThisCatervas) return null;
  return (
    groups.find(
      (group) =>
        isShared(people[group.id]) && inviterWords(people[group.id], me.personId) !== null && !read(joinedKey(me.personId, group.id)),
    ) ?? null
  );
}

/** Whom a board shows cards for: everyone, the reader, the agents, or one person by id. */
export type Whose = "everyone" | "me" | "agents" | { personId: string };

/** Who holds a card, as the board gives it. "owner" is the person of a one-person workspace, or the Owners of a shared one. */
export type Holder = { kind: "owner" } | { kind: "agent"; id: string; name: string } | { kind: "person"; id: string; name: string } | null;

/** Whether a card is shown under this filter. A card given to the Owners counts as the reader's when they are an Owner. */
export function heldBy(holder: Holder, whose: Whose, you: { personId: string; role: "owner" | "member" | null } | null): boolean {
  if (whose === "everyone") return true;
  if (whose === "agents") return holder?.kind === "agent";
  if (whose === "me") {
    if (!you || !holder) return false;
    return (holder.kind === "person" && holder.id === you.personId) || (holder.kind === "owner" && you.role === "owner");
  }
  return holder?.kind === "person" && holder.id === whose.personId;
}

/** The words for who holds a card, in a shared workspace. */
export function holderWords(holder: Holder, youId: string | null): string {
  if (holder === null) return "Nobody";
  if (holder.kind === "owner") return "The Owners";
  if (holder.kind === "person" && holder.id === youId) return "You";
  return holder.name;
}

/** A person who has a page open, as the live stream and `GET /api/items/:id/viewers` give them. */
export interface PageViewer {
  personId: string;
  name: string;
  /** True while they are typing in it. */
  writing: boolean;
  /** When they opened it. */
  since: number;
}

/** Who has an item open: the people on a dashboard, and the agents that read it in the last few minutes. */
export interface ItemViewers {
  itemId: string;
  people: PageViewer[];
  agents: { name: string; at: number }[];
}

/** The others who have an item open: everyone but the reader, who is not told about themselves. */
export function othersHere(viewers: ItemViewers | undefined, youId: string | null): ItemViewers | null {
  if (!viewers) return null;
  const people = viewers.people.filter((person) => person.personId !== youId);
  if (people.length === 0 && viewers.agents.length === 0) return null;
  return { ...viewers, people };
}

/** The words of the small bar over a page: "Omar is here", "Omar and Researcher are here", "Omar, Lina and 2 more are here". */
export function hereWords(others: ItemViewers): string {
  const names = [...others.people.map((person) => person.name), ...others.agents.map((agent) => agent.name)];
  if (names.length === 0) return "";
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return `${namesInWords(shown)} ${names.length === 1 ? "is" : "are"} here`;
}

/** The band shown while another person types in the same page, or null when nobody else is typing. */
export function writingWords(others: ItemViewers | null, what: string): string | null {
  const writing = others?.people.filter((person) => person.writing).map((person) => person.name) ?? [];
  if (writing.length === 0) return null;
  return `${namesInWords(writing)} ${writing.length === 1 ? "is" : "are"} writing in this ${what} too. If you both save, the second save is shown beside the first, so nothing is lost.`;
}

/**
 * A workspace's people as the live stream sends them, which leaves out the reader's own place. The reader's role
 * is read again from the new list, since it may be the reader whose role changed; someone no longer in it has none.
 */
export function membersFromStream(
  sent: { members: Members["members"]; invitations: Members["invitations"] },
  before: Members | undefined,
  me: Me | null,
): Members | null {
  const personId = me?.personId ?? before?.you.personId;
  if (personId === undefined) return null;
  const role = sent.members.find((member) => member.personId === personId)?.role ?? null;
  return { members: sent.members, invitations: sent.invitations, you: { personId, role } };
}

/**
 * Why the reader may not make an agent in this workspace, or null when they may. Only an Owner makes agents in a
 * workspace of several people; the host refuses anyone else, so the menu says so before an agent program is chosen.
 * While the workspace's people are not read yet, and on a person's own computer, nothing stops them here.
 */
export function addAgentRefusal(people: Members | undefined, workspace: string): string | null {
  if (!people || people.you.role === "owner") return null;
  return `Only an Owner of ${workspace} can add agents to it. Ask an Owner to add the agent, or to make you an Owner.`;
}

/**
 * The people a card of a workspace's board can be given to: the workspace's members, which the dashboard keeps, or
 * the board's own list where it still sends one (the cloud). The installed Catervas leaves the people out of a board
 * read a page at a time, because at 1,000 people the list made every read of the board long.
 */
export function boardPeople(
  board: { people?: { id: string; name: string; role: Role }[] } | null | undefined,
  members: Members | undefined,
): { id: string; name: string; role: Role }[] {
  if (members && members.members.length > 0) return members.members.map((member) => ({ id: member.personId, name: member.name, role: member.role }));
  return board?.people ?? [];
}

/**
 * What a Member can reach through an agent. A Member cannot add connections, but can ask an agent to use the ones an
 * Owner added, and answer the agent's questions, so a Member reaches what the agent reaches (gap 9 of the cloud audit).
 */
export const MEMBER_REACH =
  "Caution: Add as Members only people whom you trust with the workspace's connections and GitHub account. A Member can ask an agent to do anything that the agent can do, and approve it.";
