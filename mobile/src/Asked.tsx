import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, TextInput, View, type LayoutChangeEvent } from "react-native";
import { askedWords, type ChatAnswer, type ToolKind } from "@catervas/core";
import type { PhonePermission, PhoneQuestion } from "@catervas/remote";
import { phone } from "./app";
import { plainPageNames } from "../../packages/web/src/markdownLogic";
import { makeRests, OPENS_MS, rests } from "../../packages/web/src/phoneRest";
import { Icon } from "./drawings";
import { Markdown } from "./MarkdownText";
import { FONT, useColours } from "./theme";
import { Button, Dot, Words } from "./ui";
import { answered, answeredWords, fieldsOf, isPlan, mayChoose, orderedOptions, saidWords } from "./words";

/** The rests of the card that the answers are in, after a move of that card. The other cards take answers meanwhile. */
const OwnRests = createContext(rests);

/** The card of something that waits on the person, with the thread it belongs to at its top where that is not on the screen. */
export function AskCard({ head, children }: { head?: ReactNode; children: ReactNode }) {
  const colours = useColours();
  const [ownRests] = useState(makeRests);
  const place = useRef<{ y: number; drawnAt: number } | null>(null);
  // In a list, what leaves above the card moves it under a finger. In a thread it stands at the end.
  const placed = ({ nativeEvent }: LayoutChangeEvent) => {
    const { y } = nativeEvent.layout;
    if (head && place.current && Math.abs(y - place.current.y) > 4 && Date.now() - place.current.drawnAt > OPENS_MS) ownRests.begin();
    place.current = { y, drawnAt: place.current?.drawnAt ?? Date.now() };
  };
  return (
    <View onLayout={placed} style={{ marginHorizontal: 16, marginBottom: 12, paddingTop: head ? 6 : 16, paddingBottom: 16, borderRadius: 12, borderWidth: 1, borderColor: colours.line, backgroundColor: colours.raised }}>
      {head}
      <View style={{ paddingHorizontal: 16 }}>
        <OwnRests.Provider value={ownRests}>{children}</OwnRests.Provider>
      </View>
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

/** Whether a card still rests, which its dim answers show, and whether it takes an answer now. */
function useRests() {
  const own = useContext(OwnRests);
  const [drawnAt] = useState(Date.now);
  const [dim, setDim] = useState(true);
  const leftNow = () => Math.max(rests.left(drawnAt), own.left(drawnAt));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      const left = leftNow();
      setDim(left > 0);
      if (left > 0) timer = setTimeout(look, left);
    };
    look();
    const gone = [rests.heard(look), own.heard(look)];
    return () => {
      clearTimeout(timer);
      for (const stop of gone) stop();
    };
  }, []);
  return { dim, takes: () => leftNow() === 0 };
}

/** An action that waits for the person's yes. The agent's program gives the answers and their words. */
export function Approval({ agentId, permission, plan, onOpen, onSaid }: { agentId: string; permission: PhonePermission; /** The agent's plan, where this approval is about one and its thread is on the screen. */ plan?: string | null; onOpen?: () => void; onSaid?: (words: string, no: boolean) => void }) {
  const colours = useColours();
  const [busy, setBusy] = useState<string | null>(null);
  // The next card comes up under the finger that just pressed, so its answers wait for a moment.
  const { dim, takes } = useRests();
  const choose = async (option: PhonePermission["options"][number]) => {
    if (!takes()) return;
    rests.begin();
    setBusy(option.id);
    if (await phone.approve(agentId, permission.id, option.id)) {
      // The card leaves now, and the next one takes its place.
      rests.begin();
      onSaid?.(saidWords(option.kind), option.kind.startsWith("reject"));
    }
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
  const asked = askedWords({ tool: permission.tool, toolKind: permission.toolKind as ToolKind | undefined });
  const exact = asked === null ? permission.tool : asked.exact;
  const fields = fieldsOf(permission);
  const button = (option: PhonePermission["options"][number], style?: object) => (
    <Button key={option.id} kind={option.kind === "allow_once" ? "primary" : "plain"} left={option.kind.endsWith("always")} busy={busy === option.id} disabled={dim || busy !== null || !mayChoose(permission, option.kind)} onPress={() => void choose(option)} style={style}>
      {option.label}
    </Button>
  );
  return (
    <View>
      <Asks>{permission.askedBy === undefined ? "Asks for your approval" : "A subagent asks for your approval"}</Asks>
      {asked && (
        <Words size={15} tone="ink2" style={{ marginTop: 10 }}>
          {`It wants to ${asked.does}${exact === null ? "." : ":"}`}
        </Words>
      )}
      {/* Never shortened: the person must see all of what they allow. */}
      {(exact !== null || fields.length > 0) && (
        <View style={{ marginTop: 10, padding: 12, borderRadius: 8, backgroundColor: colours.sunken }}>
          {exact !== null && (
            <Words size={14} style={{ fontFamily: FONT.mono, lineHeight: 21 }}>
              {exact}
            </Words>
          )}
          {fields.map(({ name, value }, at) => (
            <Words key={name} size={13} tone="ink2" style={{ marginTop: exact === null && at === 0 ? 0 : 10, fontFamily: FONT.mono, lineHeight: 19 }}>
              {name === "" ? value : `${name}: ${value}`}
            </Words>
          ))}
        </View>
      )}
      {permission.inputCut && (
        <Words size={15} tone="ink2" style={{ marginTop: 12 }}>
          This is only the start. Read the rest on your computer to say yes there. You can say no here.
        </Words>
      )}
      {plan ? (
        <View style={{ marginTop: 14 }}>
          <Markdown text={plan} />
        </View>
      ) : null}
      {permission.warnings?.map((words) => (
        <View key={words} style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
          <Icon name="alert" size={20} tone="waitingInk" />
          <Words size={15} tone="waitingInk" style={{ flex: 1 }}>
            Warning: {words}
          </Words>
        </View>
      ))}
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
  const change = (index: number, answer: ChatAnswer) => setAnswers((have) => have.map((each, at) => (at === index ? answer : each)));
  const send = async () => {
    setBusy(true);
    const given = answers.map((each) => ({ picked: each.picked, own: each.own?.trim() || null }));
    if (await phone.answer(agentId, sessionId, id, given)) {
      rests.begin();
      onSaid?.(answeredWords(given), false);
    }
    setBusy(false);
  };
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
            {question.details ? <Markdown text={plainPageNames(question.details)} /> : null}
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
