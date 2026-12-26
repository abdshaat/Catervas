import { describe, expect, it } from "vitest";
import { answersMessage, questionsInWords, readChatAnswers, readChatQuestions, readPersonQuestion } from "../src/chat-questions.js";

describe("questions that wait for a reply", () => {
  const choices = Array.from({ length: 10 }, (_, i) => String(i));
  const base = { question: " Which day? ", kind: "choice", choices };

  it("keeps all ten choices and sends each selection once", () => {
    const question = readPersonQuestion({ ...base, choices: [...choices, null, " 1 ", ""], multiple: true, details: " Times vary. " });
    expect(question.details).toBe("Times vary.");
    expect(question.choices).toEqual(choices);
    const answers = readChatAnswers([question], [{ picked: ["9", "1", "9"], own: " After noon " }]);
    expect(answersMessage([question], answers)).toBe("Which day?\n9, 1. After noon");
  });

  it.each([
    { question: null }, { question: "x".repeat(201) }, { details: "x".repeat(8001) },
    { choices: undefined }, { choices: ["a", " a "] }, { choices: [...choices, "10"] },
    { choices: ["a", "x".repeat(121)] }, { kind: "unknown" },
  ])("rejects malformed or oversized fields in case %#", (bad) => {
    expect(() => readPersonQuestion({ ...base, ...bad })).toThrow();
  });

  it("accepts the length limits and preserves the answer limit in a text reply", () => {
    const text = readPersonQuestion({ kind: "text", question: "x".repeat(200), details: "x".repeat(8000) });
    expect(text.details).toHaveLength(8000);
    expect(questionsInWords([text], String)).toContain("In your own words");
    expect(readChatAnswers([text], [{ own: "y".repeat(2001) }])[0]?.own).toBe("y".repeat(2000));
    for (const answer of [null, undefined, { own: " " }, { picked: ["Yes"] }]) {
      expect(() => readChatAnswers([text], [answer])).toThrow();
    }
  });

  it("uses only the offered action and yes or no labels", () => {
    const action = readPersonQuestion({ ...base, kind: "action", button: "  " });
    expect(questionsInWords([action], String)).toContain("When it is done: Done");
    expect(readPersonQuestion({ ...base, kind: "action", button: " Approve " }).choices).toEqual(["Approve"]);
    expect(readPersonQuestion({ ...base, kind: "yes-no" }).choices).toEqual(["Yes", "No"]);
  });

  it("rejects a bad second chat question before it can reach the person", () => {
    const valid = { ...base, choices: choices.slice(0, 8) };
    for (const bad of [null, {}, base, { ...base, choices: null }, { ...valid, question: "x".repeat(301) }]) {
      expect(() => readChatQuestions([valid, bad])).toThrow(/Question 2/);
    }
    expect(() => readChatQuestions(Array(5).fill(valid))).toThrow(/at most 4/);
    expect(() => readChatQuestions([{ ...base, choices: ["x".repeat(121), "y"] }])).toThrow(/too long/);
  });
});
