import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, TextInput, View } from "react-native";
import type { ChatAnswer } from "@catervas/core";
import type { PhonePermission, PhoneQuestion } from "@catervas/remote";
import { phone } from "./app";
import { Markdown } from "./MarkdownText";
import { useOlder } from "./Older";
import { usePart } from "./phone";
import { FONT, useColours } from "./theme";
import { Button, Dot, Words } from "./ui";
import { answered, answeredWords, isPlan, onlyOnComputer, orderedOptions, saidWords } from "./words";

/** The card of something that waits on the person, with the thread it belongs to at its top where that is not on the screen. */
export function AskCard({ head, children }: { head?: ReactNode; children: ReactNode }) {
  const colours = useColours();
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 12, paddingTop: head ? 6 : 16, paddingBottom: 16, borderRadius: 12, borderWidth: 1, borderColor: colours.line, backgroundColor: colours.raised }}>
      {head}
      <View style={{ paddingHorizontal: 16 }}>{children}</View>
    </View>
  );
}

function Asks({ children }: { children: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Dot tone="waiting" />
      <Words size={14} medium tone="waitingInk">
        {children}
      </Words>
    </View>
  );
}

/** An action that waits for the person's yes. The agent's program gives the answers and their words. */
export function Approval({ agentId, permission, plan, onOpen, onSaid }: { agentId: string; permission: PhonePermission; /** The agent's plan, where this approval is about one and its thread is on the screen. */ plan?: string | null; onOpen?: () => void; onSaid?: (words: string, no: boolean) => void }) {
  const colours = useColours();
  const [busy, setBusy] = useState<string | null>(null);
  const choose = async (option: PhonePermission["options"][number]) => {
    setBusy(option.id);
    if (await phone.approve(agentId, permission.id, option.id)) onSaid?.(saidWords(option.kind), option.kind.startsWith("reject"));
    setBusy(null);
  };
  // Nobody says yes to a plan that they cannot see. It is part of the thread, so the list only leads there.
  if (isPlan(permission) && !plan) {
    return (
      <View>
        <Asks>Asks for your approval of its plan</Asks>
        <Words size={15} tone="ink2" style={{ marginTop: 10 }}>
          {onOpen ? "Read the plan first. It is in the thread." : "This phone cannot show the plan. Read it on your computer and answer there."}
        </Words>
        {onOpen && (
          <Button kind="primary" onPress={onOpen} style={{ marginTop: 14 }}>
            Read the plan
          </Button>
        )}
      </View>
    );
  }
  const options = orderedOptions(permission);
  const button = (option: PhonePermission["options"][number], style?: object) => (
    <Button key={option.id} kind={option.kind === "allow_once" ? "primary" : "plain"} left={option.kind.endsWith("always")} busy={busy === option.id} disabled={busy !== null} onPress={() => void choose(option)} style={style}>
      {option.label}
    </Button>
  );
  return (
    <View>
      <Asks>Asks for your approval</Asks>
      {/* Never shortened: the person must see all of what they allow. */}
      <View style={{ marginTop: 10, padding: 12, borderRadius: 8, backgroundColor: colours.sunken }}>
        <Words size={14} style={{ fontFamily: FONT.mono, lineHeight: 21 }}>
          {permission.tool}
        </Words>
      </View>
      {plan ? (
        <View style={{ marginTop: 14 }}>
          <Markdown text={plan} />
        </View>
      ) : null}
      {options.length === 0 && (
        <Words size={15} tone="ink2" style={{ marginTop: 12 }}>
          Answer this on your computer.
        </Words>
      )}
      {/* The answers for this time side by side. One with long words has the row for itself. */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 }}>
        {options.filter((option) => option.kind.endsWith("once")).map((option) => button(option, { flexGrow: 1, flexBasis: option.label.length > 16 ? "100%" : "40%" }))}
      </View>
      {options.filter((option) => option.kind.endsWith("always")).map((option) => button(option, { marginTop: 8 }))}
    </View>
  );
}

const NOTHING: ChatAnswer = { picked: [], own: null };

