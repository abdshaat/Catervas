import { useSyncExternalStore } from "react";
import type { ChatAnswer, MessageHit, StoredEvent } from "@catervas/core";
import { RemoteError, type ComputerLink, type LinkState, type LiveMessage, type PhoneAbout, type PhoneAgent, type PhoneArtifact, type PhoneCommands, type PhoneGroup, type PhoneJob, type PhonePiece, type PhoneReading, type PhoneStep, type PhoneTakenBack } from "@catervas/remote";
import { mergeEvents, type PhoneThread } from "../phoneWords";
import { afterFailedSend } from "../chatLogic";
import { filesLeftWords } from "../phoneWords";
import { Sending, type BoxFile, type Taken } from "./sending";

/** What the person chose last: ids only, because nothing of a workspace may stay in the browser. */
export interface Choices {
  space: string | null;
  /** The agent of the message box on the first screen, for each workspace. */
  agents: Record<string, string>;
}

export interface Chat {
  events: StoredEvent[];
  /** Whether the computer has older turns than these. */
  more: boolean;
  /** The event to read older turns from. The first event of `events` can be a later one. */
  before: number | null;
  loading: boolean;
  /** Whether its latest turns were read. Live events alone are never the whole thread. */
  read: boolean;
}

export interface DeskState {
  link: LinkState;
  /** True once the lists of the computer came. */
  loaded: boolean;
  groups: PhoneGroup[];
  agents: PhoneAgent[];
  /** By workspace. */
  threads: Record<string, PhoneThread[]>;
  chats: Record<string, Chat>;
  artifacts: Record<string, PhoneArtifact[]>;
  jobs: Record<string, PhoneJob[]>;
  /** The Catervas on the computer is from before browsers could do more than talk to agents. */
  older: boolean;
  /** What the computer can do beyond the first version, by name, such as "files". */
  can: readonly string[];
  /** The commands of an agent or a thread, with its model and effort, by `chatKey`. A new thread has no session. */
  commands: Record<string, PhoneCommands>;
  /** The model and the effort that the person chose for the next new thread of an agent. */
  wanted: Record<string, Wanted>;
  /** The files in each message box, by its place. */
  files: Record<string, BoxFile[]>;
  /** What the person began to write, by the name of the box. It never leaves the memory of this page. */
  drafts: Record<string, string>;
  /** The newest change of each thread that the person saw, by the thread's id. */
  seen: Record<string, number>;
  /** The person's words and files on their way to a thread, shown there at once. */
  sending: { key: string; text: string; files: BoxFile[]; after: number } | null;
  choices: Choices;
  /** What did not work, for the person, until they close it. */
  problem: string | null;
}

/** What can be chosen for one thread. */
export type Choice = "model" | "effort";
export type Wanted = Partial<Record<Choice, string>>;

/** A file of a thread, whole. */
export interface OpenedFile {
  name: string;
  /** The kind of a picture that every browser shows, or null. */
  picture: string | null;
  bytes: Blob;
}

/** The part of the browser's storage that is used here. */
export type Keep = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Link = Pick<ComputerLink, "call" | "follow" | "leave" | "wake" | "start" | "stop"> & Partial<Pick<ComputerLink, "hello">>;
type Receipt = { found: boolean; status?: number | null; thread?: string | null };
/** The news of one thread: the thread as it is now, null when it is gone, or nothing from an older computer. */
type ThreadNews = { agentId: string; sessionId: string; thread?: PhoneThread | null };

const NO_CHOICES: Choices = { space: null, agents: {} };
const EMPTY = { loaded: false, groups: [], agents: [], threads: {}, chats: {}, artifacts: {}, jobs: {}, older: false, can: [], commands: {}, wanted: {}, files: {}, drafts: {}, seen: {}, sending: null, problem: null };
const NEW_CHAT: Chat = { events: [], more: false, before: null, loading: true, read: false };
/** How many threads stay ready in memory, so that going back to one shows it at once. */
const KEPT_CHATS = 8;
const KEPT_FILES = 24;
/** Under this name the browser keeps from when on a change of a thread is news. */
const FIRST = "since";
/** How long an agent may take to start. */
const STARTS_MS = 30_000;
/** How long after the news of a thread the whole list is read, one time for all news until then. */
const WHOLE_LIST_MS = 60_000;
/** How many lists of threads are read at the same time, and when one that did not come is asked for again. */
const LISTS_AT_ONCE = 5;
const AGAIN_MS = 5_000;
/** The longest that the lists of threads wait for the thread on the screen. */
const FIRST_MS = 5_000;
/** Of how many threads the browser keeps when the person saw them. */
const KEPT_SEEN = 300;
/** The largest file that this page opens. */
export const MOST_OPENED = 40 * 1024 * 1024;
/** How often, and with which pause, the computer is asked again what became of an action. */
const ASKS = 8;
const ASK_AGAIN_MS = 1_500;

