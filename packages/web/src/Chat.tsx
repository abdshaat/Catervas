import { Answers } from "./Answers";
import { otherAgentsOf } from "./betweenAgentsLogic";
import { BackToSender, HandedLine, UseInThread } from "./BetweenAgents";
import { AskedFields, AskedWarnings, AskedWhat, AskedWhy } from "./AskedStep";
import { AutomaticNotice } from "./AutomaticMessages";
import { mailHistoryLine } from "./mailHistory";
import { conversationNote } from "./agentWords";
import { ArrowUp, Check, Plus, ChevronRight, CircleAlert, CornerDownRight, LoaderCircle, Mic, Pencil, Square, TriangleAlert, X, ArrowDown } from "lucide-react";
import { isJobQuestion, jobAnswerWords, jobQuestionParts } from "./jobAnswers";
import { JobQuestion } from "./JobQuestion";
import { ChatQuestions } from "./ChatQuestions";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { acceptedExtensions, acceptedKinds, attachmentKind, attachmentSize, isCommandText, type NotedAttachment, type StoredEvent, MODEL_SOURCE_INFO } from "@catervas/core";
import { allUploaded, chooseFiles, dragHoldsFiles, droppedFiles, takeBack, uploadChosen, type Attached } from "./attach";
import { AttachedFiles, FileChip, GivenFileCard } from "./FileChip";
import { FileChanges } from "./FileChanges";
import { rowLine } from "./stepRow";
import { Working } from "./Working";
import { ChangedItemCard, OutsideLinkCard } from "./ChangedItemCard";
import { ChatPanel, panelHasContent, useConversationOverview } from "./ChatPanel";
import { SubagentBadge, SubagentLine, SubagentThread } from "./SubagentThread";
import { savedBy } from "./failedTools";
import { ProjectRepositoryLine } from "./ProjectRepository";
import { PullRequestView } from "./PullRequestChanges";
import { outputText, subagentsOf, type Subagent } from "./subagents";
import { conversationPulls, threadOf as findThread } from "./threadsLogic";
import { choosePanel, panelAvailable, showSubagentStart, subagentsWorking, usePanelChoice } from "./chatPanelChoice";
import type { AgentView, SessionView } from "@catervas/daemon";
import {
  afterFailedSend,
  answeredBy,
  answeredMessage,
  buildTranscript,
  refusedMessage,
  sameItem,
  type ChatItem,
} from "./chatLogic";
import { Chooser } from "./Chooser";
import { Markdown } from "./Markdown";
import { usePastedFiles } from "./pastedFiles";
import { useSlashMenu } from "./SlashMenu";
import { useVoiceInput, type VoiceInput } from "./speech";
import { threadEvents } from "./arrivedEvents";
import { historyKey } from "./history";
import { useLatestRows } from "./latestRows";
import { messageRow, MessageTree, roomAtTop } from "./MessageTree";
import { hasRow, rowOf } from "./messageTreeLogic";
import { takeSuggestion } from "./firstUseLogic";
import { boxTextFor, chatDraftKey, keepChatDraft, readChatDraft, type BoxText } from "./chatDrafts";
import { firstMessage, keepFirstMessage } from "./firstMessage";
import { store, useCatervas } from "./store";
import { waitsFor } from "./phoneWords";
import type { WaitingCard } from "./waitingLogic";
import { choiceWarning, NEVER_ASKS } from "./modeWords";
import { canWrite } from "./agentState";
import { clock, HOLD_MS, insertSpoken, isShortcut, keepToldWhereVoiceGoes, SHORTCUT, toldWhereVoiceGoes, WHERE_VOICE_GOES } from "./voice";
import { Button, Cato, Seal, StatusPill, type Status } from "./ui";
import { ConnectModel, useNeedsModel } from "./ConnectModel";

/** How close to the top of the messages held the reader must come for earlier ones to be fetched. */
const EARLIER_WITHIN_PX = 240;

