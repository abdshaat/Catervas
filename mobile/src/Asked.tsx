import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import type { ChatAnswer } from "@catervas/core";
import type { PhonePermission, PhoneQuestion } from "@catervas/remote";
import { phone } from "./app";
import { Markdown } from "./MarkdownText";
import { useColours } from "./theme";
import { Button, Words } from "./ui";
import { answered, onlyOnComputer, orderedOptions } from "./words";

/** An action that waits for the person's yes. The agent's program gives the answers and their words. */
export function Approval({ agentId, permission }: { agentId: string; permission: PhonePermission }) {
  const [busy, setBusy] = useState<string | null>(null);
  const choose = async (id: string) => {
    setBusy(id);
    await phone.approve(agentId, permission.id, id);
    setBusy(null);
  };
  return (
    <View style={{ gap: 12 }}>
      <Words size={13} tone="waitingInk" bold>
        Asks for your approval
      </Words>
      {/* Never shortened: the person must see all of what they allow. */}
      <Words>{permission.tool}</Words>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {orderedOptions(permission).map((option) => (
          <Button key={option.id} kind={option.kind === "allow_once" ? "primary" : option.kind === "allow_always" ? "quiet" : "plain"} busy={busy === option.id} disabled={busy !== null} onPress={() => void choose(option.id)}>
            {option.label}
          </Button>
        ))}
      </View>
    </View>
  );
}

const NOTHING: ChatAnswer = { picked: [], own: null };

/** Questions the agent asked. Each can also be answered in the person's own words. */
export function Questions({ agentId, sessionId, id, questions }: { agentId: string; sessionId: string; id: string; questions: PhoneQuestion[] }) {
  const colours = useColours();
  const [answers, setAnswers] = useState<ChatAnswer[]>(() => questions.map(() => NOTHING));
  const [busy, setBusy] = useState(false);
  const change = (index: number, answer: ChatAnswer) => setAnswers((have) => have.map((each, at) => (at === index ? answer : each)));
  const send = async (given: ChatAnswer[]) => {
    setBusy(true);
    await phone.answer(agentId, sessionId, id, given.map((each) => ({ picked: each.picked, own: each.own?.trim() || null })));
    setBusy(false);
  };
  if (onlyOnComputer(questions)) {
    return (
      <View style={{ gap: 8 }}>
        <Words bold>{questions[0]!.question}</Words>
        <Words size={14} tone="ink3">
          Sign in on your computer. The sign-in page must come back to it.
        </Words>
      </View>
    );
  }
  return (
    <View style={{ gap: 16 }}>
      <Words size={13} tone="waitingInk" bold>
        Asks you
      </Words>
      {questions.map((question, index) => {
        const answer = answers[index] ?? NOTHING;
        return (
          <View key={index} style={{ gap: 10 }}>
            <Words bold>{question.question}</Words>
            {question.details ? <Markdown text={question.details} /> : null}
            {question.choices.map((choice) => {
              const on = answer.picked.includes(choice);
              return (
                <Pressable
                  key={choice}
                  accessibilityRole={question.multiple ? "checkbox" : "radio"}
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={choice}
                  onPress={() => change(index, { ...answer, picked: question.multiple ? (on ? answer.picked.filter((each) => each !== choice) : [...answer.picked, choice]) : on ? [] : [choice] })}
                  style={{ minHeight: 44, justifyContent: "center", borderRadius: 10, borderWidth: on ? 2 : 1, borderColor: on ? colours.primary : colours.lineStrong, paddingHorizontal: 14, paddingVertical: 8 }}
                >
                  <Words bold={on}>{`${on ? "✓ " : ""}${choice}`}</Words>
                </Pressable>
              );
            })}
            <TextInput
              accessibilityLabel={`Your own answer to: ${question.question}`}
              placeholder={question.choices.length > 0 ? "Or write your own answer" : "Your answer"}
              placeholderTextColor={colours.ink3}
              multiline
              rows={1}
              maxLength={2000}
              value={answer.own ?? ""}
              onChangeText={(own) => change(index, { ...answer, own })}
              style={{ minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colours.line, color: colours.ink, fontSize: 16, paddingHorizontal: 14, paddingVertical: 10 }}
            />
          </View>
        );
      })}
      <Button kind="primary" busy={busy} disabled={!answered(questions, answers)} onPress={() => void send(answers)}>
        Send answer
      </Button>
    </View>
  );
}
