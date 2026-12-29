import { useSyncExternalStore } from "react";
import type { ChatAnswer, StoredEvent } from "@catervas/core";
import { ComputerLink, RemoteError, beginSignIn, computersOf, finishSignIn, leaveAccount, makeSecret, pairWith, readPairing, toBase64url, type Ask, type Connect, type LinkState, type LiveMessage, type PairAsk, type PairedComputer, type PhoneAccount, type PhoneAgent, type PhoneArtifact, type PhoneCommands, type PhoneGroup, type PhoneJob, type PhonePlan, type PhoneProgram, type PhoneReading, type PhoneTakenBack } from "@catervas/remote";
import { underAnotherKey, withAccountComputers, withComputer, type Held, type Keychain } from "./computers";
import { filesLeftWords, mergeEvents, type PhoneThread } from "./words";

export type { PhoneThread };

/** What the person chose last on one computer: ids only, so nothing of a workspace is written to the phone. */
export interface Choices {
  space: string | null;
  /** The agent of the message box on the first screen, for each workspace. */
  agents: Record<string, string>;
}
export interface ChoiceStore {
  read(computer: string): Promise<Choices | null>;
  write(computer: string, choices: Choices): Promise<void>;
}
const NO_CHOICES: Choices = { space: null, agents: {} };

export interface Chat {
  events: StoredEvent[];
  /** Whether the computer has older turns than these. */
  more: boolean;
  loading: boolean;
  /** Whether its latest turns were read. Live events alone are never the whole thread. */
  read: boolean;
}

export interface State {
  /** False until the keychain was read. */
  ready: boolean;
  /** The Catervas account this phone is signed in to, or null. */
  account: PhoneAccount | null;
  computers: PairedComputer[];
  /** The id of the computer on the screen. */
  current: string | null;
  link: LinkState;
  /** True once the lists of the computer on the screen came. */
  loaded: boolean;
  groups: PhoneGroup[];
  agents: PhoneAgent[];
  threads: Record<string, PhoneThread[]>;
  chats: Record<string, Chat>;
  /** The agent programs of the computer. Null until they came. */
  programs: PhoneProgram[] | null;
  /** The Catervas on the computer is from before phones could do more than talk to agents. */
  older: boolean;
  /** What the "/" menu shows, by thread, or by agent where no thread is open. */
  commands: Record<string, PhoneCommands>;
  /** By agent. */
  plans: Record<string, PhonePlan>;
  /** By workspace. */
  artifacts: Record<string, PhoneArtifact[]>;
  jobs: Record<string, PhoneJob[]>;
  /** The person's words on their way to a thread, shown there at once. */
  sending: { key: string; text: string; after: number } | null;
  choices: Choices;
  /** What did not work, for the person, until they close it. */
  problem: string | null;
}

const EMPTY = { link: "connecting" as LinkState, loaded: false, groups: [], agents: [], threads: {}, chats: {}, sending: null, choices: NO_CHOICES, programs: null, older: false, commands: {}, plans: {}, artifacts: {}, jobs: {} };
const NEW_CHAT: Chat = { events: [], more: false, loading: true, read: false };
/** How many threads stay ready in memory, so that going back to one shows it at once. */
const KEPT_CHATS = 8;
/** How long an agent may take to start. */
const STARTS_MS = 30_000;
/** The news of one thread: the thread as it is now, null when it is gone, or nothing from an older computer. */
type ThreadNews = { agentId: string; sessionId: string; thread?: PhoneThread | null };
const withNews = (list: PhoneThread[], { agentId, sessionId, thread }: ThreadNews): PhoneThread[] => [
  ...list.filter((each) => each.sessionId !== sessionId || each.agentId !== agentId),
  ...(thread ? [thread] : []),
];
/** How long after the news of a thread the whole list is read, one time for all news until then. */
const WHOLE_LIST_MS = 60_000;

/** The longest that the lists of threads wait for the thread on the screen. */
const FIRST_MS = 5_000;
const chatKey = (agentId: string, sessionId: string) => `${agentId}/${sessionId}`;

