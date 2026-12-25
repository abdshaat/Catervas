import * as Clipboard from "expo-clipboard";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { PhoneAgent, PhoneChoice } from "@catervas/remote";
import type { ChatItem } from "../../packages/web/src/chatLogic";
import { startMenu } from "../../packages/web/src/slashCommands";
import { replyToCopy } from "../../packages/web/src/threadExport";
import { phone } from "./app";
import { actOf, actOfRow, phoneMenu, rowsFor, type Act, type PhoneMenu } from "./commands";
import { Icon } from "./drawings";
import { useNav } from "./nav";
import { usePart } from "./phone";
import { FONT, useColours } from "./theme";
import { tick } from "./touch";
import { Button, IconButton, Words } from "./ui";
import { agentState } from "./words";

type Answer = { kind: "lines"; lines: string[] } | { kind: "unknown"; name: string; text: string };
type Held = Partial<Record<"model" | "effort", { value: string; name: string }>>;

const NONE: never[] = [];

/**
 * The "/" menu of a message box, with the commands that Catervas runs itself. The rules are in commands.ts. `send`
 * gives a message to the agent as it is. With no thread open, a chosen model waits for the thread that the message
 * makes (`apply`).
 */
export function useSlash({ agent, session, text, setText, items = NONE, title, send }: { agent: PhoneAgent | undefined; session: string | null; text: string; setText: (text: string) => void; items?: readonly ChatItem[]; title?: string; send: (words: string) => Promise<void> }): {
  submit: () => Promise<void>;
  onCommands: () => void;
  apply: (sessionId: string) => Promise<boolean>;
  above: ReactNode;
} {
  const id = agent?.id ?? "";
  const place = `${id}/${session ?? ""}`;
  const read = usePart(phone, (state) => state.commands[place]) ?? null;
  const threads = usePart(phone, (state) => state.threads[agent?.groupId ?? ""]);
  const program = usePart(phone, (state) => state.programs?.find((each) => each.id === agent?.program)?.name ?? agent?.program ?? "");
  const online = usePart(phone, (state) => state.link === "online");
  const { open } = useNav();
  // Each holds for the thread and the agent it was made for, so nothing has to be cleared when those change.
  const [said, setSaid] = useState<{ place: string; answer: Answer } | null>(null);
  const [kept, setKept] = useState<{ place: string; held: Held } | null>(null);
  const answer = said?.place === place && !(said.answer.kind === "unknown" && said.answer.text !== text.trim()) ? said.answer : null;
  const held = kept?.place === place ? kept.held : {};
  const say = (...lines: string[]) => setSaid({ place, answer: { kind: "lines", lines } });

  const menuOf = (commands: PhoneMenu["read"]) => phoneMenu({ read: commands, program: agent?.program ?? "", session, threads: (threads ?? []).filter((each) => each.agentId === id) });
  // What was chosen for the thread that is not made yet shows as the choice of the menu.
  const menu = menuOf(read && { ...read, model: read.model && { ...read.model, value: held.model?.value ?? read.model.value }, effort: read.effort && { ...read.effort, value: held.effort?.value ?? read.effort.value } });
  const typing = /^[/$]/.test(text);
  useEffect(() => {
    if (typing && online && id !== "") void phone.readCommands(id, session);
  }, [typing, online, id, session]);

  async function run(act: Act): Promise<void> {
    if (act.do === "unknown") return setSaid({ place, answer: { kind: "unknown", name: act.name, text: act.text } });
    setSaid(null);
    if (act.do === "write") return setText(act.text);
    if (act.do === "send") return send(act.text);
    setText("");
    switch (act.do) {
      case "say":
        return say(act.text);
      case "new":
        if (agent?.groupId) phone.chooseAgent(agent.groupId, id);
        return open("/");
      case "open":
        return open({ pathname: "/thread/[agent]/[session]", params: { agent: id, session: act.session } });
      case "choose": {
        const what = act.what === "model" ? "Model" : "Effort";
        if (session === null) {
          setKept({ place, held: { ...held, [act.what]: { value: act.value, name: act.name } } });
          return say(`${what}: ${act.name}, for the new thread.`);
        }
        // What went wrong is said by the screen's own notice.
        if (await phone.chooseOption(id, session, act.what, act.value)) say(`${what}: ${act.name}, in this thread.`);
        return;
      }
      case "copy": {
        const reply = replyToCopy(items, act.words);
        if (reply === null) return say(act.words === "" ? "There is no reply to copy yet." : `There is no reply “${act.words}” to copy.`);
        await Clipboard.setStringAsync(reply).then(
          () => say("The reply is copied."),
          () => say("The phone did not let Catervas copy."),
        );
        return;
      }
      case "status": {
        const now = await phone.readCommands(id, session);
        const nameIn = (choice: PhoneChoice | null | undefined) => choice?.choices.find((each) => each.value === choice.value)?.name;
        const lines: [string, string | undefined][] = [
          ["Agent", `${agent?.name ?? ""}, on ${program}`],
          ["State", agent && agentState(agent).words],
          ["Model", nameIn(now?.model)],
          ["Effort", nameIn(now?.effort)],
          ["Thread", title],
        ];
        return say(...lines.flatMap(([name, words]) => (words ? [`${name}: ${words}`] : [])));
      }
      case "help":
        return say("Type / to see the commands. Press one to run it.", ...menu.commands.filter((each) => each.own !== null).map((each) => `${each.text}: ${each.description}`));
    }
  }

  const { rows, line } = rowsFor(text, menu);
  return {
    submit: async () => {
      if (text.trim() === "") return;
      // Sent before the list came, a command would go to the model as ordinary words.
      const now = typing && read === null && id !== "" ? menuOf(await phone.readCommands(id, session)) : menu;
      await run(actOf(text, now));
    },
    onCommands: () => {
      tick();
      setText(startMenu(text));
    },
    apply: async (sessionId) => {
      for (const what of ["model", "effort"] as const) {
        const wanted = held[what];
        if (wanted && !(await phone.chooseOption(id, sessionId, what, wanted.value))) return false;
      }
      setKept(null);
      setSaid(null);
      return true;
    },
    above: (
      <>
        {answer && rows.length === 0 && line === null && <Said answer={answer} onSend={(words) => void (setSaid(null), send(words))} onClose={() => setSaid(null)} />}
        {(rows.length > 0 || line !== null) && (
          <Panel>
            <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 268 }} contentContainerStyle={{ padding: 6 }}>
              {line !== null && (
                <Words size={15} tone="ink3" style={{ paddingHorizontal: 10, paddingVertical: 9 }}>
                  {line}
                </Words>
              )}
              {rows.map((row) => {
                const name = row.kind === "command" ? row.command.text : row.value.name;
                const detail = row.kind === "command" ? row.command.description : row.value.description;
                const current = row.kind === "value" && row.value.current === true;
                return <Line key={row.kind === "command" ? name : row.value.id} name={name} code={row.kind === "command"} detail={detail ?? null} current={current} onPress={() => void run(actOfRow(row, menu))} />;
              })}
            </ScrollView>
          </Panel>
        )}
      </>
    ),
  };
}

