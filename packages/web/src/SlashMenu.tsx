import { Check, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { AgentView, SessionView } from "@catervas/daemon";
import { buildTranscript, type ChatItem } from "./chatLogic";
import {
  choiceFor,
  commandQuery,
  commandUses,
  countUse,
  matchChoices,
  matchCommands,
  menuCommands,
  needsWords,
  OWNERS_COMMANDS,
  readCommand,
  startMenu,
  takesFiles,
  unknownCommand,
  type CommandChoice,
  type MenuCommand,
  type OwnCommand,
} from "./slashCommands";
import { ago } from "./overview";
import { store, useCatervas } from "./store";
import { sameSource, threadChoices, type ThreadChoice } from "./threadChoices";
import { exportName, replyToCopy, threadMarkdown } from "./threadExport";
import { Button } from "./ui";

/** What a command of Catervas answered. It stands above the message box, in the page's own flow. */
type Answer =
  | { kind: "words"; text: string; warning?: string }
  | { kind: "status"; rows: [string, string][] }
  | { kind: "help"; commands: MenuCommand[] }
  /** The message starts with a name that is no command. It holds while the box still has that message. */
  | { kind: "unknown"; name: string; message: string };

interface Value extends CommandChoice {
  /** What is given back: the value itself, or the thread's id for /resume. */
  id: string;
  current?: boolean;
  warning?: string;
}

type Row =
  | { kind: "command"; command: MenuCommand }
  | { kind: "value"; command: MenuCommand; value: Value }
  | { kind: "confirm"; yes: boolean; words: string };

const NEVER_ASKS = "In this mode the agent acts without asking you first.";

export interface SlashBox {
  agent: AgentView;
  session: SessionView | null;
  sessionId: string | null;
  items: ChatItem[];
  /** The chat's own box, the chat inside another page, or the box on Home. */
  place: "chat" | "embedded" | "home";
  /** False while the box cannot be written in, or on Home while the words go into another request. */
  on: boolean;
  text: string;
  setText: (next: string) => void;
  box: RefObject<HTMLTextAreaElement | null>;
  /** Send a message to the agent as it is. */
  send: (message: string) => void;
}

export interface SlashMenu {
  /** Handles the keys of the list. True when the key was the list's, so that the box does nothing with it. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Send what is in the box: Catervas runs its own command, and the rest goes to the agent. */
  submit: () => void;
  /** Whether the files in the box go with a message. */
  takesFiles: (message: string) => boolean;
  say: (text: string) => void;
  /** The list, for a parent with a position of its own. */
  list: ReactNode;
  /** The answer of a command of Catervas, above the box. */
  answer: ReactNode;
  /** What the message box needs so that a screen reader follows the list. */
  aria: Record<string, string | boolean | undefined>;
  button: { pressed: boolean; disabled: boolean; press: () => void };
}

/** The "/" menu of a message box, with the commands that Catervas runs itself. The rules are in slashCommands.ts. */
export function useSlashMenu({ agent, session, sessionId, items, place, on, text, setText, box, send }: SlashBox): SlashMenu {
  const { sessions, people, me, harnesses } = useCatervas();
  const id = useId();
  const key = `${agent.id} ${sessionId ?? ""} ${place}`;
  // Each holds for the words or the thread it was made for, so nothing has to be cleared when those change.
  const [picked, setPicked] = useState<{ text: string; index: number } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [said, setSaid] = useState<{ key: string; answer: Answer } | null>(null);
  const answer = said?.key === key && !(said.answer.kind === "unknown" && said.answer.message !== text.trim()) ? said.answer : null;
  const say = (next: Answer | null) => setSaid(next && { key, answer: next });

  const program = harnesses.find((each) => each.id === agent.harness.id)?.name ?? "the agent's program";
  const listed = agent.commands ?? [];
  // A thread that still opens has no id at the service yet, so nothing can be changed in it.
  const opening = store.isLocal(sessionId);
  const choices = useMemo(() => threadChoices(agent, opening ? null : session), [agent, session, opening]);
  // Only an Owner can change the agent, as the service says too.
  const groupId = agent.group?.id;
  const may = groupId === undefined || (me?.workspaces.find((each) => each.groupId === groupId)?.role ?? people[groupId]?.you.role) !== "member";
  const commands = useMemo(
    () =>
      menuCommands(listed, {
        may,
        model: (choices.model?.choices.length ?? 0) > 0,
        effort: (choices.effort?.choices.length ?? 0) > 0,
        mode: place !== "embedded" && (choices.mode?.choices.length ?? 0) > 0,
        plan: place !== "embedded" && (choices.mode?.choices.some((choice) => choice.value === "plan") ?? false),
        thread: place === "chat",
      }).filter((command) => !(place === "embedded" && command.own === "resume")),
    [listed, may, choices, place],
  );

  const threads = sessions[agent.id];
  function valuesOf(own: OwnCommand | null): Value[] | null {
    const from = (choice: ThreadChoice | null): Value[] =>
      (choice?.choices ?? []).map((each) => ({ ...each, id: each.value, current: each.value === choice!.value, ...(each.neverAsks && { warning: NEVER_ASKS }) }));
    if (own === "model") {
      // Several keys can offer the same model. The one of the key in use comes first, so that Enter keeps the key.
      const here = (each: Value) => (choices.model?.route.kind === "pick" && !sameSource(each.id, choices.model.value) ? 1 : 0);
      return from(choices.model).sort((a, b) => here(a) - here(b));
    }
    if (own === "effort") return from(choices.effort);
    if (own === "permissions") return from(choices.mode);
    if (own === "resume") {
      return [...(threads ?? [])]
        .filter((each) => each.id !== sessionId && !store.isLocal(each.id))
        .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
        .map((each) => {
          const name = each.title?.trim() || "Untitled thread";
          return { id: each.id, value: name, name, description: ago(each.lastActiveAt) };
        });
    }
    return null;
  }

  // ---- the list ------------------------------------------------------------
  const open = on && dismissed !== text;
  const query = open ? commandQuery(text) : null;
  const typed = open && query === null ? readCommand(text, commands) : null;
  const values = typed ? valuesOf(typed.command.own) : null;
  const uses = useMemo(commandUses, [query === null]);
  let rows: Row[] = [];
  if (open && asked !== null && asked === text) {
    // Staying is first, so that pressing Enter two times signs nobody out.
    rows = [
      { kind: "confirm", yes: false, words: "Stay signed in" },
      { kind: "confirm", yes: true, words: `Sign out. ${agent.name} cannot answer until you sign in again` },
    ];
  } else if (query !== null) rows = matchCommands(commands, query, uses).map((command) => ({ kind: "command", command }));
  else if (typed && values) rows = matchChoices(values, typed.words).map((value) => ({ kind: "value", command: typed.command, value }));
  const start = typed && values && typed.words === "" ? Math.max(0, rows.findIndex((row) => row.kind === "value" && row.value.current)) : 0;
  const pick = Math.min(picked?.text === text ? picked.index : start, Math.max(0, rows.length - 1));
  // With no row to pick, the list says what may be typed, or that nothing fits.
  const line =
    rows.length > 0
      ? null
      : query !== null && text !== "/" && text.startsWith("/") && commands.length > 0
        ? `No command starts with ${text}`
        : typed && values && typed.words === "" && (typed.command.own !== "resume" || threads !== undefined)
          ? typed.command.own === "resume" ? "There is no other thread to go back to" : "There is nothing to choose"
          : typed && !values && typed.words === "" && typed.command.hint !== null
            ? typed.command.hint
            : null;

  // Home shows the threads of an agent whose list was not read yet.
  const wantsThreads = typed?.command.own === "resume" && threads === undefined;
  useEffect(() => {
    if (wantsThreads) void store.loadSessions(agent.id);
  }, [wantsThreads, agent.id]);

  // ---- what a command does ---------------------------------------------------
  function write(next: string) {
    setDismissed(null);
    setText(next);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next.length, next.length);
    });
  }

  async function change(what: "Model" | "Effort" | "Mode", choice: ThreadChoice, value: { value: string; name: string; warning?: string }): Promise<boolean> {
    const result = await store.makeChoice(agent.id, opening ? null : sessionId, choice.route, value.value);
    // A change that was refused is said by the page's own notice of a problem.
    if (result === "failed") return false;
    const where = choice.route.kind === "agent" && what === "Mode" ? `in all threads of ${agent.name}` : sessionId === null ? `for new threads of ${agent.name}` : "in this thread";
    say({
      kind: "words",
      text: result === "held" ? `${what}: ${value.name}. It changes when this reply has ended.` : `${what}: ${value.name}, ${where}.`,
      ...(value.warning && { warning: value.warning }),
    });
    return true;
  }

  /** Run a command of Catervas. */
  function runOwn(command: MenuCommand, words: string, value?: Value) {
    const own = command.own!;
    say(null);
    countUse(command.name);
    const chosen = value ?? (words === "" ? null : choiceFor(valuesOf(own) ?? [], words));
    const needsThread = own === "model" || own === "effort" || own === "export";
    if (needsThread && opening) {
      say({ kind: "words", text: "This thread still opens. Try again in a moment." });
      return;
    }
    if (own === "model" || own === "effort" || own === "permissions" || own === "resume") {
      if (words === "" && !chosen) return write(`${command.text} `);
      if (!chosen) {
        // The program can know a value that Catervas does not offer, such as the full name of a model.
        if (command.listed) return send(`${command.text} ${words}`);
        const many = matchChoices(valuesOf(own) ?? [], words).length > 1;
        say({ kind: "words", text: many ? `More than one choice fits “${words}”. Pick one from the list.` : `No choice fits “${words}”.` });
        return write(`${command.text} `);
      }
    }
    setText("");
    switch (own) {
      case "new":
      case "clear":
        if (opening || session?.status === null) return say({ kind: "words", text: "This thread is new and empty already." });
        // After the box has kept its empty draft, so that a second /new in an empty thread opens no other one.
        setTimeout(() => void store.newChat(agent.id), 0);
        return;
      case "resume":
        if (place === "home") void store.selectAgent(agent.id, "chat");
        store.selectSession(agent.id, chosen!.id);
        return;
      case "model":
        return void change("Model", choices.model!, { ...chosen!, value: chosen!.id });
      case "effort":
        return void change("Effort", choices.effort!, { ...chosen!, value: chosen!.id });
      case "permissions":
        return void change("Mode", choices.mode!, { ...chosen!, value: chosen!.id });
      case "plan": {
        const plan = choices.mode!.choices.find((choice) => choice.value === "plan")!;
        void change("Mode", choices.mode!, plan).then((planning) => {
          if (words === "") return;
          // In another mode the agent possibly acts at once, so the words go back in the box when the change failed.
          if (planning) send(words);
          else write(`${command.text} ${words}`);
        });
        return;
      }
      case "status": {
        const nameIn = (choice: ThreadChoice | null) => choice?.choices.find((each) => each.value === choice.value)?.name;
        const rows: [string, string | undefined | null][] = [
          ["Agent", `${agent.name}, on ${program}`],
          ["State", agent.state === "running" ? "Runs" : "Stopped. A message wakes it"],
          ["Model", nameIn(choices.model)],
          ["Effort", nameIn(choices.effort)],
          ["Mode", nameIn(choices.mode)],
          ["GitHub", agent.github?.login],
          ["Folder", agent.workspacePath],
          ["Thread", session?.title?.trim() || "New thread"],
        ];
        return say({ kind: "status", rows: rows.filter((row): row is [string, string] => Boolean(row[1])) });
      }
      case "help":
        return say({ kind: "help", commands: commands.filter((each) => each.own !== null) });
      case "copy": {
        const reply = replyToCopy(items, words);
        if (reply === null) return say({ kind: "words", text: words === "" ? "There is no reply to copy yet." : `There is no reply “${words}” to copy.` });
        const copied = () => say({ kind: "words", text: "The reply is copied." });
        const refused = () => say({ kind: "words", text: "The browser did not let Catervas copy. Select the reply and copy it yourself." });
        if (!navigator.clipboard) return refused();
        void navigator.clipboard.writeText(reply).then(copied, refused);
        return;
      }
      case "export": {
        if (sessionId === null) return say({ kind: "words", text: "There is no thread to save yet." });
        void store.wholeThread(agent.id, sessionId).then((events) => {
          if (events === null) return;
          const title = session?.title?.trim() || "Thread";
          const name = exportName(title);
          store.saveText(name, threadMarkdown(title, agent.name, buildTranscript(events, sessionId).items));
          say({ kind: "words", text: `The thread is saved as ${name} in your downloads.` });
        });
      }
    }
  }

  /** Run a command with the words after it. */
  function run(command: MenuCommand, words: string) {
    if (command.own !== null) return runOwn(command, words);
    if (command.name === "logout") {
      setPicked(null);
      setAsked(command.text);
      return write(command.text);
    }
    say(null);
    countUse(command.name);
    send(words === "" ? command.text : `${command.text} ${words}`);
  }

  function choose(row: Row, complete: boolean) {
    if (row.kind === "confirm") {
      setAsked(null);
      if (!row.yes) return write("");
      const read = readCommand(text, commands);
      if (read) {
        countUse(read.command.name);
        send(read.command.text);
      }
      return;
    }
    if (row.kind === "value") return complete ? write(`${row.command.text} ${row.value.name}`) : runOwn(row.command, "", row.value);
    if (complete || needsWords(row.command)) return write(`${row.command.text} `);
    run(row.command, "");
  }

  function submit() {
    const message = text.trim();
    const read = on ? readCommand(message, commands) : null;
    // Codex reads "$name" anywhere in a message, so such a message goes as it was typed.
    if (read && !message.startsWith("$")) return run(read.command, read.words);
    const name = on && !may && message.startsWith("/") ? message.slice(1).split(/\s/)[0]!.toLowerCase() : "";
    if (OWNERS_COMMANDS.has(name)) return say({ kind: "words", text: `Only an Owner of this workspace can use /${name}.` });
    const unknown = on ? unknownCommand(message, commands, listed, agent.harness.id) : null;
    if (unknown !== null) return say({ kind: "unknown", name: unknown, message });
    say(null);
    send(message);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (event.nativeEvent.isComposing) return false;
    if (event.key === "Escape" && (rows.length > 0 || line !== null || answer !== null)) {
      event.preventDefault();
      if (rows.length > 0 || line !== null) {
        setAsked(null);
        setDismissed(text);
      } else say(null);
      return true;
    }
    if (rows.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPicked({ text, index: (pick + step + rows.length) % rows.length });
      return true;
    }
    if ((event.key === "Tab" && !event.shiftKey) || (event.key === "Enter" && !event.shiftKey)) {
      event.preventDefault();
      choose(rows[pick]!, event.key === "Tab" && rows[pick]!.kind !== "confirm");
      return true;
    }
    return false;
  }

  const shown = rows.length > 0;
  return {
    onKeyDown,
    submit,
    takesFiles: (message) => takesFiles(message, commands),
    say: (words) => say({ kind: "words", text: words }),
    list:
      shown || line !== null ? (
        <CommandList
          id={id}
          rows={rows}
          pick={pick}
          grouped={query === ""}
          line={line}
          below={place === "home"}
          onHover={(index) => setPicked({ text, index })}
          onChoose={(row) => choose(row, false)}
        />
      ) : null,
    answer: answer && (
      <CommandAnswer
        answer={answer}
        program={program}
        onClose={() => say(null)}
        onSend={(message) => {
          say(null);
          send(message);
        }}
      />
    ),
    aria: shown
      ? { role: "combobox", "aria-expanded": true, "aria-controls": id, "aria-activedescendant": `${id}-${pick}`, "aria-autocomplete": "list" }
      : {},
    button: {
      pressed: text === "/" && open,
      disabled: !on || (text.trim() !== "" && text !== "/"),
      press: () => {
        write(text === "/" && open ? "" : startMenu(text));
      },
    },
  };
}