export function Chat({
  agent,
  sessions,
  sessionId,
  events: agentEvents,
  embedded = false,
}: {
  agent: AgentView;
  sessions: SessionView[];
  sessionId: string | null;
  events: StoredEvent[];
  /**
   * Shown inside another page, as New job on the Schedule page does: without the panel beside the chat, which that
   * page's own column takes the place of, and without the choices of the agent's conversations.
   */
  embedded?: boolean;
}) {
  const own = useRef<StoredEvent[]>([]);
  const events = (own.current = threadEvents(agentEvents, sessionId, own.current));
  // The conversation's thread, once the threads of the agent's workspace were read: its requests head the panel.
  const threadLists = useCatervas().threads;
  const requestThread = findThread(agent.group ? threadLists[agent.group.id] : undefined, agent.id, sessionId);
  // The other agents of the workspace, and which of them got work from this thread, for the lines under a reply that names one.
  const { agents } = useCatervas();
  const others = useMemo(() => {
    const handed = new Set(requestThread?.handed?.map((work) => work.agentId));
    return requestThread ? otherAgentsOf(agents, agent).map((other) => ({ name: other.name, handed: handed.has(other.id) })) : [];
  }, [agents, agent, requestThread]);
  const othersKey = JSON.stringify(others);
  const transcript = useMemo(
    () => (sessionId ? buildTranscript(events, sessionId, undefined, others) : { items: [], busy: false, since: null }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by what they hold: the lists are made anew with each news of an agent.
    [events, sessionId, othersKey],
  );
  const lastReply = transcript.busy ? undefined : transcript.items.findLast((item) => item.kind === "assistant" || item.kind === "user");
  const submitting = useCatervas().submitting[chatDraftKey(agent.id, sessionId)];
  const failed = useCatervas().failedThreads[sessionId ?? ""];
  const session = sessions.find((candidate) => candidate.id === sessionId);
  // The panel beside the chat: what the conversation made and used, and the steps of the latest reply.
  const overview = useConversationOverview(agent.id, sessionId, transcript.busy, events);
  // A conversation with a request opens the panel even before a step; an empty one keeps the width for its welcome.
  const showPanel = !embedded && sessionId !== null && (panelHasContent(transcript.items, overview) || (requestThread?.requests.length ?? 0) > 0);
  const pulls = useMemo(() => (session ? conversationPulls(requestThread, session) : []), [requestThread, session]);
  const panel = usePanelChoice();
  // The subagents the agent started, and the one whose thread is open beside the chat (owner, 15 December 2026).
  const subagents = useMemo(
    () => (sessionId ? subagentsOf(events, sessionId, transcript.busy, session?.waitingForResult ?? false) : []),
    [events, sessionId, transcript.busy, session?.waitingForResult],
  );
  const subagentById = useMemo(() => new Map(subagents.map((subagent) => [subagent.id, subagent])), [subagents]);
  const [threadOf, setThreadOf] = useState<{ key: string; id: string } | null>(null);
  const conversationKey = `${agent.id}:${sessionId ?? ""}`;
  const thread = !embedded && threadOf?.key === conversationKey ? (subagentById.get(threadOf.id) ?? null) : null;
  // The pull request whose changes are open there instead. The place beside the chat holds one of the two.
  const [changesOf, setChangesOf] = useState<{ key: string; url: string } | null>(null);
  const openedChanges = !embedded && thread === null && changesOf?.key === conversationKey ? changesOf.url : null;
  const openThread = useCallback((id: string) => {
    setChangesOf(null);
    setThreadOf({ key: conversationKey, id });
  }, [conversationKey]);
  const openChanges = (url: string) => {
    setThreadOf(null);
    setChangesOf({ key: conversationKey, url });
  };
  const closeThread = useCallback(() => {
    setThreadOf(null);
    setChangesOf(null);
  }, []);
  const beside = thread !== null || openedChanges !== null;
  const panelShown = showPanel && panel.open;
  // A subagent that starts while the person watches opens the panel on a wide screen, and the Progress button counts
  // those at work (owner, 16 December 2026: subagents show in Progress, not in the chat).
  const working = subagents.filter((subagent) => subagent.state === "working");
  const seenWorking = useRef<{ key: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (embedded) return;
    const ids = new Set(working.map((subagent) => subagent.id));
    const before = seenWorking.current?.key === conversationKey ? seenWorking.current.ids : null;
    seenWorking.current = { key: conversationKey, ids };
    if (before !== null && [...ids].some((id) => !before.has(id))) showSubagentStart();
  }, [working.map((subagent) => subagent.id).join(" "), conversationKey, embedded]);
  useEffect(() => {
    if (embedded) return;
    subagentsWorking(working.length);
    return () => subagentsWorking(0);
  }, [working.length, embedded]);
  // The Progress button above the chat opens the panel; below a very wide screen it takes the thread's place.
  const panelWasOpen = useRef(panel.open);
  useEffect(() => {
    const opened = panel.open && !panelWasOpen.current;
    panelWasOpen.current = panel.open;
    if (opened && typeof window !== "undefined" && typeof window.matchMedia === "function" && !window.matchMedia("(min-width: 1536px)").matches) closeThread();
  }, [panel.open]);
  // The bar above the chat shows a Progress button that opens the panel again, once there is something for it.
  useEffect(() => {
    if (embedded) return;
    panelAvailable(showPanel);
    return () => panelAvailable(false);
  }, [showPanel, embedded]);
  // Files can be attached for a stopped agent too: they wait in Catervas, and the message that names them wakes it up.
  // An agent that only runs jobs is not woken by a message, because nothing would stop it again.
  const canAttach = agent.state === "running" || !agent.jobsOnly;
  // Documents the person is attaching to the message they are writing, and a sentence about one refused.
  const [attached, setAttached] = useState<Attached[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);
  // How many dragged things are over the chat: leaving a child element counts as leaving once more.
  const [overChat, setOverChat] = useState(0);
  useEffect(() => {
    setAttached([]);
    setRefusal(null);
    setOverChat(0);
  }, [agent.id]);
  // Each file goes to Catervas on its own as soon as it is attached, and Catervas checks it then. A file it
  // refuses leaves the box, and the sentence says why.
  // The files themselves stay in the browser while the page is open, so that a message the agent refuses can
  // take its files back and upload them again.
  const fileOf = useRef(new Map<string, File>());
  const upload = (chosen: { attached: Attached; file: File }[]) => {
    const forAgent = agent.id;
    return uploadChosen(chosen, (file) => store.uploadAttachment(forAgent, file), {
      done: (key, id) => setAttached((current) => current.map((each) => (each.key === key ? { ...each, id } : each))),
      failed: (key, sentence) => {
        setAttached((current) => current.filter((each) => each.key !== key));
        setRefusal((current) => (current ? `${current} ${sentence}` : sentence));
      },
    });
  };
  const takeChosen = async (files: File[]) => {
    const { chosen, refused } = chooseFiles(files, attached);
    for (const each of chosen) fileOf.current.set(each.attached.key, each.file);
    setAttached((current) => [...current, ...chosen.map((each) => each.attached)]);
    setRefusal(refused.length > 0 ? refused.join(" ") : null);
    await upload(chosen);
  };
  // A message the agent refused, such as one not signed in, gives its files back to the box.
  const giveBack = (sent: Attached[]) => {
    const { attached: next, again } = takeBack(sent, attached, (key) => fileOf.current.get(key));
    setAttached(next);
    void upload(again);
  };
  const dropping = overChat > 0 && canAttach;
  const waitingForAnswer = transcript.items.some(
    (item) => item.kind === "permission" && item.choice === undefined && item.review === undefined,
  );
  // A conversation is read a few turns at a time: the latest when it is
  // opened, and earlier ones only when the reader goes up in it.
  const held = useCatervas().history[sessionId ? historyKey(agent.id, sessionId) : ""];
  const firstPartComing = sessionId !== null && (!held || (held.loading && held.oldest === null));
  useEffect(() => {
    if (sessionId) return store.showThread(agent.id, sessionId);
  }, [agent.id, sessionId]);
  const pinned = useRef(true);
  // A question that waits for the person is always on the page, because Waiting on you leads to it.
  const waitsForPerson = (item: ChatItem) =>
    (item.kind === "permission" && agent.pendingPermissions.some((each) => each.id === item.id)) || (item.kind === "questions" && (agent.chatQuestions ?? []).some((each) => each.id === item.id));
  const { start, showEarlier, showFrom } = useLatestRows(transcript.items, sessionId, () => pinned.current, waitsForPerson);
  const loadEarlier = () => {
    if (start > 0) showEarlier();
    else if (sessionId && held?.more && !held.loading) void store.loadEarlier(agent.id, sessionId);
  };

  const { messageAsked } = useCatervas();
  // An agent with no model shows "Connect <agent> to a model" in place of the message box. The panel stays while a key
  // is connected, through the agent's new start; "I signed in another way" closes it.
  const [, setClosed] = useState(0);
  const [connecting, setConnecting] = useState<string | null>(null);
  const needsModel = useNeedsModel(agent) || connecting === agent.id;
  const scroller = useRef<HTMLDivElement>(null);
  /** Whether the reader has scrolled up from the newest message, which shows the Newest button. */
  const [away, setAway] = useState(false);
  const toNewest = () => {
    const element = scroller.current;
    if (!element) return;
    pinned.current = true;
    setAway(false);
    element.scrollTop = element.scrollHeight;
  };
  // When the area changes height without a new message, such as when the message box grows,
  // the waiting list appears, or a phone draws the page a second time, the newest message
  // used to slip out of sight. While the reader is at the bottom, it is kept there.
  useEffect(() => {
    const element = scroller.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const keep = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight;
    });
    keep.observe(element);
    if (element.firstElementChild) keep.observe(element.firstElementChild);
    for (const child of element.children) keep.observe(child);
    return () => keep.disconnect();
  }, [sessionId]);
  /** What the list looked like after it was last drawn, to tell what a new drawing added and where. */
  const drawn = useRef<{ sessionId: string | null; row: HTMLElement | null; rowTop: number; top: number; lastUser?: number }>({
    sessionId: null,
    row: null,
    rowTop: 0,
    top: 0,
  });
  const rows = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const before = drawn.current;
    // A conversation that has just been opened starts at its newest message, and so does
    // the person's own message: what they send is always shown, even if they had scrolled up.
    const last = transcript.items[transcript.items.length - 1];
    const sentNow = last?.kind === "user" && before.sessionId === sessionId && drawn.current.lastUser !== last.key;
    if (before.sessionId !== sessionId || sentNow || submitting) {
      pinned.current = true;
      setAway(false);
    }
    if (pinned.current) {
      // Follow new output only while the reader is already at the bottom.
      element.scrollTop = element.scrollHeight;
    } else if (before.sessionId === sessionId && before.row?.isConnected) {
      // Earlier rows were put above. Keep the message the reader was looking at where it was. The row that was the first
      // one tells how far it moved, because the list also grows at its end.
      const moved = before.row.offsetTop - before.rowTop;
      if (moved !== 0) element.scrollTop += moved;
    }
    const row = rows.current?.firstElementChild as HTMLElement | null;
    drawn.current = {
      sessionId,
      row,
      rowTop: row?.offsetTop ?? 0,
      top: element.scrollTop,
      lastUser: last?.kind === "user" ? last.key : drawn.current.lastUser,
    };
  }, [transcript, sessionId, submitting, start]);

  // A press in the message tree: draw the message, fetching it first where it is not held, and put it at the top.
  const [jump, setJump] = useState<{ sessionId: string; key: number } | null>(null);
  const jumpAsked = useRef<number | null>(null);
  const goTo = (key: number) => {
    if (!sessionId) return;
    jumpAsked.current = null;
    pinned.current = false;
    setAway(true);
    setJump({ sessionId, key });
  };
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !jump) return;
    if (jump.sessionId !== sessionId) return setJump(null);
    const oldest = transcript.items[0]?.key ?? Infinity;
    const index = jump.key < oldest && held?.more ? -1 : rowOf(transcript.items, jump.key);
    if (index === -1) {
      // Each part is asked for once, so that one that does not come ends the jump.
      if (!held || held.loading) return;
      if (!held.more || held.oldest === null || jumpAsked.current === held.oldest) return setJump(null);
      jumpAsked.current = held.oldest;
      void store.loadBack(agent.id, sessionId, jump.key);
      return;
    }
    if (index < start) return showFrom(index);
    const row = messageRow(element, transcript.items[index]!.key);
    if (row) {
      element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - roomAtTop(element) - 8;
      // This move is not the reader going up, so it must not fetch earlier turns.
      drawn.current.top = element.scrollTop;
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
      setAway(!pinned.current);
    }
    setJump(null);
  }, [jump, transcript, start, held, sessionId]);

  // A search opened this chat at one of its messages, with the words that it searched.
  const askedHere = !embedded && messageAsked?.agentId === agent.id && messageAsked.sessionId === sessionId ? messageAsked : null;
  const [find, setFind] = useState<{ words: string; key: number } | null>(null);
  useEffect(() => {
    if (!askedHere || firstPartComing) return;
    setFind({ words: askedHere.words, key: askedHere.key });
    goTo(askedHere.key);
    store.messageShown();
  }, [askedHere, firstPartComing]);

  // On a narrower screen the panel covers the chat, so it closes for what takes its place.
  const makeRoom = () => {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function" && !window.matchMedia("(min-width: 1280px)").matches) choosePanel(false);
  };

  return (
    <div className="relative flex min-h-0 flex-1">
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col px-4 pt-2 pb-4 md:px-6"
      onDragEnter={(event) => {
        if (!dragHoldsFiles(event.dataTransfer?.types)) return;
        event.preventDefault();
        setOverChat((count) => count + 1);
      }}
      onDragOver={(event) => {
        if (!dragHoldsFiles(event.dataTransfer?.types)) return;
        // Without this the browser would open the file instead of letting it be dropped.
        event.preventDefault();
        event.dataTransfer.dropEffect = canAttach ? "copy" : "none";
      }}
      onDragLeave={(event) => {
        if (!dragHoldsFiles(event.dataTransfer?.types)) return;
        setOverChat((count) => Math.max(0, count - 1));
      }}
      onDrop={(event) => {
        if (!dragHoldsFiles(event.dataTransfer?.types)) return;
        event.preventDefault();
        setOverChat(0);
        if (!canAttach) return;
        void takeChosen(droppedFiles(event.dataTransfer));
      }}
    >
      {dropping && (
        <div
          role="status"
          className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-focus bg-surface/90 text-[15px] font-medium text-ink"
        >
          Drop files here to attach them: {acceptedKinds()}
        </div>
      )}
      {!embedded && sessionId !== null && !firstPartComing && (
        <MessageTree key={`${agent.id}:${sessionId}`} agentId={agent.id} agentName={agent.name} sessionId={sessionId} pulls={pulls} items={transcript.items} more={held?.more ?? false} scroller={scroller} find={find} onGo={goTo} />
      )}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div
          ref={scroller}
          // The place is kept by the code above, so the browser must not also move it.
          className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
          onScroll={(event) => {
            const element = event.currentTarget;
            pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
            if (away === pinned.current) setAway(!pinned.current);
            // Going up, near the top of what is held, brings in the turns before it.
            if (element.scrollTop < drawn.current.top && element.scrollTop < EARLIER_WITHIN_PX) loadEarlier();
            drawn.current.top = element.scrollTop;
          }}
        >
          {(held?.more || start > 0) && (
            // One height for both, so the messages below do not move when one replaces the other.
            <div className="mx-auto flex h-10 max-w-3xl items-center justify-center">
              {held?.loading && start === 0 ? (
                <p className="text-[13px] text-ink-2" role="status">
                  Loading earlier messages…
                </p>
              ) : (
                <Button dense onClick={loadEarlier}>
                  Show earlier messages
                </Button>
              )}
            </div>
          )}
          {/* Each message rises into place as it arrives (styles.css). */}
          {/* A live log: a screen reader reads out what is added, such as a reply or a question. */}
          <div ref={rows} role="log" aria-label={`Conversation with ${agent.name}`} className="stream mx-auto flex max-w-3xl flex-col gap-3 py-1">
            {sessionId && store.isLocal(sessionId) && (failed ? (
              <div className="flex items-center gap-2 text-[13px] text-ink-2" role="alert">
                Catervas cannot open this thread. Your draft stays here.
                <Button dense onClick={() => void store.retryThread(agent.id, sessionId)}>Try again</Button>
              </div>
            ) : <p role="status" className="text-[13px] text-ink-2">New thread · You can type now.</p>)}
            {transcript.items.length === 0 && !firstPartComing && <Empty agent={agent} needsModel={needsModel} />}
            {(start > 0 ? transcript.items.slice(start) : transcript.items).map((item) => {
              // Where the agent started a subagent, a card that opens its thread takes the place of the plain step.
              const subagent = item.kind === "tool" ? subagentById.get(item.id) : undefined;
              if (subagent) return <SubagentLine key={item.key} subagent={subagent} open={thread?.id === subagent.id} {...(!embedded && { onOpen: openThread })} />;
              const handed = item.kind === "tool" && requestThread?.handed && savedBy(item.name) === "hand_to_agent" ? requestThread.handed.find((work) => outputText(item.output)?.includes(work.sessionId)) : undefined;
              if (handed) return <HandedLine key={item.key} work={handed} />;
              // The row of the step holds the answer too.
              if (item.kind === "permission" && item.told) return null;
              const asker = item.kind === "permission" && item.askedBy !== undefined ? subagentById.get(item.askedBy) : undefined;
              const drawnItem = <Item key={item.key} item={item} agent={agent} sessionId={sessionId} asker={asker} />;
              // What the message tree goes to has a box of its own. It changes nothing in the layout.
              if (!hasRow(item)) return drawnItem;
              return (
                <div key={item.key} data-message={item.key} className="flex flex-col">
                  {drawnItem}
                </div>
              );
            })}
            {lastReply?.kind === "assistant" && !embedded && sessionId !== null && <UseInThread agent={agent} sessionId={sessionId} answer={lastReply.text} />}
            {submitting && !transcript.items.some(item => item.kind === "user" && item.key > submitting.after && item.text === submitting.text) && (
              <div role="status" className="ml-auto max-w-[85%] rounded-lg bg-active px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {submitting.text}
                <span className="block text-[12px] text-ink-2">Sending…</span>
              </div>
            )}
            {transcript.busy && !waitingForAnswer && <Working since={transcript.since} />}
            {!transcript.busy && session?.waitingForResult && (
              // The reply has ended, but the agent waits here on a result it asked for and carries on by itself.
              <p className="flex items-center gap-2 text-[13px] text-ink-2" aria-live="polite">
                <span className="pulse inline-block size-2 rounded-full bg-work" />
                <span className="min-w-0 flex-1">Working: waiting for a result. {agent.name} carries on here by itself when it comes.</span>
                <Button dense title="Stop waiting in this conversation" onClick={() => void store.cancel(agent.id, session.id)}>
                  Stop
                </Button>
              </p>
            )}
            {session && !session.live && agent.retired === undefined && transcript.items.length > 0 && (
              <p className="border-t border-line pt-3 text-[13px] text-ink-2">
                {conversationNote(session, agent.state === "running" ? undefined : agent.name)}
              </p>
            )}
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-3xl space-y-3">
          {away && (
            // Floats over the bottom of the conversation while the reader is scrolled up.
            <Button className="pop-in absolute -top-11 left-1/2 z-10 -translate-x-1/2 shadow-pop" dense icon={<ArrowDown size={14} aria-hidden />} onClick={toNewest}>
              Newest
            </Button>
          )}
          {needsModel && (
            <ConnectModel
              key={agent.id}
              agent={agent}
              onBusy={(busy) => setConnecting(busy ? agent.id : null)}
              onClose={() => setClosed((count) => count + 1)}
            />
          )}
          {!needsModel && <UncheckedKey agentId={agent.id} />}
          {agent.retired !== undefined && (
            <p role="status" className="panel flex items-start gap-2 px-4 py-3 text-[13px] text-pretty text-ink-2">
              <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">{agent.retired.why}</span>
              {agent.group && (
                <Button dense onClick={() => store.showGroup(agent.group!.id, "overview")}>
                  Add an agent
                </Button>
              )}
            </p>
          )}
          {!needsModel && agent.retired === undefined && <ProjectRepositoryLine agent={agent} />}
          {!needsModel && agent.retired === undefined && !(agent.jobsOnly && sessionId === null) && <Composer
            agent={agent}
            session={session ?? null}
            sessionId={sessionId}
            embedded={embedded}
            busy={transcript.busy}
            items={transcript.items}
            attached={attached}
            setAttached={setAttached}
            refusal={refusal}
            onChosen={(files) => void takeChosen(files)}
            onRefusal={setRefusal}
            onGiveBack={giveBack}
          />}
          {!embedded && agent.retired === undefined && !store.isLocal(sessionId) && <ConversationChoices agent={agent} session={session ?? null} />}
        </div>
      </section>
    </div>
      {thread !== null && sessionId !== null && (
        // The chat splits in two on a wide screen: the conversation on the left, the subagent's thread on the right.
        // On a narrower one the thread covers the chat, and closing it goes back.
        <div className="absolute inset-0 z-20 flex bg-surface xl:static xl:z-auto xl:min-w-0 xl:flex-1">
          <SubagentThread
            subagent={thread}
            subagents={subagents}
            events={events}
            sessionId={sessionId}
            agentName={agent.name}
            renderItem={(item) => <Item item={item} agent={agent} sessionId={sessionId} />}
            onOpen={openThread}
            onClose={closeThread}
          />
        </div>
      )}
      {openedChanges !== null && sessionId !== null && (
        <div className="absolute inset-0 z-20 flex bg-surface xl:static xl:z-auto xl:min-w-0 xl:flex-1">
          <PullRequestView key={openedChanges} agentId={agent.id} sessionId={sessionId} url={openedChanges} busy={transcript.busy} onClose={closeThread} />
        </div>
      )}
      {panelShown && (
        // Beside the chat on a wide screen; over it, from the right, on a narrower one.
        // While a subagent's thread or a pull request's changes are open the panel steps aside, so that the chat and the thread each have half the
        // width; only a very wide screen keeps all three.
        <div className={`absolute inset-y-0 right-0 z-20 shadow-pop xl:static xl:shadow-none ${beside ? "max-2xl:hidden" : ""}`}>
          <ChatPanel
            agent={agent}
            items={transcript.items}
            events={events}
            sessionId={sessionId!}
            overview={overview}
            subagents={subagents}
            thread={requestThread}
            pulls={pulls}
            branch={session?.branch}
            openChanges={openedChanges}
            onOpenChanges={(url) => {
              openChanges(url);
              makeRoom();
            }}
            openSubagent={thread?.id ?? null}
            onOpenSubagent={(id) => {
              openThread(id);
              makeRoom();
            }}
            onClose={() => choosePanel(false)}
          />
        </div>
      )}
    </div>
  );
}

