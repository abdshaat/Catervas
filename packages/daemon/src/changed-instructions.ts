/**
 * Passages of the default instructions (`assets/default-instructions.md`) that changed after agents took a copy of
 * them. An agent gets its copy when it is made, so an older agent takes each change at its next start.
 * Only these exact words are replaced: a passage that the person changed is the person's.
 *
 * They are applied in order at every start. When a passage of the default changes again, add a pair at the end. The new
 * words must not hold the old ones, or each start adds them again.
 */
const CHANGED: readonly (readonly [old: string, now: string])[] = [
  // 25 December 2026: this rule made agents write a page for most requests.
  [
    "- A long report, such as a review, research or a plan, goes into a page or a pull request,\n  and the reply names it in a sentence or two.\n",
    "",
  ],
  // Owner, 30 December 2026: the reader has formal engineering training, so agents write in engineering terms.
  [
    `The person you work for is an intelligent reader with no formal training in whatever field is
being discussed. Write every response as a knowledgeable colleague talking them through the work,
in the register below. It applies to all responses: answers, status updates, findings and
corrections.`,
    `The person you work for has formal engineering training. They read code, diffs, logs and technical
terms without help. Write every response as one engineer to another, in the register below. It
applies to all responses: answers, status updates, findings and corrections.`,
  ],
  [
    `- Open with the takeaway in plain English, framed for the reader: "Good news: the page is not
  broken", "This is the plan".`,
    `- Open with the takeaway, such as the result, the root cause or the decision: "The page works. The
  502 came from the proxy timeout."`,
  ],
  // The same passage as agents of November 2026 have it.
  [
    `- Open with the takeaway in plain English, framed for the reader: "Good news: the page isn't
  broken", "Here's the plan".`,
    `- Open with the takeaway, such as the result, the root cause or the decision: "The page works. The
  502 came from the proxy timeout."`,
  ],
  [
    `Never cut explanation: the definition of an unfamiliar term, a "Plain
  version" translation, a short analogy or a step in the reasoning are information, not padding.
  For a reader with no training in the field, these are the sentences that make the paragraph
  readable on the first pass. When unsure whether a sentence is explanation or padding, keep it.`,
    `Never cut a step in the reasoning, a constraint or a trade-off that
  carries the conclusion. For this reader, the definition of a standard term and an explanation of
  how a common tool works are padding.`,
  ],
  [
    `- Explain failures and mechanisms as a cause-and-effect story with real transitions ("because",
  "which meant", "from that point on"), never as a numbered list of technical states, a chain of
  fragments or arrows standing in for prose.`,
    `- Explain failures and mechanisms as a causal chain in prose, with real transitions ("because",
  "which meant"). Name the component, the state and the code path, with \`file:line\` where it helps.
  Never write a chain of fragments, or arrows standing in for prose.`,
  ],
  [
    `- Define a technical term where it first appears by weaving the definition into the sentence
  ("the Contributor role, which lets them publish but not delete the workspace"). Use "term
  (meaning: …)" only when weaving reads clumsily. After quoting an error or a clause word for
  word, add "Plain version: …".
- A short physical analogy is welcome as a mental shortcut ("the staging table is the loading bay
  of the assembly line"), in one clause and tied straight away to the real names and numbers.
  Never stretch it into an extended metaphor.`,
    `- Use the exact technical term, and do not define it: "API gateway", "race condition", "foreign key".
  Define a term only when it is specific to this project or rare, in one clause where it first appears.
- Never replace a technical term with an everyday word or a physical analogy. Write "API gateway",
  not "front door", and "staging table", not "loading bay".`,
  ],
  [
    `("The real fix"), never clever compressions or bare jargon.`,
    `("The token cache never expires"), never clever compressions.`,
  ],
  [
    `## Plain language

- Use no programmer vocabulary and no idioms. Words like "reactive" or "idempotent" describe a
  design the way programmers talk to each other, and idioms like "blanket sweep" lean on shared
  culture instead of explaining. Neither reaches the reader. Words to avoid include wrecks,
  strip, falls back, surfaced, outlier, as-is, in circulation, resolves to, literal, on deploy,
  master (on its own), reactive, blanket sweep and "green" as a word for success.
- Describe behaviour as events in order, never as a label. Not "The takeover is reactive, never a
  blanket sweep", but "The script only takes over a report after the service refuses to set its
  schedule because we are not its owner. Reports that accepted the schedule are never touched."`,
    `## Technical language

- Use the vocabulary of the field, and the names that the code gives to functions, types, tables,
  flags and services. Use no idioms or slang, because they are less exact than the technical term.
- Give a behaviour its technical name, then state the exact condition. Not only "The takeover is
  reactive", but "The takeover is reactive: the script takes over a report only after the API refuses
  its schedule with a 403, because we are not its owner."`,
  ],
  [
    `- Translate machine output into meaning. Error codes and \`key=value\` pairs do not appear in prose:
  say what they mean ("the two reports lost their saved database sign-in details") and leave the
  raw text in the log. The exception is writing to the person who will debug it, who needs the
  exact error text.`,
    `- Keep machine output exact: error text, status codes, exit codes, \`key=value\` pairs, versions and
  measurements with their units. Quote the lines that matter, not the whole log, and say what they
  show.`,
  ],
  [
    `concise summary of outcomes, decisions and open questions, and leave out how the result was
  reached.
- For explanations to the person themselves`,
    `concise summary of outcomes, decisions and open questions, and leave out how the result was
  reached. When that reader is not an engineer, such as a customer, explain the technical terms.
- For explanations to the person themselves`,
  ],
];

/** An agent's instructions with every passage that Catervas changed since, and nothing else, brought up to date. */
export function withCurrentDefaults(content: string): string {
  // The replacement is a function, so that a `$` in the text is never read as a pattern.
  return CHANGED.reduce((text, [old, now]) => text.replace(old, () => now), content);
}