/** The rows of the list, above the message box, or under it on Home, where the box is at the top of the page. */
function CommandList({
  id,
  rows,
  pick,
  grouped,
  line,
  below,
  onHover,
  onChoose,
}: {
  id: string;
  rows: Row[];
  pick: number;
  /** Whether each group has a heading, as for a "/" alone. */
  grouped: boolean;
  line: string | null;
  below: boolean;
  onHover: (index: number) => void;
  onChoose: (row: Row) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector(`#${CSS.escape(`${id}-${pick}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [id, pick, rows.length]);
  const box = `pop absolute right-0 left-0 z-20 ${below ? "top-full mt-1.5" : "bottom-full mb-1.5"}`;
  if (rows.length === 0) {
    return (
      <p role="status" className={`${box} px-3.5 py-2.5 text-[12.5px] text-ink-3`}>
        {line}
      </p>
    );
  }
  return (
    <ul ref={list} id={id} role="listbox" aria-label="Commands" className={`${box} max-h-[min(320px,45vh)] overflow-x-hidden overflow-y-auto p-1.5`}>
      {rows.map((row, index) => {
        const before = rows[index - 1];
        const heading = grouped && row.kind === "command" && !(before?.kind === "command" && before.command.group === row.command.group) ? row.command.group : null;
        return [
          heading && (
            <li key={`group-${heading}`} role="presentation" className="px-2.5 pt-2 pb-1 text-[11.5px] font-medium text-ink-3 first:pt-1">
              {heading}
            </li>
          ),
          <li
            key={index}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === pick}
            className={`flex cursor-pointer items-baseline gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] pointer-coarse:py-2.5 ${index === pick ? "bg-active text-ink" : "text-ink-2"}`}
            // Keeps the cursor in the message box.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => index !== pick && onHover(index)}
            onClick={() => onChoose(row)}
          >
            <RowWords row={row} labelled={!grouped} />
          </li>,
        ];
      })}
    </ul>
  );
}

