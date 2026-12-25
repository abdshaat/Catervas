import { Chooser } from "./Chooser";
import { ArrowUp, FileText, MessageSquare, Plus, SquareSlash, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { acceptedExtensions, acceptedKinds, attachmentSize } from "@catervas/core";
import { allUploaded, chooseFiles, dragHoldsFiles, droppedFiles, forAnotherAgent, uploadChosen, type Attached } from "./attach";
import { FileChip } from "./FileChip";
import {
  greetingFor,
  HOME_MODES,
  type HomeMode,
  messageFor,
  offeredAgent,
  placeholderFor,
  promptableAgents,
  rememberAgent,
  rememberedAgent,
} from "./homePromptLogic";
import type { ChatItem } from "./chatLogic";
import { useNeedsModel } from "./ConnectModel";
import { CONNECT_WORDS } from "./connectModelLogic";
import { useSlashMenu } from "./SlashMenu";
import { store, useCatervas } from "./store";
import { Button, LogoMark } from "./ui";
import { ScheduleSymbol } from "./placeSymbols";

/** The symbol of what each way to start makes: a page in its blue, and a job as on the rail. */
const MODE_ICON: Record<HomeMode, ReactNode> = {
  ask: <MessageSquare size={15} aria-hidden />,
  page: <FileText size={15} aria-hidden />,
  job: <ScheduleSymbol size={15} />,
};

/**
 * The top of a workspace's Home, as in the owner's design of 25 November 2026 ("Catervas Home redesign: message box
 * first"): the mark, a greeting, four choices of what to do, and the message box, in the middle of the page. Where
 * there is no agent to write to, only the greeting shows, and a New agent button (`newAgent`) when the agents of the
 * workspace all run on a program that left Catervas.
 */
export function HomeHero({ agents, workspaceName, newAgent }: { agents: AgentView[]; workspaceName: string; newAgent?: ReactNode }) {
  // A workspace whose every agent runs on a program that left Catervas has nobody to write to, so it offers a new one.
  const retired = promptableAgents(agents).length === 0 ? agents.find((agent) => agent.retired !== undefined)?.retired : undefined;
  return (
    <section aria-label="Start something" className="mx-auto flex w-full max-w-[720px] flex-col items-center pt-4 pb-2 md:pt-[9vh]">
      <LogoMark size={30} className="text-ink" />
      <h2 className="mt-4 text-center text-[24px] leading-tight font-semibold tracking-tight text-balance md:text-[28px]">
        {greetingFor(new Date().getHours())}. What should happen in {workspaceName}?
      </h2>
      {retired && (
        <div role="status" className="panel mt-6 flex w-full flex-wrap items-center gap-3 !overflow-visible px-4 py-3 text-[13px] text-ink-2">
          <p className="min-w-0 flex-1 basis-72 text-pretty">{retired.why}</p>
          {newAgent}
        </div>
      )}
      <div className="mt-6 w-full empty:hidden">
        <HomePrompt agents={agents} />
      </div>
    </section>
  );
}

/** Home has no thread, so nothing was said yet. */
const NOTHING_SAID: ChatItem[] = [];

/**
 * A message box at the top of Home, so that the person can write to an agent without opening it first (idea 13 on
 * the page "Product Ideas", 25 November 2026). The person picks the agent beside the Send button; a stopped agent
 * is started first. The message opens a new conversation with that agent, and Catervas then shows it.
 *
 * Files go with the message as they do in a chat (owner, 26 November 2026): press + to choose them, or drag them
 * from the computer anywhere onto the page while Home shows. Each is uploaded for the chosen agent as soon as it
 * is attached, and uploaded again when another agent is picked, because Catervas keeps an upload for one agent.
 */
export function HomePrompt({ agents }: { agents: AgentView[] }) {
  const { offers } = useCatervas();
  const candidates = promptableAgents(agents);
  const [chosen, setChosen] = useState<string | null>(rememberedAgent);
  const agent = offeredAgent(candidates, chosen);
  if (!offers.agents || agent === null) return null;
  return <HomeBox agent={agent} candidates={candidates} onChosen={setChosen} />;
}

function HomeBox({ agent, candidates, onChosen }: { agent: AgentView; candidates: AgentView[]; onChosen: (id: string) => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState<null | "starting" | "sending">(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mode, setMode] = useState<HomeMode>("ask");
  const [attached, setAttached] = useState<Attached[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  // How many dragged things are over the page: leaving a child element counts as leaving once more.
  const [over, setOver] = useState(0);
  const boxId = useId();
  const chooser = useRef<HTMLInputElement>(null);
  // The files themselves stay in the browser while the page is open, so that they can be uploaded again when
  // the person picks another agent.
  const fileOf = useRef(new Map<string, File>());
  const agentId = agent.id;
  const box = useRef<HTMLTextAreaElement>(null);
  // An agent with no model cannot answer, so the box points to the panel in its chat instead.
  const needsModel = useNeedsModel(agent);
  // Only words for the agent itself can be a command. A page and a job have a line of Catervas's before them.
  const slash = useSlashMenu({
    agent,
    session: null,
    sessionId: null,
    items: NOTHING_SAID,
    place: "home",
    on: mode === "ask" && sending === null,
    text,
    setText,
    box,
    send: (message) => void send(message),
  });

  const upload = (chosen: { attached: Attached; file: File }[], forAgent: string) =>
    uploadChosen(chosen, (file) => store.uploadAttachment(forAgent, file), {
      done: (key, id) => setAttached((current) => current.map((each) => (each.key === key ? { ...each, id } : each))),
      failed: (key, sentence) => {
        setAttached((current) => current.filter((each) => each.key !== key));
        setRefusal((current) => (current ? `${current} ${sentence}` : sentence));
      },
    });
  const takeChosen = (files: File[]) => {
    const { chosen, refused } = chooseFiles(files, attached);
    for (const each of chosen) fileOf.current.set(each.attached.key, each.file);
    setAttached((current) => [...current, ...chosen.map((each) => each.attached)]);
    setRefusal(refused.length > 0 ? refused.join(" ") : null);
    void upload(chosen, agentId);
  };
  // Hold the newest version for the listeners on the window, which are set up once.
  const takeLatest = useRef(takeChosen);
  takeLatest.current = takeChosen;
  const busy = useRef(false);
  busy.current = sending !== null;

  // Picking another agent uploads the files in the box again, for that agent.
  const uploadedFor = useRef(agentId);
  useEffect(() => {
    if (uploadedFor.current === agentId) return;
    uploadedFor.current = agentId;
    if (attached.length === 0) return;
    const { attached: next, again } = forAnotherAgent(attached, (key) => fileOf.current.get(key));
    fileOf.current = new Map(again.map((each) => [each.attached.key, each.file]));
    setAttached(next);
    void upload(again, agentId);
    // Only a change of agent uploads again, not every change to the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  // Files dragged from the computer can be dropped anywhere on the page while Home shows. A place on the page that
  // takes a drop of its own keeps it.
  useEffect(() => {
    const carriesFiles = (event: DragEvent) => !event.defaultPrevented && dragHoldsFiles(event.dataTransfer?.types);
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setOver((count) => count + 1);
    };
    const hover = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      // Without this the browser would open the file instead of letting it be dropped.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = busy.current ? "none" : "copy";
    };
    const leave = (event: DragEvent) => {
      if (!dragHoldsFiles(event.dataTransfer?.types)) return;
      setOver((count) => Math.max(0, count - 1));
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) {
        setOver(0);
        return;
      }
      event.preventDefault();
      setOver(0);
      if (!busy.current) takeLatest.current(droppedFiles(event.dataTransfer));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", hover);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", hover);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      setOver(0);
    };
  }, [agentId]);

  const canSend = (text.trim() !== "" || attached.length > 0) && allUploaded(attached) && sending === null;

  async function send(message: string) {
    if (!canSend) return;
    if (mode === "ask" && attached.length > 0 && !slash.takesFiles(message)) {
      // Home closes when a message goes, so files that a command cannot take would be lost with it.
      setRefusal("A command takes no files. Remove the files, or write a message.");
      setText(message);
      return;
    }
    if (needsModel) {
      setProblem(CONNECT_WORDS.home(agent.name));
      return;
    }
    setProblem(null);
    setRefusal(null);
    setSending("sending");
    const failed = await store.promptFromHome(agent.id, messageFor(mode, message), () => setSending("starting"), attached);
    setSending(null);
    if (failed === null) {
      setText("");
      setAttached([]);
      fileOf.current = new Map();
    } else setProblem(failed);
  }

  return (
    <div>
      {over > 0 && sending === null && (
        <div
          role="status"
          className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-focus bg-surface/90 px-6 text-center text-[15px] font-medium text-ink"
        >
          Drop files here to send them to {agent.name}: {acceptedKinds()}
        </div>
      )}
      {slash.answer}
      <div className="relative">
      {slash.list}
    <form
      aria-label="Write to an agent"
      className="home-prompt rounded-2xl border border-line bg-surface px-4 pt-3.5 pb-2.5 shadow-[0_2px_6px_rgb(20_22_26/0.04),0_12px_32px_-16px_rgb(20_22_26/0.18)] transition-colors focus-within:border-line-strong"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) slash.submit();
      }}
    >
      {attached.length > 0 && (
        <ul aria-label="Attached files" className="mb-2 flex flex-wrap gap-1.5">
          {attached.map((file) => (
            <FileChip
              key={file.key}
              name={file.name}
              size={attachmentSize(file.bytes)}
              group={file.group}
              sending={file.id === null}
              after={
                <button
                  type="button"
                  className="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink"
                  aria-label={`Remove ${file.name}`}
                  title="Remove"
                  disabled={sending !== null}
                  onClick={() => {
                    setAttached((current) => current.filter((each) => each.key !== file.key));
                    fileOf.current.delete(file.key);
                    setRefusal(null);
                  }}
                >
                  <X size={13} aria-hidden />
                </button>
              }
            />
          ))}
        </ul>
      )}
      <label htmlFor={boxId} className="sr-only">
        Message to {agent.name}
      </label>
      <textarea
        id={boxId}
        ref={box}
        {...slash.aria}
        rows={3}
        value={text}
        maxLength={20000}
        disabled={sending !== null}
        placeholder={placeholderFor(mode, agent.name)}
        className="bare block max-h-60 min-h-18 w-full resize-none bg-transparent text-[16px] leading-6 outline-none placeholder:text-ink-3 [field-sizing:content]"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (slash.onKeyDown(event)) return;
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend) slash.submit();
          }
        }}
      />
      <div className="mt-1 flex items-center gap-2">
        <input
          ref={chooser}
          type="file"
          multiple
          hidden
          aria-label="Choose files to attach"
          accept={acceptedExtensions()}
          onChange={(event) => {
            takeChosen(Array.from(event.target.files ?? []));
            // So that choosing the same file again, after removing it, is noticed.
            event.target.value = "";
          }}
        />
        <Button
          iconOnly
          variant="quiet"
          aria-label="Attach a file"
          title={`Attach a file: ${acceptedKinds()}. You can also drag one onto the page.`}
          disabled={sending !== null}
          onClick={() => chooser.current?.click()}
        >
          <Plus size={16} aria-hidden />
        </Button>
        <Button
          iconOnly
          type="button"
          variant="quiet"
          aria-label="Commands"
          title="Show the commands and skills. You can also type /."
          aria-pressed={slash.button.pressed}
          disabled={slash.button.disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={slash.button.press}
        >
          <SquareSlash size={16} aria-hidden />
        </Button>
        <Chooser
          label="Which agent"
          look="field"
          className="w-auto max-w-56 border-transparent bg-transparent px-1.5 font-medium hover:bg-hover"
          value={agent.id}
          disabled={sending !== null}
          choices={candidates.map((each) => ({
            value: each.id,
            name: each.name,
            agent: each,
            description: each.state === "running" ? null : "Stopped",
          }))}
          onChange={(id) => {
            onChosen(id);
            rememberAgent(id);
          }}
        />
        <p role="status" className="min-w-0 flex-1 truncate text-[12px] text-ink-3">
          {sending === "starting"
            ? `Starting ${agent.name}…`
            : sending === "sending"
              ? "Sending…"
              : problem === null && agent.state !== "running"
                ? `${agent.name} is stopped. Sending starts it.`
                : ""}
        </p>
        <Button type="submit" variant="primary" iconOnly aria-label={`Send to ${agent.name}`} title="Send the message" disabled={!canSend}>
          <ArrowUp size={16} aria-hidden />
        </Button>
      </div>
      {refusal && (
        <p role="alert" className="mt-1 text-[12px] text-wait-ink">
          {refusal}
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-1 text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
      {needsModel && (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-2">
          {problem === CONNECT_WORDS.home(agent.name) ? null : CONNECT_WORDS.home(agent.name)}
          <Button dense onClick={() => void store.selectAgent(agent.id)}>
            {CONNECT_WORDS.title(agent.name)}
          </Button>
        </p>
      )}
    </form>
      </div>
      <div role="radiogroup" aria-label="What to do" className="mt-3 flex flex-wrap justify-center gap-1.5">
        {HOME_MODES.map((each) => {
          const chosen = mode === each.id;
          return (
            <button
              key={each.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              disabled={sending !== null}
              onClick={() => setMode(each.id)}
              // Pills under the message box, as the design system's Home draws them (16 December 2026).
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors pointer-coarse:h-11 [&_svg]:size-[14px] ${
                chosen ? "border-line-strong bg-surface font-medium text-ink" : "border-line text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              {MODE_ICON[each.id]}
              {each.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
