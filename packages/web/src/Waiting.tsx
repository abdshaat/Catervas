import { useEffect, useState, type ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { PersonMark } from "./PersonMark";
import { asksYouFirst, firstReaderLabel, isShared } from "./people";
import { store as dashboard, useCatervas } from "./store";
import { isJobQuestion } from "./jobAnswers";
import { JobQuestion } from "./JobQuestion";
import { waitingCount } from "./Rail";
import { approvalsNewestFirst, cardsWaitingOnYou, givenBy, type CardForYou } from "./waitingCards";
import { AnswerCard } from "./AnswerCard";
import { ChatQuestions } from "./ChatQuestions";
import { ThreadCard } from "./Threads";
import { drawnInThreads, questionsLeftOver, unsettledGroups, waitingOnYouCount, type ReasonGroup } from "./threads";
const store = dashboard;
import { Button, EmptyNote, orderedAnswers, PageHeader, Seal } from "./ui";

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
  /** The workspace on screen, whose board's cards given to the reader are listed too; null for none. */
  groupId?: string | null;
  onOpen: (agentId: string) => void;
  onBack: () => void;
}) {
  const { people, me, kanban, threads: threadLists } = useCatervas();
  // The threads of the workspace on screen, read when Waiting on you shows and again at each change.
  useEffect(() => {
    if (groupId !== null) void store.loadThreads(groupId);
  }, [groupId]);
  const threads = groupId === null ? undefined : threadLists[groupId];
  const groups = unsettledGroups(threads ?? []);
  const cards = groupId === null ? [] : cardsWaitingOnYou(kanban[groupId], people[groupId]?.you ?? null);
  const youId = me?.personId ?? null;
  const all = approvalsNewestFirst(agents.flatMap((agent) => agent.pendingPermissions.map((permission) => ({ agent, permission }))));
  // Where several people share a workspace, the requests put to the reader first come first, and those put to
  // someone else follow under a heading of their own, so that nothing waits while that person is away.
  const sharedHere = (agent: AgentView) => agent.group !== null && isShared(people[agent.group.id]);
  const anyShared = agents.some(sharedHere);
  const othersFirst = all.filter(({ agent, permission }) => sharedHere(agent) && permission.askFirst && !asksYouFirst(permission.askFirst, youId));
  const waiting = all.filter((each) => !othersFirst.includes(each));
  const count = waitingOnYouCount(threads, waitingCount(agents), cards.length);
  const answered = useAnswered(anyShared, all.length);
  // Questions an agent asked inside a chat with ask_in_chat, answerable here as on the chat's own card.
  const allInChats = agents
    .flatMap((agent) => (agent.chatQuestions ?? []).map((question) => ({ agent, question })))
    .sort((a, b) => b.question.askedAt - a.question.askedAt);
  // A question that a "Needs you" thread card shows is answered there, so it is not listed twice.
  const inChats = questionsLeftOver(allInChats, drawnInThreads(groups));
  // What waits, by the kind of answer it needs: a pick, the person's own words, something to do, or a yes.
  const decisions = cards.filter(({ card }) => card.ask?.kind === "choice" || card.ask?.kind === "yes-no");
  const questions = cards.filter(({ card }) => card.ask?.kind === "text");
  const tasks = cards.filter((each) => !decisions.includes(each) && !questions.includes(each));
  const kinds = [
    ...groups.map((group) => ({ id: `waiting-${group.reason}`, title: group.title, count: group.threads.length })),
    { id: "waiting-decisions", title: "Decisions", count: decisions.length },
    { id: "waiting-questions", title: "Questions", count: questions.length },
    { id: "waiting-chats", title: "Asked in a chat", count: inChats.length },
    { id: "waiting-tasks", title: "Tasks for you", count: tasks.length },
    { id: "waiting-approvals", title: "Approvals", count: waiting.length },
    { id: "waiting-others", title: "Asked of someone else", count: othersFirst.length },
  ].filter((kind) => kind.count > 0);
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title="Waiting on you" onBack={onBack} />
      {/* One centred column, as the design system draws Waiting on you (16 December 2026). */}
      <div className="mx-auto w-full max-w-[820px] px-4 pt-4 pb-6 md:px-6">
        <p className="mb-4 text-[13px] text-ink-3">
          {count === 0 ? "Nothing is waiting for you." : `${count} ${count === 1 ? "thing is" : "things are"} waiting for you.`}
        </p>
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
                <span className="rounded-full bg-wait-soft px-1.5 text-wait-ink">{kind.count}</span>
              </button>
            ))}
          </nav>
        )}
        {groups.map((group) => (
          <Section key={group.reason} id={`waiting-${group.reason}`} title={group.title} hint={REASON_HINTS[group.reason]} count={group.threads.length}>
            {threadItems(group)}
          </Section>
        ))}
        {decisions.length > 0 && groupId !== null && (
          <Section id="waiting-decisions" title="Decisions" hint="Pick an answer, or write your own." count={decisions.length}>
            {cardItems(decisions, groupId, youId)}
          </Section>
        )}
        {questions.length > 0 && groupId !== null && (
          <Section id="waiting-questions" title="Questions" count={questions.length}>
            {cardItems(questions, groupId, youId)}
          </Section>
        )}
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
                  shared={sharedHere(agent)}
                  marked={false}
                />
                <Button variant="quiet" dense onClick={() => openQuestion(agent, question, onOpen)}>
                  Open the conversation
                </Button>
              </li>
            ))}
          </Section>
        )}
        {tasks.length > 0 && groupId !== null && (
          <Section
            id="waiting-tasks"
            title="Tasks for you"
            count={tasks.length}
          >
            {cardItems(tasks, groupId, youId)}
          </Section>
        )}
        {waiting.length > 0 && (
          <Section
            id="waiting-approvals"
            title="Approvals"
            count={waiting.length}
          >
            {approvalItems(waiting)}
          </Section>
        )}
        {othersFirst.length > 0 && (
          <Section
            id="waiting-others"
            title="Approvals asked of someone else first"
            hint="You can answer them too."
            count={othersFirst.length}
          >
            {approvalItems(othersFirst)}
          </Section>
        )}
        {count === 0 && kinds.length === 0 && (
          <EmptyNote>
            When an agent, a job or a card needs you, it shows here.
          </EmptyNote>
        )}
        {answered.length > 0 && (
          <section aria-labelledby="inbox-answered" className="mt-6">
            <h2 id="inbox-answered" className="mb-2 text-[13px] font-medium text-ink-3">
              Answered recently
            </h2>
            <ul className="panel divide-y divide-line">
              {answered.map((each) => {
                const agent = agents.find((candidate) => candidate.id === each.agentId);
                return (
                  <li key={`${each.agentId}-${each.id}-${each.at}`} className="flex items-start gap-3 px-4 py-3 text-[13px]">
                    {agent ? <Seal agent={agent} size={28} /> : null}
                    <div className="min-w-0 flex-1">
                      <p className="[overflow-wrap:anywhere]">
                        <span className="font-medium">{each.agentName}</span> asked to <span className="font-mono text-[12px]">{each.tool || "act"}</span>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-2">
                        <PersonMark personId={each.by.personId} name={each.by.name} size={18} />
                        <span>
                          {each.by.personId === youId ? "You" : each.by.name}{" "}
                          {each.choice === null ? "withdrew it" : `chose “${each.choiceLabel ?? each.choice}”`}
                        </span>
                        <span className="text-ink-3">· {new Date(each.at).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </main>
  );

  // A plain function, not a component, so that a question's own state is kept when the page is drawn again.
  function threadItems(group: ReasonGroup) {
    return group.threads.map((thread) => {
      const agent = agents.find((each) => each.id === thread.agentId);
      // A thread that needs the person also shows its questions asked in the chat, so that they are answered here.
      const questions = group.reason === "needs-you" && agent ? (agent.chatQuestions ?? []).filter((question) => question.sessionId === thread.sessionId) : [];
      return (
        <ThreadCard key={`${thread.agentId}-${thread.sessionId}`} thread={thread} onOpen={onOpen} requests={thread.requests.filter((request) => request.state !== "closed")}>
          {agent && questions.length > 0 &&
            questions.map((question) => (
              <ChatQuestions
                key={question.id}
                item={{ kind: "questions", key: question.askedAt, id: question.id, questions: question.questions }}
                agent={agent}
                sessionId={question.sessionId}
                shared={sharedHere(agent)}
                marked={false}
              />
            ))}
        </ThreadCard>
      );
    });
  }

  function approvalItems(list: typeof all) {
    return (
          <>
            {list.map(({ agent, permission }) => (
              <li key={`${agent.id}-${permission.id}`} className="panel min-w-0 px-4 py-3.5">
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
                    <p
                      className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]"
                      title={`${agent.name} wants to ${permission.tool}`}
                    >
                      <button
                        className="font-medium underline-offset-2 hover:underline"
                        onClick={() => onOpen(agent.id)}
                      >
                        {agent.name}
                      </button>{" "}
                      wants to <span className="font-mono text-[12px]">{permission.tool}</span>
                    </p>
                    {permission.askFirst && sharedHere(agent) && (
                      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px]">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${
                            asksYouFirst(permission.askFirst, youId) ? "bg-wait-soft text-wait-ink" : "border border-line-mid bg-surface text-ink-2"
                          }`}
                        >
                          {permission.askFirst.kind === "person" && (
                            <PersonMark personId={permission.askFirst.personId} name={permission.askFirst.name} size={16} />
                          )}
                          {firstReaderLabel(permission.askFirst, youId)}
                        </span>
                        {agent.group && <span className="text-ink-3">{agent.group.name}</span>}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {orderedAnswers(permission.options).map(({ option, variant }) => (
                        <Button
                          key={option.id}
                          variant={variant}
                          className="max-w-full min-w-0"
                          title={option.label}
                          onClick={() => void store.answer(agent.id, permission.id, option.id)}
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
              </li>
            ))}
          </>
    );
  }
}

/** A short line under each group of threads, saying what the person can do. */
const REASON_HINTS: Record<ReasonGroup["reason"], string> = {
  "needs-you": "An agent waits for your answer or your decision.",
  idle: "Nothing goes on, and work is left. Open the thread to go on, or close what you no longer want.",
  merge: "The work is done. It waits for its pull request to be merged.",
  working: "An agent works on these now.",
};

/** One kind of thing waiting, under its heading, in two columns where the page is wide enough. */
function Section({ id, title, hint, count, children }: { id: string; title: string; hint?: string; count: number; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="mb-7 scroll-mt-4">
      <div className="mb-1 flex items-baseline gap-2">
        <h2 id={`${id}-title`} className="text-[15px] font-semibold text-ink">
          {title}
        </h2>
        <span className="text-[12px] font-medium text-ink-3">{count}</span>
      </div>
      {hint ? <p className="mb-3 text-[12px] text-ink-3">{hint}</p> : <div className="mb-3" />}
      <ul className="grid items-start gap-3 lg:grid-cols-2">{children}</ul>
    </section>
  );
}

/** The cards of the board waiting on the reader, each answered in place, as list items of a section. */
function cardItems(items: CardForYou[], groupId: string, youId: string | null) {
  return items.map(({ card, columnName }) => (
    <li key={card.id} className="min-w-0">
      <AnswerCard card={card} groupId={groupId} from={givenBy(card, youId)} meta={[`In ${columnName}`, ...(card.dueDate ? [`due ${card.dueDate}`] : [])]} />
    </li>
  ));
}

/** One approval answered by a person, as `GET /api/approvals` lists them. */
interface Answered {
  agentId: string;
  agentName: string;
  sessionId: string | null;
  id: string;
  tool: string;
  choice: string | null;
  choiceLabel: string | null;
  by: { personId: string; name: string };
  at: number;
}

/** The approvals answered lately, read again whenever the number waiting changes. Only kept in a shared workspace. */
function useAnswered(shared: boolean, waitingNow: number): Answered[] {
  const [answered, setAnswered] = useState<Answered[]>([]);
  useEffect(() => {
    if (!shared) return;
    let current = true;
    void store.approvals().then((list) => {
      if (current && list) setAnswered(list.answered.slice(0, 10) as Answered[]);
    });
    return () => {
      current = false;
    };
  }, [shared, waitingNow]);
  return shared ? answered : [];
}

