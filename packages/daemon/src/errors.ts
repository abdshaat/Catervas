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

/** A thread did not open, because other threads use the computer's memory now. It can open when one of them has finished. */
export class TooLittleMemory extends CatervasError {
  constructor(message: string) {
    super(503, message);
  }
}

/** The program stays in a freer mode than the one of the thread, so no message goes until the person chooses a mode. */
export class ModeNotTaken extends CatervasError {
  constructor(message: string) {
    super(412, message);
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
