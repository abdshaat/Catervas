import type { HarnessView } from "@catervas/daemon";
import type { ClaudeConnectorsView, ModelSignIn } from "@catervas/core";

/**
 * The rules and the words of the start page (QuickStart.tsx): the first thing a person sees in a new Catervas. The
 * person writes what the agent must do first, presses one button and approves in the browser. Everything else, such
 * as the workspace, its agent and the program's helper, is made while they approve (owner, 22 December 2026).
 */

/** One agent program as the start page offers it. */
export interface StartProgram {
  id: string;
  /** The name people know: the plan they pay for, with the program behind it. */
  name: string;
  maker: string;
  /** The program behind the plan, such as "Claude Code". */
  program: string;
  /** What the page says about it, in a few words. */
  state: string;
  /** What must happen on the computer before an agent can run on it. */
  prepare: "install" | "update" | null;
  /** The command behind `prepare`, for a person who runs it in a terminal. */
  command: string | null;
  /** The plan the person signs in to. */
  plan: "claude" | "chatgpt" | "google";
}

const PLANS: Record<string, { name: string; maker: string; plan: StartProgram["plan"] }> = {
  "claude-code": { name: "Claude", maker: "Anthropic", plan: "claude" },
  gemini: { name: "Gemini", maker: "Google", plan: "google" },
  codex: { name: "ChatGPT", maker: "OpenAI", plan: "chatgpt" },
};

/** The programs to choose from, the one the person is signed in to on this computer first. */
export function startPrograms(harnesses: HarnessView[], signedIn: Record<string, boolean>): StartProgram[] {
  const rank = (harness: HarnessView) => (signedIn[harness.id] ? 0 : harness.installed ? 1 : 2);
  return harnesses
    .filter((harness) => harness.supported && PLANS[harness.id] !== undefined && (harness.installed || harness.install !== null))
    .map((harness, at) => ({ harness, at }))
    .sort((a, b) => rank(a.harness) - rank(b.harness) || a.at - b.at)
    .map(({ harness }) => {
      const prepare = !harness.installed ? "install" : harness.update ? "update" : null;
      const program = harness.id === "gemini" ? "Antigravity CLI" : harness.name;
      const state =
        prepare === "install"
          ? `Catervas installs ${program} for you`
          : prepare === "update"
            ? `Catervas updates ${program} for you`
            : signedIn[harness.id]
              ? `You use ${program} on this computer`
              : `${program} is on this computer`;
      const command = prepare === "install" ? (harness.install?.command ?? null) : prepare === "update" ? harness.update! : null;
      return { id: harness.id, ...PLANS[harness.id]!, program, state, prepare, command };
    });
}

/** First tasks to press, for a person who does not know yet what to ask. Each fills the message box. */
export const START_IDEAS = [
  { label: "Build a small website", text: "Build a one-page website for a small bakery, and show it to me." },
  { label: "Plan a project", text: "Help me plan a project. Ask me three short questions first, then write the plan as a page." },
  { label: "Explain some code", text: "Clone a public GitHub repository that I name, and explain its architecture and main code paths. Ask me for its address first." },
] as const;

export const START_NAME = "My project";

/** The words of the page while the sign-in goes on, one line for each step. */
export type StartStep = "prepare" | "approve" | "start";