/** Questions the agent asked. Each can also be answered in the person's own words. */
export function Questions({ agentId, sessionId, id, questions, onSaid }: { agentId: string; sessionId: string; id: string; questions: PhoneQuestion[]; onSaid?: (words: string, no: boolean) => void }) {
  const colours = useColours();
  const [answers, setAnswers] = useState<ChatAnswer[]>(() => questions.map(() => NOTHING));
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const older = useOlder();
  const group = usePart(phone, (state) => state.agents.find((each) => each.id === agentId)?.groupId ?? null);
  const signedIn = usePart(phone, (state) => (group ? state.services[group] : undefined)?.find((each) => each.name === questions[0]?.connector?.name)?.state === "connected");
  const change = (index: number, answer: ChatAnswer) => setAnswers((have) => have.map((each, at) => (at === index ? answer : each)));
  const send = async () => {
    setBusy(true);
    const given = answers.map((each) => ({ picked: each.picked, own: each.own?.trim() || null }));
    if (await phone.answer(agentId, sessionId, id, given)) onSaid?.(answeredWords(given), false);
    setBusy(false);
  };
  const service = questions[0]?.connector;
  // A service of the workspace can be signed in to here. One that a single agent holds is signed in to on the computer.
  if (onlyOnComputer(questions) && service && (service.workspace || service.add) && group && !older) {
    const say = async (choice: string) => {
      setBusy(true);
      if (await phone.answer(agentId, sessionId, id, [{ picked: [choice], own: null }])) onSaid?.(`${service.title}: ${choice}`, false);
      setBusy(false);
    };
    const [done = "I signed in", later = "Not now"] = questions[0]!.choices;
    return (
      <View style={{ gap: 6 }}>
        <Asks>Asks you</Asks>
        <Words size={17} bold>
          {questions[0]!.question}
        </Words>
        <Button kind={signedIn ? "plain" : "primary"} onPress={() => router.push({ pathname: "/service/[name]", params: { name: service.name, title: service.title, group } })} style={{ marginTop: 10 }}>
          {signedIn ? `${service.title} is connected` : `Sign in to ${service.title}`}
        </Button>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 2 }}>
          <Button kind={signedIn ? "primary" : "plain"} disabled={busy} onPress={() => void say(done)} style={{ flex: 1 }}>
            {done}
          </Button>
          <Button disabled={busy} onPress={() => void say(later)} style={{ flex: 1 }}>
            {later}
          </Button>
        </View>
      </View>
    );
  }
  if (onlyOnComputer(questions)) {
    return (
      <View style={{ gap: 6 }}>
        <Asks>Asks you</Asks>
        <Words size={17} bold>
          {questions[0]!.question}
        </Words>
        <Words size={15} tone="ink2">
          Sign in on your computer. The sign-in page must come back to it.
        </Words>
      </View>
    );
  }
  return (
    <View>
      <Asks>Asks you</Asks>
      {questions.map((question, index) => {
        const answer = answers[index] ?? NOTHING;
        return (
          <View key={index} style={{ gap: 8, marginTop: index === 0 ? 6 : 22 }}>
            <Words size={17} bold>
              {question.question}
            </Words>
            {question.details ? <Markdown text={question.details} /> : null}
            {question.choices.map((choice) => {
              const on = answer.picked.includes(choice);
              return (
                <Pressable
                  key={choice}
                  accessibilityRole={question.multiple ? "checkbox" : "radio"}
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={choice}
                  onPress={() => change(index, question.multiple ? { ...answer, picked: on ? answer.picked.filter((each) => each !== choice) : [...answer.picked, choice] } : { own: null, picked: on ? [] : [choice] })}
                  style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 10, borderWidth: on ? 2 : 1, borderColor: on ? colours.ink : colours.lineStrong, paddingHorizontal: on ? 13 : 14, paddingVertical: 9 }}
                >
                  <View style={{ width: 20, height: 20, borderRadius: question.multiple ? 6 : 10, borderWidth: on ? 6 : 1.5, borderColor: on ? colours.ink : colours.ink3 }} />
                  <Words medium={on} style={{ flex: 1 }}>
                    {choice}
                  </Words>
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
              onChangeText={(own) => change(index, { picked: question.multiple ? answer.picked : [], own })}
              style={{ minHeight: 52, borderRadius: 10, borderWidth: 1, borderColor: colours.lineStrong, color: colours.ink, fontFamily: FONT.text, fontSize: 16, lineHeight: 22, paddingHorizontal: 14, paddingVertical: 14 }}
            />
          </View>
        );
      })}
      <Button kind="primary" busy={busy} disabled={!answered(questions, answers)} onPress={() => void send()} style={{ marginTop: 14 }}>
        Send answer
      </Button>
    </View>
  );
}
