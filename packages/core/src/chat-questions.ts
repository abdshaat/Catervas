import { z } from "zod";

/*
 * Questions an agent asks the person inside its chat, with ask_in_chat (owner, 26 November 2026): a card in the
 * conversation with choices to pick one, choices to pick several, or yes and no. Since the evening of that day
 * Waiting on you lists them too, until they are answered. The person answers on the card in either place, and the
 * answers reach the agent as the person's next message in the same conversation.
 */

/** At most this many questions on one card, answered together. */
export const MAX_CHAT_QUESTIONS = 4;
/** At most this many choices for one question. */
export const MAX_CHAT_CHOICES = 8;
/** The longest a question may be. */
export const MAX_QUESTION_LENGTH = 300;
/** The longest a choice may be. */
export const MAX_CHOICE_LENGTH = 120;
/** The longest the details of a question from ask_the_person may be. */
export const MAX_DETAILS_LENGTH = 8000;
/** The longest a question from ask_the_person may be, as the board's question cards allowed. */
export const MAX_PERSON_QUESTION_LENGTH = 200;
/** The most choices a question from ask_the_person may have, as the board's question cards allowed. */
export const MAX_PERSON_CHOICES = 10;
/** The longest a person's own answer may be. */
export const MAX_OWN_ANSWER_LENGTH = 2000;

/**
 * The connector a sign-in question asks the person to sign in to (owner, 8 December 2026): its name, its title for
 * the person, such as "Notion", and whether the agent has it from its workspace, which then signs in instead.
 */
export const SignInConnector = z.object({
  name: z.string(),
  title: z.string(),
  workspace: z.boolean(),
  /**
   * True when the agent did not hold the connector when it asked (11 December 2026): the card adds it from the
   * library first, then opens its sign-in page. The card still looks at what the agent holds when the button is pressed.
   */
  add: z.boolean().optional(),
});
export type SignInConnector = z.infer<typeof SignInConnector>;

/**
 * One question on the card. A yes-or-no question has the choices "Yes" and "No". A sign-in question, made by
 * ask_to_sign_in and never by ask_in_chat, shows a button that opens the connector's sign-in page, and has the
 * choices of SIGN_IN_CHOICES; the card picks the first by itself once the sign-in is done.
 */
export const ChatQuestion = z.object({
  question: z.string(),
  /**
   * "text" (an answer in the person's own words) and "action" (something the person does, then presses the button)
   * come only from ask_the_person, since threads replaced the board's question cards (19 December 2026).
   */
  kind: z.enum(["choice", "yes-no", "sign-in", "text", "action"]),
  choices: z.array(z.string()),
  /** True when the person may pick several choices. */
  multiple: z.boolean(),
  /** What the person needs to know to answer, from ask_the_person: the background and the agent's recommendation. Markdown. */
  details: z.string().optional(),
  /** For a sign-in question: the connector to sign in to. */
  connector: SignInConnector.optional(),
});
export type ChatQuestion = z.infer<typeof ChatQuestion>;

/** The person's answer to one question: the choices picked, and their own words when they wrote some. */
export const ChatAnswer = z.object({
  picked: z.array(z.string()),
  own: z.string().nullable(),
});
export type ChatAnswer = z.infer<typeof ChatAnswer>;

const YES_NO = ["Yes", "No"];

/** The answers to a sign-in question: done, or not now. */
export const SIGN_IN_CHOICES = ["I signed in", "Not now"];
/** The longest reason an agent may give for a sign-in. */
export const MAX_SIGN_IN_REASON_LENGTH = 300;

/**
 * The question ask_to_sign_in puts on a card: the agent's reason in its own words, or a plain request when it
 * gave none, with the connector to sign in to. Throws a sentence for the agent when the reason is too long.
 */
export function signInQuestion(connector: SignInConnector, reason: unknown): ChatQuestion {
  const words = typeof reason === "string" ? reason.trim() : "";
  if (words.length > MAX_SIGN_IN_REASON_LENGTH) throw new Error(`"reason" is too long: keep it to ${MAX_SIGN_IN_REASON_LENGTH} characters.`);
  return { question: words || `Sign in to ${connector.title}.`, kind: "sign-in", choices: SIGN_IN_CHOICES, multiple: false, connector };
}