/** Said under the chat while the maker of the key in use could not be asked about it. A reply that works ends it. */
function UncheckedKey({ agentId }: { agentId: string }) {
  const center = useCatervas().modelCenters[agentId];
  const source = center?.sources.find((each) => each.id === center.agent.sourceId);
  if (source?.keyState !== "unchecked") return null;
  const { maker } = MODEL_SOURCE_INFO[source.kind];
  return (
    <p role="status" className="panel flex items-start gap-2 px-4 py-3 text-[13px] text-pretty text-ink-2">
      <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">
        Catervas saved your key, but could not check it with {maker}. A reply that works shows that the key is good.
      </span>
    </p>
  );
}

/** The button that opens this agent's own Model center, in the workspace's Settings. */
function OpenModelCenter({ agent }: { agent: AgentView }) {
  const groupId = agent.group?.id;
  if (!groupId) return null;
  return (
    <Button dense onClick={() => store.openModelCenter(groupId, agent.id)}>
      Open the Model center
    </Button>
  );
}

function Empty({ agent, needsModel = false }: { agent: AgentView; needsModel?: boolean }) {
  if (agent.jobsOnly) {
    // An agent that only runs jobs has no chat of its own; a run's conversation opens from the list while it goes.
    return (
      <div className="fade-in flex flex-col items-center px-4 pt-[12vh] pb-6 text-center">
        <Seal agent={agent} size={64} alive={agent.state === "running"} />
        <p className="mt-3 text-[15px] font-medium">{agent.name} only runs jobs</p>
        <p className="mt-1 max-w-sm text-[13px] text-ink-2">
          It has no chat of its own. When one of its jobs runs, the run's conversation shows in the list beside this, so that you can approve or deny what
          it asks. Past runs are on its Schedule tab.
        </p>
        {/* Switched back here, so that a workspace whose agents all only run jobs never leaves the person without a chat. */}
        <Button className="mt-4" onClick={() => void store.update(agent.id, { jobsOnly: false })}>
          Chat with {agent.name}
        </Button>
      </div>
    );
  }
  // The line at the foot of the chat says why an agent whose program left Catervas cannot start.
  if (agent.retired !== undefined) return null;
  if (agent.state === "error") {
    return (
      <div className="panel flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 text-[13px]">
        <p className="min-w-0 flex-1 text-ink-2 [overflow-wrap:anywhere]">
          {agent.name} stopped with a problem{agent.error ? `: ${agent.error}` : "."} A message below starts it again too.
        </p>
        <Button onClick={() => void store.lifecycle(agent.id, "start")}>Start it again</Button>
      </div>
    );
  }
  // A stopped agent needs no Start first: the first message wakes it up (owner, 21 December 2026).
  const asleep = agent.state !== "running";
  // The box is not there without a model, so the message that the person sent from the start page shows here.
  const waits = needsModel ? firstMessage(agent.id) : null;
  return (
    <div className="fade-in flex flex-col items-center px-4 pt-[12vh] pb-6 text-center">
      <Seal agent={agent} size={64} alive={!asleep} />
      <p className="mt-3 text-[15px] font-medium">Start a conversation with {agent.name}</p>
      <p className="mt-1 max-w-sm text-[13px] text-ink-2">
        {needsModel
          ? waits !== null
            ? "First connect it to a model below. Your message waits and then goes by itself:"
            : "First connect it to a model below. Then you can write to it."
          : agent.state === "starting"
          ? `${agent.name} is waking up. Type a message below, and it goes as soon as ${agent.name} is ready.`
          : asleep
          ? `${agent.name} is asleep. Type a message below and press Enter: ${agent.name} wakes up and answers it.`
          : "Type a message below. Press Enter to send it, and Shift and Enter for a new line."}
      </p>
      {waits !== null && <FirstMessage key={agent.id} agentId={agent.id} />}
    </div>
  );
}

