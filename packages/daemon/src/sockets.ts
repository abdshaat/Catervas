import fs from "node:fs";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULT_OWNER } from "@catervas/core";

/**
 * The three sockets: places where a host plugs in a piece of its own. Each has
 * a built-in piece here, so that Catervas builds, passes its tests and runs on
 * one machine with nothing else present. What differs between hosts comes from
 * the pieces plugged in, never from a question in the code about where it runs.
 *
 * Identity says who is making a call. Limits says whether a workspace may do
 * something. Usage hears what happened that costs money.
 */
export interface Sockets {
  identity: Identity;
  limits: Limits;
  usage: Usage;
}

/** What Identity is shown of a web call: its headers and its cookies, by name, in lower case. */
export interface Call {
  headers: Record<string, string | undefined>;
  cookies: Record<string, string | undefined>;
}

/** A person Catervas acts for. A host that knows their email address and name gives them too. */
export interface Person {
  id: string;
  email?: string | null;
  name?: string | null;
}

/** Who is making this call? */
export interface Identity {
  /** The person making the call, or null when the call shows no one Catervas knows. */
  who(call: Call): Promise<Person | null>;
}

/** Something a workspace or an agent is about to do that a host may want to hold back. */
export type Action =
  /** An agent is about to be started. */
  | { kind: "agent.start"; agentId: string; groupId: string | null }
  /** A picture of this many bytes is about to be kept for a workspace. */
  | { kind: "file.add"; groupId: string; bytes: number };

/**
 * The answer of Limits: yes, or no with a sentence for the person saying why. `full` marks a no given only because
 * as many agents are awake as a cap allows: in the workspace, its organisation or the whole deployment. Such an
 * agent waits for a place and wakes by itself when one frees, where the host can tell it.
 */
export type Verdict = { allowed: true } | { allowed: false; reason: string; full?: "workspace" | "organisation" | "deployment" };

/** May this workspace do this? */
export interface Limits {
  check(action: Action): Promise<Verdict>;
}

/** Something that happened that may cost money. */
export type UsageRecord =
  /** An agent's reply ended. */
  | { kind: "reply.end"; agentId: string; groupId: string | null; at: number }
  /** A picture of this many bytes was kept for a workspace. */
  | { kind: "file.add"; groupId: string; bytes: number; at: number }
  /** An agent was started. */
  | { kind: "agent.start"; agentId: string; groupId: string | null; at: number };

/** What happened that costs money? */
export interface Usage {
  /** Hear one record. This must not fail or wait: a piece that saves records elsewhere does so on its own time. */
  record(record: UsageRecord): void;
}

/** Whether two secrets are the same, taking as long whatever they hold. */
export function sameToken(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The value of the dashboard's sign-in cookie: worked out from the daemon's secret one way only, so that a cookie that
 * reaches somewhere it should not cannot be turned back into the secret. Until 27 November 2026 the cookie held the
 * secret itself, and browsers send a cookie for 127.0.0.1 to every port of it, so an agent's preview server could
 * read the secret when the owner opened the preview (security audit of 26 November 2026). It stays the same across
 * restarts, as the secret does, so a browser stays signed in.
 */
export function sessionValueFor(token: string): string {
  return createHmac("sha256", token).update("catervas dashboard session").digest("hex");
}

/**
 * The built-in Identity: the one owner of this Catervas, known by the secret the daemon made when it was first
 * started, in the `Authorization` header, or by the session value worked out from it, in one of the named cookies the
 * browser was given, together with the page's own proof (page-key.ts). A cookie that holds the secret itself is not
 * taken, and a cookie without the proof is not either, because an agent's page on another port can receive it.
 */
export class OwnerToken implements Identity {
  private readonly session: string;

  constructor(
    private readonly token: string,
    private readonly cookieNames: string[],
    /** Whether a call shows the proof that only the dashboard's own page can give. */
    private readonly pageProven: (call: Call) => boolean,
  ) {
    this.session = sessionValueFor(token);
  }

  async who(call: Call): Promise<Person | null> {
    const bearer = call.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (sameToken(bearer, this.token)) return { id: DEFAULT_OWNER };
    // A page on another port of this address can set a cookie of the same name, and the browser then sends both. So each
    // one is looked at. One that takes the place of the correct one does sign the person out, and opens nothing.
    const sent = (call.headers.cookie ?? "").split(";").map((each) => each.trim());
    const signedIn = this.cookieNames.some((name) => sameToken(call.cookies[name], this.session) || sent.some((each) => each.startsWith(`${name}=`) && sameToken(each.slice(name.length + 1), this.session)));
    return this.pageProven(call) && signedIn ? { id: DEFAULT_OWNER } : null;
  }
}

/** The header a test names a stand-in person in. */
export const STAND_IN_HEADER = "x-catervas-stand-in-person";

/**
 * The stand-in Identity, for tests only: a call says who it is from in the header `x-catervas-stand-in-person`,
 * such as "ada", and is taken to be from that person, with the email address and name the test gave them. A call
 * without the header is asked of the piece behind, usually the one owner's secret, so that a test's ordinary
 * calls go on working. It checks nothing, so it is never plugged into a Catervas that people use.
 */
export class StandInPeople implements Identity {
  constructor(
    private readonly people: Record<string, { email: string; name: string }>,
    private readonly behind: Identity | null = null,
  ) {}

  /** The same people, with calls that name none asked of the owner's secret. */
  withOwner(owner: Identity): StandInPeople {
    return new StandInPeople(this.people, this.behind ?? owner);
  }

  async who(call: Call): Promise<Person | null> {
    const named = call.headers[STAND_IN_HEADER];
    if (named !== undefined) {
      const person = this.people[named];
      return person ? { id: named, email: person.email, name: person.name } : null;
    }
    return this.behind ? this.behind.who(call) : null;
  }
}

/** The built-in Limits: everything is allowed. */
export const noLimits: Limits = {
  async check() {
    return { allowed: true };
  },
};

/** The built-in Usage: each record is written as one line of the file `usage.log` in Catervas's folder of logs. */
export class LoggedUsage implements Usage {
  constructor(private readonly logDir: string) {}

  record(record: UsageRecord): void {
    try {
      fs.appendFileSync(path.join(this.logDir, "usage.log"), JSON.stringify(record) + "\n", { mode: 0o600 });
    } catch {
      // A record that cannot be written is lost; what happened goes on.
    }
  }
}