function RowWords({ row, labelled }: { row: Row; labelled: boolean }) {
  if (row.kind === "confirm") return <span>{row.words}</span>;
  if (row.kind === "value") {
    return (
      <>
        <span className="min-w-0 truncate font-medium text-ink">{row.value.name}</span>
        <span className={`min-w-0 flex-1 truncate text-[12px] ${row.value.warning ? "text-wait-ink" : "text-ink-3"}`}>{row.value.warning ?? row.value.description}</span>
        {row.value.current && <Check size={14} className="shrink-0 self-center text-ink-2" aria-label="In use" />}
      </>
    );
  }
  const { command } = row;
  return (
    <>
      <span className="max-w-[60%] shrink-0 truncate font-mono text-[12.5px] font-medium text-ink">{command.text}</span>
      {command.hint && (
        <span title={command.hint} className="max-w-[30%] shrink-0 truncate font-mono text-[12px] text-ink-3 max-sm:hidden">
          {command.hint}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-[12px] text-ink-3">{command.description}</span>
      {labelled && command.group !== "Commands" && <span className="shrink-0 text-[11.5px] text-ink-3">{command.group === "Skills" ? "Skill" : "Connector"}</span>}
    </>
  );
}

const KEYS: [string, string][] = [
  ["/", "Show the commands"],
  ["Enter", "Run the command, or send the message"],
  ["Tab", "Put the command in the box, to write words after it"],
  ["Shift+Enter", "Start a new line"],
  ["Escape", "Close the list"],
];

function CommandAnswer({ answer, program, onClose, onSend }: { answer: Answer; program: string; onClose: () => void; onSend: (message: string) => void }) {
  return (
    <div role="status" className="panel mb-2 flex items-start gap-2 px-3 py-2 text-[13px] text-ink-2">
      <div className="max-h-[min(320px,45vh)] min-w-0 flex-1 overflow-y-auto [overflow-wrap:anywhere]">
        {answer.kind === "words" && (
          <p>
            {answer.text}
            {answer.warning && <span className="text-wait-ink"> {answer.warning}</span>}
          </p>
        )}
        {answer.kind === "unknown" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p>
              {program} has no command <code className="font-mono text-[12.5px] text-ink">{answer.name}</code>, so nothing was sent.
            </p>
            <Button dense onClick={() => onSend(answer.message)}>
              Send as a message
            </Button>
          </div>
        )}
        {answer.kind === "status" && <Pairs rows={answer.rows} />}
        {answer.kind === "help" && (
          <>
            <Pairs mono rows={KEYS} />
            <p className="mt-2.5 mb-1 font-medium text-ink">Commands of Catervas</p>
            <Pairs mono rows={answer.commands.map((command) => [command.text, command.description])} />
            <p className="mt-2.5">Type / to see these and every command and skill of {program}.</p>
          </>
        )}
      </div>
      <button type="button" className="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink" aria-label="Close" title="Close" onClick={onClose}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

function Pairs({ rows, mono = false }: { rows: [string, string][]; mono?: boolean }) {
  return (
    <dl className="grid grid-cols-[minmax(6.5rem,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1">
      {rows.map(([name, words]) => (
        <div key={name} className="contents">
          <dt className={mono ? "font-mono text-[12.5px] text-ink" : "text-ink-3"}>{name}</dt>
          <dd className={mono ? "" : "text-ink"}>{words}</dd>
        </div>
      ))}
    </dl>
  );
}
