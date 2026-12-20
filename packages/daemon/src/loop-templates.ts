/**
 * Starter templates for loops: ready-made loops a person picks on the Loops tab and changes before saving, as
 * Linear offers built-in loop templates ("Autofix bugs", "Triage agent", "Project hygiene") beside the ones a
 * workspace saved itself. Linear's templates that run on a schedule ("Weekly wrap") or answer chat messages
 * ("Slack Q&A assistant") have no loop here: a schedule is a job's, and a loop starts by hand.
 * A template may ask a few setup questions; each answer replaces its `{key}` in the words, so that the person says
 * "To do" or "Bug" once instead of finding it in two boxes.
 */

/** A question a template asks before it fills in the loop. */
export interface LoopTemplateQuestion {
  key: string;
  label: string;
  /** The answer filled in until the person changes it. */
  answer: string;
}

/**
 * The symbols a template can carry, drawn on the Loops tab as line symbols on the same small tile a skill's category
 * sits on in the directory, so that the tab looks like the rest of the product. Emojis were used until 27 November
 * 2026. "loop" is the symbol of a loop itself, and the one a template gets when it names none.
 */
export const LOOP_SYMBOLS = [
  "loop",
  "board",
  "bug",
  "triage",
  "investigate",
  "tidy",
  "announce",
  "split",
  "tests",
  "issues",
  "review",
  "checklist",
  "page",
  "mail",
  "calendar",
  "chart",
  "idea",
  "repair",
  "launch",
  "safety",
] as const;
export type LoopSymbol = (typeof LOOP_SYMBOLS)[number];

export function isLoopSymbol(value: string): value is LoopSymbol {
  return (LOOP_SYMBOLS as readonly string[]).includes(value);
}

/** A template as the Loops tab shows it: built in, or saved in the workspace from a loop. */
export interface LoopTemplateView {
  id: string;
  kind: "built-in" | "saved";
  name: string;
  symbol: LoopSymbol;
  description: string;
  work: string;
  goOn: string;
  /** Its own limits, or null to follow Settings. */
  rounds: number | null;
  minutes: number | null;
  effort: string;
  questions: LoopTemplateQuestion[];
  /** What it needs to be of use, such as a GitHub sign-in, in a few words; empty when nothing. */
  needs: string;
}

const builtIn = (template: Omit<LoopTemplateView, "kind" | "rounds" | "minutes" | "effort" | "needs"> & Partial<LoopTemplateView>): LoopTemplateView => ({
  kind: "built-in",
  rounds: null,
  minutes: null,
  effort: "agent",
  needs: "",
  ...template,
});

/**
 * The built-in templates, in the order the Loops tab shows them. Each is written for an agent of Catervas, which has
 * the pages and GitHub through its connections, and each keeps one round small, so that a round cut short
 * loses little and the person can read in the loop's conversation what each round did.
 */
