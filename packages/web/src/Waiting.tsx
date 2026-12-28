import { useEffect, type ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { AskedStep } from "./AskedStep";
import { store as dashboard, useCatervas } from "./store";
import { isJobQuestion } from "./jobAnswers";
import { JobQuestion } from "./JobQuestion";
import { useLooked } from "./notices";
import { ChatQuestions } from "./ChatQuestions";
import { ThreadCard } from "./Threads";
import { NoticesOffer } from "./NoticesSettings";
import { approvalsNewestFirst, drawnInThreads, needsPerson, questionsLeftOver, threadKey, unsettledGroups, type ReasonGroup } from "./threadsLogic";
const store = dashboard;
import { Button, ConfirmButton, EmptyNote, onSinglePress, orderedAnswers, PageHeader, Seal } from "./ui";

/**
 * Open the conversation that holds a question, and bring the question into
 * view. Until 2026-11-17 "Open the conversation" opened the agent's latest
 * conversation, which was often not the one holding the question, so the
 * question was nowhere on screen.
 */
function openQuestion(agent: AgentView, question: { id: string; sessionId: string | null }, onOpen: (agentId: string) => void) {
  if (question.sessionId) store.selectSession(agent.id, question.sessionId);
  onOpen(agent.id);
  // The conversation is drawn once its history has arrived, which takes a moment.
  let tries = 0;
  const find = () => {
    const shown = document.querySelector<HTMLElement>(`[data-question="${CSS.escape(question.id)}"]`);
    if (shown) {
      shown.scrollIntoView({ block: "center" });
      shown.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    } else if (++tries < 60) requestAnimationFrame(find);
  };
  requestAnimationFrame(find);
}

/** Every question an agent is waiting on, in one place, with its answers. */
export function WaitingOnYou({
  agents,
  groupId = null,
  onOpen,
  onBack,
}: {
  agents: AgentView[];
  /** The workspace on screen, whose threads are listed; null for none. */
  groupId?: string | null;
  onOpen: (agentId: string) => void;
  onBack: () => void;
}) {
  const { threads: threadLists, notices: noticeLists } = useCatervas();
  // The threads of the workspace on screen, read when Waiting on you shows and again at each change.
  useEffect(() => {
    if (groupId !== null) void store.loadThreads(groupId);
  }, [groupId]);
  const threads = groupId === null ? undefined : threadLists[groupId];
  const looked = useLooked();
  // Notices from Catervas that belong to no thread, such as an export that failed three times in a row.
  const notices = groupId === null ? [] : (noticeLists[groupId] ?? []);
  const waiting = approvalsNewestFirst(agents.flatMap((agent) => agent.pendingPermissions.map((permission) => ({ agent, permission }))));
  const count = needsPerson(agents, threads, notices.length, looked).count;
  // Questions an agent asked inside a chat with ask_in_chat, answerable here as on the chat's own card.
  const allInChats = agents
    .flatMap((agent) => (agent.chatQuestions ?? []).map((question) => ({ agent, question })))
    .sort((a, b) => b.question.askedAt - a.question.askedAt);
  const groups = unsettledGroups(threads ?? [], looked);
  // An approval or a question that a "Needs you" thread card shows is answered there, so it is not listed twice.
  const drawn = drawnInThreads(groups);
  const approvals = waiting.filter(({ agent, permission }) => !drawn.has(`${agent.id} ${permission.sessionId}`));
  const inChats = questionsLeftOver(allInChats, drawn);
  // Things, not cards: a thread with two questions counts two, as the sidebar counts them.
  const sizeOf = (group: ReasonGroup) =>
    group.reason !== "needs-you"
      ? group.threads.length
      : group.threads.reduce((total, thread) => total + Math.max(1, approvalsOf(thread, waiting).length + allInChats.filter((each) => threadKey(thread) === `${each.agent.id} ${each.question.sessionId}`).length), 0);
  const kinds = [
    ...(notices.length > 0 ? [{ id: "waiting-catervas", title: "From Catervas", count: notices.length, red: true }] : []),
    ...groups.map((group) => ({ id: `waiting-${group.reason}`, title: group.title, count: sizeOf(group), red: group.reason === "needs-you" })),
    { id: "waiting-chats", title: "Asked in a chat", count: inChats.length, red: true },
    { id: "waiting-approvals", title: "Approvals", count: approvals.length, red: true },
  ].filter((kind) => kind.count > 0);
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title="Waiting on you" onBack={onBack} />
      {/* One centred column, as the design system draws Waiting on you (16 December 2026). */}
      <div className="mx-auto w-full max-w-[820px] px-4 pt-4 pb-6 md:px-6">
        <p className="mb-4 text-[13px] text-ink-3">
          {count === 0 ? "Nothing is waiting for you." : `${count} ${count === 1 ? "thing is" : "things are"} waiting for you.`}
        </p>
        <NoticesOffer />
        {kinds.length > 1 && (
          <nav aria-label="Kinds of things waiting" className="mb-5 flex flex-wrap gap-1.5">
            {kinds.map((kind) => (
              <button
                key={kind.id}
                type="button"
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line-mid bg-surface px-3 text-[12px] font-medium text-ink-2 hover:bg-sunken pointer-coarse:h-10"
                onClick={() => document.getElementById(kind.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              >
                {kind.title}
                <span className={`rounded-full px-1.5 ${kind.red ? "bg-wait-soft text-wait-ink" : "bg-idle-soft text-idle-ink"}`}>{kind.count}</span>
              </button>
            ))}
          </nav>
        )}
        {notices.length > 0 && groupId !== null && (
          <Section id="waiting-catervas" title="From Catervas" hint="Catervas itself needs you here. Each one goes away by itself once it is solved." count={notices.length}>
            {notices.map((notice) => (
              <li key={notice.id} className="panel min-w-0 space-y-2 px-4 py-3 text-[13px]">
                <p className="font-medium text-ink">{notice.title}</p>
                <p className="text-ink-2 [overflow-wrap:anywhere]">{notice.text}</p>
                <div className="flex gap-2">
                  {notice.action === "settings:export" && (
                    <Button dense onClick={() => store.showGroup(groupId, "access")}>
                      Open the Export settings
                    </Button>
                  )}
                  <Button variant="quiet" dense onClick={() => void store.dismissNotice(groupId, notice.id)}>
                    Dismiss
                  </Button>
                </div>
              </li>
            ))}
          </Section>
        )}
        {groups.map((group) => (
          <Section
            key={group.reason}
            id={`waiting-${group.reason}`}
            title={group.title}
            hint={REASON_HINTS[group.reason]}
            count={sizeOf(group)}
            action={
              group.reason === "idle" ? (
                <ConfirmButton
                  variant="plain"
                  dense
                  question="Their open requests will count as finished."
                  confirmLabel={`Settle ${group.threads.length} ${group.threads.length === 1 ? "thread" : "threads"}`}
                  onConfirm={() => void settleAll(group.threads)}
                >
                  Settle all
                </ConfirmButton>
              ) : undefined
            }
          >
            {threadItems(group)}
          </Section>
        ))}
        {inChats.length > 0 && (
          <Section
            id="waiting-chats"
            title="Asked in a chat"
            hint="Answer here or in the chat. The answer goes to that conversation."
            count={inChats.length}
          >
            {inChats.map(({ agent, question }) => (
              <li key={`${agent.id}-${question.id}`} className="min-w-0 space-y-1.5">
                <ChatQuestions
                  item={{ kind: "questions", key: question.askedAt, id: question.id, questions: question.questions }}
                  agent={agent}
                  sessionId={question.sessionId}
                  marked={false}
                />
                <Button variant="quiet" dense onClick={() => openQuestion(agent, question, onOpen)}>
                  Open the conversation
                </Button>
              </li>
            ))}
          </Section>
        )}
        {approvals.length > 0 && (
          <Section
            id="waiting-approvals"
            title="Approvals"
            count={approvals.length}
          >
            {approvalItems(approvals)}
          </Section>
        )}
        {count === 0 && kinds.length === 0 && (
          <EmptyNote>
            When an agent, a job or a card needs you, it shows here.
          </EmptyNote>
        )}
      </div>
    </main>
  );

  /** The approvals of a list that were asked in this thread. */
  function approvalsOf(thread: { agentId: string; sessionId: string }, list: typeof waiting) {
    return list.filter(({ agent, permission }) => agent.id === thread.agentId && permission.sessionId === thread.sessionId);
  }

  /** One thread after another, so that a refusal of one leaves the rest as it is. */
  async function settleAll(list: ReasonGroup["threads"]) {
    for (const thread of list) await store.settleThread(thread.agentId, thread.sessionId, true);
  }

  // A plain function, not a component, so that a question's own state is kept when the page is drawn again.
  function threadItems(group: ReasonGroup) {
    return group.threads.map((thread) => {
      const agent = agents.find((each) => each.id === thread.agentId);
      // A thread that needs the person also shows its questions asked in the chat, so that they are answered here.
      const questions = group.reason === "needs-you" && agent ? (agent.chatQuestions ?? []).filter((question) => question.sessionId === thread.sessionId) : [];
      return (
        <ThreadCard
          key={`${thread.agentId}-${thread.sessionId}`}
          thread={thread}
          onOpen={onOpen}
          requests={thread.requests.filter((request) => request.state !== "closed")}
          // A thread whose agent works now cannot be settled by hand: the reply would unsettle it again at once.
          settle={group.reason !== "working"}
          red={group.reason === "needs-you"}
        >
          {agent && questions.length > 0 &&
            questions.map((question) => (
              <ChatQuestions
                key={question.id}
                item={{ kind: "questions", key: question.askedAt, id: question.id, questions: question.questions }}
                agent={agent}
                sessionId={question.sessionId}
                marked={false}
              />
            ))}
          {group.reason === "needs-you" &&
            approvalsOf(thread, waiting).map((each) => (
              <div key={each.permission.id} className="border-t border-line pt-3">
                {approvalBody(each)}
              </div>
            ))}
        </ThreadCard>
      );
    });
  }

  function approvalItems(list: typeof waiting) {
    return list.map((each) => (
      <li key={`${each.agent.id}-${each.permission.id}`} className="panel min-w-0 px-4 py-3.5">
        {approvalBody(each)}
      </li>
    ));
  }

  function approvalBody({ agent, permission }: (typeof waiting)[number]) {
    return (
      <div className="flex items-start gap-3">
        <Seal agent={agent} size={28} />
        {isJobQuestion(permission.id) ? (
          <div className="min-w-0 flex-1">
            <JobQuestion agent={agent} question={permission} />
            <Button variant="quiet" className="mt-2" onClick={() => openQuestion(agent, permission, onOpen)}>
              Open {agent.name}
            </Button>
          </div>
        ) : (
        <div className="min-w-0 flex-1">
          <AskedStep permission={permission} className="max-h-96">
            <button
              className="font-medium underline-offset-2 hover:underline"
              onClick={() => onOpen(agent.id)}
            >
              {agent.name}
            </button>{" "}
            wants to <span className="font-mono text-[12px]">{permission.tool}</span>
          </AskedStep>
          <div className="mt-2 flex flex-wrap gap-2">
            {orderedAnswers(permission.options).map(({ option, variant }) => (
              <Button
                key={option.id}
                variant={variant}
                className="max-w-full min-w-0"
                title={option.label}
                onClick={onSinglePress(() => void store.answer(agent.id, permission.id, option.id))}
              >
                <span className="truncate">{option.label}</span>
              </Button>
            ))}
            <Button variant="quiet" className="ml-auto" onClick={() => openQuestion(agent, permission, onOpen)}>
              Open the conversation
            </Button>
          </div>
        </div>
        )}
      </div>
    );
  }
}

/** A short line under each group of threads, saying what the person can do. */
const REASON_HINTS: Record<ReasonGroup["reason"], string> = {
  "needs-you": "An agent waits for your answer or your decision, a restart stopped its work, or a reply ended with a problem.",
  idle: "Nothing goes on here and nothing needs you. Open a thread to go on, or settle it.",
  merge: "The work is done. It waits for its pull request to be merged.",
  working: "An agent works on these now.",
};

/** One kind of thing waiting, under its heading, in two columns where the page is wide enough. */
function Section({ id, title, hint, count, action, children }: { id: string; title: string; hint?: string; count: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="mb-7 scroll-mt-4">
      <div className="mb-1 flex items-baseline gap-2">
        <h2 id={`${id}-title`} className="text-[15px] font-semibold text-ink">
          {title}
        </h2>
        <span className="text-[12px] font-medium text-ink-3">{count}</span>
        {action && <span className="ml-auto self-center">{action}</span>}
      </div>
      {hint ? <p className="mb-3 text-[12px] text-ink-3">{hint}</p> : <div className="mb-3" />}
      <ul className="grid items-start gap-3 lg:grid-cols-2">{children}</ul>
    </section>
  );
}

