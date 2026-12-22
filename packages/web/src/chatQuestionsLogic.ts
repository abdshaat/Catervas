import type { ChatQuestion } from "@catervas/core";

/** What the person has picked and written on a card of questions, for one question, before sending. */
export interface Draft {
  picked: string[];
  own: string;
}

/** Whether the card is one question with one answer, so that pressing a choice sends it at once. */
export function oneClickAnswer(questions: readonly ChatQuestion[]): boolean {
  return questions.length === 1 && !questions[0]!.multiple;
}

/** Whether every question has an answer, a choice or the person's own words, so that the answers can go. */
export function canSendAnswers(questions: readonly ChatQuestion[], drafts: readonly Draft[]): boolean {
  return questions.length === drafts.length && drafts.every((draft) => draft.picked.length > 0 || draft.own.trim() !== "");
}

/**
 * What an answered card says in place of its questions. The answers themselves are in the person's message under
 * it, so the card names only what was asked, and who answered in a workspace of several people.
 */
export function answeredWords(questions: readonly ChatQuestion[], by?: string): string {
  const who = by ? `${by} answered` : "Answered";
  if (questions.length === 1) return `${who}: ${questions[0]!.question}`;
  return `${who} ${questions.length} questions`;
}