export const chatKey = (agentId: string, sessionId: string): string => `${agentId}/${sessionId}`;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const withNews = (list: PhoneThread[], { agentId, sessionId, thread }: ThreadNews): PhoneThread[] => [
  ...list.filter((each) => each.sessionId !== sessionId || each.agentId !== agentId),
  ...(thread ? [thread] : []),
];

/** The action never came to the computer, so the person can do it again without a doubt. */
class NotArrived extends RemoteError {}

/**
 * What the dashboard in a browser knows of the main computer, held in memory only. It shows the same as the phone app,
 * whose store is mobile/src/phone.ts. Different here is what a browser may do: each action has an id, and the computer
 * takes an id one time only. When an answer is lost, the computer is asked what became of that id, so that nothing
 * is ever done twice and the person does not have to guess.
 */
export class Desk {
  private state: DeskState;
  private readonly listeners = new Set<() => void>();
  private link: Link | null = null;
  /** The chat on the screen, whose agent is followed. */
  private open: { agentId: string; sessionId: string } | null = null;
  private subscribed: { agentId: string; done: () => void } | null = null;
  private readonly stale = new Map<string, ReturnType<typeof setTimeout>>();
  /** Histories that are read at this moment. */
  private readonly reading = new Set<string>();
  /** Counts the openings of a thread. An answer to a question from an earlier one would leave a hole. */
  private opening = 0;
  /** From when older turns can be asked for again. */
  private earlierFrom = 0;
  /** The events of the threads that were open last, the newest last. */
  private readonly kept = new Map<string, StoredEvent[]>();
  /** The lists of threads on their way, each with the news that came meanwhile, which the list possibly does not hold. */
  private readonly listReads = new Set<{ groupId: string; news: ThreadNews[] }>();
  /** What the person began to answer, by the id of the questions. */
  readonly answers = new Map<string, ChatAnswer[]>();
  /** The files of the message boxes. */
  readonly files: Sending;
  /** Files of threads that were opened, the newest last, so that a picture is read one time. */
  private readonly openedFiles = new Map<string, Promise<OpenedFile>>();
  private closed = false;
  private resumed = false;

  constructor(
    private readonly options: {
      /** The session's id. What the browser keeps is under it. */
      session: string;
      /** The main computer's id. */
      computer: string;
      name: () => string;
      connect: (onState: (state: LinkState) => void, onLive: (message: LiveMessage) => void) => Link | null;
      /** Ids of choices, until the person signs out. */
      choices: Keep;
      /** Ids of actions without an answer, until the tab closes. */
      receipts: Keep;
    },
  ) {
    this.state = { link: "connecting", ...EMPTY, choices: this.readChoices(), seen: this.readSeen() };
    this.files = new Sending({
      connected: () => this.connected(),
      changed: (place, files) => {
        const { [place]: _, ...others } = this.state.files;
        this.set({ files: files.length > 0 ? { ...others, [place]: files } : others });
      },
      tell: (problem) => this.tell(problem),
    });
  }

