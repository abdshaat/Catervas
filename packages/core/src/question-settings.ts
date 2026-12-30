/**
 * The questions that Catervas can ask the person beside the ones that their agent's own mode asks. Owner, 29 December
 * 2026: a change that gives the person one more step is off, and the person can switch it on in Settings. The question
 * before a merge is the exception, because the owner asked for it with the button.
 */
export interface QuestionSettings {
  /**
   * When a run of a job or a loop stops for a yes to a step: never, only before a step for which Catervas knows a
   * danger, or whenever the agent's mode asks. A run that a comment on a pull request started always asks, because
   * other people wrote the words that started it.
   */
  runs: RunQuestions;
  /** A dangerous step takes a yes for itself only, so "don't ask again" is not offered. The warning shows either way. */
  dangers: boolean;
  /** A mode chosen in a thread holds for that thread alone. Off, new threads open in it too. */
  modePerThread: boolean;
  /** Ask before a restart that stops work. */
  restart: boolean;
  /** Ask before a request is closed. */
  closeRequest: boolean;
  /** Ask before a pull request is merged. */
  merge: boolean;
  /** A thread waits for the person to settle it while Catervas cannot see its pull request. */
  unseenPullRequests: boolean;
}

export const RUN_QUESTIONS = ["never", "dangerous", "always"] as const;
export type RunQuestions = (typeof RUN_QUESTIONS)[number];

export const QUESTIONS_AT_FIRST: Readonly<QuestionSettings> = {
  runs: "never",
  dangers: false,
  modePerThread: false,
  restart: false,
  closeRequest: false,
  merge: true,
  unseenPullRequests: false,
};
