import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PhoneAgent } from "@catervas/remote";
import type { ChatItem } from "../chatLogic";
import { actOf, actOfRow, phoneMenu, rowsFor, type Act, type PhoneMenu } from "../phoneCommands";
import { agentState } from "../phoneWords";
import { takesFiles } from "../slashCommands";
import { replyToCopy } from "../threadExport";
import { useDeskOf } from "./context";
import { chatKey, useDesk } from "./desk";
import { Button, Icon, IconButton, keepsKeyboard } from "./parts";
import { open } from "./route";

const PROGRAMS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };

type Answer = { kind: "lines"; lines: string[] } | { kind: "unknown"; name: string; text: string };

/**
 * The "/" menu of the message box, with the commands that Catervas runs itself. The rules are in phoneCommands.ts, which
 * the phone app shares (mobile/src/Slash.tsx). `onSend` gives a message to the agent as it is.
 */
export function useSlash({ agent, session, text, onText, items, title, files, free, onSend }: { agent: PhoneAgent; session: string | null; text: string; onText: (text: string) => void; items: readonly ChatItem[]; title: string | undefined; /** How many files are in the box. */ files: number; /** Whether a message can go now. */ free: boolean; onSend: (words: string, withFiles: boolean) => void }): { submit: () => void; /** Whether it reads the commands first. */ waits: boolean; above: ReactNode } {
  const desk = useDeskOf();
  const place = chatKey(agent.id, session ?? "");
  const read = useDesk(desk, (state) => state.commands[place]) ?? null;
  const wanted = useDesk(desk, (state) => (session === null ? state.wanted[agent.id] : undefined));
  const threads = useDesk(desk, (state) => state.threads[agent.groupId ?? ""]);
  // It holds for the thread and the agent it was made for, so nothing has to be cleared when those change.
  const [said, setSaid] = useState<{ place: string; answer: Answer } | null>(null);
  const answer = said?.place === place && !(said.answer.kind === "unknown" && said.answer.text !== text.trim()) ? said.answer : null;
  const say = (...lines: string[]) => setSaid({ place, answer: { kind: "lines", lines } });

  const menuOf = (commands: PhoneMenu["read"]) => phoneMenu({ read: commands, program: agent.program, session, threads: (threads ?? []).filter((each) => each.agentId === agent.id) });
  // What was chosen for the thread that is not made yet shows as the choice of the menu.
  const menu = menuOf(read && { ...read, model: read.model && { ...read.model, value: wanted?.model ?? read.model.value }, effort: read.effort && { ...read.effort, value: wanted?.effort ?? read.effort.value } });
  const box = useRef(text);
  box.current = text;
  const [waits, setWaits] = useState(false);
  const goes = (words: string) => {
    // A file still arrives, or the connection is lost. The words stay in the box until the person can send them.
    if (!free) return onText(words);
    const withFiles = takesFiles(words, menu.commands);
    onSend(words, withFiles);
    if (files > 0 && !withFiles) say("Your files stay in the box, because this command takes none.");
  };
  const typing = /^[/$]/.test(text);
  useEffect(() => {
    if (typing) void desk.readCommands(agent.id, session);
  }, [desk, typing, agent.id, session]);

  async function run(act: Act): Promise<void> {
    if (act.do === "unknown") return setSaid({ place, answer: { kind: "unknown", name: act.name, text: act.text } });
    setSaid(null);
    if (act.do === "write") return onText(act.text);
    if (act.do === "send") return goes(act.text);
    // What the person wrote after a command that cannot run stays, so that no words are lost.
    if (act.do !== "say" || !/\s\S/.test(text.trim())) onText("");
    switch (act.do) {
      case "say":
        return say(act.text);
      case "new":
        if (agent.groupId) desk.chooseAgent(agent.groupId, agent.id);
        if (act.words !== undefined) desk.write("new", act.words);
        return open({ at: "home" });
      case "open":
        return open({ at: "thread", agent: agent.id, session: act.session });
      case "choose":
        // What went wrong is said by the page's own notice.
        if (await desk.chooseOption(agent.id, session, act.what, act.value)) say(`${act.what === "model" ? "Model" : "Effort"}: ${act.name}, ${session === null ? "for the new thread" : "in this thread"}.`);
        return;
      case "copy": {
        const reply = replyToCopy(items, act.words);
        if (reply === null) return say(act.words === "" ? "There is no reply to copy yet." : `There is no reply “${act.words}” to copy.`);
        return navigator.clipboard.writeText(reply).then(
          () => say("The reply is copied."),
          () => say("The browser did not let Catervas copy."),
        );
      }
      case "status": {
        const now = await desk.readCommands(agent.id, session);
        const nameOf = (what: "model" | "effort") => now?.[what]?.choices.find((each) => each.value === now[what]!.value)?.name;
        const lines: [string, string | undefined][] = [
          ["Agent", `${agent.name}, on ${PROGRAMS[agent.program] ?? agent.program}`],
          ["State", agentState(agent).words],
          ["Model", nameOf("model")],
          ["Effort", nameOf("effort")],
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
    waits,
    submit: () => {
      // Sent before the list came, a command would go to the model as ordinary words.
      if (typing && read === null) {
        if (waits) return;
        setWaits(true);
        // The person can go on to write meanwhile, so the words are those that stand there after it.
        return void desk.readCommands(agent.id, session).then((now) => {
          setWaits(false);
          if (box.current.trim() !== "") void run(actOf(box.current, menuOf(now)));
        });
      }
      void run(actOf(text, menu));
    },
    above: (
      <>
        {answer && rows.length === 0 && line === null && (
          <div className="d-panel d-panel-said" role="status">
            <div>
              {(answer.kind === "lines" ? answer.lines : [`There is no command ${answer.name}.`]).map((each) => (
                <p key={each}>{each}</p>
              ))}
              {answer.kind === "unknown" && (
                <Button kind="quiet" onClick={() => (setSaid(null), goes(answer.text))}>
                  Send it as a message
                </Button>
              )}
            </div>
            <IconButton icon="close" size={18} label="Close the answer" onClick={() => setSaid(null)} />
          </div>
        )}
        {(rows.length > 0 || line !== null) && (
          <div className="d-panel" role="group" aria-label="Commands">
            {line !== null && <p>{line}</p>}
            {rows.map((row) => {
              const name = row.kind === "command" ? row.command.text : row.value.name;
              const detail = row.kind === "command" ? row.command.description : row.value.description;
              const current = row.kind === "value" && row.value.current === true;
              return (
                <button key={row.kind === "command" ? name : row.value.id} type="button" {...keepsKeyboard} onClick={() => void run(actOfRow(row, menu))}>
                  <span>
                    <strong data-code={row.kind === "command" || undefined}>{name}</strong>
                    {detail && <small>{detail}</small>}
                  </span>
                  {current && <Icon name="tick" size={20} />}
                </button>
              );
            })}
          </div>
        )}
      </>
    ),
  };
}
