import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PhoneAbout } from "@catervas/remote";
import { attachmentSize, type NotedAttachment } from "@catervas/core";
import { compareLines, type FileChange } from "../fileChangesLogic";
import { stepWords, type ToolItem } from "../phoneWords";
import { useDeskOf, useShared } from "./context";
import { useDesk, type OpenedFile } from "./desk";
import { Button, Copy, Icon, Spinner, StateMark } from "./parts";
import { stepLine } from "../phoneSteps";
import { changedNames, changesOf, countLines, readStep, type Given, type TurnEnd } from "./reading";
import { push } from "./route";
import { Sheet, useRead } from "./sheet";
import { Command, Text } from "./text";

/** What a person sees when they look closer at a part of a thread: a step, the changes, a file, and what it is about. */

function Problem({ words, onAgain }: { words: string; onAgain: () => void }) {
  return (
    <div role="alert" className="d-sheet-problem">
      <p>{words}</p>
      <Button onClick={onAgain}>Try again</Button>
    </div>
  );
}

/** A block of letters of the same width, as a program printed them. */
function Printed({ title, text, command }: { title: string; text: string; command?: boolean }) {
  return (
    <section className="d-printed">
      <header>
        <h3>{title}</h3>
        <Copy text={text} label={command ? "Copy: Command" : `Copy: ${title}`} />
      </header>
      <pre>{command ? <Command text={text} /> : text}</pre>
    </section>
  );
}

/** The longest description that stands over its command. */
const LONGEST_WHY = 120;
/** How many lines of one file show before the person asks for the rest. */
const LINES_SHOWN = 400;

/** The changed files, each with its old and new lines. */
export function Changes({ changes, all }: { changes: FileChange[]; /** Shows each line at once, for a change that waits for a yes. */ all?: boolean }) {
  const files = useMemo(() => changes.map((change) => ({ ...change, compared: change.parts.map((part) => compareLines(part.before, part.after)) })), [changes]);
  const [opened, setWhole] = useState(false);
  const whole = opened || all === true;
  return (
    <>
      {files.map(({ path, deleted, compared }) => {
        const [added, removed] = [compared.reduce((sum, each) => sum + each.added, 0), compared.reduce((sum, each) => sum + each.removed, 0)];
        const lines = compared.flatMap((each, at) => (at === 0 ? each.lines : [{ kind: "skip" as const, text: "" }, ...each.lines]));
        return (
          <section key={path} className="d-diff" aria-label={path}>
            <header>
              <h3>{path}</h3>
              <Lines added={added} removed={removed} deleted={deleted === true} />
            </header>
            <div className="d-diff-lines">
              {(whole ? lines : lines.slice(0, LINES_SHOWN)).map((line, at) => (
                <div key={at} data-kind={line.kind}>
                  {line.kind === "skip" ? (
                    line.text === "" ? "⋯" : `${line.text} ${line.text === "1" ? "line" : "lines"} without a change`
                  ) : (
                    <>
                      <span aria-hidden>{line.kind === "add" ? "+" : line.kind === "remove" ? "−" : ""}</span>
                      <span className="sr-only">{line.kind === "add" ? "Added: " : line.kind === "remove" ? "Removed: " : ""}</span>
                      <code>{line.text || " "}</code>
                    </>
                  )}
                </div>
              ))}
            </div>
            {!whole && lines.length > LINES_SHOWN && (
              <Button kind="quiet" onClick={() => setWhole(true)}>
                Show all {lines.length} lines
              </Button>
            )}
          </section>
        );
      })}
    </>
  );
}

export function Lines({ added, removed, deleted }: { added: number; removed: number; deleted?: boolean }) {
  return (
    <span className="d-lines" aria-label={`${added} lines added, ${removed} removed${deleted ? ". The file is deleted" : ""}`}>
      {deleted && <em>Deleted</em>}
      {added > 0 && <b>+{added}</b>}
      {removed > 0 && <i>−{removed}</i>}
    </span>
  );
}