export const BUILT_IN_LOOP_TEMPLATES: readonly LoopTemplateView[] = [
  builtIn({
    // Linear's "Investigate and delegate bug reports": the cause is found and written down, and the fix is left to
    // whoever takes the issue.
    id: "builtin-investigate-bug-reports",
    name: "Investigate bug reports",
    symbol: "investigate",
    description: "Find the cause of each new bug report on GitHub, and write it on the issue for whoever fixes it.",
    work: 'List the open issues of the repository labelled "{label}" with gh. Take one that has no label "investigated" yet. Read the report, reproduce it if you can, and find the cause in the code without changing any code. Write a comment on the issue: what causes it, where in the code, and how big a fix it is. Add the label "investigated".',
    goOn: 'Is there still an open issue labelled "{label}" without the label "investigated"?',
    questions: [{ key: "label", label: "Which label marks a bug report on GitHub?", answer: "bug" }],
    needs: "A GitHub account for the agent, and the repository in its project folder.",
  }),
  builtIn({
    // Linear's "Create user-facing messaging after issues close".
    id: "builtin-release-notes",
    name: "Write release notes",
    symbol: "announce",
    description: "For each merged pull request, write a short note for customers on the page of release notes.",
    work: 'Read the page "{page}" (make it if there is none), and list the pull requests merged in the last 30 days with gh. Take one that the page does not mention yet. Read it, and add to the page, under today\'s date, two or three plain sentences for customers: what changed and why it helps them, with no code or internal names. End the note with the pull request\'s number in brackets, so that the next round knows it is done.',
    goOn: 'Is there still a pull request merged in the last 30 days whose number is not on the page "{page}"?',
    questions: [{ key: "page", label: "Which page should the notes go on?", answer: "Release notes" }],
    needs: "An agent in a workspace with the pages, a GitHub account and the repository in its project folder.",
  }),
  builtIn({
    id: "builtin-make-the-tests-pass",
    name: "Make the tests pass",
    symbol: "tests",
    description: "Run the tests, fix one failing test each round, and stop when they all pass.",
    work: "Run the project's tests with `{command}`. Pick one test that fails, find out why, and fix the code (not the test, unless the test itself is wrong, and then say so). Run the tests again to see that it passes and nothing else broke. Commit the fix with a message that says what was wrong.",
    goOn: "Does any test still fail when you run `{command}`?",
    questions: [{ key: "command", label: "Which command runs the tests?", answer: "npm test" }],
    rounds: 30,
  }),
  builtIn({
    id: "builtin-work-through-issues",
    name: "Work through GitHub issues",
    symbol: "issues",
    description: "Take the open GitHub issues with a label one by one, fix each and open a pull request.",
    work: 'Take the oldest open issue labelled "{label}" in the project\'s GitHub repository that has no pull request yet. Fix it on a branch of its own and open a pull request that says it closes the issue. If the issue needs a decision from a person, write your question on the issue instead and add the label "needs-answer".',
    goOn: 'Is there still an open issue labelled "{label}" with no pull request and without the label "needs-answer"?',
    questions: [{ key: "label", label: "Which issue label should it work through?", answer: "good first issue" }],
    needs: "A GitHub account for the agent, and the repository in its project folder.",
  }),
  builtIn({
    id: "builtin-review-pull-requests",
    name: "Review open pull requests",
    symbol: "review",
    description: "Read each open pull request, try it, and leave a review with what to change.",
    work: "Take one open pull request in the project's GitHub repository that you have not reviewed yet. Read the change, run its tests, and leave a review: what is wrong, with the line and why, and what is good. Do not merge it and do not push to its branch.",
    goOn: "Is there still an open pull request that you have not reviewed?",
    questions: [],
    needs: "A GitHub account for the agent, and the repository in its project folder.",
  }),
  builtIn({
    // For large projects: what one conversation finds out about where things are is kept for every later one, so that
    // an agent goes straight to the right files instead of spending its context window on searching again.
    id: "builtin-map-the-project",
    name: "Map the project",
    symbol: "page",
    description: "Look through the project one folder at a time and write down where things are, so that later conversations go straight to them.",
    work: 'Read the knowledge page "Where things are" (if the workspace has none, make it with add_knowledge and "new_page", to be read when looking for where something is). Take one top-level folder of {place} that the page does not describe yet. Look through it without changing anything. Then write down with add_knowledge, under a heading named after the folder, what it holds, a short line each: its main parts, the files where the important things happen, and the commands that build or test it. Write only what a later conversation needs to know where to look.',
    goOn: 'Is there still a top-level folder of {place} that the page "Where things are" does not describe?',
    questions: [{ key: "place", label: "What should it map?", answer: "the project folder" }],
    needs: "An agent in a workspace, with the project in its project folder.",
  }),
  builtIn({
    id: "builtin-tidy-the-knowledge-base",
    name: "Tidy the knowledge base",
    symbol: "checklist",
    description: "Read the knowledge pages one at a time: merge repeats, settle lines that disagree, and split pages that grew too long.",
    work: 'Read the list of the workspace\'s knowledge pages with read_workspace_overview. Take one knowledge page you have not tidied yet in this conversation. Read it, and the page "Decisions" if there is one. Merge lines that say the same thing. Where two lines disagree, keep the one a later decision or line supports, and ask the person with ask_the_person when you cannot tell. If the page is longer than about {size} characters, move one of its parts into a new knowledge page with add_knowledge and "new_page". Remove nothing that only the person could know is wrong. Say in your summary which page you tidied.',
    goOn: "Is there still a knowledge page you have not tidied in this conversation?",
    questions: [{ key: "size", label: "From how many characters is a knowledge page too long?", answer: "12,000" }],
    needs: "An agent in a workspace, which has the pages.",
  }),
];