  readonly get = (): DeskState => this.state;
  readonly listen = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(change: Partial<DeskState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  start(): void {
    this.closed = false;
    if (this.link) return;
    const link = this.options.connect(
      (state) => {
        if (this.link !== link) return;
        if (state === "removed") return this.forget();
        this.set({ link: state, ...(state === "online" && { can: link?.hello?.can ?? [] }) });
        if (state === "online") void this.load();
      },
      (message) => {
        if (this.link === link) this.hear(message);
      },
    );
    this.link = link;
    // The address of the page can open a thread before there is a connection.
    if (this.open) link?.follow(this.open.agentId);
    link?.start();
  }

  close(): void {
    this.closed = true;
    this.link?.stop();
    this.link = null;
    for (const timer of this.stale.values()) clearTimeout(timer);
    this.stale.clear();
    this.set({ link: "connecting" });
  }

  readonly wake = (): void => this.link?.wake();

  /** This browser may not come any more: nothing of the computer stays on the screen or in memory. */
  private forget(): void {
    this.kept.clear();
    this.answers.clear();
    this.files.clear();
    this.openedFiles.clear();
    this.open = null;
    this.set({ link: "removed", ...EMPTY });
  }

  closeProblem(): void {
    this.set({ problem: null });
  }
  tell(problem: string): void {
    this.set({ problem });
  }
  write(box: string, text: string): void {
    const { [box]: _, ...others } = this.state.drafts;
    this.set({ drafts: text === "" ? others : { ...others, [box]: text } });
  }

  // The choices of the person.

  private get choicesKey(): string {
    return `catervas-desk/${this.options.session}/${this.options.computer}`;
  }
  private readChoices(): Choices {
    try {
      const saved = JSON.parse(this.options.choices.getItem(this.choicesKey) ?? "null") as Partial<Choices> | null;
      if (!saved || (saved.space !== null && typeof saved.space !== "string")) return NO_CHOICES;
      const agents = Object.entries(saved.agents ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string");
      return { space: saved.space, agents: Object.fromEntries(agents) };
    } catch {
      return NO_CHOICES;
    }
  }
  private choose(choices: Choices): void {
    this.set({ choices });
    try {
      this.options.choices.setItem(this.choicesKey, JSON.stringify(choices));
    } catch {
      // The browser keeps nothing. The choice still holds on this page.
    }
  }
  chooseSpace(space: string): void {
    if (space !== this.state.choices.space) this.choose({ ...this.state.choices, space });
  }
  chooseAgent(space: string, agentId: string): void {
    this.choose({ space, agents: { ...this.state.choices.agents, [space]: agentId } });
  }

  /** The first number is the newest change when this browser came first: what is older was never news to it. */
  private readSeen(): Record<string, number> {
    try {
      const saved = JSON.parse(this.options.choices.getItem(`${this.choicesKey}/seen`) ?? "{}") as Record<string, unknown>;
      return Object.fromEntries(Object.entries(saved ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
    } catch {
      return {};
    }
  }
  private keepSeen(seen: Record<string, number>): void {
    // The first entry is no thread, and it stays.
    const { [FIRST]: first = 0, ...threads } = seen;
    const kept = Object.entries(threads).sort((a, b) => b[1] - a[1]).slice(0, KEPT_SEEN);
    this.set({ seen: { [FIRST]: first, ...Object.fromEntries(kept) } });
    try {
      this.options.choices.setItem(`${this.choicesKey}/seen`, JSON.stringify(this.state.seen));
    } catch {
      // As for the choices.
    }
  }
  /** The person has this thread on the screen. */
  see(sessionId: string, at: number): void {
    if ((this.state.seen[sessionId] ?? 0) < at) this.keepSeen({ ...this.state.seen, [sessionId]: at });
  }

  // What the computer has.

  private async load(): Promise<void> {
    const { link } = this;
    if (!link) return;
    void this.resume();
    // The link follows its agent again now, and then it is read (hear), also when the last try ended with the connection.
    const key = this.open && chatKey(this.open.agentId, this.open.sessionId);
    const chat = key && this.state.chats[key];
    if (key && chat && !chat.read) this.setChat(key, { loading: true });
    try {
      // The computer was possibly updated since the last connection.
      if (this.state.older) this.set({ older: false });
      await this.readLists(link);
      await this.openIsRead();
      if (this.link !== link) return;
      for (const group of Object.keys(this.state.artifacts)) void this.readArtifacts(group);
      for (const group of Object.keys(this.state.jobs)) void this.readJobs(group);
      await this.readAllThreads();
      if (this.state.seen[FIRST] === undefined) this.keepSeen({ ...this.state.seen, [FIRST]: Math.max(0, ...Object.values(this.state.threads).flatMap((list) => list.map((each) => each.lastActiveAt))) });
      // A thread that was opened while the computer was away.
      await this.readOpen();
    } catch {
      // The connection ended meanwhile, and the next one reads everything again. A computer that is busy is asked again.
      if (this.link === link && this.state.link === "online") this.soon("load", () => this.load(), 3_000);
    }
  }

  private async readLists(link = this.link): Promise<void> {
    if (!link) return;
    const [groups, agents] = await Promise.all([link.call<PhoneGroup[]>("GET", "/api/groups"), link.call<PhoneAgent[]>("GET", "/api/agents")]);
    if (this.link !== link) return;
    // Of a workspace that is gone nothing stays, so that nobody asks for it again.
    const here = <T>(lists: Record<string, T>) => Object.fromEntries(Object.entries(lists).filter(([id]) => groups.some((group) => group.id === id)));
    const { threads, artifacts, jobs } = this.state;
    this.set({ groups, agents, loaded: true, threads: here(threads), artifacts: here(artifacts), jobs: here(jobs) });
  }

  /** A few at a time, because the computer refuses many questions at once. */
  private async readAllThreads(): Promise<void> {
    const left = this.state.groups.map((group) => group.id);
    const next = async (): Promise<void> => {
      for (let id = left.shift(); id !== undefined; id = left.shift()) await this.readThreads(id);
    };
    await Promise.all(Array.from({ length: LISTS_AT_ONCE }, next));
  }

  /** Until the thread on the screen is read, or cannot be: on a slow line the long lists would stand before it. */
  private openIsRead(): Promise<void> {
    const waits = () => {
      const { open } = this;
      const chat = open && this.state.chats[chatKey(open.agentId, open.sessionId)];
      return this.state.link === "online" && !!chat && !chat.read && chat.loading && this.state.agents.some((each) => each.id === open?.agentId);
    };
    if (!waits()) return Promise.resolve();
    return new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        stop();
        resolve();
      };
      const timer = setTimeout(end, FIRST_MS);
      const stop = this.listen(() => !waits() && end());
    });
  }

  /** Read a list for a screen. Without an answer, what is there stays: the next connection reads it again. */
  private async read<K extends "artifacts" | "jobs">(what: K, group: string): Promise<void> {
    const { link } = this;
    try {
      const answer = await link?.call<DeskState[K][string]>("GET", `/api/groups/${group}/${what}`);
      if (answer && this.link === link) this.set({ [what]: { ...this.state[what], [group]: answer } } as Partial<DeskState>);
    } catch (error) {
      // A computer that does not know the question answers as it does to every call that a browser may not make.
      if (this.link === link && error instanceof RemoteError && error.status === 403 && this.state.groups.some((each) => each.id === group)) this.set({ older: true });
    }
  }
  readonly readArtifacts = (group: string): Promise<void> => this.read("artifacts", group);
  readonly readJobs = (group: string): Promise<void> => this.read("jobs", group);

  /** Read one artifact. Null when it is gone or too large, and undefined when the computer gave no answer. */
  async artifact(group: string, id: string): Promise<PhoneReading | null | undefined> {
    try {
      return await this.link?.call<PhoneReading>("GET", `/api/groups/${group}/artifacts/${id}`);
    } catch (error) {
      return error instanceof RemoteError && error.status < 500 ? null : undefined;
    }
  }

  // What a thread holds, read when the person opens it.

  private ask<T>(path: string): Promise<T> {
    const { link } = this;
    if (!link || this.state.link !== "online") return Promise.reject(new RemoteError(503, `${this.options.name()} is not connected now. Try again in a moment.`));
    return link.call<T>("GET", path);
  }
  step(agentId: string, sessionId: string, seq: number): Promise<PhoneStep> {
    return this.ask(`/api/agents/${agentId}/sessions/${sessionId}/steps/${seq}`);
  }
  about(agentId: string, sessionId: string): Promise<PhoneAbout> {
    return this.ask(`/api/agents/${agentId}/sessions/${sessionId}/about`);
  }
  async search(groupId: string, words: string): Promise<MessageHit[]> {
    return (await this.ask<{ found: MessageHit[] }>(`/api/groups/${groupId}/messages/search?words=${encodeURIComponent(words.slice(0, 200))}`)).found;
  }

  /** Read a whole file in its pieces. `path` is its address without the number of the piece. */
  file(path: string, onPart?: (done: number) => void): Promise<OpenedFile> {
    const known = this.openedFiles.get(path);
    if (known) return known;
    const reading = this.readFile(path, onPart);
    this.openedFiles.set(path, reading);
    for (const oldest of [...this.openedFiles.keys()].slice(0, Math.max(0, this.openedFiles.size - KEPT_FILES))) this.openedFiles.delete(oldest);
    reading.catch(() => this.openedFiles.delete(path));
    return reading;
  }
  private async readFile(path: string, onPart?: (done: number) => void): Promise<OpenedFile> {
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    let have = 0;
    for (;;) {
      const piece = await this.ask<PhonePiece>(`${path}/${pieces.length}`);
      if (piece.bytes > MOST_OPENED) throw new RemoteError(413, `This file is too large for this page. Open it on ${this.options.name()}.`);
      const bytes = Uint8Array.from(atob(piece.data), (letter) => letter.charCodeAt(0));
      pieces.push(bytes);
      have += bytes.length;
      onPart?.(piece.bytes === 0 ? 1 : have / piece.bytes);
      if (have >= piece.bytes || bytes.length === 0) return { name: piece.name, picture: piece.picture, bytes: new Blob(pieces, { type: piece.picture ?? "application/octet-stream" }) };
    }
  }

  // The commands, the model and the effort.

  /** Read them again. A computer without them answers nothing, and the box then has no choice of a model. */
  async readCommands(agentId: string, sessionId: string | null): Promise<PhoneCommands | null> {
    if (!this.state.can.includes("choices")) return null;
    const read = await this.ask<PhoneCommands>(`/api/agents/${agentId}/${sessionId ? `sessions/${sessionId}/` : ""}commands`).catch(() => null);
    if (read) this.set({ commands: { ...this.state.commands, [chatKey(agentId, sessionId ?? "")]: read } });
    return read ?? this.state.commands[chatKey(agentId, sessionId ?? "")] ?? null;
  }
  /** Choose for a thread, or with no session for the next new thread of the agent. True when it holds. */
  async chooseOption(agentId: string, sessionId: string | null, what: Choice, value: string): Promise<boolean> {
    if (sessionId === null) {
      this.set({ wanted: { ...this.state.wanted, [agentId]: { ...this.state.wanted[agentId], [what]: value } } });
      return true;
    }
    const now = await this.attempt((link) => link.call<PhoneCommands>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/choice`, { what, value }));
    if (now) this.set({ commands: { ...this.state.commands, [chatKey(agentId, sessionId)]: now } });
    return now !== null;
  }
  /** Give a thread that was just made what the person chose for it. */
  async applyWanted(agentId: string, sessionId: string): Promise<boolean> {
    const wanted = this.state.wanted[agentId] ?? {};
    // The model first, because each has efforts of its own.
    for (const what of ["model", "effort"] as const) {
      const value = wanted[what];
      // Another model can have other efforts, and then the thread keeps the one that its model begins with.
      const offered = this.state.commands[chatKey(agentId, sessionId)] ?? (value === undefined ? null : await this.readCommands(agentId, sessionId));
      if (value !== undefined && !offered) return this.tell(`Your choice of the ${what} did not reach ${this.options.name()}. Send the message again.`), false;
      if (what === "effort" && !offered?.effort?.choices.some((each) => each.value === value)) continue;
      if (value !== undefined && !(await this.chooseOption(agentId, sessionId, what, value))) return false;
    }
    const { [agentId]: _, ...others } = this.state.wanted;
    this.set({ wanted: others });
    return true;
  }

  private async readThreads(groupId: string): Promise<void> {
    const { link } = this;
    const reading = { groupId, news: [] as ThreadNews[] };
    this.listReads.add(reading);
    const read = await link?.call<{ threads: PhoneThread[] }>("GET", `/api/groups/${groupId}/threads`).catch(() => null);
    this.listReads.delete(reading);
    if (this.link !== link) return;
    if (!read) {
      if (this.state.link === "online" && this.state.groups.some((each) => each.id === groupId)) this.soon(groupId, () => this.readThreads(groupId), AGAIN_MS);
      return;
    }
    // An older computer lists the threads without their state.
    const older = read.threads.some((each) => each.state === undefined);
    const threads = older ? read.threads.map((each) => ({ ...each, agentName: this.state.agents.find((agent) => agent.id === each.agentId)?.name ?? "", state: { settled: false as const, reason: "idle" as const, detail: null }, requests: [] })) : read.threads;
    this.set({ threads: { ...this.state.threads, [groupId]: reading.news.reduce(withNews, threads) }, ...(older && { older }) });
  }

  private readThreadsSoon(groupId: string): void {
    this.soon(groupId, () => this.readThreads(groupId), 1_000);
  }
  /** An agent came, went or changed: the lists of its workspaces are read again, where there is one. */
  private readThreadsOf(...groupIds: (string | null | undefined)[]): void {
    for (const id of new Set(groupIds)) if (id && this.state.threads[id]) this.readThreadsSoon(id);
  }

  private hear(message: LiveMessage): void {
    switch (message.type) {
      case "event": {
        const stored = message as unknown as StoredEvent & { agentId: string };
        if (stored.sessionId === null) return;
        const key = chatKey(stored.agentId, stored.sessionId);
        const chat = this.state.chats[key];
        // A thread that is not on the screen is read afresh when it opens, so its events are not gathered.
        if (chat && this.open?.sessionId === stored.sessionId) {
          this.setChat(key, { events: mergeEvents(chat.events, [{ seq: stored.seq, sessionId: stored.sessionId, ts: stored.ts, event: stored.event }]) });
          this.arrived(key);
        }
        return;
      }
      case "subscribed":
        if (this.subscribed?.agentId === message.agentId) this.subscribed?.done();
        else if (this.open?.agentId === message.agentId) void this.readOpen();
        return;
      case "gap": {
        // The browser was away for so long that its open thread is read afresh, once the agent is followed again.
        const { open } = this;
        if (open?.agentId === message.agentId) this.set({ chats: { ...this.state.chats, [chatKey(open!.agentId, open!.sessionId)]: { ...NEW_CHAT } } });
        return;
      }
      case "agent": {
        const agent = message.agent as PhoneAgent;
        const known = this.state.agents.find((each) => each.id === agent.id);
        // Its name shows with each of its threads, which gives no news of the threads. Nor does a move.
        if (known?.name !== agent.name || known.groupId !== agent.groupId) this.readThreadsOf(known?.groupId, agent.groupId);
        this.set({ agents: known ? this.state.agents.map((each) => (each.id === agent.id ? agent : each)) : [...this.state.agents, agent] });
        return;
      }
      // Of these a browser hears only that something changed.
      case "removed":
      case "groups":
        this.soon("lists", () => this.readChanged());
        return;
      case "artifacts": {
        const group = message.groupId as string;
        if (this.state.artifacts[group]) this.soon(`artifacts ${group}`, () => this.readArtifacts(group));
        return;
      }
      case "jobs":
        for (const group of Object.keys(this.state.jobs)) this.soon(`jobs ${group}`, () => this.readJobs(group));
        return;
      case "threads": {
        const news = message as unknown as ThreadNews & { groupId?: string };
        const { groupId } = news;
        // An older computer says only that some thread changed.
        if (!groupId) return void this.soon("threads", () => this.readAllThreads(), 1_000);
        const list = this.state.threads[groupId];
        if (news.thread === undefined || !list) return this.readThreadsSoon(groupId);
        for (const read of this.listReads) if (read.groupId === groupId) read.news.push(news);
        this.set({ threads: { ...this.state.threads, [groupId]: withNews(list, news) } });
        // A change that gave no news shows with the whole list, once a minute while there is news.
        this.soon(`${groupId} whole`, () => this.readThreads(groupId), WHOLE_LIST_MS);
      }
    }
  }

  private async readChanged(): Promise<void> {
    await this.readLists().catch(() => undefined);
    await this.readAllThreads();
  }

  /** Read something again after a change, one time for all changes that come close together. */
  private soon(what: string, read: () => Promise<void>, ms = 300): void {
    if (this.stale.has(what) || this.closed) return;
    this.stale.set(
      what,
      setTimeout(() => {
        this.stale.delete(what);
        void read();
      }, ms),
    );
  }

  // The thread on the screen.

  private setChat(key: string, change: Partial<Chat>): void {
    const chat = this.state.chats[key];
    if (chat) this.set({ chats: { ...this.state.chats, [key]: { ...chat, ...change } } });
  }

  /** Show a thread: hear its agent first, then read its latest turns, so that nothing falls between the two. */
  async openChat(agentId: string, sessionId: string): Promise<void> {
    this.open = { agentId, sessionId };
    this.opening += 1;
    const key = chatKey(agentId, sessionId);
    // A thread that was open before shows at once as it was, and its latest turns are read all the same.
    this.set({ chats: { [key]: { ...NEW_CHAT, events: this.kept.get(key) ?? [] } } });
    if (this.state.link !== "online") {
      // It is read once the computer is connected (load).
      this.link?.follow(agentId);
      return;
    }
    await new Promise<void>((resolve) => {
      const heard = {
        agentId,
        done: () => {
          clearTimeout(timer);
          // Left in place, it would take the word of the next connection for itself, and nobody would read the thread then.
          if (this.subscribed === heard) this.subscribed = null;
          resolve();
        },
      };
      const timer = setTimeout(heard.done, 5_000);
      this.subscribed = heard;
      this.link?.follow(agentId);
    });
    await this.readOpen();
  }

  /** Read the latest turns of the thread on the screen, unless they were read. */
  private async readOpen(): Promise<void> {
    const { open } = this;
    if (open && !this.state.chats[chatKey(open.agentId, open.sessionId)]?.read) await this.readHistory(open.agentId, open.sessionId, null);
  }

  closeChat(agentId: string, sessionId: string): void {
    if (this.open?.agentId !== agentId || this.open.sessionId !== sessionId) return;
    this.open = null;
    this.link?.leave(agentId);
    const key = chatKey(agentId, sessionId);
    const chat = this.state.chats[key];
    this.kept.delete(key);
    if (chat && chat.events.length > 0) this.kept.set(key, chat.events);
    for (const oldest of [...this.kept.keys()].slice(0, Math.max(0, this.kept.size - KEPT_CHATS))) this.kept.delete(oldest);
    this.set({ chats: {} });
  }

  /** Read older turns. After a failure it waits, because the screen asks again each time that it changes. */
  earlier(agentId: string, sessionId: string): void {
    if (this.state.link !== "online" || Date.now() < this.earlierFrom) return;
    const chat = this.state.chats[chatKey(agentId, sessionId)];
    const before = chat?.before ?? chat?.events[0]?.seq;
    if (chat?.read && chat.more && !chat.loading && before !== undefined) void this.readHistory(agentId, sessionId, before);
  }

  private async readHistory(agentId: string, sessionId: string, before: number | null): Promise<void> {
    const key = chatKey(agentId, sessionId);
    const { opening } = this;
    const mark = `${opening} ${key}`;
    if (this.reading.has(mark)) return;
    this.reading.add(mark);
    this.setChat(key, { loading: true });
    const read = await this.attempt((link) => link.call<{ events: StoredEvent[]; more: boolean; before?: number }>("GET", `/api/agents/${agentId}/sessions/${sessionId}/history${before === null ? "" : `?before=${before}`}`));
    this.reading.delete(mark);
    if (opening !== this.opening) return;
    if (!read) {
      if (before !== null) this.earlierFrom = Date.now() + AGAIN_MS;
      return this.setChat(key, { loading: false });
    }
    const have = this.state.chats[key]?.events ?? [];
    // The latest turns take the place of what was kept from before: events between the two would be missing unseen.
    const first = read.events[0]?.seq;
    const events = mergeEvents(before === null && first !== undefined ? have.filter((each) => each.seq >= first) : have, read.events);
    this.setChat(key, { events, more: read.more, before: read.before ?? first ?? null, loading: false, read: true });
    this.arrived(key);
    // Turns of which a browser is shown nothing would end the reading, because nothing new comes on the screen.
    if (read.events.length === 0 && read.more && read.before !== undefined && read.before !== before) await this.readHistory(agentId, sessionId, read.before);
  }

  /** The person's words are in the thread now, so the copy that was shown meanwhile goes. */
  private arrived(key: string): void {
    const { sending, chats } = this.state;
    if (sending?.key !== key) return;
    if (chats[key]?.events.some(({ seq, event }) => seq > sending.after && event.type === "message.delta" && event.role === "user")) this.set({ sending: null });
  }

  // What the person does.

  /** Do something for the person, and tell them when it did not work. */
  private async attempt<T>(action: (link: Link) => Promise<T>): Promise<T | null> {
    const { link } = this;
    try {
      if (!link || this.state.link !== "online") throw new RemoteError(503, `${this.options.name()} is not connected now. Try again in a moment.`);
      return await action(link);
    } catch (error) {
      if (!this.closed && this.state.link !== "removed") this.set({ problem: error instanceof RemoteError ? error.message : "That did not work. Try again." });
      return null;
    }
  }

  private get receiptsKey(): string {
    return `catervas-receipts/${this.options.session}`;
  }
  /** The ids of the actions without an answer. Only they stay in the tab, never what the action was. */
  private unanswered(): string[] {
    const saved = this.options.receipts.getItem(this.receiptsKey)?.split(" ") ?? [];
    return saved.filter((id) => /^[a-f0-9-]{36}$/.test(id));
  }
  private note(ids: string[]): void {
    if (ids.length > 0) this.options.receipts.setItem(this.receiptsKey, ids.join(" "));
    else this.options.receipts.removeItem(this.receiptsKey);
  }
  private answered(once: string): void {
    this.note(this.unanswered().filter((id) => id !== once));
  }

  /** Tell the computer to do something, one time. */
  private async post<T>(link: Link, path: string, body?: unknown, once: string = crypto.randomUUID()): Promise<T> {
    this.note([...this.unanswered(), once]);
    try {
      const answer = await link.call<T>("POST", path, body, once);
      this.answered(once);
      return answer;
    } catch (error) {
      if (error instanceof RemoteError && error.status >= 400 && error.status < 500) {
        this.answered(once);
        throw error;
      }
      return (await this.became(once)) as T;
    }
  }

  /** What became of an action whose answer was lost. It waits for the computer to come back. */
  private async became(once: string): Promise<{ ok: true; id: string | null }> {
    for (let asked = 0; asked < ASKS; asked++) {
      const link = await this.connected();
      const receipt = await link.call<Receipt>("GET", `/api/dashboard/receipts/${once}`).catch(() => null);
      if (receipt && !receipt.found) {
        this.answered(once);
        throw new NotArrived(409, `This did not reach ${this.options.name()}. Send it again.`);
      }
      if (receipt?.status && receipt.status < 500) {
        this.answered(once);
        if (receipt.status >= 300) throw new RemoteError(409, `${this.options.name()} did not take this. Look at the thread, then try again.`);
        return { ok: true, id: receipt.thread ?? null };
      }
      if (receipt?.status) break;
      await wait(ASK_AGAIN_MS);
    }
    this.answered(once);
    throw new RemoteError(500, `Possibly ${this.options.name()} did this already. Look at the thread before you do it again.`);
  }

  private connected(): Promise<Link> {
    return new Promise((resolve, reject) => {
      const look = () => {
        if (this.closed || this.state.link === "removed") reject(new RemoteError(503, "This browser is not connected."));
        else if (this.link && this.state.link === "online") resolve(this.link);
        else return false;
        stop();
        return true;
      };
      let stop = () => {};
      if (look()) return;
      stop = this.listen(look);
    });
  }

  /** The page was loaded again in the middle of an action. Its words are gone, so the person hears only what matters. */
  private async resume(): Promise<void> {
    if (this.resumed) return;
    this.resumed = true;
    for (const once of this.unanswered()) {
      try {
        await this.became(once);
      } catch (error) {
        if (!this.closed && error instanceof RemoteError) this.set({ problem: `Before this page loaded again, you sent something. ${error.message}` });
      }
    }
  }

  /** The same words sent again after they did not arrive are the same message, which the computer takes once. */
  private unsent: { key: string; words: string; once: string } | null = null;

  /**
   * Send a message with the files of a message box. True when the computer took it. Otherwise the files go back to their
   * box, and the caller puts the words back.
   */
  async send(agentId: string, sessionId: string, text: string, steer = false, files?: Taken | null): Promise<boolean> {
    const key = chatKey(agentId, sessionId);
    const body = { text, ...(files && files.ids.length > 0 && { uploads: files.ids }) };
    const words = JSON.stringify(body);
    const once = this.unsent?.key === key && this.unsent.words === words ? this.unsent.once : crypto.randomUUID();
    this.unsent = null;
    let missing = false;
    this.set({ sending: { key, text, files: files?.files ?? [], after: this.state.chats[key]?.events.at(-1)?.seq ?? 0 } });
    const sent = await this.attempt(async (link) => {
      try {
        return await this.post(link, `/api/agents/${agentId}/sessions/${sessionId}/${steer ? "steer" : "prompt"}`, body, once);
      } catch (error) {
        if (error instanceof NotArrived) this.unsent = { key, words, once };
        // The computer let go of the files, as it does after a day.
        missing = error instanceof RemoteError && error.status === 400 && (files?.ids.length ?? 0) > 0;
        if (missing && (error as RemoteError).message.includes("no longer waiting")) throw new RemoteError(400, `${this.options.name()} no longer had your files, so they go there again. Send the message when they are ready.`);
        throw error;
      }
    });
    if (sent !== null) this.arrived(key);
    else {
      if (this.state.sending?.key === key) this.set({ sending: null });
      files?.back(missing);
    }
    return sent !== null;
  }

  /** Begin a thread. A stopped agent is started for it, as the dashboard does when the person writes to one. */
  async newThread(agentId: string): Promise<string | null> {
    const made = await this.attempt(async (link) => {
      const stateOf = () => this.state.agents.find((each) => each.id === agentId)?.state;
      if (stateOf() !== "running") {
        if (stateOf() !== "starting") await this.post(link, `/api/agents/${agentId}/start`);
        for (const end = Date.now() + STARTS_MS; stateOf() !== "running"; await wait(100)) {
          if (Date.now() > end || stateOf() === "failed") throw new RemoteError(409, `The agent did not start. Try again, or look at it on ${this.options.name()}.`);
        }
      }
      return this.post<{ id: string | null }>(link, `/api/agents/${agentId}/sessions`);
    });
    return made?.id ?? null;
  }

  /** Do something whose answer says nothing more. True when the computer did it. */
  private async did(path: string, body?: unknown): Promise<boolean> {
    return (await this.attempt(async (link) => (await this.post(link, path, body), true))) === true;
  }
  approve(agentId: string, permission: string, optionId: string): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/permissions/${permission}`, { optionId });
  }
  answer(agentId: string, sessionId: string, question: string, answers: ChatAnswer[]): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/sessions/${sessionId}/questions/${question}`, { answers });
  }
  /** Put a message that waits for the agent back in the box of its thread, before what is written there. */
  async takeBackWaiting(agentId: string, sessionId: string, id: string): Promise<void> {
    const shown = this.state.agents.find((agent) => agent.id === agentId)?.waitingMessages?.find((message) => message.id === id);
    const taken = await this.attempt((link) => this.post<Partial<PhoneTakenBack>>(link, `/api/agents/${agentId}/sessions/${sessionId}/waiting/${id}/take-back`));
    if (taken === null) return;
    const box = chatKey(agentId, sessionId);
    // Where the answer was lost, the computer says only that it did this. The words are then those that the page showed.
    this.write(box, afterFailedSend(taken.text ?? shown?.text ?? "", this.state.drafts[box] ?? ""));
    const lost = filesLeftWords(taken.files ?? shown?.files ?? []);
    if (lost !== null) this.tell(lost);
    else if (taken.text === undefined) this.tell("Your message is in the box again. The end of a long message is possibly missing.");
  }
  stopReply(agentId: string, sessionId: string): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/sessions/${sessionId}/cancel`);
  }
  settle(agentId: string, sessionId: string): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/sessions/${sessionId}/settle`);
  }
  run(agentId: string, what: "start" | "stop"): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/${what}`);
  }
  async runJob(group: string, id: string): Promise<boolean> {
    const runs = await this.did(`/api/jobs/${id}/run`);
    await this.readJobs(group);
    return runs;
  }
  /** Switched twice to the same side, a job is as after one time, so this needs no id. */
  async switchJob(group: string, id: string, on: boolean): Promise<void> {
    await this.attempt((link) => link.call("PUT", `/api/jobs/${id}/switch`, { on }));
    await this.readJobs(group);
  }
}

/** Whether something happened in a thread since the person saw it. A thread that works tells that by itself. */
export function isNews(thread: PhoneThread, seen: Record<string, number>): boolean {
  if (thread.state.settled || thread.state.reason === "working" || seen[FIRST] === undefined) return false;
  return thread.lastActiveAt > Math.max(seen[FIRST], seen[thread.sessionId] ?? 0);
}

/** Remove what a browser kept of the choices: of every session, or of all but the one that is signed in now. */
export function forgetChoices(storage: Storage, but?: string): void {
  try {
    const names = Array.from({ length: storage.length }, (_, at) => storage.key(at));
    for (const name of names) if (name?.startsWith("catervas-desk/") && !(but && name.startsWith(`catervas-desk/${but}/`))) storage.removeItem(name);
  } catch {
    // The browser keeps nothing.
  }
}

/** One part of what the desk knows. `part` must give a part that is there, never a new object. */
export function useDesk<T>(desk: Desk, part: (state: DeskState) => T): T {
  const read = () => part(desk.get());
  return useSyncExternalStore(desk.listen, read, read);
}