/** It stands above the message box, in the screen's own flow, so that it covers nothing. */
function Panel({ children }: { children: ReactNode }) {
  const colours = useColours();
  return <View style={{ marginHorizontal: 12, marginTop: 6, borderRadius: 18, borderCurve: "continuous", overflow: "hidden", backgroundColor: colours.raised, borderWidth: 1, borderColor: colours.line }}>{children}</View>;
}

function Line({ name, code, detail, current, onPress }: { name: string; code: boolean; detail: string | null; current: boolean; onPress: () => void }) {
  const colours = useColours();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}${detail ? `. ${detail}` : ""}${current ? ". In use" : ""}`}
      onPress={() => {
        tick();
        onPress();
      }}
      style={({ pressed }) => ({ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: pressed ? colours.press : "transparent" })}
    >
      <View style={{ flex: 1 }}>
        <Words size={15} medium={!code} lines={1} style={code ? { fontFamily: FONT.mono } : undefined}>
          {name}
        </Words>
        {detail ? (
          <Words size={14} tone="ink3" lines={1}>
            {detail}
          </Words>
        ) : null}
      </View>
      {current && <Icon name="tick" size={20} tone="ink" />}
    </Pressable>
  );
}

/** What a command of Catervas answered. */
function Said({ answer, onSend, onClose }: { answer: Answer; onSend: (words: string) => void; onClose: () => void }) {
  const lines = answer.kind === "lines" ? answer.lines : [`There is no command ${answer.name}.`];
  return (
    <Panel>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", paddingLeft: 14 }}>
        <ScrollView keyboardShouldPersistTaps="always" style={{ flex: 1, maxHeight: 268 }} contentContainerStyle={{ gap: 4, paddingVertical: 12 }}>
          {lines.map((line) => (
            <Words key={line} size={15} tone="ink2">
              {line}
            </Words>
          ))}
          {answer.kind === "unknown" && (
            <Button kind="quiet" onPress={() => onSend(answer.text)} style={{ alignSelf: "flex-start", paddingHorizontal: 0 }}>
              Send it as a message
            </Button>
          )}
        </ScrollView>
        <IconButton icon="close" size={18} label="Close the answer" onPress={onClose} />
      </View>
    </Panel>
  );
}
