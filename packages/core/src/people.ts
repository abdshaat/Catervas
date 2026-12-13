import { z } from "zod";

/**
 * People in a workspace. A person has an id, an email address and a display
 * name. A membership joins a person to a workspace with a role. An invitation
 * is a membership that waits for its person to sign in for the first time.
 * See "People in a workspace" in the cloud hosting plan.
 */

/** What a person may do in a workspace: everything, or everything but run the workspace itself. */
export const Role = z.enum(["owner", "member"]);
export type Role = z.infer<typeof Role>;

/** A person Catervas knows. */
export interface PersonRecord {
  id: string;
  /** Their email address, or null for the one owner of a Catervas on their own machine, who never gave one. */
  email: string | null;
  /** The name shown on what they write, or null when they have given none. */
  name: string | null;
  createdAt: number;
}

/** A person in a workspace, as the Members page lists them. */
export interface MemberView {
  personId: string;
  email: string | null;
  /** The name to show: their own, else their email address, else "Owner" or "Member". */
  name: string;
  role: Role;
  since: number;
  /** When they last made a call to Catervas, or null when not known. */
  lastSeenAt: number | null;
  /**
   * The id of the person who added them to the workspace, or null for whoever made it and for those who joined before
   * Catervas kept it. That person may since have left the workspace.
   */
  invitedBy: string | null;
}

/** Someone asked to join a workspace who has not signed in yet. */
export interface InvitationView {
  id: string;
  email: string;
  role: Role;
  /** The id of the person who asked them. */
  invitedBy: string;
  createdAt: number;
  /**
   * When the invitation ends if nobody has signed in with it, where the host ends invitations (Catervas in the
   * cloud, after seven days). An ended invitation lets nobody in; asking the address again starts it afresh.
   */
  expiresAt?: number;
}

/** The words shown for a person: their name, else their email address, else their role. */
export function personName(person: { name: string | null; email: string | null }, role?: Role): string {
  const name = person.name?.trim();
  if (name) return name;
  if (person.email) return person.email;
  return role === "member" ? "Member" : "Owner";
}

/** An email address written the one way Catervas keeps it, so that "Ada@Example.com" and "ada@example.com" are one person. */
export function sameEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * What a person may do. Each is a row of the rights table in "People in a workspace" of the cloud hosting plan,
 * except `machine`, which is the settings of a Catervas on a person's own machine, and `signed-in`, which any
 * signed-in person may do.
 */
export const RIGHTS = {
  /** Read and write in every conversation of the workspace's agents. */
  converse: "Read and write in every conversation of the workspace's agents",
  /** Read, change and create pages, spreadsheets, whiteboards, cards and jobs. */
  write: "Read, change and create pages, spreadsheets, whiteboards and cards",
  /** Start and stop an agent. */
  run: "Start and stop an agent",
  /** Answer an agent's request for approval. */
  answer: "Answer an agent's request for approval",
  /** Make, change or delete an agent. */
  "manage-agents": "Make, change or delete an agent",
  /** Add or remove a connection, a GitHub account or the model key. */
  "manage-connections": "Add or remove a connection, a GitHub account or the model key",
  /** Open a terminal in an agent's computer. */
  terminal: "Open a terminal in an agent's computer",
  /** Invite and remove people, and change roles. */
  "manage-people": "Invite and remove people, and change roles",
  /** Change the workspace's name, its team and the rules of its board. Not a row of the plan's table; chosen in the build. */
  settings: "Change the workspace's name, its team and the rules of its board",
  /** Set the workspace's spending limit and an agent's computer size. */
  "set-limits": "Set the workspace's spending limit and an agent's computer size",
  /** Delete the workspace. */
  "delete-workspace": "Delete the workspace",
} as const;
export type Right = keyof typeof RIGHTS;

/** The rights a Member has. An Owner has every right. */
export const MEMBER_RIGHTS: ReadonlySet<Right> = new Set<Right>(["converse", "write", "run", "answer"]);