/** What went into a step, with every field that it was given. */
export function GivenParts({ given, all }: { given: Given; all?: boolean }) {
  // The agent's own words for a command stand over it, so that the person reads first what it is for.
  const why = given.command === null ? undefined : given.others.find(([name, value]) => name === "description" && value.length <= LONGEST_WHY && !value.includes("\n"));
  return (
    <>
      {given.command !== null && <Printed title={why?.[1] ?? "Command"} text={given.command} command />}
      <Changes changes={given.changes} {...(all && { all })} />
      {given.others.filter((each) => each !== why).map(([name, value]) =>
        name === "description" || (value.length <= 200 && !value.includes("\n")) ? (
          <p key={name} className="d-field">
            {name && <span>{fieldWords(name)}</span>}
            {value}
          </p>
        ) : (
          <Printed key={name} title={name ? fieldWords(name) : "Input"} text={value} />
        ),
      )}
    </>
  );
}
/** "file_path" as "File path". */
export const fieldWords = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** One step: what the agent ran or changed, and what came out of it. Only this step leaves the computer. */
export function StepSheet({ agentId, session, tool, onGone }: { agentId: string; session: string; tool: ToolItem; onGone: () => void }) {
  const desk = useDeskOf();
  const { value, problem, again } = useRead(() => desk.step(agentId, session, tool.key), [tool.key, tool.status]);
  const step = useMemo(() => value && readStep(value, agentId), [value, agentId]);
  const state = tool.asked === "waits" ? { words: "Waits for your answer", tone: "waiting" as const } : tool.asked ? { words: "Not run", tone: "quiet" as const } : { ok: { words: "Done", tone: "ready" as const }, failed: { words: "Failed", tone: "problem" as const }, unfinished: { words: "Not finished", tone: "quiet" as const }, waiting: { words: "Waits", tone: "quiet" as const }, running: { words: "Runs now", tone: "working" as const } }[tool.status];
  const line = stepLine(tool);
  const title = line.exact === null ? stepWords(tool) : line.words === "Ran" ? "Ran a command" : `${line.words} ${line.exact}`;
  const nothing = step && step.command === null && step.changes.length === 0 && step.others.length === 0 && step.output === null;
  return (
    <Sheet title={title} below={<StateMark {...state} />} onGone={onGone}>
      {problem ? <Problem words={problem} onAgain={again} /> : !step && <Spinner />}
      {step && (
        <>
          {step.command === null && step.changes.length === 0 && tool.name !== stepWords(tool) && line.exact === null && <p className="d-field">{tool.name}</p>}
          <GivenParts given={step} />
          {step.output !== null && <Printed title={step.command === null ? "Result" : "Output"} text={step.output} />}
          {nothing && <p className="d-quiet">This step says nothing more.</p>}
        </>
      )}
    </Sheet>
  );
}

/** How many steps are asked for at the same time. */
const AT_ONCE = 4;

/** Everything that the agent changed in one turn. */
export function ChangesSheet({ agentId, session, steps, onGone }: { agentId: string; session: string; steps: TurnEnd["changes"]; onGone: () => void }) {
  const desk = useDeskOf();
  const { value, problem, again } = useRead(async () => {
    const left = [...steps.keys()];
    const read: Awaited<ReturnType<typeof desk.step>>[] = [];
    const next = async () => {
      for (let at = left.shift(); at !== undefined; at = left.shift()) read[at] = await desk.step(agentId, session, steps[at]!.seq);
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    return changesOf(read, agentId);
  }, []);
  const lines = useMemo(() => value && countLines(value), [value]);
  return (
    <Sheet title={value ? `${value.length} changed ${value.length === 1 ? "file" : "files"}` : "Changes"} below={lines && <Lines {...lines} />} onGone={onGone}>
      {problem ? <Problem words={problem} onAgain={again} /> : !value && <Spinner />}
      {value && <Changes changes={value} />}
      {value?.length === 0 && <p className="d-quiet">The agent's program did not say what it changed.</p>}
    </Sheet>
  );
}

// Files.

const SHOWN_AS_TEXT = /\.(txt|md|csv|tsv|json|js|ts|tsx|jsx|css|html?|xml|ya?ml|toml|py|sh|sql|log|svg|ini|rs|go|java|rb|php|c|h|cpp)$/i;
const MOST_TEXT = 200_000;

/** A file of a thread: a picture and a text show, and each file can be saved on the phone. */
export function FileSheet({ path, name, size, onGone }: { path: string; name: string; size: string; onGone: () => void }) {
  const desk = useDeskOf();
  const [done, setDone] = useState(0);
  const { value, problem, again } = useRead(() => desk.file(path, setDone), [path]);
  return (
    <Sheet title={name} below={size} onGone={onGone} foot={value && <Save file={value} />}>
      {problem ? (
        <Problem words={problem} onAgain={again} />
      ) : (
        !value && (
          <div className="d-loads">
            <progress aria-label={`Reads ${name}`} value={done} max={1} />
            <p>Comes from your computer</p>
          </div>
        )
      )}
      {value && <Opened file={value} />}
    </Sheet>
  );
}

function Opened({ file }: { file: OpenedFile }) {
  const address = useDataAddress(file.picture ? file.bytes : null);
  const [text, setText] = useState<string | null>(null);
  const reads = !file.picture && SHOWN_AS_TEXT.test(file.name);
  useEffect(() => {
    if (reads) void file.bytes.slice(0, MOST_TEXT).text().then(setText);
  }, [file, reads]);
  if (file.picture) return address ? <img className="d-whole-picture" src={address} alt={file.name} /> : <Spinner />;
  if (reads) return text === null ? <Spinner /> : /\.md$/i.test(file.name) ? <Text text={text} /> : <pre className="d-text-file">{text}</pre>;
  return (
    <div className="d-nothing">
      <Icon name="file" size={44} />
      <p>This page cannot show this kind of file. Save it to open it in another app.</p>
    </div>
  );
}

function Save({ file }: { file: OpenedFile }) {
  const desk = useDeskOf();
  const save = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file.bytes);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };
  // An iPhone offers "Save to Files" and other apps in its own sheet.
  const shared = useMemo(() => new File([file.bytes], file.name, { type: file.bytes.type }), [file]);
  const shares = typeof navigator.canShare === "function" && matchMedia("(pointer: coarse)").matches && navigator.canShare({ files: [shared] });
  return (
    <>
      <Button kind="primary" icon="save" onClick={save}>
        Save
      </Button>
      {shares && (
        <Button
          icon="out"
          onClick={() =>
            void navigator.share({ files: [shared] }).catch((error: unknown) => {
              // The person closed the sheet of the phone.
              if (!(error instanceof DOMException && error.name === "AbortError")) desk.tell("The phone did not take this file. Save it instead.");
            })
          }
        >
          Share
        </Button>
      )}
    </>
  );
}

