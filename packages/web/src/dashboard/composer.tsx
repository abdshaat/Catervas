import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { acceptedExtensions, attachmentSize } from "@catervas/core";
import type { PhoneAgent, PhoneChoice } from "@catervas/remote";
import type { ChatItem } from "../chatLogic";
import { usePastedFiles } from "../pastedFiles";
import { startMenu } from "../slashCommands";
import { useDeskOf, useShared } from "./context";
import { chatKey, useDesk, type Choice, type Desk } from "./desk";
import { useMenu } from "./menu";
import { Icon, keepsKeyboard, Spinner } from "./parts";
import { LOST, type BoxFile } from "./sending";
import { Sheet } from "./sheet";
import { useSlash } from "./slash";

/** Whether a name fits in the grey words of the message box. A longer one stands above or below the box already. */
export const fits = (name: string): boolean => name.length <= Math.min(20, Math.floor((innerWidth - 152) / 8.6) - 10);

/** Whether Enter ends the message. On a screen keyboard it makes a new line, because Send is under the thumb. */
export const hasKeyboard = () => matchMedia("(hover: hover) and (pointer: fine)").matches;

const NO_FILES: BoxFile[] = [];
const NO_ITEMS: ChatItem[] = [];

export interface BoxProps {
  /** Under which name the words and the files of this box are kept. */
  place: string;
  agent: PhoneAgent;
  /** The open thread, or null where the first message makes one. */
  session: string | null;
  label: string;
  placeholder: string;
  text: string;
  onText: (text: string) => void;
  /** Sends these words, with the files of the box or without them. */
  onSend: (words: string, withFiles: boolean) => void;
  sending: boolean;
  onStop?: (() => void) | undefined;
  /** The thread, for /copy and /status. */
  items?: readonly ChatItem[];
  title?: string | undefined;
  /** Stands above the words, such as the choice of the agent. */
  above?: ReactNode;
  /** The box asks for something, so it opens for the person to write. */
  asksFor?: boolean;
}

/**
 * Whether the box has its two rows, while the person is in it. A press on something else ends that only after the finger
 * went up. The thread moves when the box gets smaller, and the press must still meet what it was for.
 */
function useOpen(box: RefObject<HTMLTextAreaElement | null>) {
  const [open, setOpen] = useState(false);
  const pressed = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    const close = () => {
      if (!left.current || pressed.current) return;
      left.current = false;
      if (!box.current?.parentElement?.contains(document.activeElement)) setOpen(false);
    };
    const down = () => void (pressed.current = true);
    // The click comes right after the finger went up, and the field loses the focus between the two.
    const soon = () => void setTimeout(close, 60);
    const up = () => ((pressed.current = false), soon());
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    addEventListener("focusout", soon);
    return () => {
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      removeEventListener("focusout", soon);
    };
  }, [box]);
  return { open, setOpen, closes: () => void (left.current = true) };
}

/**
 * The message box. Its words have the whole width, and under them stand + for files, the model with its effort, and
 * Send. While the agent works, Stop stands beside Send, so that no press on one ever meets the other.
 */
