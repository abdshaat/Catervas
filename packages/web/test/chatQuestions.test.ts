import { describe, expect, it } from "vitest";
import type { ChatQuestion, StoredEvent } from "@catervas/core";
import { buildTranscript } from "../src/chatLogic";
import { answeredWords, canSendAnswers, oneClickAnswer } from "../src/chatQuestionsLogic";

const colour: ChatQuestion = { question: "Which colour?", kind: "choice", choices: ["Blue", "Green"], multiple: false };
const pages: ChatQuestion = { question: "Which pages?", kind: "choice", choices: ["Home", "Shop"], multiple: true };
const keep: ChatQuestion = { question: "Keep the old one?", kind: "yes-no", choices: ["Yes", "No"], multiple: false };

const at = (seq: number, event: StoredEvent["event"]): StoredEvent => ({ seq, sessionId: "s1", ts: seq, event });

describe("questions in the chat", () => {
  it("sends one question with one answer at a click, and waits for Send otherwise", () => {
    expect(oneClickAnswer([colour])).toBe(true);
    expect(oneClickAnswer([keep])).toBe(true);
    expect(oneClickAnswer([pages])).toBe(false);
    expect(oneClickAnswer([colour, keep])).toBe(false);
  });

  it("lets the answers go once every question has a choice or the person's own words", () => {
    expect(canSendAnswers([colour, pages], [{ picked: ["Blue"], own: "" }, { picked: [], own: "" }])).toBe(false);
    expect(canSendAnswers([colour, pages], [{ picked: ["Blue"], own: "" }, { picked: [], own: " the blog " }])).toBe(true);
    expect(canSendAnswers([colour, pages], [{ picked: ["Blue"], own: "" }, { picked: [], own: "   " }])).toBe(false);
  });

  it("says what an answered card asked, and who answered in a shared workspace", () => {
    expect(answeredWords([colour])).toBe("Answered: Which colour?");
    expect(answeredWords([colour, pages], "Sam")).toBe("Sam answered 2 questions");
  });

  it("shows the card under the agent's reply, and marks it answered", () => {
    const events = [
      at(1, { type: "turn.start" }),
      at(2, { type: "question.asked", id: "chatq-1", questions: [colour] }),
      at(3, { type: "message.delta", role: "assistant", text: "One question first." }),
      at(4, { type: "turn.end", reason: "done" }),
    ];
    const open = buildTranscript(events, "s1").items;
    expect(open.map((item) => item.kind)).toEqual(["assistant", "questions"]);
    const answered = buildTranscript(
      [...events, at(5, { type: "question.answered", id: "chatq-1", answers: [{ picked: ["Blue"], own: null }], personId: "p1", name: "Sam" })],
      "s1",
    ).items.find((item) => item.kind === "questions");
    expect(answered).toMatchObject({ answers: [{ picked: ["Blue"], own: null }], answeredBy: "Sam" });
  });

  it("shows a question asked on Waiting on you under the reply too, by its card", () => {
    const events = [
      at(1, { type: "turn.start" }),
      at(2, { type: "card.asked", groupId: "g1", cardId: "kcard_1" }),
      at(3, { type: "message.delta", role: "assistant", text: "I asked you on Waiting on you." }),
      at(4, { type: "turn.end", reason: "done" }),
    ];
    expect(buildTranscript(events, "s1").items).toMatchObject([{ kind: "assistant" }, { kind: "asked-card", groupId: "g1", cardId: "kcard_1" }]);
  });

  it("closes a card the person passed by, writing in the chat instead", () => {
    const events = [
      at(1, { type: "turn.start" }),
      at(2, { type: "question.asked", id: "chatq-1", questions: [colour] }),
      at(3, { type: "turn.end", reason: "done" }),
      at(4, { type: "message.delta", role: "user", text: "Actually, let's leave the logo for now." }),
    ];
    expect(buildTranscript(events, "s1").items.find((item) => item.kind === "questions")).toMatchObject({ passed: true });
    // The answers sent from the card come in as the person's message just before the card is marked answered.
    const sent = [...events.slice(0, 3), at(4, { type: "message.delta", role: "user", text: "Which colour?\nBlue" }), at(5, { type: "question.answered", id: "chatq-1", answers: [{ picked: ["Blue"], own: null }], personId: null, name: null })];
    expect(buildTranscript(sent, "s1").items.find((item) => item.kind === "questions")).toMatchObject({ answers: [{ picked: ["Blue"], own: null }] });
  });
});