/** May a person in this role do this? */
export function roleMay(role: Role, right: Right): boolean {
  return role === "owner" || MEMBER_RIGHTS.has(right);
}

/** The line that opens a person's message to an agent, in the form a teammate's message opens with. */
export function personLine(name: string, role: Role): string {
  return `Message from ${name}, ${role === "owner" ? "an Owner" : "a Member"} of this workspace:\n`;
}

/** How the note on a workspace's people begins, which Catervas adds under the first message of a conversation. */
export const PEOPLE_NOTE_START = "(The people of the workspace";

/**
 * The note Catervas adds under a person's first message in a conversation, in a workspace of several people:
 * who they are, how their messages are marked, and what "the person" means there. It goes in the message and not
 * in the note written when the agent starts, because people join and leave while an agent runs.
 */
/**
 * How many Owners, and how many Members, the note on a workspace's people names. Past this, it gives a count of the
 * rest: at 1,000 members the whole list was 21,000 characters under each first message (scaling study, step 5).
 * Each message from a person opens with a line naming them, so the agent still knows who wrote it.
 */
export const PEOPLE_NOTE_NAMES = 20;

/** The people of a workspace in words: the Owners first, then the Members, each kind named up to the limit. */
export function peopleList(people: { name: string; role: Role }[], limit = PEOPLE_NOTE_NAMES): string {
  const part = (role: Role, word: string, words: string) => {
    const all = people.filter((person) => person.role === role);
    const named = all.slice(0, limit).map((person) => `${person.name} (${word})`);
    const rest = all.length - named.length;
    if (rest > 0) named.push(`and ${rest} more ${rest === 1 ? word : words}`);
    return named;
  };
  // A small workspace keeps the order the people came in, as before.
  if (people.length <= limit) return people.map((person) => `${person.name} (${person.role === "owner" ? "Owner" : "Member"})`).join(", ");
  return [...part("owner", "Owner", "Owners"), ...part("member", "Member", "Members")].join(", ");
}

export function peopleNote(workspace: string, people: { name: string; role: Role }[]): string {
  const named = peopleList(people);
  return [
    `${PEOPLE_NOTE_START} "${workspace}", as it is now: ${named}.`,
    "Every one of them sees every conversation with this workspace's agents. A message from one of them opens with a line naming them, and comes from that person; ask them, by name, what you need from them.",
    'Where your instructions or tools say "the person", it means the workspace\'s Owners. A card can be given to any of them by name.)',
  ].join("\n");
}

/**
 * A person's message read back: who wrote it, in what role, what they wrote, and the note Catervas added under
 * it, if any. Null for any other message.
 */
export function personOpening(text: string): { name: string; role: Role; body: string; note: string } | null {
  const match = /^Message from (.+?), (an Owner|a Member) of this workspace:\n/.exec(text);
  if (!match) return null;
  let body = text.slice(match[0].length);
  const at = body.lastIndexOf(`\n\n${PEOPLE_NOTE_START}`);
  const note = at === -1 ? "" : body.slice(at + 2);
  if (at !== -1) body = body.slice(0, at);
  return { name: match[1]!, role: match[2] === "an Owner" ? "owner" : "member", body, note };
}

/** What a person did to a connection. */
export type ConnectionChangeKind = "added" | "removed" | "keys" | "signed-in" | "signed-out";

/** One change a person made to a connection of a workspace or of an agent. */
export interface ConnectionChange {
  connector: string;
  change: ConnectionChangeKind;
  personId: string;
  /** Their name when they made it. */
  name: string;
  at: number;
}

/**
 * Who an approval request is put to first. The person whose message led to it is asked first; a request no
 * person's message led to, such as one from a scheduled job or after a teammate's message, is put to the
 * workspace's Owners. Anyone in the workspace may answer it all the same.
 */
export type FirstReader =
  | { kind: "person"; personId: string; name: string }
  | { kind: "owners"; people: { personId: string; name: string }[] };