/** The bytes as a `data:` address, because the page may show a picture from no other. */
function useDataAddress(bytes: Blob | null): string | null {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    if (!bytes) return;
    const reader = new FileReader();
    reader.onload = () => setAddress(reader.result as string);
    reader.readAsDataURL(bytes);
    return () => {
      reader.onload = null;
    };
  }, [bytes]);
  return address;
}

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
/** Whether a file is small enough to come by itself, by its size in words such as "812 KB". */
const comesAlone = (size: string) => /^\d+ bytes$|KB$/.test(size);

/** A file that the person sent. A small picture shows by itself once it is on the screen. */
export function SentFile({ agentId, session, seq, index, file }: { agentId: string; session: string; seq: number; index: number; file: NotedAttachment }) {
  const [opened, setOpened] = useState(false);
  const can = useDesk(useDeskOf(), (state) => state.can.includes("files"));
  const path = `/api/agents/${agentId}/sessions/${session}/sent/${seq}/${index}`;
  const picture = can && PICTURE.test(file.name) && comesAlone(file.size);
  return (
    <>
      <button type="button" className={picture ? "d-thumb" : "d-sent-file"} disabled={!can} aria-label={`${file.name}, ${file.size}. Open it`} onClick={() => setOpened(true)}>
        {picture ? <Thumb path={path} name={file.name} /> : <FileWords name={file.name} detail={file.size} />}
      </button>
      {opened && <FileSheet path={path} name={file.name} size={file.size} onGone={() => setOpened(false)} />}
    </>
  );
}
const FileWords = ({ name, detail }: { name: string; detail: string }) => (
  <>
    <Icon name={PICTURE.test(name) ? "picture" : "file"} />
    <span>
      <strong>{name}</strong>
      <small>{detail}</small>
    </span>
  </>
);

function Thumb({ path, name }: { path: string; name: string }) {
  const desk = useDeskOf();
  const online = useDesk(desk, (state) => state.link === "online");
  const place = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [file, setFile] = useState<OpenedFile | null>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => entry!.isIntersecting && setNear(true), { rootMargin: "200px" });
    seen.observe(place.current!);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!near || !online || file) return;
    let here = true;
    setLost(false);
    desk.file(path).then(
      (read) => here && setFile(read),
      () => here && setLost(true),
    );
    return () => void (here = false);
  }, [desk, near, online, path, file]);
  const address = useDataAddress(file?.picture ? file.bytes : null);
  return (
    <span ref={place}>
      {address ? <img src={address} alt="" /> : lost ? <Icon name="picture" /> : <Spinner small />}
      <span className="sr-only">{name}</span>
    </span>
  );
}