/** The message that waits for a model. The person can change it or empty it, and what they see is what goes. */
function FirstMessage({ agentId }: { agentId: string }) {
  const [text, setText] = useState(() => firstMessage(agentId) ?? "");
  return (
    <textarea
      aria-label="Your waiting message"
      rows={1}
      value={text}
      maxLength={20000}
      placeholder="Nothing is sent."
      className="bare mt-3 max-h-40 w-full max-w-md resize-none rounded-xl bg-active px-3.5 py-2 text-center text-[14px] [field-sizing:content] placeholder:text-ink-3"
      onChange={(event) => {
        setText(event.target.value);
        keepFirstMessage(agentId, event.target.value);
      }}
    />
  );
}

interface ItemProps {
  item: ChatItem;
  agent: AgentView;
  /** The conversation the item is in. */
  sessionId: string | null;
  /** For a permission a subagent asks: that subagent, so that the question names it. */
  asker?: Subagent | undefined;
}

/** One item of the conversation. While a reply arrives, only the items that changed are drawn again. */
const Item = memo(
  ItemRow,
  (before, after) =>
    sameItem(before.item, after.item) &&
    before.agent === after.agent &&
    before.sessionId === after.sessionId &&
    before.asker === after.asker,
);

function ItemRow({ item, agent, sessionId, asker }: ItemProps) {
  switch (item.kind) {
    case "user":
      if (item.automatic) return <AutomaticNotice reason={item.automatic} groupId={agent.group?.id} />;
      // What Catervas wrote for the agent is set apart from what the person typed: it sits on the other side, under
      // a line that says it is from Catervas. A message one agent sent another, in a chat saved before a workspace
      // held one agent, keeps the line that names its sender.
      if (item.fromCatervas) {
        return (
          <div className="max-w-[85%] rounded-lg border border-line-mid px-3 py-2">
            <p className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-ink-3">
              <Cato program="brand" size={13} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{item.fromCatervas.label}</span>
            </p>
            <div className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{item.fromCatervas.body}</div>
            {/* What Catervas added for the agent, such as how to answer. The person need not read it. */}
            {item.fromCatervas.note !== "" && (
              <details className="mt-1.5 text-[12px] text-ink-3">
                <summary className="cursor-pointer select-none hover:text-ink">What Catervas added for the agent</summary>
                <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.fromCatervas.note}</p>
              </details>
            )}
            {item.fromCatervas.from !== null && <BackToSender agent={agent} sessionId={sessionId} />}
          </div>
        );
      }
      if (item.files) {
        return (
          <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
            {item.text !== "" && (
              <div className="rounded-lg bg-active px-3 py-2 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]"><TypedWords text={item.text} /></div>
            )}
            <SentFiles files={item.files} />
          </div>
        );
      }
      if (item.jobSettings !== undefined) {
        return (
          <div className="ml-auto max-w-[85%] rounded-lg bg-active px-3 py-2 text-ink">
            <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</div>
            {/* The settings chosen beside New job's message box, which Catervas wrote above it for the agent. */}
            <details className="mt-1.5 text-[12px] text-ink-3">
              <summary className="cursor-pointer select-none hover:text-ink">The job's settings, sent with it</summary>
              <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.jobSettings}</p>
            </details>
          </div>
        );
      }
      if (item.steered) {
        return (
          <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1">
            <div className="rounded-lg bg-active px-3 py-2 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]"><TypedWords text={item.text} /></div>
            <SteeredNote />
          </div>
        );
      }
      return (
        <div className="ml-auto max-w-[85%] rounded-lg bg-active px-3 py-2 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          <TypedWords text={item.text} />
        </div>
      );
    case "assistant":
      return (
        <div>
          <Markdown text={item.text} />
          <p className="mt-1 text-[12px] text-ink-2 [overflow-wrap:anywhere]">
            {answeredBy(item.replyModel)}
          </p>
        </div>
      );
    case "thought":
      return (
        <details className="text-[13px] text-ink-2">
          <summary className="cursor-pointer select-none hover:text-ink">Thinking</summary>
          <p className="mt-1 border-l border-line-strong pl-3 whitespace-pre-wrap">{item.text}</p>
        </details>
      );
    case "tool":
      return <Tool item={item} agent={agent} sessionId={sessionId} />;
    case "permission":
      if (item.review) return <MailHistory item={{ ...item, review: item.review }} agentName={agent.name} />;
      return <Permission item={item} agent={agent} sessionId={sessionId} asker={asker} />;
    case "plan":
      return (
        <ol className="space-y-1 text-[13px]">
          {item.steps.map((step, index) => (
            <li key={index} className="flex items-start gap-2">
              <span
                className={`mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-full border ${
                  step.status === "done"
                    ? "border-run bg-run text-white"
                    : step.status === "in_progress"
                      ? "border-ink-2"
                      : "border-line-strong"
                }`}
              >
                {step.status === "done" && <Check size={10} strokeWidth={3} aria-hidden />}
              </span>
              <span className={step.status === "done" ? "text-ink-3 line-through" : ""}>{step.text}</span>
            </li>
          ))}
        </ol>
      );
    case "error":
      // Once the agent has replied since, the error is history: a quiet line, not a warning.
      if (item.resolved) {
        return (
          <p className="flex items-start gap-1.5 text-[13px] text-ink-3">
            <Check size={14} aria-hidden className="mt-0.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {item.signIn
                ? "Sign-in was needed here. The agent has been signed in since."
                : `Something went wrong here (${item.message}). The agent has replied since.`}
            </span>
          </p>
        );
      }
      return (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-fail-soft px-3 py-2 text-[13px] text-fail-ink">
          <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {/* The program's own words, such as "Authentication required", mean nothing to a newcomer, so a sign-in refusal is said plainly. */}
            {item.signIn ? "Could not sign in" : item.message}
            {item.signIn ? (
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-ink-2">
                {/* Said for a key that is missing and for one that no longer works alike: the program's refusal does not tell them apart. */}
                {agent.name} could not sign in to an AI account, so it cannot answer. Check that its Model
                center holds a key or subscription that still works, then send your message again.
                <OpenModelCenter agent={agent} />
              </span>
            ) : (
              // A harness that is set up in a terminal does not say that it has no
              // account or model yet. It can answer only "Internal error".
              /internal error/i.test(item.message) &&
              (agent.setup?.length ?? 0) > 0 && (
                <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-ink-2">
                  This is what the agent program answers when it has not been set up yet. If that is the
                  case, set it up in the workspace's Settings, under the agent's name.
                  {agent.group && (
                    <Button dense onClick={() => store.showGroup(agent.group!.id, "settings")}>
                      Open the workspace's Settings
                    </Button>
                  )}
                </span>
              )
            )}
          </span>
        </p>
      );
    case "notice":
      return item.warn ? (
        <p className="flex items-start gap-1.5 text-[13px] text-pretty text-wait-ink [overflow-wrap:anywhere]">
          <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          {item.text}
        </p>
      ) : (
        <p className="text-[13px] text-ink-2">{item.text}</p>
      );
    case "questions":
      return sessionId === null ? null : <ChatQuestions item={item} agent={agent} sessionId={sessionId} />;
    case "asked-card":
      // A question asked on a board card, from before threads. The board left Catervas, and the page "Board archive" keeps it.
      return <p className="text-[13px] text-ink-3">{agent.name} asked a question on a board card. The board left Catervas; the page "Board archive" keeps it.</p>;
    case "item":
      return <ChangedItemCard groupId={item.groupId} itemId={item.itemId} name={item.name} kind={item.itemKind} made={item.made} shown={item.shown === true} />;
    case "outside":
      return <OutsideLinkCard link={item.link} />;
    case "file":
      return (
        <GivenFileCard
          name={item.name}
          bytes={item.bytes}
          note={item.note}
          href={store.fileUrl(item.groupId, item.fileId, true)}
          picture={item.picture ? store.fileUrl(item.groupId, item.fileId) : null}
        />
      );
  }
}