/**
 * What the agent is told after the person added a connector from a sign-in card: its tools reach the agent only
 * after a restart, which Catervas does by itself on a person's computer and at the next waking in the cloud.
 */
export function addedNote(title: string): string {
  return `\n${title} is a new connector for you. Its tools reach you after your next start. If you cannot see them yet, tell the person and go on with other work.`;
}

/**
 * Read the questions an agent gave to ask_in_chat, or throw a sentence that tells the agent what to fix. Each
 * question needs words; a choice question needs two or more different choices; a yes-or-no question gets "Yes"
 * and "No" whatever was given.
 */
export function readChatQuestions(given: unknown): ChatQuestion[] {
  if (!Array.isArray(given) || given.length === 0) throw new Error('"questions" must be a list of one or more questions.');
  if (given.length > MAX_CHAT_QUESTIONS) throw new Error(`Ask at most ${MAX_CHAT_QUESTIONS} questions at once.`);
  return given.map((each, index) => {
    const which = given.length > 1 ? `Question ${index + 1}` : "The question";
    if (typeof each !== "object" || each === null) throw new Error(`${which} must have "question" and "kind".`);
    const raw = each as Record<string, unknown>;
    const question = typeof raw.question === "string" ? raw.question.trim() : "";
    if (question === "") throw new Error(`${which} has no words: give "question".`);
    if (question.length > MAX_QUESTION_LENGTH) throw new Error(`${which} is too long: keep it to ${MAX_QUESTION_LENGTH} characters.`);
    if (raw.kind === "yes-no") return { question, kind: "yes-no", choices: YES_NO, multiple: false };
    if (raw.kind !== "choice") throw new Error(`${which} needs "kind": "choice" or "yes-no".`);
    const choices = Array.isArray(raw.choices)
      ? [...new Set(raw.choices.filter((choice): choice is string => typeof choice === "string").map((choice) => choice.trim()).filter(Boolean))]
      : [];
    if (choices.length < 2) throw new Error(`${which} needs two or more different "choices".`);
    if (choices.length > MAX_CHAT_CHOICES) throw new Error(`${which} has too many choices: give at most ${MAX_CHAT_CHOICES}.`);
    const long = choices.find((choice) => choice.length > MAX_CHOICE_LENGTH);
    if (long) throw new Error(`A choice of ${which.toLowerCase()} is too long: keep each to ${MAX_CHOICE_LENGTH} characters.`);
    return { question, kind: "choice", choices, multiple: raw.multiple === true };
  });
}

/**
 * Read the one question an agent gave to ask_the_person, or throw a sentence that tells the agent what to fix. Since
 * threads (19 December 2026) such a question waits in the thread it was asked from, on Waiting on you and in the chat.
 */
export function readPersonQuestion(raw: Record<string, unknown>): ChatQuestion {
  const question = typeof raw.question === "string" ? raw.question.trim() : "";
  if (question === "") throw new Error('Give "question": one plain sentence.');
  if (question.length > MAX_PERSON_QUESTION_LENGTH) throw new Error(`Keep "question" to ${MAX_PERSON_QUESTION_LENGTH} characters; put the rest in "details".`);
  const details = typeof raw.details === "string" && raw.details.trim() !== "" ? raw.details.trim() : undefined;
  if (details !== undefined && details.length > MAX_DETAILS_LENGTH) throw new Error(`Keep "details" to ${MAX_DETAILS_LENGTH} characters.`);
  const base = { question, ...(details !== undefined && { details }) };
  switch (raw.kind) {
    case "text":
      return { ...base, kind: "text", choices: [], multiple: false };
    case "yes-no":
      return { ...base, kind: "yes-no", choices: YES_NO, multiple: false };
    case "action": {
      const button = typeof raw.button === "string" && raw.button.trim() !== "" ? raw.button.trim().slice(0, MAX_CHOICE_LENGTH) : "Done";
      return { ...base, kind: "action", choices: [button], multiple: false };
    }
    case "choice": {
      const choices = Array.isArray(raw.choices)
        ? [...new Set(raw.choices.filter((choice): choice is string => typeof choice === "string").map((choice) => choice.trim()).filter(Boolean))]
        : [];
      if (choices.length < 2) throw new Error('A "choice" question needs two or more different "choices".');
      if (choices.length > MAX_PERSON_CHOICES) throw new Error(`Give at most ${MAX_PERSON_CHOICES} choices.`);
      if (choices.some((choice) => choice.length > MAX_CHOICE_LENGTH)) throw new Error(`Keep each choice to ${MAX_CHOICE_LENGTH} characters.`);
      return { ...base, kind: "choice", choices, multiple: raw.multiple === true };
    }
    default:
      throw new Error('"kind" is "text", "choice", "yes-no" or "action".');
  }
}