export function MessageBox({ place, agent, session, label, placeholder, text, onText, onSend, sending, onStop, items = NO_ITEMS, title, above, asksFor }: BoxProps) {
  const desk = useDeskOf();
  const box = useRef<HTMLTextAreaElement>(null);
  const { open, setOpen, closes } = useOpen(box);
  const online = useDesk(desk, (state) => state.link === "online");
  const files = useDesk(desk, (state) => state.files[place]) ?? NO_FILES;
  const takesFiles = useDesk(desk, (state) => state.can.includes("files"));
  const chooses = useDesk(desk, (state) => state.can.includes("choices"));
  const arrives = files.some((each) => each.state !== "ready");
  const slash = useSlash({ agent, session, text, onText, items, title, files: files.length, free: online && !sending && !arrives, onSend });
  const busy = sending || slash.waits;
  const off = !online || busy || arrives || (text.trim() === "" && files.length === 0);

  useLayoutEffect(() => {
    const field = box.current!;
    const around = field.parentElement!;
    // The box keeps its height while its words are measured. A lower box moves the thread behind it.
    around.style.minHeight = `${around.offsetHeight}px`;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 200)}px`;
    around.style.minHeight = "";
  }, [text]);
  useLayoutEffect(() => {
    if (asksFor) box.current?.focus();
  }, [asksFor]);
  useEffect(() => {
    if (online && chooses) void desk.readCommands(agent.id, session);
  }, [desk, online, chooses, agent.id, session]);
  // The computer keeps a file for the agent that it came for. Files of a refused message can come back for another one.
  useEffect(() => desk.files.give(place, agent.id), [desk, place, agent.id, files]);
  const attach = (chosen: File[]) => {
    if (chosen.length > 0) desk.files.add(place, agent.id, chosen);
  };
  usePastedFiles(box, takesFiles && online, files as never, attach);

  return (
    <div className="d-box">
      {slash.above}
      <div
        className="d-box-field"
        data-open={open || undefined}
        onFocus={() => setOpen(true)}
        onBlur={closes}
        data-full={text !== "" || files.length > 0 || undefined}
        onClick={(event) => event.target === event.currentTarget && box.current?.focus()}
        onDragOver={(event) => takesFiles && event.preventDefault()}
        onDrop={(event) => {
          if (!takesFiles || event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          attach([...event.dataTransfer.files]);
        }}
      >
        {above}
        {files.length > 0 && <Files place={place} files={files} />}
        <textarea
          ref={box}
          aria-label={label}
          placeholder={placeholder}
          rows={1}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !(hasKeyboard() || event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            if (!off) slash.submit();
          }}
        />
        <AddButton
          onFiles={attach}
          takesFiles={takesFiles}
          onCommands={
            chooses
              ? () => {
                  onText(startMenu(text));
                  box.current?.focus();
                }
              : null
          }
        />
        <ModelButton agent={agent} session={session} />
        <div className="d-box-ends">
          {onStop && (
            <button type="button" className="d-stop-button" aria-label="Stop the reply" disabled={!online} {...keepsKeyboard} onClick={onStop}>
              <span className="d-stop" />
            </button>
          )}
          <button type="button" className="d-send" aria-label={arrives ? "Send. The files are still on their way" : "Send"} aria-busy={busy || undefined} disabled={off} {...keepsKeyboard} onClick={() => slash.submit()}>
            <Icon name="up" size={20} heavy />
          </button>
        </div>
      </div>
    </div>
  );
}

/** What goes with the message, in one row that moves sideways. */
function Files({ place, files }: { place: string; files: BoxFile[] }) {
  const desk = useDeskOf();
  const row = useRef<HTMLUListElement>(null);
  // The newest is in sight.
  useEffect(() => void row.current?.scrollTo({ left: row.current.scrollWidth }), [files.length]);
  return (
    <ul ref={row} className="d-files" data-sideways aria-label="Attached files">
      {files.map((file) => {
        const failed = file.state === "failed";
        const lost = failed && file.problem === LOST;
        const words = failed ? (file.problem ?? "") : file.state === "ready" ? attachmentSize(file.bytes) : file.state === "reading" ? "Gets ready" : `${Math.round(file.done * 100)}%`;
        return (
          <li key={file.key} data-picture={(file.small !== null && !failed) || undefined} data-bad={failed || undefined}>
            <button type="button" className="d-file" disabled={!lost} aria-label={`${file.name}, ${words}`} {...keepsKeyboard} onClick={() => desk.files.again(place, file.key)}>
              {file.small !== null ? <img src={file.small} alt="" /> : <Icon name={lost ? "again" : "file"} />}
              {(file.small === null || failed) && (
                <span>
                  <strong>{file.name}</strong>
                  <small>{words}</small>
                </span>
              )}
              {file.small !== null && file.state !== "ready" && !failed && (
                <span className="d-file-veil">
                  <Spinner small />
                </span>
              )}
              {file.state === "sending" && <span className="d-file-line" style={{ transform: `scaleX(${file.done})` }} />}
            </button>
            <button type="button" className="d-file-out" aria-label={`Remove ${file.name}`} {...keepsKeyboard} onClick={() => desk.files.remove(place, file.key)}>
              <Icon name="close" size={13} heavy />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The + of the box: the camera, pictures, files and the commands. */
function AddButton({ onFiles, takesFiles, onCommands }: { onFiles: (files: File[]) => void; takesFiles: boolean; onCommands: (() => void) | null }) {
  const { desk, computer } = useShared();
  const { menu, opened, openMenu } = useMenu();
  const camera = useRef<HTMLInputElement>(null);
  const pictures = useRef<HTMLInputElement>(null);
  const others = useRef<HTMLInputElement>(null);
  const input = (ref: typeof camera, accept: string, takes: { capture?: "environment"; multiple?: boolean }) => (
    <input
      ref={ref}
      type="file"
      hidden
      accept={accept}
      {...takes}
      onChange={(event) => {
        const chosen = [...(event.target.files ?? [])];
        // The same file can be chosen again after it was removed.
        event.target.value = "";
        onFiles(chosen);
      }}
    />
  );
  const items = [
    ...(takesFiles
      ? [
          ...(hasKeyboard() ? [] : [{ key: "camera", title: "Take a photo", mark: <Icon name="camera" />, onPress: () => camera.current?.click() }]),
          { key: "pictures", title: "Photos", mark: <Icon name="picture" />, onPress: () => pictures.current?.click() },
          { key: "files", title: "Files", mark: <Icon name="file" />, onPress: () => others.current?.click() },
        ]
      : [{ key: "older", title: "Photos and files", detail: `Update Catervas on ${computer} first`, mark: <Icon name="picture" />, onPress: () => desk.tell(`Photos and files need a newer Catervas on ${computer}. Update it there, then come back.`) }]),
    ...(onCommands ? [{ key: "commands", title: "Commands", mark: <Icon name="slash" />, onPress: onCommands }] : []),
  ];
  return (
    <>
      <button type="button" className="d-box-button" aria-label="Add a photo, a file or a command" aria-haspopup="menu" aria-expanded={opened} {...keepsKeyboard} onClick={(event) => openMenu(event.currentTarget, "Add to the message", items, { width: 244 })}>
        <Icon name="plus" size={23} />
      </button>
      {menu}
      {input(camera, "image/*", { capture: "environment" })}
      {input(pictures, "image/*", { multiple: true })}
      {input(others, acceptedExtensions(), { multiple: true })}
    </>
  );
}

const nameIn = (choice: PhoneChoice | null | undefined, value: string | undefined) => choice?.choices.find((each) => each.value === value)?.name;

/** The model and the effort of the thread as they are, or as they are chosen for the next one. */
export function useChoices(agent: PhoneAgent, session: string | null) {
  const desk = useDeskOf();
  const read = useDesk(desk, (state) => state.commands[chatKey(agent.id, session ?? "")]);
  const wanted = useDesk(desk, (state) => (session === null ? state.wanted[agent.id] : undefined));
  const of = (what: Choice) => {
    const choice = read?.[what];
    return choice ? { ...choice, value: wanted?.[what] ?? choice.value } : null;
  };
  return { model: of("model"), effort: of("effort") };
}

function ModelButton({ agent, session }: { agent: PhoneAgent; session: string | null }) {
  const { model, effort } = useChoices(agent, session);
  const [opened, setOpened] = useState(false);
  if (!model && !effort) return null;
  const [name, level] = [nameIn(model, model?.value), nameIn(effort, effort?.value)];
  return (
    <>
      <button type="button" className="d-model" aria-label={`Model: ${name ?? "not known"}${level ? `. Effort: ${level}` : ""}. Change it`} aria-haspopup="dialog" {...keepsKeyboard} onClick={() => setOpened(true)}>
        {/* Without what the program adds, such as "(recommended)". The sheet shows the whole name. */}
        {name && <span>{name.replace(/ \([^()]*\)$/, "")}</span>}
        {level && <small>{level}</small>}
        <Icon name="down" size={15} />
      </button>
      {opened && <ModelSheet agent={agent} session={session} onGone={() => setOpened(false)} />}
    </>
  );
}

function ModelSheet({ agent, session, onGone }: { agent: PhoneAgent; session: string | null; onGone: () => void }) {
  const desk = useDeskOf();
  const { model, effort } = useChoices(agent, session);
  const online = useDesk(desk, (state) => state.link === "online");
  const problem = useDesk(desk, (state) => state.problem);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => void desk.readCommands(agent.id, session), [desk, agent.id, session]);
  const choose = async (what: Choice, value: string) => {
    setBusy(`${what} ${value}`);
    await desk.chooseOption(agent.id, session, what, value);
    setBusy(null);
  };
  const off = !online || busy !== null;
  return (
    <Sheet title="Model and effort" below={session === null ? "For the new thread" : "For this thread, from the next message on"} onGone={onGone}>
      {problem && (
        <p role="alert" className="d-sheet-problem">
          {problem}
        </p>
      )}
      {model && (
        <fieldset className="d-options" disabled={off}>
          <legend>Model</legend>
          {model.choices.map((each) => (
            <button key={each.value} type="button" role="radio" aria-checked={each.value === model.value} className="d-option" onClick={() => void choose("model", each.value)}>
              <span>
                <strong>{each.name}</strong>
                {each.description && <small>{each.description}</small>}
              </span>
              {busy === `model ${each.value}` ? <Spinner small /> : each.value === model.value && <Icon name="tick" size={21} />}
            </button>
          ))}
        </fieldset>
      )}
      {effort && (
        <fieldset className="d-options" disabled={off}>
          <legend>Effort</legend>
          <div className="d-levels">
            {effort.choices.map((each) => (
              <button key={each.value} type="button" role="radio" aria-checked={each.value === effort.value} onClick={() => void choose("effort", each.value)}>
                {busy === `effort ${each.value}` ? <Spinner small /> : each.name}
              </button>
            ))}
          </div>
          <p>{effort.choices.find((each) => each.value === effort.value)?.description || "More effort gives the agent more time to think. It also uses more of your plan."}</p>
        </fieldset>
      )}
    </Sheet>
  );
}

/** Words that were not sent go back to their box, before those that the person began to write meanwhile. */
export function giveBack(desk: Desk, key: string, words: string): void {
  const newer = desk.get().drafts[key];
  const text = newer && words ? `${words}\n\n${newer}` : words || newer || "";
  desk.write(key, text);
}

/** What the person writes in one box. It stays while they look at another place, and never leaves this page's memory. */
export function useDraft(key: string): [string, (text: string) => void] {
  const desk = useDeskOf();
  const text = useDesk(desk, (state) => state.drafts[key]) ?? "";
  return [text, (next) => desk.write(key, next)];
}