export const QUICK_WORDS = {
  title: "What should your agent do first?",
  placeholder: "For example: build a one-page website for my bakery",
  projectName: "Project name",
  /** Only a hint, so it says what an empty field does: a bare "My project" looked like a name already typed. */
  projectHint: `Leave empty for “${START_NAME}”`,
  /** A program that is not on the computer is installed only by a button that says so. */
  button: (program: StartProgram) => (program.prepare === "install" ? `Install ${program.program} and connect` : `Connect ${program.name}`),
  /** Under the button, before it is pressed. */
  after: (program: StartProgram) =>
    program.plan === "google" ? "Next, enter your Gemini API key from Google AI Studio. Your first message stays in the chat until you send it." :
    `${program.prepare === "install" ? `Catervas installs ${program.program} from ${program.maker}. Then your` : program.prepare === "update" ? `Catervas updates ${program.program}. Then your` : "Your"} browser opens, and you approve there. Your agent thinks with your own ${program.name} plan.`,
  /** Under that: this page asks for no place, so it says which one the agent gets. */
  where: "Your agent runs on this computer as you, so it can read your files. You can make other agents that run in a container.",
  steps: {
    prepare: (program: Pick<StartProgram, "prepare" | "program">) =>
      program.prepare === "install" ? `Install ${program.program}` : program.prepare === "update" ? `Update ${program.program}` : "Prepare your agent",
    approve: "Approve in your browser",
    start: "Start your agent",
  },
  /** Shown under the steps while the browser has the page open. */
  waiting: (name: string, refused = false) =>
    refused
      ? `Your browser did not open the page of ${name} by itself. Press the button, approve on that page, then come back here.`
      : `${name} asks in your browser if your agent can use your plan. Approve there, then come back.`,
  /** The same where the page cannot come back, so that it shows a code to paste. */
  waitingForCode: (name: string, refused = false) =>
    refused
      ? `Your browser did not open the page of ${name} by itself. Press the button and sign in there. The page then shows a code.`
      : `Sign in on the page of ${name} in your browser. The page then shows a code.`,
  again: "Open the page again",
  noReturn: "The page shows a code",
  paste: "Paste the code here",
  typeCode: "Type this code on the page:",
  useCode: "Use a code instead",
  key: (program: StartProgram) => (program.prepare === "install" ? `Install ${program.program} and use an API key` : "Use an API key instead"),
  stop: "Cancel",
};

/** A sign-in that waits for the person, as PlanSignIn shows it. */
export interface WaitingSignIn extends Pick<ModelSignIn, "page" | "code"> {
  /** Claude's page that shows a code to paste here, for a browser that cannot come back to this computer. */
  codePage?: string | null;
  /** The code is the only way: the page cannot come back to the program, as for an agent in a container. */
  byCode?: true;
  /** Claude's words when it asked again for the code, for example for one that is not whole. */
  codeProblem?: string;
}

/**
 * Whether a sent code still waits for Claude's answer, so that the box stays closed. Claude asks again for a code
 * that is not whole, and the person then pastes once more. Catervas takes the words away when the next code goes.
 */
export function awaitsAnswer(sent: boolean, signingIn: WaitingSignIn | null | undefined): boolean {
  return sent && !signingIn?.codeProblem;
}

/** Whether the box for a pasted code shows: after the person asked for it, or at once where the code is the only way. */
export function showsCodeBox(signingIn: WaitingSignIn | null | undefined, asked: boolean): boolean {
  return !!signingIn?.codePage && (asked || signingIn.byCode === true);
}

/** What a waiting sign-in tells the person to do. With `refused`, the browser did not open the page by itself. */
export function waitingWords(name: string, signingIn: WaitingSignIn | null | undefined, refused: boolean): string {
  return signingIn?.byCode ? QUICK_WORDS.waitingForCode(name, refused) : QUICK_WORDS.waiting(name, refused);
}

/**
 * How an agent's sign-in to Claude ended: null when the agent has the account, else the reason, and undefined while it
 * goes on. The account counts at once, although Claude Code still reads the account's connectors then.
 */
export function claudeOutcome(view: Pick<ClaudeConnectorsView, "account" | "signingIn" | "problem">): string | null | undefined {
  if (view.account !== null) return null;
  return view.signingIn !== null ? undefined : (view.problem ?? SIGN_IN_STOPPED);
}

/** Whether the page to open changed, so that each page opens once and by itself. */
export function pageToOpen(signingIn: WaitingSignIn | null | undefined, opened: string | null): string | null {
  const page = signingIn?.page ?? null;
  return page !== null && page !== opened ? page : null;
}

/** What Catervas answers for a sign-in that the person stopped (browser-sign-in.ts). There is nothing to tell them. */
export const SIGN_IN_STOPPED = "The sign-in was stopped.";