/**
 * Check the person's answers against the questions, or throw a sentence that says what is missing. Every
 * question needs an answer: a choice it offers, or the person's own words. A question that takes one choice
 * takes only one.
 */
export function readChatAnswers(questions: readonly ChatQuestion[], given: unknown): ChatAnswer[] {
  if (!Array.isArray(given) || given.length !== questions.length) throw new Error("Answer every question.");
  return questions.map((question, index) => {
    const raw = (typeof given[index] === "object" && given[index] !== null ? given[index] : {}) as Record<string, unknown>;
    const picked = Array.isArray(raw.picked) ? raw.picked.filter((choice): choice is string => typeof choice === "string") : [];
    if (picked.some((choice) => !question.choices.includes(choice))) throw new Error("One of the answers is not a choice the question offers.");
    if (!question.multiple && picked.length > 1) throw new Error(`Pick one answer for “${question.question}”.`);
    const own = typeof raw.own === "string" && raw.own.trim() !== "" ? raw.own.trim().slice(0, MAX_OWN_ANSWER_LENGTH) : null;
    if (picked.length === 0 && own === null) throw new Error(`Answer “${question.question}”.`);
    return { picked: [...new Set(picked)], own };
  });
}

/** One answer in words, as the person would say it: the choices picked, then their own words. */
export function answerWords(answer: ChatAnswer): string {
  return [answer.picked.join(", "), answer.own ?? ""].filter((part) => part !== "").join(". ");
}

/** The message that carries the answers to the agent, as the person's next message in the conversation. */
export function answersMessage(questions: readonly ChatQuestion[], answers: readonly ChatAnswer[]): string {
  const one = (question: ChatQuestion, answer: ChatAnswer) =>
    question.kind === "sign-in" && question.connector
      ? `Sign in to ${question.connector.title} (connector ${question.connector.name}): ${answerWords(answer)}${
          question.connector.add && answer.picked[0] === SIGN_IN_CHOICES[0] ? addedNote(question.connector.title) : ""
        }`
      : `${question.question}\n${answerWords(answer)}`;
  if (questions.length === 1) return one(questions[0]!, answers[0]!);
  return questions.map((question, index) => one(question, answers[index]!)).join("\n\n");
}

/**
 * The questions as text, for Discord and Slack, which show no card: each question with its choices, then a line
 * that asks for the answer in words. `strong` marks words as bold in the service's own way.
 */
export function questionsInWords(questions: readonly ChatQuestion[], strong: (words: string) => string): string {
  const lines = questions.map((question) => {
    if (question.kind === "sign-in" && question.connector) {
      return `${strong(`Sign in to ${question.connector.title}:`)} ${question.question}\nPress Sign in on the card in Catervas, then answer here.`;
    }
    const choices =
      question.kind === "yes-no" ? "Yes or no"
      : question.kind === "text" ? "In your own words"
      : question.kind === "action" ? `When it is done: ${question.choices[0] ?? "Done"}`
      : `${question.choices.join(" · ")}${question.multiple ? " (one or more)" : ""}`;
    return `${strong(questions.length === 1 ? "Question:" : "Question")} ${question.question}\n${choices}`;
  });
  return `${lines.join("\n\n")}\n\nAnswer here in words, or on the card in Catervas.`;
}