const TOOL_STATUS: Record<Extract<ChatItem, { kind: "tool" }>["status"], Status & { label: string }> = {
  waiting: { label: "Waiting", tone: "idle", pulse: false },
  running: { label: "Running", tone: "work", pulse: false },
  ok: { label: "Done", tone: "run", pulse: false },
  failed: { label: "Did not succeed", tone: "fail", pulse: false },
  unfinished: { label: "Did not finish", tone: "idle", pulse: false },
};

/** A step that did not happen because the person did not want it, which is no failure. */
const REFUSED: Status & { label: string } = { label: "You said no", tone: "idle", pulse: false };

function show(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** A tool the agent used, as one dense line. Opening it shows what went in and what came out. */
export function Tool({ item, agent, sessionId }: { item: Extract<ChatItem, { kind: "tool" }>; agent: AgentView; sessionId: string | null }) {
  const refused = item.answer === "no" && item.status !== "ok";
  const status = refused ? REFUSED : TOOL_STATUS[item.status];
  const { words, exact } = rowLine(item, agent.workspacePath);
  const hasDetail = item.input !== undefined || item.output !== undefined;
  // The lines of a changed file are compared only for a row that is open: a long thread has hundreds of rows.
  const [open, setOpen] = useState(false);
  const problem = item.changes && item.status === "failed" ? outputText(item.output) : null;
  return (
    <details className="group -my-1 text-[13px]" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex h-8 cursor-pointer list-none items-center gap-2 rounded-md px-1 transition-colors select-none hover:bg-hover [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} aria-hidden className="shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
        <StatusPill status={status} />
        <span className="min-w-0 flex-1 truncate text-ink-2" title={item.name}>
          {words}
          {exact !== null && <span className="font-mono text-[12px]"> {exact}</span>}
        </span>
        {item.answer === "yes" && <span className="shrink-0 text-[12px] text-ink-3">You allowed it</span>}
      </summary>
      {item.changes ? (
        open && (
          <div className="mt-1 mb-2 ml-6 space-y-2">
            {problem && <p className="whitespace-pre-wrap text-fail-ink [overflow-wrap:anywhere]">{problem}</p>}
            <FileChanges agent={agent} sessionId={sessionId} changes={item.changes} stage={item.status === "ok" ? "done" : "not-done"} />
          </div>
        )
      ) : hasDetail && (
        <div className="mt-1 mb-2 ml-6 space-y-2 rounded-md bg-sunken px-3 py-2">
          {item.input !== undefined && (
            <pre className="overflow-x-auto font-mono text-[12px] text-ink-2">{show(item.input)}</pre>
          )}
          {item.output !== undefined && (
            <pre className="max-h-64 overflow-auto font-mono text-[12px] text-ink-2">{show(item.output)}</pre>
          )}
        </div>
      )}
    </details>
  );
}

/** What came of a question of Personal email, in a chat from before it left Catervas. */
function MailHistory({ item, agentName }: { item: Parameters<typeof mailHistoryLine>[0]; agentName: string }) {
  const line = mailHistoryLine(item, agentName);
  if (!line) return null;
  return (
    <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
      {line.done ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{line.words}</span>
    </p>
  );
}

export function Permission({
  item,
  agent,
  sessionId,
  asker,
}: {
  item: Extract<ChatItem, { kind: "permission" }>;
  agent: AgentView;
  sessionId: string | null;
  /** The subagent that asks, when one asks. */
  asker?: Subagent | undefined;
}) {
  if (isJobQuestion(item.id)) {
    // A question from a job's Ask a person step: approve, reject or send back, not allow or refuse a tool.
    if (item.choice !== undefined) {
      const parts = jobQuestionParts(item.tool);
      return (
        <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
          {item.choice === "approve" ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {jobAnswerWords(item.choice, parts.loop === true)}: {parts.question}
          </span>
        </p>
      );
    }
    return (
      <div role="group" aria-label={`Question from ${agent.name}`} data-question={item.id} className="notice pop-in px-3.5 py-3">
        <JobQuestion agent={agent} question={item} />
      </div>
    );
  }
  if (item.choice !== undefined) {
    const chosen = item.options.find((option) => option.id === item.choice);
    const allowed = chosen?.kind.startsWith("allow") ?? false;
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        {allowed ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {item.choice === null ? "Nobody answered, and the agent does not wait any more" : allowed ? "You allowed" : "You said no"}: <AskedWhat asked={item} />
        </span>
      </p>
    );
  }
  const waiting = agent.pendingPermissions.find((each) => each.id === item.id);
  return (
    <div role="group" aria-label={`Question from ${agent.name}`} data-question={item.id} className="notice pop-in px-3.5 py-3">
      <p className="text-[13px]">
        {asker ? (
          <>
            <SubagentBadge subagent={asker} size={16} /> <span className="font-medium">Subagent {asker.letter}</span> ({asker.name}) of {agent.name} is asking to{" "}
          </>
        ) : item.askedBy !== undefined ? (
          <>
            A subagent of <span className="font-medium">{agent.name}</span> is asking to{" "}
          </>
        ) : (
          <>
            <span className="font-medium">{agent.name}</span> is asking to{" "}
          </>
        )}
        <AskedWhat asked={item} />
      </p>
      {waiting && <AskedWhy asked={waiting} />}
      {waiting && !item.changes && !item.detail && <AskedFields permission={waiting} />}
      {item.detail && (
        <div className="mt-2 max-h-80 overflow-auto rounded-md bg-sunken px-3 py-2 text-[13px] text-ink">
          <Markdown text={item.detail} />
        </div>
      )}
      {item.changes && (
        <div className="mt-2">
          <FileChanges agent={agent} sessionId={sessionId} changes={item.changes} stage="asked" />
        </div>
      )}
      <AskedWarnings warnings={item.warnings} />
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Answers agent={agent} permission={{ id: item.id, sessionId, options: item.options }} />
      </div>
    </div>
  );
}

/**
 * The mode, the model and the effort, chosen from the chat. They are the
 * harness's own choices, so each harness offers its own modes (Claude Code has
 * Manual, Accept edits, Plan and more; Codex has Read-only, Full access and
 * more), and a harness that offers none of them shows nothing here. In an open
 * thread, each applies to that thread alone (owner, 19 and 29 December 2026), and
 * a mode is also the one of new threads, unless the person switched that off. In
 * a new chat, the mode is for the thread that the first message opens, and the
 * model and the effort are what new threads open with.
 */
function ConversationChoices({ agent, session }: { agent: AgentView; session: SessionView | null }) {
  const held = [
    ...(agent.waitingMessages ?? []).flatMap((message) => (message.sessionId === session?.id ? message.choices : [])),
    ...(useCatervas().heldChoices[chatDraftKey(agent.id, session?.id ?? null)] ?? []).map((each) => ({ option: each.route.option, value: each.value })),
  ];
  const next = store.nextModeOf(agent.id, session?.id ?? null);
  // An agent that opened no thread yet has said nothing of its modes, and the first message is the one that needs them.
  const unknown = agent.state === "running" && agent.options.length === 0;
  useEffect(() => {
    if (unknown) void store.learnOptions(agent.id);
  }, [unknown, agent.id]);
  const pickFrom = (options: AgentView["options"], category: string, id: string) =>
    options.find((option) => option.category === category) ?? options.find((option) => option.id === id);
  const pick = (category: string, id: string) => pickFrom(agent.options, category, id);
  // An open thread's mode, model and effort are its own, with the effort levels its model offers.
  const ofThread = (category: string, id: string) => (session?.options && pickFrom(session.options, category, id)) || pick(category, id);
  const shown = [ofThread("mode", "mode"), ofThread("model", "model"), ofThread("thought_level", "effort")].filter(
    (option): option is AgentView["options"][number] => option !== undefined,
  );
  if (shown.length === 0) return null;
  const mode = shown.find((option) => option.category === "mode" || option.id === "mode");
  const own = session?.choices ?? {};
  // The thread's own value, where it chose one that is still on offer; else the agent's.
  const valueOf = (option: AgentView["options"][number]) => {
    const chosen = (option === mode ? next : undefined) ?? own[option.id];
    return chosen !== undefined && option.choices.some((choice) => choice.value === chosen) ? chosen : option.value;
  };
  const modeChoice = mode?.choices.find((choice) => choice.value === valueOf(mode));
  const choose = (option: AgentView["options"][number], value: string) =>
    void store.makeChoice(agent.id, session?.id ?? null, option === mode ? { kind: "thread", option: option.id, atOnce: true } : { kind: session ? "thread" : "agent", option: option.id }, value);
  return (
    <div className="-mt-1.5 px-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* The name and the choice are one control: the whole of it lights up on hover and focus. */}
        {shown.map((option) => {
          const pending = held.findLast((each) => each.option === option.id);
          return (
            <Chooser
              key={option.id}
              label={pending ? `${option.name} (next message)` : option.name}
              value={pending?.value ?? valueOf(option)}
              choices={option.choices.map((choice) => ({ ...choice, warning: choiceWarning(choice) ?? undefined }))}
              onChange={(value) => choose(option, value)}
            />
          );
        })}
      </div>
      {modeChoice?.neverAsks && (
        <p role="note" className="mt-1 px-1.5 text-[12px] text-wait-ink">
          {NEVER_ASKS}
        </p>
      )}
    </div>
  );
}

/** What the person wrote. A command to the agent's program is in the font of code, as in the list it came from. */
function TypedWords({ text }: { text: string }) {
  return isCommandText(text) ? <span className="font-mono text-[12.5px]">{text}</span> : text;
}

/** The files a sent message carried, as chips under it. */
function SentFiles({ files }: { files?: NotedAttachment[] }) {
  if (!files || files.length === 0) return null;
  return (
    <ul aria-label="Attached files" className="flex flex-wrap justify-end gap-1.5">
      {files.map((file, index) => (
        <FileChip key={`${file.path}-${index}`} name={file.name} size={file.size} group={attachmentKind(file.name)?.group ?? null} />
      ))}
    </ul>
  );
}

/**
 * The program answered with another model than the one chosen, or did not say which one it uses, so the person chooses
 * before the thread goes on. The reply that shows it is there already: only a message that waits for the choice is held.
 */
function ModelPause({ agent, session, waits, onTakeBack }: { agent: AgentView; session: SessionView; waits: boolean; onTakeBack: () => void }) {
  const [pending, setPending] = useState(false);
  const pause = session.modelPause!;
  const choices = (session.options ?? agent.options).find(option => option.id === pause.option)?.choices ?? [];
  const nameOf = (value: string) => choices.find(item => item.value === value)?.name ?? value;
  const offered = [pause.wanted, pause.reported, "default"].flatMap((value) => choices.filter((item) => item.value === value));
  // One of them is nearly always on the list. Where none is, the person chooses from the whole list.
  const ways = offered.length > 0 ? [...new Set(offered)] : choices;
  const disabled = pending || session.status === "working" || session.status === "waiting";
  const choose = async (value: string) => {
    setPending(true);
    try { await store.setSessionOption(agent.id, session.id, pause.option, value); }
    finally { setPending(false); }
  };
  const button = "rounded-lg bg-active px-3 py-1.5 hover:text-ink disabled:opacity-50";
  return (
    <aside role="alert" className="mb-2 rounded-xl border border-line p-3 text-[13px] text-ink-2 [overflow-wrap:anywhere]">
      <strong className="text-ink">{waits ? "Message paused" : pause.reported ? `${agent.name} used another model` : "Choose a model"}</strong>
      <p className="my-1">
        {pause.reported && pause.wanted ? `You chose ${nameOf(pause.wanted)}, but the program reported ${nameOf(pause.reported)}.` :
          pause.reported ? `The program reported ${nameOf(pause.reported)}.` : "The program did not confirm the model of this thread."}{" "}
        {waits ? "Your message goes when you choose the model." : "Choose the model for your next message."}
      </p>
      <div className="flex flex-wrap gap-2">
        {ways.map((item) => (
          <button key={item.value} className={button} disabled={disabled} onClick={() => void choose(item.value)}>
            {item.value === "default" ? "Let the program choose" : `Use ${item.name}`}
          </button>
        ))}
        {waits && <button className={button} disabled={pending} onClick={onTakeBack}>Take the message back</button>}
      </div>
    </aside>
  );
}

function Composer({
  agent,
  session,
  sessionId,
  embedded,
  busy,
  items,
  attached,
  setAttached,
  refusal,
  onChosen,
  onRefusal,
  onGiveBack,
}: {
  agent: AgentView;
  session: SessionView | null;
  sessionId: string | null;
  /** Whether the chat is shown inside another page, where the commands about threads have no place. */
  embedded: boolean;
  busy: boolean;
  items: ChatItem[];
  attached: Attached[];
  setAttached: (next: Attached[] | ((current: Attached[]) => Attached[])) => void;
  refusal: string | null;
  onChosen: (files: File[]) => void;
  /** Put the files of a refused message back in the box. */
  onGiveBack: (files: Attached[]) => void;
  onRefusal: (sentence: string | null) => void;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  // What is typed and not sent yet is kept for each conversation (chatDrafts.ts), so leaving the chat
  // and coming back, or reloading, finds it again. A request the first-use checklist suggested starts
  // the box instead, for the person to finish and send.
  const draftKey = chatDraftKey(agent.id, sessionId);
  const [held, setHeld] = useState<BoxText>(() => ({ key: draftKey, text: takeSuggestion(agent.id) ?? readChatDraft(draftKey) ?? "" }));
  // Shown for another conversation, the box takes that conversation's draft.
  const shown = boxTextFor(held, draftKey, readChatDraft);
  if (shown !== held) setHeld(shown);
  const text = shown.text;
  const setText = useCallback((next: string | ((current: string) => string)) => {
    setHeld((current) => ({ key: current.key, text: typeof next === "function" ? next(current.text) : next }));
  }, []);
  useLayoutEffect(() => keepChatDraft(shown.key, shown.text), [shown.key, shown.text]);
  // The message last sent from this box, until it is known whether the harness took it.
  const pending = useRef<string | null>(null);
  // The files that went with it.
  const pendingFiles = useRef<Attached[]>([]);

  // A harness that is not signed in refuses a message after Catervas has accepted it.
  // The refused message goes back in the box, with its files, so it need not be written again.
  useEffect(() => {
    // The message that waited for a model went without this box, and is watched in the same way.
    pending.current ??= store.firstSent.get(agent.id) ?? null;
    if (pending.current === null) return;
    // Once the agent works on the message, it got through and is forgotten here.
    if (answeredMessage(items) === pending.current) {
      store.firstSent.delete(agent.id);
      pending.current = null;
      pendingFiles.current = [];
      return;
    }
    const refused = refusedMessage(items);
    if (refused !== pending.current) return;
    store.firstSent.delete(agent.id);
    pending.current = null;
    setText((current) => afterFailedSend(refused, current));
    if (pendingFiles.current.length > 0) onGiveBack(pendingFiles.current);
    pendingFiles.current = [];
  }, [items]);
  // A stopped agent can be written to as well: sending wakes it up (owner, 21 December 2026), so there is no Start
  // to press first. Only the Stop button waits for it to run.
  const awake = canWrite(agent);
  // An agent that only runs jobs is not woken by a message, because nothing would stop it again after the reply.
  const writable = awake || store.isLocal(sessionId) || !agent.jobsOnly;
  // While the agent is busy, a message waits here and is sent once it is free.
  const later = busy && sessionId !== null && awake;
  // A message waits for its files to reach Catervas before it can go.
  const canSend = !session?.modelPause && writable && (text.trim() !== "" || attached.length > 0) && (allUploaded(attached) || isCommandText(text));
  useCatervas();
  const waiting = sessionId === null ? [] : store.waitingIn(agent.id, sessionId);
  const box = useRef<HTMLTextAreaElement>(null);
  // Opening an agent puts the keyboard in its message box, when there is a mouse. On a touch
  // screen it is left alone, so that the on-screen keyboard does not cover the page.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches && box.current && !box.current.disabled) box.current.focus({ preventScroll: true });
  }, [agent.id]);
  // A screenshot or a file that was copied is attached with Ctrl+V.
  usePastedFiles(box, writable, attached, onChosen);
  // Where the cursor was, so spoken words land there even if the box lost focus.
  const selection = useRef<[number, number] | null>(null);

  const slash = useSlashMenu({
    agent,
    session,
    sessionId,
    items,
    place: embedded ? "embedded" : "chat",
    on: writable,
    text,
    setText,
    box,
    send,
  });

  // While the agent works, a message can also go into its work now, where its program reads one at its next pause.
  // A command always waits for the end, because the program reads it only at the start of a reply.
  const canSteerNow = later && agent.canSteer === true && canSend && !isCommandText(text);

  function steerNow() {
    if (!canSteerNow || sessionId === null) return;
    const message = text.trim();
    const files = attached;
    setText("");
    if (files.length > 0) setAttached([]);
    onRefusal(null);
    void store.steer(agent.id, sessionId, message, files);
  }

  // The thread that the box shows now, because the answer to `changeAgain` comes a moment later.
  const boxFor = useRef<string | null>(draftKey);
  useEffect(() => {
    boxFor.current = draftKey;
    return () => { boxFor.current = null; };
  }, [draftKey]);

  /** Put a waiting message back in the box of its thread, with its files. */
  async function changeAgain(id: string) {
    if (sessionId === null) return;
    const taken = await store.takeBack(agent.id, sessionId, id);
    if (taken === null) return;
    if (boxFor.current !== draftKey) {
      keepChatDraft(draftKey, afterFailedSend(taken.text, readChatDraft(draftKey) ?? ""));
      return;
    }
    setText((current) => afterFailedSend(taken.text, current));
    if (taken.attachments.length > 0) setAttached((current) => (current.length > 0 ? current : taken.attachments));
    requestAnimationFrame(() => box.current?.focus());
  }

  function send(message: string) {
    // The words after a command are its own, so the files stay in the box for the next message.
    const files = slash.takesFiles(message) ? attached : [];
    if (session?.modelPause || !writable || (message === "" && files.length === 0) || !allUploaded(files)) return;
    setText("");
    if (files.length > 0) setAttached([]);
    else if (attached.length > 0) slash.say("The files stay in the box, because a command takes no files.");
    onRefusal(null);
    if (!canWrite(agent)) {
      void store.wakeAndSend(agent.id, sessionId, message, files);
      return;
    }
    if (sessionId && (later || store.isLocal(sessionId) || store.snapshot().submitting[draftKey])) {
      store.wait(agent.id, sessionId, message, files);
      return;
    }
    pending.current = message;
    pendingFiles.current = files;
    // A message that did not reach the agent goes back in the box, so it need not be typed again.
    // Into the conversation shown, which is the agent's chosen one on its own page and New job's on the Schedule page.
    void store.send(agent.id, message, sessionId ?? undefined, files).then((sent) => {
      if (sent || pending.current !== message) return;
      pending.current = null;
      pendingFiles.current = [];
      setText((current) => afterFailedSend(message, current));
      setAttached((current) => (current.length > 0 ? current : files));
    });
  }

  /** Where the words go: the message as it was when listening began, and the cursor or selection in it. */
  const base = useRef<{ text: string; start: number; end: number } | null>(null);

  /** Put what was said into the message box, at the cursor, for the person to read before sending. */
  function place(spoken: string) {
    const element = box.current;
    // Words heard live replace what was shown while speaking; a recording goes in at the cursor now.
    const from = base.current ?? {
      text,
      start: selection.current?.[0] ?? text.length,
      end: selection.current?.[1] ?? text.length,
    };
    base.current = null;
    const next = insertSpoken(from.text, from.start, from.end, spoken);
    setText(next.text);
    selection.current = [next.cursor, next.cursor];
    requestAnimationFrame(() => {
      if (!element) return;
      element.focus();
      element.setSelectionRange(next.cursor, next.cursor);
    });
  }

  const unset = !(useCatervas().voice?.ready ?? false);
  // Pressing the microphone before voice typing is set up says how to set it up.
  const [ask, setAsk] = useState(false);
  // The browser's own recognition is there without a choice, so the first press says where the voice goes.
  const inBrowser = (useCatervas().voice?.service ?? "browser") === "browser";
  const [told, setTold] = useState(toldWhereVoiceGoes);
  const untold = !unset && inBrowser && !told;
  const recorder = useVoiceInput({
    onStart: () => {
      base.current = {
        text,
        start: selection.current?.[0] ?? text.length,
        end: selection.current?.[1] ?? text.length,
      };
    },
    onLive: (heard) => {
      const from = base.current;
      if (from) setText(insertSpoken(from.text, from.start, from.end, heard).text);
    },
    onText: place,
    onCancel: () => {
      if (base.current) setText(base.current.text);
      base.current = null;
    },
  });

  const remember = () => {
    const element = box.current;
    if (element) selection.current = [element.selectionStart, element.selectionEnd];
  };

  return (
    <div>
      {session?.modelPause && <ModelPause agent={agent} session={session} waits={waiting.length > 0} onTakeBack={() => {
        store.dismissProblem();
        void (async () => {
          // The last one first, so that the box has them in the order in which they were written.
          for (const message of [...waiting].reverse()) await changeAgain(message.id);
        })();
      }} />}
      {/* Above the box, not below it: the box sits at the bottom of the window, so a
          line below it would push the microphone out from under the pointer. */}
      <VoiceLine
        recorder={recorder}
        ask={ask && unset}
        tell={ask && untold}
        onTold={() => {
          keepToldWhereVoiceGoes();
          setTold(true);
          setAsk(false);
          void recorder.start();
        }}
        onCloseAsk={() => setAsk(false)}
        onSetUp={() => store.showPage("voice")}
      />
      {waiting.length > 0 && sessionId && (
        <WaitingList
          agentName={agent.name}
          messages={waiting}
          why={
            store.isLocal(sessionId) ? "Waiting for the new thread"
            : session?.modelPause ? "Waiting for you to choose the model"
            : agent.state === "error" ? `${agent.name} did not start. This waits until it does`
            : waitsFor(agent, sessionId)
          }
          busy={later}
          canSteer={agent.canSteer === true && !session?.modelPause}
          onSteer={(id) => store.steerWaiting(agent.id, sessionId, id)}
          onRemove={(id) => void store.takeBack(agent.id, sessionId, id)}
          onEdit={(id) => void changeAgain(id)}
        />
      )}
      {slash.answer}
      <div className="relative">
      {slash.list}
      {refusal && (
        <p role="alert" className="mb-1.5 px-1.5 text-[13px] text-wait-ink">
          {refusal}
        </p>
      )}
      {attached.length > 0 && (
        <AttachedFiles
          files={attached}
          onRemove={(file) => {
            setAttached((current) => current.filter((each) => each.key !== file.key));
            onRefusal(null);
          }}
        />
      )}
      <div className="panel flex items-end gap-2 px-3 py-2 focus-within:border-focus focus-within:outline-2 focus-within:outline-focus">
        <input
          ref={chooser}
          type="file"
          multiple
          hidden
          aria-label="Choose files to attach"
          accept={acceptedExtensions()}
          onChange={(event) => {
            onChosen(Array.from(event.target.files ?? []));
            // So that choosing the same file again, after removing it, is noticed.
            event.target.value = "";
          }}
        />
        <Button
          iconOnly
          variant="quiet"
          aria-label="Attach a file"
          title={`Attach a file: ${acceptedKinds()}. You can also drag one onto the chat, or paste a copied one.`}
          disabled={!writable}
          onClick={() => chooser.current?.click()}
        >
          <Plus size={16} aria-hidden />
        </Button>
        <label htmlFor="message" className="sr-only">
          Message to {agent.name}
        </label>
        <textarea
          id="message"
          ref={box}
          rows={1}
          value={text}
          disabled={!writable}
          placeholder={
            !writable
              ? `${agent.name} only runs jobs, so it wakes up for its jobs, not for a message`
              : awake
              ? later && attached.length === 0
                ? agent.canSteer === true
                  ? `Message ${agent.name}. Send now, or it waits for the end…`
                  : `Write your next message. It is sent when ${agent.name} has finished…`
                : `Message ${agent.name}…`
              : `Message ${agent.name}. It wakes up when you send…`
          }
          {...slash.aria}
          className="bare my-1 max-h-48 min-h-6 flex-1 resize-none bg-transparent text-[14px] outline-none placeholder:text-ink-3 [field-sizing:content]"
          onChange={(event) => {
            setText(event.target.value);
            selection.current = [event.target.selectionStart, event.target.selectionEnd];
          }}
          onSelect={remember}
          onKeyDown={(event) => {
            if (slash.onKeyDown(event)) return;
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              // Ctrl+Enter, or Cmd+Enter on a Mac, sends into the agent's work now; Enter alone waits for its end.
              if ((event.ctrlKey || event.metaKey) && canSteerNow) steerNow();
              else if (canSend) slash.submit();
            }
          }}
        />
        <VoiceButton
          recorder={recorder}
          disabled={!writable}
          unset={unset || untold}
          onUnset={() => setAsk(true)}
        />
        {later && (
        <Button
          iconOnly
          aria-label="Stop"
          title="Stop writing the reply"
          onClick={() => void store.cancel(agent.id, sessionId)}
        >
          <Square size={13} fill="currentColor" aria-hidden />
        </Button>
      )}
        {canSteerNow && (
        <Button
          aria-label="Send now"
          title={`Send it into ${agent.name}'s work now (Ctrl+Enter). ${agent.name} reads it at its next pause and goes on without stopping.`}
          onClick={steerNow}
        >
          <CornerDownRight size={14} aria-hidden />
          Send now
        </Button>
      )}
        {/* While the agent is busy, the Send button appears only once there is something to send. */}
        {(!later || canSend) && (
        <Button
          variant="primary"
          iconOnly
          aria-label={later ? "Send when free" : "Send"}
          title={later ? `Send the message when ${agent.name} has finished` : "Send the message"}
          disabled={!canSend}
          onClick={slash.submit}
        >
          <ArrowUp size={16} aria-hidden />
        </Button>
      )}
      </div>
      </div>
    </div>
  );
}

/**
 * Messages written while the agent was busy, above the message box. Catervas sends them in this order, each once the
 * agent has finished with the one before. Each can be taken back into the box to change it, or removed.
 */
function WaitingList({
  agentName,
  messages,
  why,
  busy,
  canSteer,
  onSteer,
  onRemove,
  onEdit,
}: {
  agentName: string;
  messages: WaitingCard[];
  /** What they wait for. */
  why: string;
  /** Whether the agent works in this thread. */
  busy: boolean;
  /** Whether its program reads a message in the middle of its work. */
  canSteer: boolean;
  onSteer: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const round = "shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink";
  return (
    <section aria-label="Messages waiting to be sent" className="mb-2 space-y-1">
      {!(messages[0]!.problem !== null && !busy) && <p className="px-1.5 text-[12px] text-ink-3">{why}</p>}
      <ul className="space-y-1">
        {messages.map((message) => {
          const command = isCommandText(message.text);
          return (
            <li key={message.id} className="panel flex items-start gap-2 px-3 py-1.5 text-[13px] text-ink-2">
              <div className="min-w-0 flex-1 space-y-1">
                {message.text.trim() !== "" && <p className="line-clamp-2 whitespace-pre-wrap break-words"><TypedWords text={message.text} /></p>}
                {message.files.length > 0 && (
                  <ul aria-label="Files of this message" className="flex flex-wrap gap-1.5">
                    {message.files.map((file, index) => <FileChip key={index} name={file.name} size={attachmentSize(file.bytes)} group={file.group} />)}
                  </ul>
                )}
                {message.problem !== null ? <p className="text-[12px] text-wait-ink">{message.problem}</p>
                  : busy && command ? <p className="text-[12px] text-ink-3">A command starts when the work has ended.</p>
                  : busy && !canSteer && <p className="text-[12px] text-ink-3">{agentName} reads no message in the middle of its work.</p>}
              </div>
              {message.sending ? <span className="shrink-0 text-[12px] text-ink-3">Sending…</span> : (
                <>
                  {(busy ? canSteer && !command : message.problem !== null) && (
                    <button
                      type="button"
                      className={round}
                      aria-label="Send this message now"
                      title={busy ? `Send it into ${agentName}'s work now. ${agentName} reads it at its next pause and goes on without stopping.` : "Send it now"}
                      onClick={() => onSteer(message.id)}
                    >
                      <CornerDownRight size={13} aria-hidden />
                    </button>
                  )}
                  <button type="button" className={round} aria-label="Change this message" title="Put it back in the message box to change it" onClick={() => onEdit(message.id)}>
                    <Pencil size={13} aria-hidden />
                  </button>
                  <button type="button" className={round} aria-label="Remove this message" title="Remove it, so it is not sent" onClick={() => onRemove(message.id)}>
                    <X size={13} aria-hidden />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The line under a message that reached the agent in the middle of its work. */
function SteeredNote() {
  return <p className="px-1 text-[12px] text-ink-3">Sent during the work</p>;
}

type Recorder = VoiceInput;

/**
 * The microphone beside Send. A short press starts recording and a second
 * press finishes it; holding it records while held and finishes on letting go.
 * The keyboard shortcut works the same way, from anywhere on the agent's page.
 */
function VoiceButton({
  recorder,
  disabled = false,
  unset,
  onUnset,
}: {
  recorder: Recorder;
  disabled?: boolean;
  /** Voice typing has no speech service yet, or the person was not told yet where the voice goes. */
  unset: boolean;
  onUnset: () => void;
}) {
  const pressedAt = useRef<number | null>(null);
  const { phase, start, finish, cancel } = recorder;
  const active = phase === "recording" || phase === "starting";

  const press = useCallback(() => {
    if (unset) return onUnset();
    if (active) {
      pressedAt.current = null;
      return finish();
    }
    if (phase !== "idle" || disabled) return;
    pressedAt.current = Date.now();
    void start();
  }, [active, disabled, finish, onUnset, phase, start, unset]);

  const letGo = useCallback(() => {
    const at = pressedAt.current;
    pressedAt.current = null;
    if (at !== null && Date.now() - at >= HOLD_MS) finish();
  }, [finish]);

  // The shortcut, and Escape to throw a recording away.
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (active && event.key === "Escape") {
        event.preventDefault();
        pressedAt.current = null;
        return cancel();
      }
      if (!isShortcut(event)) return;
      event.preventDefault();
      if (!event.repeat) press();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") letGo();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [active, cancel, letGo, press]);

  const label = active ? "Finish speaking" : "Speak your message";
  return (
    <Button
      iconOnly
      variant={active ? "primary" : "quiet"}
      aria-label={label}
      aria-pressed={active}
      title={active ? `Finish and turn it into text (${SHORTCUT}). Escape throws it away.` : `Speak instead of typing (${SHORTCUT})`}
      disabled={(disabled && !active) || phase === "transcribing"}
      aria-busy={phase === "transcribing"}
      // The pointer handles pressing and holding; a click from the keyboard has no pointer.
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        // Keep the pointer, so letting go is noticed even if it has moved off the button.
        event.currentTarget.setPointerCapture?.(event.pointerId);
        press();
      }}
      onPointerUp={letGo}
      onPointerLeave={() => pressedAt.current !== null && letGo()}
      onClick={(event) => {
        if (event.detail === 0) press();
      }}
    >
      {phase === "transcribing" ? (
        <LoaderCircle size={16} aria-hidden className="pulse" />
      ) : active ? (
        <Check size={16} aria-hidden />
      ) : (
        <Mic size={16} aria-hidden />
      )}
    </Button>
  );
}

/** Under the message box: the recording as it happens, or why voice typing could not work. */
function VoiceLine({
  recorder,
  ask,
  tell,
  onTold,
  onCloseAsk,
  onSetUp,
}: {
  recorder: Recorder;
  /** The microphone was pressed before voice typing was set up. */
  ask: boolean;
  /** The microphone was pressed for the first time, so this says where the voice goes. */
  tell: boolean;
  onTold: () => void;
  onCloseAsk: () => void;
  onSetUp: () => void;
}) {
  const { phase, level, metered, live, elapsedMs, problem, cancel, dismiss } = recorder;
  if (ask) {
    return (
      <div role="status" className="notice mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
        <span className="min-w-0 flex-1">
          To speak instead of typing, choose a speech service once. It then works in every agent&rsquo;s chat.
        </span>
        <Button onClick={onSetUp}>Set up voice typing</Button>
        <Button variant="quiet" iconOnly aria-label="Dismiss" title="Dismiss" onClick={onCloseAsk}>
          <X size={14} aria-hidden />
        </Button>
      </div>
    );
  }
  if (tell) {
    return (
      <div role="status" className="notice mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]">
        <span className="min-w-0 flex-1">{WHERE_VOICE_GOES}</span>
        <Button variant="primary" onClick={onTold}>
          Start speaking
        </Button>
        <Button onClick={onSetUp}>Choose another service</Button>
        <Button variant="quiet" iconOnly aria-label="Dismiss" title="Dismiss" onClick={onCloseAsk}>
          <X size={14} aria-hidden />
        </Button>
      </div>
    );
  }
  if (problem) {
    return (
      <p role="alert" className="mb-2 flex items-start gap-2 px-1 text-[13px] text-fail-ink">
        <CircleAlert size={15} aria-hidden className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{problem}</span>
        {/Voice (typing )?page|not set up/.test(problem) && (
          <Button dense onClick={onSetUp}>
            Open voice typing
          </Button>
        )}
        <Button dense variant="quiet" iconOnly aria-label="Dismiss" title="Dismiss" onClick={dismiss}>
          <X size={14} aria-hidden />
        </Button>
      </p>
    );
  }
  if (phase === "recording" || phase === "starting") {
    return (
      <p role="status" className="mb-2 flex items-center gap-2.5 px-1 text-[13px] text-ink-2">
        <span className="pulse inline-block size-2 rounded-full bg-fail" aria-hidden />
        <span className="font-mono text-[12px] tabular-nums">{clock(elapsedMs)}</span>
        {metered && <Meter level={level} />}
        <span className="min-w-0 flex-1 truncate">
          {phase === "starting"
            ? "Opening the microphone…"
            : live
              ? "Listening. The words appear as you speak; press again, or let go, to finish."
              : "Listening. Press again, or let go, to finish."}
        </span>
        <Button dense variant="quiet" onClick={cancel}>
          Throw away
        </Button>
      </p>
    );
  }
  if (phase === "transcribing") {
    return (
      <p role="status" className="mb-2 px-1 text-[13px] text-ink-2">
        Turning what you said into text…
      </p>
    );
  }
  return null;
}

/** Five bars that rise with the voice, so the person can see they are heard. */
function Meter({ level }: { level: number }) {
  return (
    <span aria-hidden className="flex h-3.5 items-center gap-[3px]">
      {[0.15, 0.35, 0.55, 0.35, 0.15].map((threshold, index) => (
        <span
          key={index}
          className="w-[3px] rounded-full bg-ink-2 transition-[height] duration-75"
          style={{ height: `${Math.max(3, Math.min(14, 3 + (level - threshold * 0.5) * 22))}px` }}
        />
      ))}
    </span>
  );
}