/**
 * What the app knows, held in memory only: a phone that is lost shows no conversation, because it keeps none. One
 * computer is on the screen at a time, and only that one is connected.
 */
export class Phone {
  private state: State = { ready: false, account: null, computers: [], current: null, problem: null, ...EMPTY };
  private readonly listeners = new Set<() => void>();
  private link: ComputerLink | null = null;
  private awake = true;
  /** The chat on the screen, whose agent is followed. */
  private open: { agentId: string; sessionId: string } | null = null;
  private readonly stale = new Map<string, ReturnType<typeof setTimeout>>();
  private subscribed: { agentId: string; done: () => void } | null = null;
  /** Histories that are read at this moment. */
  private readonly reading = new Set<string>();
  /** The keychain could not be read, so nothing may be written over what it holds. */
  private locked = false;

  constructor(
    private readonly keychain: Keychain,
    private readonly connect: Connect,
    /** Where this phone signs in, how it opens the browser for it, and how it asks the account service. */
    private readonly service: { accounts: string; returnTo: string; open: (url: string) => Promise<string | null>; ask: Ask },
    private readonly choiceStore: ChoiceStore = { read: async () => null, write: async () => undefined },
  ) {}

  readonly get = (): State => this.state;
  readonly listen = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(change: Partial<State>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  async begin(): Promise<void> {
    if (this.state.ready) return;
    try {
      await this.unlock();
    } catch {
      this.locked = true;
      this.set({ problem: "This phone's keychain could not be read. Close the app and open it again." });
    }
    this.set({ ready: true });
  }

  private async unlock(): Promise<void> {
    const { account, computers } = await this.keychain.read();
    this.locked = false;
    this.set({ account, computers });
    if (computers[0]) this.show(computers[0].id);
    void this.findComputers();
  }

  /** The computers that are there must be known first, or a new one would be written in their place. */
  private async unlocked(): Promise<void> {
    if (!this.locked) return;
    await this.unlock().catch(() => {
      throw new RemoteError(500, "This phone's keychain could not be read. Close the app and open it again.");
    });
  }

  /**
   * Change what the keychain holds. The changes run one after another, and each is made from what is there when its
   * turn comes, so that two that overlap never undo each other. Null leaves everything as it is.
   */
  private keep(change: (now: Held) => Partial<Held> | null): Promise<void> {
    const turn = this.changes.then(async () => {
      const now = { account: this.state.account, computers: this.state.computers };
      const next = change(now);
      if (next === null) return;
      await this.keychain.write({ ...now, ...next });
      this.set(next);
    });
    this.changes = turn.catch(() => undefined);
    return turn;
  }
  private changes: Promise<void> = Promise.resolve();

  /** Sign in to the person's account in the phone's browser. False when the person closed it. */
  async signIn(me: { name: string; platform: PairAsk["platform"] }): Promise<boolean> {
    await this.unlocked();
    const begun = beginSignIn(this.service.accounts, me, this.service.returnTo);
    const back = await this.service.open(begun.url);
    if (back === null) return false;
    const account = await finishSignIn(begun, back, this.service.ask);
    const { account: before } = this.state;
    try {
      await this.keep((now) => ({ account, computers: now.computers.filter((each) => each.phone !== now.account?.phone) }));
    } catch (error) {
      // The phone could not keep its keys, so it does not stay in the account either.
      void leaveAccount(account, this.service.ask);
      throw error;
    }
    if (before) void leaveAccount(before, this.service.ask);
    await this.findComputers();
    return true;
  }

  /** Sign this phone out. Its keys are gone from the phone either way, and computers paired with a code stay. */
  async signOut(): Promise<void> {
    const { account } = this.state;
    if (!account) return;
    await this.dropAccount(account);
    await leaveAccount(account, this.service.ask);
  }

  private async dropAccount(account: PhoneAccount): Promise<void> {
    await this.keep((now) => (now.account?.phone === account.phone ? { account: null, computers: now.computers.filter((each) => each.phone !== account.phone) } : null));
    this.showOneOf();
  }

  /** Show a computer that is there, when the one on the screen left. */
  private showOneOf(): void {
    const { computers, current } = this.state;
    if (!computers.some((each) => each.id === current) && (current !== null || computers.length > 0)) this.show(computers[0]?.id ?? null);
  }

  /**
   * Ask the account which computers it has now. A computer that signed in a moment ago shows by itself, and one that
   * left goes. Without an answer, the phone keeps what it knows.
   */
  async findComputers(): Promise<void> {
    const { account } = this.state;
    if (!account || this.finding) return;
    this.finding = true;
    try {
      const found = await computersOf(account, this.service.ask);
      await this.keep((now) => {
        if (now.account?.phone !== account.phone) return null;
        const computers = withAccountComputers(now.computers, account, found);
        return JSON.stringify(computers) === JSON.stringify(now.computers) ? null : { computers };
      });
      this.showOneOf();
    } catch (error) {
      if (error instanceof RemoteError && error.status === 401 && this.state.account === account) {
        await this.dropAccount(account).catch(() => undefined);
        this.set({ problem: "This phone was signed out of your Catervas account. Sign in again." });
      }
    } finally {
      this.finding = false;
    }
  }
  private finding = false;

  async pair(text: string, me: { name: string; platform: PairAsk["platform"] }): Promise<void> {
    await this.unlocked();
    const code = readPairing(text);
    const known = code && underAnotherKey(this.state.computers, { computer: code.computer, key: toBase64url(code.key) });
    if (known) throw new RemoteError(409, `This code is not from ${known}, although it uses its number. If you set up Catervas anew there, remove ${known} from this phone first.`);
    const computer = await pairWith(text, me, this.connect);
    await this.keep((now) => ({ computers: withComputer(now.computers, computer) }));
    this.show(computer.id);
  }

  /** Forget a computer on this phone. The computer still lists the phone until the person removes it there. */
  async forget(id: string): Promise<void> {
    await this.keep((now) => ({ computers: now.computers.filter((each) => each.id !== id) }));
    this.showOneOf();
  }

  show(id: string | null): void {
    this.link?.stop();
    this.link = null;
    this.open = null;
    for (const timer of this.stale.values()) clearTimeout(timer);
    this.stale.clear();
    this.kept.clear();
    this.set({ current: id, ...EMPTY });
    const computer = this.state.computers.find((each) => each.id === id);
    if (!computer) return;
    void this.choiceStore.read(computer.id).then(
      // A choice made meanwhile is newer than the one that was kept.
      (choices) => choices && this.state.current === id && this.state.choices === NO_CHOICES && this.set({ choices }),
      () => undefined,
    );
    const link = new ComputerLink(computer, {
      connect: this.connect,
      onState: (state) => {
        if (this.link !== link) return;
        this.set({ link: state });
        if (state === "online") void this.load();
        // The account says whether the computer left, the phone was signed out, or neither.
        else if (state === "removed") void this.findComputers();
      },
      onLive: (message) => {
        if (this.link === link) this.hear(message);
      },
    });
    this.link = link;
    if (this.awake) link.start();
  }

  /** The app came to the screen or left it. A phone in a pocket holds no connection. */
  wakeful(awake: boolean): void {
    if (awake === this.awake) return;
    this.awake = awake;
    if (awake) {
      this.link?.start();
      void this.findComputers();
    } else this.link?.stop();
  }

  retry(): void {
    // A link that was refused does not try again by itself. The person can ask it to, such as when phones are on again.
    if (this.state.link !== "removed") return this.link?.wake();
    const { open } = this;
    this.show(this.state.current);
    if (open) void this.openChat(open.agentId, open.sessionId);
  }

  closeProblem(): void {
    this.set({ problem: null });
  }

  /** Show a workspace, and remember it for the next time. */
  chooseSpace(space: string): void {
    this.choose({ ...this.state.choices, space });
  }

  chooseAgent(space: string, agentId: string): void {
    this.choose({ space, agents: { ...this.state.choices.agents, [space]: agentId } });
  }

  private choose(choices: Choices): void {
    const { current } = this.state;
    this.set({ choices });
    if (current) void this.choiceStore.write(current, choices).catch(() => undefined);
  }

  /** Do something for the person, and tell them when it did not work. */
  private async attempt<T>(action: (link: ComputerLink) => Promise<T>): Promise<T | null> {
    const { link } = this;
    try {
      if (!link) throw new RemoteError(503, "Add a computer first.");
      return await action(link);
    } catch (error) {
      this.set({ problem: error instanceof RemoteError ? error.message : "That did not work. Try again." });
      return null;
    }
  }

  private async load(): Promise<void> {
    const { link } = this;
    if (!link) return;
    // The link follows its agent again now, and then it is read (hear), also when the last try ended with the connection.
    const key = this.open && chatKey(this.open.agentId, this.open.sessionId);
    const chat = key && this.state.chats[key];
    if (key && chat && !chat.read) this.set({ chats: { ...this.state.chats, [key]: { ...chat, loading: true } } });
    try {
      const [groups, agents] = await Promise.all([link.call<PhoneGroup[]>("GET", "/api/groups"), link.call<PhoneAgent[]>("GET", "/api/agents")]);
      if (this.link !== link) return;
      this.set({ groups, agents, loaded: true });
      await this.openIsRead();
      if (this.link !== link) return;
      void this.readSetup(link);
      await Promise.all(groups.map((group) => this.readThreads(group.id)));
      // A thread that was opened while the computer was away.
      await this.readOpen();
    } catch {
      // The connection ended meanwhile. The next one reads everything again.
    }
  }

  /**
   * Until the thread on the screen is read, or cannot be. On a slow line one answer waits for another, and the lists of
   * threads are by far the longest, so the thread would stand behind them. With no thread to read, nothing waits.
   */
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

  /** What the screens beside the threads showed before is read again, because it changed unheard while the phone was away. */
  private async readSetup(link: ComputerLink): Promise<void> {
    try {
      const programs = await link.call<PhoneProgram[]>("GET", "/api/harnesses");
      if (this.link === link) this.set({ programs, older: false });
    } catch (error) {
      // A computer that does not know the question answers as it does to every call that a phone may not make.
      if (this.link === link && error instanceof RemoteError && error.status === 403) this.set({ older: true });
      return;
    }
    const { plans, artifacts, jobs } = this.state;
    for (const agent of Object.keys(plans)) void this.readPlan(agent);
    for (const group of Object.keys(artifacts)) void this.readArtifacts(group);
    for (const group of Object.keys(jobs)) void this.readJobs(group);
  }

  /** Read one list or state for a screen. Without an answer, what is there stays: the next connection reads it again. */
  private async read<K extends "plans" | "artifacts" | "jobs">(what: K, id: string, path: string): Promise<void> {
    const { link } = this;
    const answer = await link?.call<State[K][string]>("GET", path).catch(() => null);
    if (answer && this.link === link) this.set({ [what]: { ...this.state[what], [id]: answer } } as Partial<State>);
  }
  readonly readPlan = (agent: string): Promise<void> => this.read("plans", agent, `/api/agents/${agent}/plan`);
  readonly readArtifacts = (group: string): Promise<void> => this.read("artifacts", group, `/api/groups/${group}/artifacts`);
  readonly readJobs = (group: string): Promise<void> => this.read("jobs", group, `/api/groups/${group}/jobs`);

  /** The lists of threads on their way, each with the news that came meanwhile, which the list possibly does not hold. */
  private readonly listReads = new Set<{ groupId: string; news: ThreadNews[] }>();

  private async readThreads(groupId: string): Promise<void> {
    const reading = { groupId, news: [] as ThreadNews[] };
    this.listReads.add(reading);
    const read = await this.link?.call<{ threads: PhoneThread[] }>("GET", `/api/groups/${groupId}/threads`).catch(() => null);
    this.listReads.delete(reading);
    if (read) this.set({ threads: { ...this.state.threads, [groupId]: reading.news.reduce(withNews, read.threads) } });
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
          this.set({ chats: { ...this.state.chats, [key]: { ...chat, events: mergeEvents(chat.events, [{ seq: stored.seq, sessionId: stored.sessionId, ts: stored.ts, event: stored.event }]) } } });
          this.arrived(key);
        }
        return;
      }
      case "subscribed":
        if (this.subscribed?.agentId === message.agentId) this.subscribed?.done();
        else if (this.open?.agentId === message.agentId) void this.readOpen();
        return;
      case "gap": {
        // The phone was away for so long that its open thread is read afresh, once the agent is followed again.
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
      case "removed":
        this.readThreadsOf(this.state.agents.find((each) => each.id === message.agentId)?.groupId);
        this.set({ agents: this.state.agents.filter((each) => each.id !== message.agentId) });
        return;
      case "groups":
        this.set({ groups: message.groups as PhoneGroup[] });
        return;
      case "plan": {
        const agent = message.agentId as string;
        if (this.state.plans[agent]) this.soon(`plan ${agent}`, () => this.readPlan(agent));
        return;
      }
      case "artifacts": {
        const group = message.groupId as string;
        if (this.state.artifacts[group]) this.soon(`artifacts ${group}`, () => this.readArtifacts(group));
        return;
      }
      case "jobs":
        for (const group of Object.keys(this.state.jobs)) this.soon(`jobs ${group}`, () => this.readJobs(group));
        return;
      case "threads": {
        const news = message as unknown as ThreadNews & { groupId: string };
        const { groupId } = news;
        const list = this.state.threads[groupId];
        if (news.thread === undefined || !list) {
          // Without the thread in the news, as from an older computer, the list is read, at most once a second.
          this.readThreadsSoon(groupId);
          return;
        }
        for (const read of this.listReads) if (read.groupId === groupId) read.news.push(news);
        this.set({ threads: { ...this.state.threads, [groupId]: withNews(list, news) } });
        // A change that gave no news shows with the whole list, once a minute while there is news.
        this.soon(`${groupId} whole`, () => this.readThreads(groupId), WHOLE_LIST_MS);
      }
    }
  }

  /** Read something again after a change, one time for all changes that come close together. */
  private soon(what: string, read: () => Promise<void>, wait = 300): void {
    if (this.stale.has(what)) return;
    this.stale.set(
      what,
      setTimeout(() => {
        this.stale.delete(what);
        void read();
      }, wait),
    );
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
  /** Counts the openings of a thread. An answer to a question from an earlier one would leave a hole. */
  private opening = 0;
  /** The events of the threads that were open last, the newest last. In memory only, as everything here. */
  private readonly kept = new Map<string, StoredEvent[]>();

  /** The person's words are in the thread now, so the copy that was shown meanwhile goes. */
  private arrived(key: string): void {
    const { sending, chats } = this.state;
    if (sending?.key !== key) return;
    if (chats[key]?.events.some(({ seq, event }) => seq > sending.after && event.type === "message.delta" && event.role === "user")) this.set({ sending: null });
  }

  older(agentId: string, sessionId: string): void {
    const chat = this.state.chats[chatKey(agentId, sessionId)];
    if (chat?.read && chat.more && !chat.loading && chat.events[0]) void this.readHistory(agentId, sessionId, chat.events[0].seq);
  }

  private async readHistory(agentId: string, sessionId: string, before: number | null): Promise<void> {
    const key = chatKey(agentId, sessionId);
    const { opening } = this;
    const mark = `${opening} ${key}`;
    if (this.reading.has(mark)) return;
    this.reading.add(mark);
    const update = (change: Partial<Chat>) => {
      const chat = this.state.chats[key];
      if (chat) this.set({ chats: { ...this.state.chats, [key]: { ...chat, ...change } } });
    };
    update({ loading: true });
    const read = await this.attempt((link) => link.call<{ events: StoredEvent[]; more: boolean }>("GET", `/api/agents/${agentId}/sessions/${sessionId}/history${before === null ? "" : `?before=${before}`}`));
    this.reading.delete(mark);
    if (opening !== this.opening) return;
    if (read) {
      const have = this.state.chats[key]?.events ?? [];
      // The latest turns take the place of what was kept from before: events between the two would be missing unseen.
      const first = read.events[0]?.seq;
      const events = mergeEvents(before === null && first !== undefined ? have.filter((each) => each.seq >= first) : have, read.events);
      update({ events, more: read.more, loading: false, read: true });
      this.arrived(key);
    } else update({ loading: false });
  }

  /** Send a message. True when the computer took it, so that the words stay in the box otherwise. */
  async send(agentId: string, sessionId: string, text: string): Promise<boolean> {
    // The same words sent again after a lost answer are the same message, which the computer takes once.
    const same = this.unsent?.sessionId === sessionId && this.unsent.text === text ? this.unsent : { sessionId, text, once: toBase64url(makeSecret()), after: this.state.chats[chatKey(agentId, sessionId)]?.events.at(-1)?.seq ?? 0 };
    this.unsent = same;
    const key = chatKey(agentId, sessionId);
    // `after` is from the first try, because the computer possibly took the words then.
    this.set({ sending: { key, text, after: same.after } });
    const sent = (await this.attempt((link) => link.call("POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text }, same.once))) !== null;
    if (sent) {
      this.unsent = null;
      this.arrived(key);
    } else if (this.state.sending?.key === key) this.set({ sending: null });
    return sent;
  }
  private unsent: { sessionId: string; text: string; once: string; after: number } | null = null;

  /** Read the commands for the "/" menu. Null, and no problem to tell, when the computer cannot give them. */
  async readCommands(agentId: string, sessionId: string | null): Promise<PhoneCommands | null> {
    const { link } = this;
    const path = sessionId === null ? `/api/agents/${agentId}/commands` : `/api/agents/${agentId}/sessions/${sessionId}/commands`;
    const read = (await link?.call<PhoneCommands>("GET", path).catch(() => null)) ?? null;
    if (read && this.link === link) this.set({ commands: { ...this.state.commands, [chatKey(agentId, sessionId ?? "")]: read } });
    return read;
  }

  /** Choose the model or the effort of one thread. True when the computer did it. */
  async chooseOption(agentId: string, sessionId: string, what: "model" | "effort", value: string): Promise<boolean> {
    const read = await this.attempt((link) => link.call<PhoneCommands>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/choice`, { what, value }));
    if (read) this.set({ commands: { ...this.state.commands, [chatKey(agentId, sessionId)]: read } });
    return read !== null;
  }

  /** Take back a message that waits for the agent. Gives its words for the message box, or null when it did not work. */
  async takeBackWaiting(agentId: string, sessionId: string, id: string): Promise<string | null> {
    const taken = await this.attempt((link) => link.call<PhoneTakenBack>("POST", `/api/agents/${agentId}/sessions/${sessionId}/waiting/${id}/take-back`));
    if (taken === null) return null;
    const lost = filesLeftWords(taken.files);
    if (lost !== null) this.set({ problem: lost });
    return taken.text;
  }

  stopReply(agentId: string, sessionId: string): Promise<unknown> {
    return this.attempt((link) => link.call("POST", `/api/agents/${agentId}/sessions/${sessionId}/cancel`));
  }

  /** Begin a thread. A stopped agent is started for it, as the dashboard does when the person writes to one. */
  async newThread(agentId: string): Promise<string | null> {
    return (
      await this.attempt(async (link) => {
        const stateOf = () => this.state.agents.find((each) => each.id === agentId)?.state;
        if (stateOf() !== "running") {
          if (stateOf() !== "starting") await link.call("POST", `/api/agents/${agentId}/start`);
          for (const end = Date.now() + STARTS_MS; stateOf() !== "running"; await new Promise((resolve) => setTimeout(resolve, 100))) {
            if (Date.now() > end || stateOf() === "failed") throw new RemoteError(409, "The agent did not start. Try again, or look at it on your computer.");
          }
        }
        return link.call<{ id: string }>("POST", `/api/agents/${agentId}/sessions`);
      })
    )?.id ?? null;
  }

  /** Do something whose answer says nothing more. True when the computer did it. */
  private async did(path: string, body?: unknown): Promise<boolean> {
    return (await this.attempt(async (link) => (await link.call("POST", path, body), true))) === true;
  }

  approve(agentId: string, permission: string, optionId: string): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/permissions/${permission}`, { optionId });
  }

  answer(agentId: string, sessionId: string, question: string, answers: ChatAnswer[]): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/sessions/${sessionId}/questions/${question}`, { answers });
  }

  settle(agentId: string, sessionId: string): Promise<boolean> {
    return this.did(`/api/agents/${agentId}/sessions/${sessionId}/settle`);
  }

  /** Make a workspace with its agent, and show it. The agent starts once it is signed in. */
  async newWorkspace(name: string, colour: string, program: string): Promise<PhoneGroup | null> {
    // Pressed again after a lost answer, it is the same workspace.
    const body = { name, colour, program };
    const key = JSON.stringify(body);
    const once = this.making?.key === key ? this.making.once : toBase64url(makeSecret());
    this.making = { key, once };
    const group = await this.attempt((link) => link.call<PhoneGroup>("POST", "/api/new-workspace", body, once));
    if (!group) return null;
    this.making = null;
    if (!this.state.groups.some((each) => each.id === group.id)) this.set({ groups: [...this.state.groups, group] });
    this.chooseSpace(group.id);
    return group;
  }
  private making: { key: string; once: string } | null = null;

  /** One step of an agent's sign-in to its plan. The answer says how the sign-in stands. */
  private async plan(agent: string, step: "sign-in" | "code" | "stop", body?: unknown): Promise<boolean> {
    const plan = await this.attempt((link) => link.call<PhonePlan>("POST", `/api/agents/${agent}/plan/${step}`, body));
    if (plan) this.set({ plans: { ...this.state.plans, [agent]: plan } });
    return plan !== null;
  }
  signInPlan = (agent: string): Promise<boolean> => this.plan(agent, "sign-in");
  sendPlanCode = (agent: string, code: string): Promise<boolean> => this.plan(agent, "code", { code });
  stopPlan = (agent: string): Promise<boolean> => this.plan(agent, "stop");

  /** Read one artifact. Null when it is gone, or too large for a phone. */
  async artifact(group: string, id: string): Promise<PhoneReading | null> {
    return (await this.link?.call<PhoneReading>("GET", `/api/groups/${group}/artifacts/${id}`).catch(() => null)) ?? null;
  }

  async switchJob(group: string, id: string, on: boolean): Promise<void> {
    await this.attempt((link) => link.call("PUT", `/api/jobs/${id}/switch`, { on }));
    await this.readJobs(group);
  }

  async runJob(group: string, id: string): Promise<boolean> {
    const runs = await this.did(`/api/jobs/${id}/run`);
    await this.readJobs(group);
    return runs;
  }

  run(agentId: string, what: "start" | "stop"): Promise<unknown> {
    return this.attempt((link) => link.call("POST", `/api/agents/${agentId}/${what}`));
  }
}

export function usePhone(phone: Phone): State {
  return useSyncExternalStore(phone.listen, phone.get, phone.get);
}

/**
 * One part of what the phone knows. A reply changes the thread on the screen many times a second, and what shows only
 * this part, such as the sidebar, is not drawn again for it. `part` must give a part that is there, never a new object.
 */
export function usePart<T>(phone: Phone, part: (state: State) => T): T {
  const read = () => part(phone.get());
  return useSyncExternalStore(phone.listen, read, read);
}
