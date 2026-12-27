/** An error with a message fit to show a person, and the HTTP status to send with it. */
export class CatervasError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** What another program said, such as an installer. A person opens it only when they want to know more. */
    readonly output?: string,
  ) {
    super(message);
  }
}

/**
 * The status of a waking refused because as many agents are awake as a cap allows, in a workspace, an organisation or
 * the whole cloud. The agent is not refused for good: it waits, and wakes by itself when a place frees, so what
 * wanted it awake, a person's message, a notice or a job's run, waits with it instead of failing.
 */
export const WAITS_TO_WAKE = 429;

/** A thread did not open, because other threads use the computer's memory now. It can open when one of them has finished. */
export class TooLittleMemory extends CatervasError {
  constructor(message: string) {
    super(503, message);
  }
}

/** A sign-in refused because this copy of Catervas has had its share of GitHub's codes. */
export class TooManySignIns extends CatervasError {
  constructor(
    message: string,
    /** When the next one can start, in milliseconds. The dashboard words it in the person's own time. */
    readonly retryAt: number,
  ) {
    super(429, message);
  }
}

/** Whether an error says that the agent waits for a place to wake (`WAITS_TO_WAKE`). */
export function waitsToWake(error: unknown): boolean {
  return error instanceof CatervasError && error.status === WAITS_TO_WAKE;
}