/** A file that the agent gave. */
export function GivenFile({ groupId, fileId, name, bytes, note }: { groupId: string; fileId: string; name: string; bytes: number; note?: string | null }) {
  const [opened, setOpened] = useState(false);
  const can = useDesk(useDeskOf(), (state) => state.can.includes("files"));
  return (
    <>
      <button type="button" className="d-made" disabled={!can} onClick={() => setOpened(true)}>
        <FileWords name={name} detail={can ? [note, attachmentSize(bytes)].filter(Boolean).join(" · ") : "A file. Open it on your computer."} />
        {can && <Icon name="next" size={18} />}
      </button>
      {opened && <FileSheet path={`/api/groups/${groupId}/given/${fileId}`} name={name} size={attachmentSize(bytes)} onGone={() => setOpened(false)} />}
    </>
  );
}

// What a thread is about.

const REQUESTS: Record<PhoneAbout["requests"][number]["state"], { words: string; tone: "working" | "merge" | "ready" | "quiet" }> = {
  open: { words: "Open", tone: "working" },
  merge: { words: "Waiting for merge", tone: "merge" },
  settled: { words: "Settled", tone: "ready" },
  closed: { words: "Closed", tone: "quiet" },
};
/** Whether a request waits only for pull requests that Catervas cannot see. */
const cannotSee = (request: PhoneAbout["requests"][number]) => {
  const waits = request.state === "merge" ? request.pullRequests.filter((pull) => pull.state === "open" || pull.state === "draft") : [];
  return waits.length > 0 && waits.every((pull) => pull.unseen);
};
/** The state of a pull request as GitHub names it. */
const pullWords = (state: string) => state.charAt(0).toUpperCase() + state.slice(1).toLowerCase().replace(/[_-]/g, " ");

/** What the person asked for in a thread, the pull requests that came of it, and everything that the agent made. */
export function AboutSheet({ agentId, session, title, changes, onGone }: { agentId: string; session: string; title: string; /** The steps of the thread that changed files. */ changes: TurnEnd["changes"]; onGone: () => void }) {
  const { desk } = useShared();
  const { value, problem, again } = useRead(() => desk.about(agentId, session), []);
  const group = useDesk(desk, (state) => state.agents.find((each) => each.id === agentId)?.groupId);
  const [looks, setLooks] = useState(false);
  const names = changedNames(changes.map((each) => each.name));
  if (looks) return <ChangesSheet agentId={agentId} session={session} steps={changes} onGone={onGone} />;
  return (
    <Sheet title="About this thread" below={title} onGone={onGone}>
      {problem ? <Problem words={problem} onAgain={again} /> : !value && <Spinner />}
      {value && value.requests.length > 0 && (
        <Part title="What you asked for">
          {value.requests.map((request) => (
            <article key={request.id} className="d-request">
              <h4>{request.words}</h4>
              <StateMark {...(cannotSee(request) ? { words: "Catervas cannot see its pull request", tone: "quiet" } : REQUESTS[request.state])} />
              {request.result && <Text text={request.result} />}
              {request.pullRequests.map((pull) => (
                <a key={pull.url} className="d-made" href={pull.url} target="_blank" rel="noopener noreferrer">
                  <Icon name="branch" />
                  <span>
                    <strong>{pull.title || `Pull request ${pull.number}`}</strong>
                    <small>{`#${pull.number}, ${pull.unseen ? "Not visible to Catervas" : pullWords(pull.state)}, ${pull.repo}`}</small>
                  </span>
                  <Icon name="out" size={18} />
                </a>
              ))}
            </article>
          ))}
        </Part>
      )}
      {value && value.made.length > 0 && (
        <Part title="What the agent made">
          {value.made.map((made) =>
            made.kind === "file" ? (
              <GivenFile key={made.id} groupId={made.groupId} fileId={made.id} name={made.name} bytes={made.bytes} />
            ) : made.kind === "item" ? (
              <button key={made.id} type="button" className="d-made" onClick={() => push({ at: "artifact", id: made.id, ...(group && { group }) })}>
                <FileWords name={made.name} detail="In the workspace" />
                <Icon name="next" size={18} />
              </button>
            ) : (
              <a key={made.url} className="d-made" href={made.url} target="_blank" rel="noopener noreferrer">
                <FileWords name={made.name} detail="Outside Catervas" />
                <Icon name="out" size={18} />
              </a>
            ),
          )}
        </Part>
      )}
      {value && names.length > 0 && (
        <Part title="Files that changed">
          <button type="button" className="d-made" onClick={() => setLooks(true)}>
            <FileWords name={names.length > 1 ? `${names.length} files` : names[0]!} detail={names.length > 1 ? names.join(", ") : "Read each changed line"} />
            <Icon name="next" size={18} />
          </button>
        </Part>
      )}
      {value && value.requests.length + value.made.length + names.length === 0 && <p className="d-quiet">The agent did not record a request or make something in this thread yet.</p>}
    </Sheet>
  );
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="d-part">
    <h3>{title}</h3>
    {children}
  </section>
);
