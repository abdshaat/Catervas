import { CatervasError } from "./errors.js";

/*
 * Limits on how often Catervas calls the services it reaches with Catervas's own apps (owner, 27 November 2026).
 * The services give each person far more than Catervas needs, but some limits are shared by everyone who uses
 * Catervas's apps, and an agent stuck repeating itself could use up a person's allowance in minutes. So every call
 * to Outlook, Google Calendar and Slack is counted here first, for each sign-in. Over the limit for the minute,
 * Catervas waits its turn; over the limit for the day, it says so and when it carries on. The numbers and the
 * reasons for them are in the workspace spreadsheet "Rate limits for Catervas's apps".
 */

/** The services counted, each with its own limits. Slack's reading of conversations has a limit of its own. */
export type LimitedService = "microsoft" | "google" | "slack-messages" | "slack";

export interface CallLimit {
  /** Calls in any 60 seconds. A call over it waits for a free place. */
  perMinute: number;
  /** Calls in any 24 hours. A call over it is refused until a place frees. */
  perDay: number;
  /** Calls under way at the same moment. Others wait. */
  atOnce: number;
}

// A look at a calendar asks once for each calendar shown: ten calendars, ten calls, and paging through six months
// sixty (measured with the stand-ins on 27 November 2026). The minute's limits leave room for that.
export const CALL_LIMITS: Record<LimitedService, CallLimit> = {
  // Microsoft allows 10,000 calls in 10 minutes for each mailbox, but only 4 at the same moment, shared by the
  // calendar connectors and the workspace's mailbox, so each takes 2.
  microsoft: { perMinute: 300, perDay: 20000, atOnce: 2 },
  // Google allows 600 a minute for each person, and 10,000 a minute for everyone on Catervas's app together.
  google: { perMinute: 120, perDay: 5000, atOnce: 4 },
  // Slack lets an app outside its Marketplace read a conversation or a thread once a minute in each Slack workspace.
  "slack-messages": { perMinute: 1, perDay: 300, atOnce: 1 },
  // Slack's search and lists of people allow about 20 a minute in each Slack workspace: half of that.
  slack: { perMinute: 10, perDay: 500, atOnce: 2 },
};

/** What a person reads when a limit stops a call. */
export const SERVICE_NAME: Record<LimitedService, string> = {
  microsoft: "Microsoft",
  google: "Google",
  "slack-messages": "Slack",
  slack: "Slack",
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/**
 * The longest a call waits for its turn; past that it is refused rather than left hanging. Codex gives up on a
 * connector's tool after 60 seconds unless told otherwise, as do programs made with the usual connector toolkit.
 */
export const LONGEST_WAIT_MS = 45_000;

interface Count {
  /** When each call of the last 24 hours started, oldest first. */
  started: number[];
  running: number;
  waiting: Array<() => void>;
}

export interface CallLimitsOptions {
  limits?: Partial<Record<LimitedService, Partial<CallLimit>>>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class CallLimits {
  private readonly limits: Record<LimitedService, CallLimit>;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly counts = new Map<string, Count>();

  constructor(options: CallLimitsOptions = {}) {
    this.limits = { ...CALL_LIMITS };
    for (const [service, limit] of Object.entries(options.limits ?? {}) as Array<[LimitedService, Partial<CallLimit>]>) {
      this.limits[service] = { ...CALL_LIMITS[service], ...limit };
    }
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((settle) => setTimeout(settle, ms)));
  }

  /**
   * Make one call to a service for one sign-in, counted against its limits. `who` names the sign-in, such as a
   * workspace's Outlook calendar. The call waits for its turn when the minute's places are taken.
   */
  async run<T>(service: LimitedService, who: string, call: () => Promise<T>): Promise<T> {
    const limit = this.limits[service];
    const count = this.countFor(`${service}|${who}`);
    let waited = 0;
    for (;;) {
      const now = this.now();
      while (count.started.length > 0 && count.started[0]! <= now - DAY_MS) count.started.shift();
      if (count.started.length >= limit.perDay) {
        const from = new Date(count.started[0]! + DAY_MS);
        throw new CatervasError(
          429,
          `Catervas has made ${limit.perDay.toLocaleString("en-US")} calls to ${SERVICE_NAME[service]} with this sign-in in the last 24 hours, which is its limit, so that one agent cannot use up the allowance ${SERVICE_NAME[service]} gives. It can call again from ${from.toISOString().slice(11, 16)} UTC.`,
        );
      }
      const inLastMinute = count.started.length - firstAfter(count.started, now - MINUTE_MS);
      if (inLastMinute < limit.perMinute) break;
      const freeAt = count.started[count.started.length - limit.perMinute]! + MINUTE_MS;
      const wait = Math.max(freeAt - now, 1);
      if (waited + wait > LONGEST_WAIT_MS) {
        throw new CatervasError(
          429,
          `Catervas is waiting its turn with ${SERVICE_NAME[service]}: it may make ${limit.perMinute} ${limit.perMinute === 1 ? "call" : "calls"} a minute with this sign-in. Ask again in ${Math.ceil((waited + wait) / 1000)} seconds.`,
        );
      }
      waited += wait;
      await this.sleep(wait);
    }
    count.started.push(this.now());
    if (count.running >= limit.atOnce) await new Promise<void>((settle) => count.waiting.push(settle));
    count.running++;
    try {
      return await call();
    } finally {
      count.running--;
      count.waiting.shift()?.();
    }
  }

  private countFor(key: string): Count {
    let count = this.counts.get(key);
    if (!count) {
      count = { started: [], running: 0, waiting: [] };
      this.counts.set(key, count);
    }
    return count;
  }
}

/** The place of the first time later than `after`, in a list kept oldest first. */
function firstAfter(times: number[], after: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle]! > after) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** A call made with no limits, for a copy of Catervas whose limits are switched off. */
export const NO_LIMITS: Pick<CallLimits, "run"> = { run: (_service, _who, call) => call() };
