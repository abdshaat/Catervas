import {
  ArrowRight,
  Check,
  Hourglass,
  Mountain,
  Pause,
  Play,
  ChevronDown,
  ChevronUp,
  CornerLeftUp,
  Download,
  Flag,
  FolderOutput,
  ListChecks,
  Paperclip,
  PanelRightClose,
  PanelRightOpen,
  Trash2,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentView, GroupView, KanbanBoard, KanbanCardDetail, KanbanCardView, PageContent } from "@catervas/daemon";
import type { CardWork } from "@catervas/core";
import { askLabel } from "./AnswerCard";
import { cardWorkHint, cardWorkStatus, pullRequestName, stepsDone } from "./cardWork";
import { CARD_LEVELS, cardLevel, cardsIn, cardsUnder, dueWords, finishedColumnOf, insideChoices, subCardsOf, timeline, waitChoices, epicStateWords, today, type ShownPlace, type TimelineEntry } from "./kanbanBoard";
import { MoveCards } from "./MoveCards";
import { FactoryRunPanel } from "./FactoryRunPanel";
import { PersonMark } from "./PersonMark";
import { boardPeople, holderWords } from "./people";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, FIELD, Seal, StatusDot, statusOf } from "./ui";

const PageEditor = lazy(() => import("./PageEditor"));

/*
 * The opened card: a large window over the board (the owner's design of 28 November 2026). The
 * card itself is on the left: where it sits, its title, its column with a step to the next and a tick to finish,
 * a block of details, its description in the same editor as pages, its sub-cards with how far they have come,
 * and its files. Its comments and its history are on the right, in one timeline, with the box for a new comment
 * at the bottom. The design is on the page "Team workflows: cards inside cards".
 */

type Priority = NonNullable<KanbanCardView["priority"]>;

export const PRIORITIES: { value: Priority; label: string; tone: string }[] = [
  { value: "urgent", label: "Urgent", tone: "text-fail-ink" },
  { value: "high", label: "High", tone: "text-wait-ink" },
  { value: "normal", label: "Normal", tone: "text-run-ink" },
  { value: "low", label: "Low", tone: "text-ink-3" },
];

/** A card's priority as a small flag with its name, or nothing when none is chosen. */
export function PriorityMark({ priority, words = true }: { priority: KanbanCardView["priority"]; words?: boolean }) {
  const found = PRIORITIES.find((each) => each.value === priority);
  if (!found) return null;
  return (
    <span className={`inline-flex items-center gap-1 ${found.tone}`} title={`${found.label} priority`}>
      <Flag size={13} aria-hidden fill="currentColor" />
      {words ? <span className="text-[12px]">{found.label}</span> : <span className="sr-only">{found.label} priority</span>}
    </span>
  );
}

/** "12 KB", "3.4 MB". */
function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The words of a delete question: what goes with the card, every card under it included when the board is given. */
export function deleteWords(card: KanbanCardView, board?: KanbanBoard): string {
  const subs = Math.max(card.subCards?.total ?? 0, board ? cardsUnder(board, card.id).length : 0);
  if (subs === 0) return "Its comments go with it.";
  return `Its ${subs === 1 ? "sub-card" : `${subs} sub-cards`} and all their comments go with it.`;
}

export function CardWindow({
  group,
  board,
  card,
  members,
  onMove,
  onOpen,
  onClose,
}: {
  group: GroupView;
  board: KanbanBoard;
  card: KanbanCardView;
  members: AgentView[];
  onMove: (card: KanbanCardView, columnId: string, place: ShownPlace) => void;
  /** Open another card in this window, such as a sub-card or the card above. */
  onOpen: (cardId: string) => void;
  onClose: () => void;
}) {
  const groupPeople = useCatervas().people[group.id];
  const workChanges = useCatervas().cardWorkChanges[card.id] ?? 0;
  const shared = boardPeople(board, groupPeople).length > 1;
  const youId = groupPeople?.you.personId ?? null;
  const [detail, setDetail] = useState<KanbanCardDetail | null>(null);
  const [title, setTitle] = useState(card.title);
  const [timelineShown, setTimelineShown] = useState(true);
  const [moving, setMoving] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const assignee = card.assignee;
  const agent = assignee?.kind === "agent" ? members.find((member) => member.id === assignee.id) : undefined;
  const column = board.columns.find((each) => each.id === card.columnId);
  const columnIndex = board.columns.findIndex((each) => each.id === card.columnId);
  const last = board.columns[board.columns.length - 1]!;
  const finished = finishedColumnOf(board) ?? last;
  const parent = card.parentId ? board.cards.find((each) => each.id === card.parentId) : undefined;
  const grandparent = parent?.parentId ? board.cards.find((each) => each.id === parent.parentId) : undefined;
  // Cards go three levels deep, so a card on the third level holds no sub-cards.
  const level = detail?.level ?? cardLevel(board, card);
  // The cards the arrows step through: the card's column on the board, or its parent's sub-cards.
  const siblings = parent ? subCardsOf(board, parent.id) : cardsIn(board, card.columnId);
  const place = siblings.findIndex((each) => each.id === card.id);

  // The card in full is read when it opens, and again whenever someone changes it.
  useEffect(() => {
    let current = true;
    void store.loadKanbanCard(group.id, card.id).then((read) => {
      if (current && read) setDetail(read);
    });
    return () => {
      current = false;
    };
  }, [group.id, card.id, card.updatedAt, card.commentCount, card.fileCount, card.subCards?.total, card.subCards?.done, workChanges]);
  useEffect(() => {
    setTitle(card.title);
  }, [card.title]);
  useEffect(() => {
    dialog.current?.focus();
  }, [card.id]);

  const change = (patch: Parameters<typeof store.changeKanbanCard>[2]) => void store.changeKanbanCard(group.id, card.id, patch).then((read) => read && setDetail(read));
  const saveTitle = () => {
    const clean = title.trim();
    if (clean === "") setTitle(card.title);
    else if (clean !== card.title) change({ title: clean });
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-0 md:p-6" onKeyDown={(event) => event.key === "Escape" && onClose()}>
      <div aria-hidden className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={`${card.epic ? "Epic" : parent ? "Sub-card" : "Card"}: ${card.title}`}
        tabIndex={-1}
        className="sheet-in relative flex h-full w-full max-w-[1120px] flex-col overflow-hidden bg-panel shadow-[var(--shadow-pop)] focus:outline-none md:h-[min(90vh,880px)] md:rounded-xl md:border md:border-line"
      >
        {/* Where the card sits, the arrows to the card above and below, and closing. */}
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-3 text-[12px] text-ink-3">
          <nav aria-label="Where this card sits" className="flex min-w-0 items-center gap-1">
            <span className="truncate">{group.name}</span>
            <span aria-hidden>/</span>
            <span>Board</span>
            <span aria-hidden>/</span>
            <span className="truncate">{column?.name}</span>
            {grandparent && (
              <>
                <span aria-hidden>/</span>
                <button className="truncate rounded px-1 text-ink-2 underline-offset-2 hover:bg-hover hover:underline" onClick={() => onOpen(grandparent.id)}>
                  {grandparent.title}
                </button>
              </>
            )}
            {parent && (
              <>
                <span aria-hidden>/</span>
                <button className="truncate rounded px-1 text-ink-2 underline-offset-2 hover:bg-hover hover:underline" onClick={() => onOpen(parent.id)}>
                  {parent.title}
                </button>
              </>
            )}
          </nav>
          <span className="ml-auto" />
          <Button
            variant="quiet"
            iconOnly
            dense
            aria-label={parent ? "The sub-card above" : "The card above in this column"}
            title="Above"
            disabled={place <= 0}
            onClick={() => onOpen(siblings[place - 1]!.id)}
          >
            <ChevronUp size={16} aria-hidden />
          </Button>
          <Button
            variant="quiet"
            iconOnly
            dense
            aria-label={parent ? "The sub-card below" : "The card below in this column"}
            title="Below"
            disabled={place < 0 || place >= siblings.length - 1}
            onClick={() => onOpen(siblings[place + 1]!.id)}
          >
            <ChevronDown size={16} aria-hidden />
          </Button>
          <Button
            variant="quiet"
            iconOnly
            dense
            aria-label={parent ? "Move this sub-card to another workspace" : "Move this card to another workspace"}
            title="Move to another workspace"
            onClick={() => setMoving(true)}
          >
            <FolderOutput size={15} aria-hidden />
          </Button>
          <ConfirmButton
            confirmLabel={parent ? "Delete sub-card" : "Delete card"}
            question={deleteWords(card, board)}
            onConfirm={() => {
              if (parent) onOpen(parent.id);
              else onClose();
              void store.deleteKanbanCard(group.id, card.id);
            }}
            aria-label={parent ? "Delete this sub-card" : "Delete this card"}
            title="Delete"
            dense
          >
            <Trash2 size={15} aria-hidden />
          </ConfirmButton>
          <Button
            variant="quiet"
            iconOnly
            dense
            className="max-md:hidden"
            aria-label={timelineShown ? "Hide the comments and history" : "Show the comments and history"}
            aria-pressed={timelineShown}
            title={timelineShown ? "Hide comments" : "Show comments"}
            onClick={() => setTimelineShown(!timelineShown)}
          >
            {timelineShown ? <PanelRightClose size={16} aria-hidden /> : <PanelRightOpen size={16} aria-hidden />}
          </Button>
          <Button variant="quiet" iconOnly aria-label="Close the card" title="Close" onClick={onClose}>
            <X size={16} aria-hidden />
          </Button>
        </div>

        {/* On a phone the card and its timeline stack and scroll together; as grid rows they shrank and overlapped, so
            the sub-cards and files were hidden under the timeline (QA, 7 December 2026). */}
        <div className={`min-h-0 flex-1 max-md:block max-md:overflow-y-auto md:grid ${timelineShown ? "md:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]" : ""}`}>
          {/* The card itself. */}
          <div className="min-h-0 space-y-5 px-5 py-4 md:overflow-y-auto md:px-8 md:py-6">
            <p className="flex items-center gap-2 text-[12px] text-ink-3">
              {card.epic ? (
                <>
                  <span className="flex items-center gap-1 rounded border border-line px-1.5 py-0.5 font-medium text-ink-2">
                    <Mountain size={12} aria-hidden />
                    Epic
                  </span>
                  <span title="Where the epic stands">{epicStateWords(card.epic.state)}</span>
                  {card.epic.specPage && (
                    <button className="truncate rounded px-1 text-ink-2 underline underline-offset-2 hover:bg-hover" onClick={() => store.showItem(group.id, card.epic!.specPage!.id)}>
                      Open spec: {card.epic.specPage.name}
                    </button>
                  )}
                  <EpicRun group={group} card={card} members={members} onRead={setDetail} />
                </>
              ) : (
                <span className="rounded border border-line px-1.5 py-0.5 font-medium text-ink-2">{parent ? "Sub-card" : "Card"}</span>
              )}
              {card.subCards && (
                <span className="flex items-center gap-1" title="Sub-cards">
                  <ListChecks size={13} aria-hidden />
                  {card.subCards.total}
                </span>
              )}
            </p>
            {card.epic?.state === "draft" && card.epic.specPage && <FactoryApproval group={group} card={card} members={members} onRead={setDetail} />}
            {card.epic && <FactoryRunPanel groupId={group.id} epicId={card.id} />}

            <label className="block">
              <span className="sr-only">Title</span>
              <textarea
                rows={1}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={saveTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    (event.target as HTMLTextAreaElement).blur();
                  }
                }}
                className="field-sizing-content w-full resize-none rounded-md border border-transparent bg-transparent px-1 py-0.5 font-display text-[24px] leading-tight font-semibold hover:border-line focus:border-focus focus:outline-none"
              />
            </label>

            {/* Its column, a step to the next one, and a tick that finishes it. */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Column"
                className={`${FIELD} h-8 w-auto min-w-36 font-medium`}
                value={card.columnId}
                onChange={(event) => onMove(card, event.target.value, "bottom")}
              >
                {board.columns.map((each) => (
                  <option key={each.id} value={each.id}>
                    {each.name}
                  </option>
                ))}
              </select>
              <Button
                dense
                iconOnly
                aria-label={columnIndex < board.columns.length - 1 ? `Move it to ${board.columns[columnIndex + 1]!.name}` : "It is in the last column"}
                title="Next column"
                disabled={columnIndex >= board.columns.length - 1}
                onClick={() => onMove(card, board.columns[columnIndex + 1]!.id, "bottom")}
              >
                <ArrowRight size={14} aria-hidden />
              </Button>
              <Button
                dense
                iconOnly
                variant={card.columnId === finished.id ? "primary" : "plain"}
                aria-label={card.columnId === finished.id ? `It is in ${finished.name}` : `Finish it: move it to ${finished.name}`}
                title={`Move to ${finished.name}`}
                disabled={card.columnId === finished.id}
                onClick={() => onMove(card, finished.id, "bottom")}
              >
                <Check size={14} aria-hidden />
              </Button>
            </div>

            <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-[13px] sm:grid-cols-2">
              <Field label="Dates" wide>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Start day"
                    title="Start day"
                    className={`${FIELD} h-8 w-[9.5rem]`}
                    value={card.startDate ?? ""}
                    onChange={(event) => change({ startDate: event.target.value === "" ? null : event.target.value })}
                  />
                  <ArrowRight size={13} aria-hidden className="text-ink-3" />
                  <input
                    type="date"
                    aria-label="Due day"
                    title="Due day"
                    className={`${FIELD} h-8 w-[9.5rem]`}
                    value={card.dueDate ?? ""}
                    onChange={(event) => change({ dueDate: event.target.value === "" ? null : event.target.value })}
                  />
                </div>
              </Field>

              <Field label="Given to">
                <div className="flex min-w-0 items-center gap-2">
                  {card.assignee?.kind === "agent" && <Seal agent={{ id: card.assignee.id, name: card.assignee.name }} size={22} />}
                  {card.assignee?.kind === "person" && <PersonMark personId={card.assignee.id} name={card.assignee.name} size={22} />}
                  <AssigneePicker board={board} members={members} card={card} youId={youId} shared={shared} onChange={(value) => change({ assignee: value })} />
                </div>
              </Field>

              <Field label="Priority">
                <div className="flex items-center gap-2">
                  <PriorityMark priority={card.priority} words={false} />
                  <select
                    aria-label="Priority"
                    className={`${FIELD} h-8 min-w-0 flex-1`}
                    value={card.priority ?? ""}
                    onChange={(event) => change({ priority: event.target.value === "" ? null : (event.target.value as Priority) })}
                  >
                    <option value="">None</option>
                    {PRIORITIES.map((each) => (
                      <option key={each.value} value={each.value}>
                        {each.label}
                      </option>
                    ))}
                  </select>
                </div>
              </Field>

              <Field label="Labels">
                <Labels labels={card.labels} onChange={(labels) => change({ labels })} />
              </Field>

              <Field label={parent ? "Inside" : "Put inside"}>
                <InsidePicker board={board} card={card} onChange={(parentId) => change({ parentId })} />
              </Field>

              <Field label="Waits for">
                <WaitsPicker board={board} card={detail ?? card} onOpen={onOpen} onChange={(waitsFor) => change({ waitsFor })} />
              </Field>
            </dl>

            {agent && detail?.work && <CardWorkBox work={detail.work} />}

            {agent && !detail?.work && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-[13px]">
                <StatusDot status={statusOf(agent)} />
                <span className="min-w-0 flex-1">
                  {agent.name} is <span className="lowercase">{statusOf(agent).label}</span>.
                </span>
                <Button dense onClick={() => void store.selectAgent(agent.id)}>
                  Open conversation
                </Button>
              </div>
            )}

            {card.ask && <AskSummary card={card} />}

            <Description groupId={group.id} card={card} onSave={(description) => change({ description })} />

            {detail?.handover && (
              <section aria-label="Hand-over note" className="rounded-lg border border-line px-3 py-2.5 text-[13px]">
                <h3 className="mb-1 text-[12px] font-semibold text-ink-2">Hand-over note{detail.handover.by ? ` from ${detail.handover.by}` : ""}</h3>
                <p className="whitespace-pre-wrap">{detail.handover.note}</p>
              </section>
            )}

            {level < CARD_LEVELS && <SubCards group={group} board={board} card={card} finishedId={finished.id} onOpen={onOpen} onMove={onMove} youId={youId} />}

            <Files groupId={group.id} card={card} detail={detail} onRead={setDetail} />
          </div>

          {/* Comments and history, in one timeline. */}
          {timelineShown && (
            <Timeline group={group} card={card} detail={detail} shared={shared} youId={youId} onRead={setDetail} />
          )}
        </div>
      </div>
      {moving && <MoveCards group={group} what={{ card }} onClose={() => setMoving(false)} onDone={() => onClose()} />}
    </div>
  );
}

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 ${wide ? "sm:col-span-2" : ""}`}>
      <dt className="text-ink-3">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function AssigneePicker({
  board,
  members,
  card,
  youId,
  shared,
  onChange,
}: {
  board: KanbanBoard;
  members: AgentView[];
  card: KanbanCardView;
  youId: string | null;
  shared: boolean;
  onChange: (value: string | null) => void;
}) {
  const groupPeople = useCatervas().people[board.groupId];
  const value = card.assignee === null ? "" : card.assignee.kind === "owner" ? "owner" : card.assignee.kind === "person" ? `person:${card.assignee.id}` : card.assignee.id;
  return (
    <select aria-label="Given to" className={`${FIELD} h-8 min-w-0 flex-1`} value={value} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}>
      <option value="">Nobody</option>
      {shared ? (
        <>
          <optgroup label="People">
            {boardPeople(board, groupPeople).map((person) => (
              <option key={person.id} value={`person:${person.id}`}>
                {person.name}
                {person.id === youId ? " (you)" : ""} · {person.role === "owner" ? "Owner" : "Member"}
              </option>
            ))}
            <option value="owner">The Owners</option>
          </optgroup>
          <optgroup label="Agents">
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </optgroup>
        </>
      ) : (
        <>
          <option value="owner">You</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </>
      )}
    </select>
  );
}

function Labels({ labels, onChange }: { labels: string[]; onChange: (labels: string[]) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    const label = text.trim();
    if (label === "") return;
    onChange([...labels, label]);
    setText("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {labels.map((each) => (
        <span key={each} className="kanban-label inline-flex items-center gap-1 pr-1">
          {each}
          <button
            aria-label={`Remove the label ${each}`}
            className="rounded-md p-0.5 text-ink-3 hover:bg-hover hover:text-ink"
            onClick={() => onChange(labels.filter((label) => label !== each))}
          >
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
      <input
        aria-label="Add a label"
        placeholder="Add a label"
        className={`${FIELD} h-7 w-28 text-[12px]`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

/**
 * The card a card sits inside. A sub-card names its card, with a way to make it a card of the board again. A card
 * of the board can be put inside another card, as long as it and the cards under it stay within three levels.
 */
function InsidePicker({ board, card, onChange }: { board: KanbanBoard; card: KanbanCardView; onChange: (parentId: string | null) => void }) {
  if (card.parentId) {
    return (
      <Button dense icon={<CornerLeftUp size={13} aria-hidden />} onClick={() => onChange(null)}>
        Make it a card of the board
      </Button>
    );
  }
  if (card.epic) return <span className="text-[12px] text-ink-3">An epic always stays on the board.</span>;
  const choices = insideChoices(board, card);
  if (choices.length === 0 && card.subCards) return <span className="text-[12px] text-ink-3">Its sub-cards hold sub-cards of their own, so it stays on the board.</span>;
  return (
    <select aria-label="Put it inside another card" className={`${FIELD} h-8 w-full`} value="" onChange={(event) => event.target.value && onChange(event.target.value)}>
      <option value="">On the board</option>
      {choices.map((each) => (
        <option key={each.id} value={each.id}>
          {each.title}
        </option>
      ))}
    </select>
  );
}

/**
 * Start and Pause for an epic. Start asks which one agent does all its work (owner, 9 December 2026), then gives it
 * the ready tasks, at most two at the same time. Pause lets the tasks that run finish and starts no new one.
 */
function EpicRun({ group, card, members, onRead }: { group: GroupView; card: KanbanCardView; members: AgentView[]; onRead: (detail: KanbanCardDetail) => void }) {
  const choices = members.filter((member) => !member.jobsOnly);
  const [agentId, setAgentId] = useState(card.epic?.agentId ?? choices[0]?.id ?? "");
  const state = card.epic?.state;
  if (state === "running") {
    const agent = members.find((member) => member.id === card.epic?.agentId);
    return (
      <span className="ml-auto flex items-center gap-2">
        {agent && <span className="text-ink-2">{agent.name} does its work</span>}
        <Button dense icon={<Pause size={13} aria-hidden />} onClick={() => void store.pauseEpic(group.id, card.id).then((read) => read && onRead(read))}>
          Pause
        </Button>
      </span>
    );
  }
  if (state !== "draft" && state !== "paused") return null;
  if (choices.length === 0) return <span className="ml-auto text-ink-3">Add an agent to this workspace to start the epic.</span>;
  return (
    <span className="ml-auto flex items-center gap-2">
      <select aria-label="The agent that does the epic's work" className={`${FIELD} h-7`} value={agentId} onChange={(event) => setAgentId(event.target.value)}>
        {choices.map((member) => (
          <option key={member.id} value={member.id}>
            {member.name}
          </option>
        ))}
      </select>
      <Button dense icon={<Play size={13} aria-hidden />} onClick={() => agentId && void store.startEpic(group.id, card.id, agentId).then((read) => read && onRead(read))}>
        {state === "paused" ? "Start again" : "Start"}
      </Button>
    </span>
  );
}

/**
 * Approve an epic's spec and build it (MVP epic, card kcard_ba550eaf53): one approval binds the spec's revision as it
 * is now, the repository, the branch, the tests, the budget and what the agent may do, and starts the epic on one
 * agent. Catervas refuses it when the spec changed after this form read it, or GitHub or a tested model is missing.
 */
function FactoryApproval({ group, card, members, onRead }: { group: GroupView; card: KanbanCardView; members: AgentView[]; onRead: (detail: KanbanCardDetail) => void }) {
  const choices = members.filter((member) => !member.jobsOnly);
  const repositories = group.connectedRepositories ?? [];
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState<number | null>(null);
  const [agentId, setAgentId] = useState(choices[0]?.id ?? "");
  const [repository, setRepository] = useState(repositories[0] ?? "");
  const [branch, setBranch] = useState("main");
  const [tests, setTests] = useState("pnpm test");
  const [budget, setBudget] = useState("");
  const [operations, setOperations] = useState<string[]>(["write-branch", "open-pull-request"]);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const specId = card.epic?.specPage?.id;
  useEffect(() => {
    if (open && specId) void store.pageRevision(specId).then(setRevision);
  }, [open, specId]);
  if (!open) {
    return (
      <Button dense icon={<Play size={13} aria-hidden />} onClick={() => setOpen(true)}>
        Approve the spec and build it
      </Button>
    );
  }
  const OPERATIONS: [string, string][] = [
    ["write-branch", "Write to a branch"],
    ["open-pull-request", "Open a pull request"],
    ["merge", "Merge its pull request"],
    ["deploy-test", "Deploy to a test target"],
  ];
  const dollars = budget.trim() === "" ? null : Number(budget);
  const ready = revision !== null && agentId !== "" && /^[\w.-]+\/[\w.-]+$/.test(repository) && branch.trim() !== "" && tests.trim() !== "" && (dollars === null || (Number.isFinite(dollars) && dollars >= 0));
  const approve = () => {
    setBusy(true);
    setRefused(null);
    void store
      .startFactoryRun(group.id, card.id, {
        agentId,
        specRevision: revision,
        repository,
        branch: branch.trim(),
        tests: tests.split("\n").map((line) => line.trim()).filter(Boolean),
        budgetCents: dollars === null ? null : Math.round(dollars * 100),
        operations,
      })
      .then((answer) => ("error" in answer ? setRefused(answer.error) : onRead(answer.detail)))
      .finally(() => setBusy(false));
  };
  return (
    <section aria-label="Approve the spec and build it" className="space-y-2 rounded-md border border-line p-3 text-[13px]">
      <p className="text-ink-2">
        {revision === null ? "Reading the spec…" : `You approve revision ${revision} of "${card.epic?.specPage?.name}". If the spec changes after this, Catervas refuses the approval.`}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-ink-3">Agent</span>
          <select className={`${FIELD} h-8`} value={agentId} onChange={(event) => setAgentId(event.target.value)}>
            {choices.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-3">Repository</span>
          {repositories.length > 0 ? (
            <select className={`${FIELD} h-8`} value={repository} onChange={(event) => setRepository(event.target.value)}>
              {repositories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : (
            <input className={`${FIELD} h-8`} placeholder="owner/name" value={repository} onChange={(event) => setRepository(event.target.value.trim())} />
          )}
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-3">Branch</span>
          <input className={`${FIELD} h-8`} value={branch} onChange={(event) => setBranch(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-3">Budget in dollars (empty for none)</span>
          <input className={`${FIELD} h-8`} inputMode="decimal" value={budget} onChange={(event) => setBudget(event.target.value)} />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-ink-3">Tests the work must pass, one command a line</span>
        <textarea rows={2} className={`${FIELD} py-1`} value={tests} onChange={(event) => setTests(event.target.value)} />
      </label>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">What the agent may do</legend>
        {OPERATIONS.map(([id, words]) => (
          <label key={id} className="flex items-center gap-1">
            <input type="checkbox" checked={operations.includes(id)} onChange={(event) => setOperations(event.target.checked ? [...operations, id] : operations.filter((each) => each !== id))} />
            {words}
          </label>
        ))}
      </fieldset>
      {refused && (
        <p role="alert" className="rounded-md bg-wait-soft px-2 py-1.5 text-wait-ink">
          {refused}
        </p>
      )}
      <div className="flex gap-2">
        <Button dense icon={<Play size={13} aria-hidden />} disabled={!ready || busy} onClick={approve}>
          Approve and build
        </Button>
        <Button dense onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

/**
 * The cards a card waits for: each with a tick when it is done, a link that opens it and a button that takes it off,
 * and a list to add another. The card is ready when every card it waits for is done.
 */
function WaitsPicker({
  board,
  card,
  onOpen,
  onChange,
}: {
  board: KanbanBoard;
  card: KanbanCardView;
  onOpen: (cardId: string) => void;
  onChange: (waitsFor: string[]) => void;
}) {
  const ids = card.waitsFor.map((wait) => wait.id);
  const choices = waitChoices(board, card);
  const open = card.waitsFor.filter((wait) => !wait.done).length;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {card.waitsFor.length > 0 && (
        <span className={`flex items-center gap-1 text-[12px] ${open > 0 ? "text-ink-2" : "text-run-ink"}`}>
          {open > 0 ? <Hourglass size={12} aria-hidden /> : <Check size={12} aria-hidden />}
          {open > 0 ? `Waiting for ${open} of ${card.waitsFor.length}` : "Ready to start"}
        </span>
      )}
      {card.waitsFor.map((wait) => (
        <span key={wait.id} className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <span className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${wait.done ? "border-run bg-run text-canvas" : "border-line-strong text-transparent"}`} aria-label={wait.done ? "Done" : "Not done"}>
            <Check size={10} aria-hidden />
          </span>
          <button className="min-w-0 truncate text-left underline-offset-2 hover:underline" onClick={() => onOpen(wait.id)}>
            {wait.title}
          </button>
          <button className="ml-auto shrink-0 rounded p-0.5 text-ink-3 hover:bg-hover hover:text-ink" aria-label={`Stop waiting for ${wait.title}`} onClick={() => onChange(ids.filter((id) => id !== wait.id))}>
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      {choices.length === 0 && card.waitsFor.length === 0 && <span className="text-[12px] text-ink-3">Nothing</span>}
      {choices.length > 0 && (
        <select aria-label="Make it wait for another card" className={`${FIELD} h-8 w-full`} value="" onChange={(event) => event.target.value && onChange([...ids, event.target.value])}>
          <option value="">{card.waitsFor.length > 0 ? "Wait for another card" : "Nothing"}</option>
          {choices.map((each) => (
            <option key={each.id} value={each.id}>
              {each.title}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** The description, in the editor pages use. Long text folds away behind "Show more". */
function Description({ groupId, card, onSave }: { groupId: string; card: KanbanCardView; onSave: (description: string) => void }) {
  const [open, setOpen] = useState(false);
  const [tall, setTall] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(card.description);
  // The editor is built once, from the text the card had when it opened.
  const content = useMemo<PageContent>(() => ({ markdown: card.description, blocks: null }), [card.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setTall(element.scrollHeight > 340);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <section aria-label="Description">
      <h3 className="mb-1 text-[12px] font-medium text-ink-3">Description</h3>
      <div className="relative rounded-lg border border-line px-1 py-1 focus-within:border-focus">
        <div ref={box} className={open ? "" : "max-h-[340px] overflow-hidden"}>
          <Suspense fallback={<p className="px-3 py-2 text-[13px] text-ink-3">Loading the editor…</p>}>
            <PageEditor
              compact
              content={content}
              groupId={groupId}
              pageId={card.id}
              label="Description"
              onChange={(read) => {
                if (timer.current) clearTimeout(timer.current);
                timer.current = setTimeout(() => {
                  const markdown = read().markdown.trimEnd();
                  if (markdown !== saved.current.trimEnd()) {
                    saved.current = markdown;
                    onSave(markdown);
                  }
                }, 700);
              }}
            />
          </Suspense>
        </div>
        {tall && (
          <div className={open ? "px-2 pb-1" : "absolute inset-x-0 bottom-0 rounded-b-lg bg-gradient-to-t from-panel via-panel/90 to-transparent px-2 pt-8 pb-1"}>
            <Button variant="quiet" dense onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show more"}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/** A card's sub-cards: how far they have come, one row each, and a line to add one. Done ones fold away. */
function SubCards({
  group,
  board,
  card,
  finishedId,
  youId,
  onOpen,
  onMove,
}: {
  group: GroupView;
  board: KanbanBoard;
  card: KanbanCardView;
  finishedId: string;
  youId: string | null;
  onOpen: (cardId: string) => void;
  onMove: (card: KanbanCardView, columnId: string, place: ShownPlace) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const [text, setText] = useState("");
  const subs = subCardsOf(board, card.id);
  const done = subs.filter((each) => each.columnId === finishedId);
  const open = subs.filter((each) => each.columnId !== finishedId);
  const shown = showDone ? subs : open;
  const first = board.columns[0]!.id;
  const add = async () => {
    const clean = text.trim();
    if (clean === "") return;
    const made = await store.addKanbanCard(group.id, { title: clean, columnId: first, parentId: card.id });
    if (made) setText("");
  };
  return (
    <section aria-label="Sub-cards" className="space-y-2">
      <div className="flex items-center gap-3">
        <h3 className="text-[13px] font-semibold">Sub-cards</h3>
        {subs.length > 0 && (
          <>
            <span className="text-[12px] text-ink-3">{open.length} open</span>
            <div
              role="progressbar"
              aria-label="Sub-cards done"
              aria-valuemin={0}
              aria-valuemax={subs.length}
              aria-valuenow={done.length}
              aria-valuetext={`${done.length} of ${subs.length} done`}
              className="h-1.5 w-32 overflow-hidden rounded-full bg-sunken"
            >
              <div className="h-full rounded-full bg-run" style={{ width: `${(done.length / subs.length) * 100}%` }} />
            </div>
            <span className="text-[12px] text-ink-3 tabular">
              {done.length}/{subs.length}
            </span>
          </>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
          {shown.map((sub) => {
            const isDone = sub.columnId === finishedId;
            const due = sub.dueDate ? dueWords(sub.dueDate, today()) : null;
            return (
              <li key={sub.id} className="flex min-h-10 items-center gap-2 px-2 text-[13px] hover:bg-hover">
                <button
                  aria-label={isDone ? `Open "${sub.title}" again` : `Mark "${sub.title}" done`}
                  title={isDone ? "Open again" : "Done"}
                  className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${isDone ? "border-run bg-run text-canvas" : "border-line-strong text-transparent hover:text-ink-3"}`}
                  onClick={() => onMove(sub, isDone ? first : finishedId, "top")}
                >
                  <Check size={12} aria-hidden />
                </button>
                <button className={`min-w-0 flex-1 truncate text-left ${isDone ? "text-ink-3 line-through" : ""}`} onClick={() => onOpen(sub.id)}>
                  {sub.title}
                </button>
                <span className="flex shrink-0 items-center gap-3 text-[12px] text-ink-2">
                  {sub.assignee?.kind === "agent" && <Seal agent={{ id: sub.assignee.id, name: sub.assignee.name }} size={18} />}
                  {sub.assignee?.kind === "person" && <PersonMark personId={sub.assignee.id} name={sub.assignee.name} size={18} />}
                  {sub.assignee?.kind === "owner" && <span className="kanban-you">{holderWords(sub.assignee, youId)}</span>}
                  <PriorityMark priority={sub.priority} words={false} />
                  {due && <span className={due.overdue && !isDone ? "font-medium text-fail-ink" : ""}>{due.words}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {done.length > 0 && (
        <Button variant="quiet" dense onClick={() => setShowDone(!showDone)}>
          {showDone ? "Hide the done ones" : `Show ${done.length} done`}
        </Button>
      )}
      <input
        aria-label="Add a sub-card"
        placeholder="Add a sub-card, then press Enter"
        className={`${FIELD} h-9 w-full`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void add();
          }
        }}
      />
    </section>
  );
}

/** The files attached to a card, each to open or take off, and a button to attach more. */
function Files({ groupId, card, detail, onRead }: { groupId: string; card: KanbanCardView; detail: KanbanCardDetail | null; onRead: (detail: KanbanCardDetail) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const files = detail?.files ?? [];
  const attach = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    try {
      for (const file of Array.from(list)) {
        const read = await store.attachKanbanFile(groupId, card.id, file);
        if (read) onRead(read);
      }
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  };
  return (
    <section aria-label="Files" className="space-y-2">
      <div className="flex items-center gap-3">
        <h3 className="text-[13px] font-semibold">Files</h3>
        <Button dense icon={<Paperclip size={13} aria-hidden />} disabled={busy} onClick={() => picker.current?.click()}>
          {busy ? "Attaching…" : "Attach file"}
        </Button>
        <input ref={picker} type="file" multiple className="hidden" aria-hidden tabIndex={-1} onChange={(event) => void attach(event.target.files)} />
      </div>
      {files.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {files.map((file) => (
            <li key={file.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-line px-3 py-2 text-[13px]">
              <Paperclip size={14} aria-hidden className="shrink-0 text-ink-3" />
              <a className="min-w-0 flex-1 truncate hover:underline" href={store.fileUrl(groupId, file.id)} target="_blank" rel="noreferrer">
                {file.name}
              </a>
              <span className="shrink-0 text-[12px] text-ink-3">{sizeWords(file.bytes)}</span>
              <a
                className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink"
                href={`${store.fileUrl(groupId, file.id)}?download=1`}
                aria-label={`Download ${file.name}`}
                title="Download"
              >
                <Download size={13} aria-hidden />
              </a>
              <button
                className="rounded p-1 text-ink-3 hover:bg-hover hover:text-ink"
                aria-label={`Take ${file.name} off the card`}
                title="Take off the card"
                onClick={() => void store.detachKanbanFile(groupId, card.id, file.id).then((read) => read && onRead(read))}
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-ink-3">No files yet. Attach a PDF, a document, a spreadsheet or a picture.</p>
      )}
    </section>
  );
}

/** Comments and the card's history in one timeline, oldest first, with a line for each day, and the box for a new comment. */
function Timeline({
  group,
  card,
  detail,
  shared,
  youId,
  onRead,
}: {
  group: GroupView;
  card: KanbanCardView;
  detail: KanbanCardDetail | null;
  shared: boolean;
  youId: string | null;
  onRead: (detail: KanbanCardDetail) => void;
}) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const entries = detail ? timeline(detail) : [];
  // Braces, so that nothing is handed back to React: Chromium's scrollIntoView now answers with a promise.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [entries.length]);
  // While a comment is on its way the button says so and cannot send it twice.
  const [sending, setSending] = useState(false);
  const send = async () => {
    const text = comment.trim();
    if (text === "" || sending) return;
    setSending(true);
    try {
      const read = await store.commentOnKanbanCard(group.id, card.id, text);
      if (read) {
        onRead(read);
        setComment("");
      }
    } finally {
      setSending(false);
    }
  };
  const attach = async (list: FileList | null) => {
    if (!list) return;
    setBusy(true);
    try {
      for (const file of Array.from(list)) {
        const read = await store.attachKanbanFile(group.id, card.id, file);
        if (read) onRead(read);
      }
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  };
  const who = (entry: Exclude<TimelineEntry, { kind: "day" }>) => {
    if (entry.agent) return entry.agent.name;
    if (shared && entry.person) return entry.person.id === youId ? `${entry.person.name} (you)` : entry.person.name;
    return "You";
  };
  return (
    <section aria-label="Comments and history" className="flex min-h-0 flex-col border-line bg-surface max-md:border-t md:border-l">
      <h3 className="flex h-11 shrink-0 items-center border-b border-line px-4 text-[13px] font-semibold">Activity</h3>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {detail === null ? (
          <p className="text-[12px] text-ink-3">Loading…</p>
        ) : (
          entries.map((entry) =>
            entry.kind === "day" ? (
              <p key={entry.key} className="flex items-center gap-2 pt-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase">
                <span className="h-px flex-1 bg-line" />
                {entry.words}
                <span className="h-px flex-1 bg-line" />
              </p>
            ) : entry.kind === "change" ? (
              <p key={entry.key} className="text-[12px] leading-relaxed text-ink-3">
                <span className="font-medium text-ink-2">{who(entry)}</span> {entry.text} ·{" "}
                {new Date(entry.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
              </p>
            ) : (
              <div key={entry.key} className="flex gap-2.5">
                {entry.agent ? (
                  <Seal agent={entry.agent} size={24} />
                ) : shared && entry.person ? (
                  <PersonMark personId={entry.person.id} name={entry.person.name} size={24} />
                ) : (
                  <span aria-hidden className="kanban-you mt-0.5">
                    You
                  </span>
                )}
                <div className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2">
                  <p className="text-[12px] text-ink-3">
                    <span className="font-medium text-ink">{who(entry)}</span> ·{" "}
                    {new Date(entry.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                  </p>
                  <p className="text-[13px] leading-relaxed break-words whitespace-pre-wrap">{entry.text}</p>
                </div>
              </div>
            ),
          )
        )}
        <div ref={end} />
      </div>
      <div className="shrink-0 space-y-2 border-t border-line p-3">
        <label className="block">
          <span className="sr-only">Write a comment</span>
          <textarea
            rows={2}
            value={comment}
            placeholder="Write a comment"
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                void send();
              }
            }}
            className={`${FIELD} w-full resize-y bg-panel py-2`}
          />
        </label>
        <div className="flex items-center justify-between">
          <Button variant="quiet" dense icon={<Paperclip size={13} aria-hidden />} disabled={busy} onClick={() => picker.current?.click()}>
            {busy ? "Attaching…" : "Attach"}
          </Button>
          <input ref={picker} type="file" multiple className="hidden" aria-hidden tabIndex={-1} onChange={(event) => void attach(event.target.files)} />
          <Button variant="primary" dense disabled={comment.trim() === "" || sending} onClick={() => void send()}>
            {sending ? "Sending…" : "Comment"}
          </Button>
        </div>
      </div>
    </section>
  );
}

/**
 * A card's question for the person and its answer, as an agent asked it with ask_the_person, or the note with
 * which the person marked an ordinary card done. The question is answered on Waiting on you.
 */
/**
 * What the agent does with the card now, its steps and the pull request it led to (card kcard_4c5aa5ade1), so that the
 * board is where the person watches the work. Where the host does not tell, the agent's own state shows instead.
 */
function CardWorkBox({ work }: { work: CardWork }) {
  const status = cardWorkStatus(work.state);
  const hint = cardWorkHint(work);
  const done = stepsDone(work.steps);
  const open = () => (work.sessionId !== null ? void store.selectAgent(work.agent.id).then(() => store.selectSession(work.agent.id, work.sessionId!)) : void store.selectAgent(work.agent.id));
  return (
    <section aria-label={`${work.agent.name}'s work on this card`} className="rounded-lg border border-line px-3 py-2.5 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <StatusDot status={status} />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{work.agent.name}</span>: {status.label}
          {done && <span className="text-ink-3"> · {done}</span>}
        </span>
        <Button dense onClick={open}>
          Open conversation
        </Button>
      </div>
      {hint && <p className="mt-1.5 text-[12px] text-ink-2">{hint}</p>}
      {work.steps.length > 0 && (
        <ol aria-label="Steps" className="mt-2 space-y-1">
          {work.steps.map((step, at) => (
            <li key={at} className="flex items-start gap-2 text-[12.5px]">
              {step.status === "done" ? (
                <Check size={14} aria-label="Done" className="mt-0.5 shrink-0 text-run" />
              ) : step.status === "in_progress" ? (
                <ArrowRight size={14} aria-label="Under way" className="mt-0.5 shrink-0 text-work" />
              ) : (
                <span aria-label="Not started" className="mt-[5px] ml-[3px] size-2 shrink-0 rounded-full border border-ink-3" />
              )}
              <span className={step.status === "done" ? "text-ink-3 line-through" : ""}>{step.text}</span>
            </li>
          ))}
        </ol>
      )}
      {work.pullRequest && (
        <p className="mt-2 text-[12.5px]">
          Pull request:{" "}
          <a href={work.pullRequest} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
            {pullRequestName(work.pullRequest)}
          </a>
        </p>
      )}
    </section>
  );
}

export function AskSummary({ card }: { card: KanbanCardView }) {
  const ask = card.ask!;
  const answer = ask.answer;
  const when = answer ? new Date(answer.at).toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "";
  return (
    <div className="rounded-lg border border-line px-3 py-2.5 text-[13px]">
      {ask.kind !== "none" && (
        <p className="text-[12px] text-ink-3">
          <span className="font-medium text-ink-2">{askLabel(card)}</span>
          {ask.askedBy ? ` asked by ${ask.askedBy.name}` : ""}
          {ask.kind === "choice" || ask.kind === "yes-no" ? ` · choices: ${ask.choices.join(", ")}` : ""}
        </p>
      )}
      {answer ? (
        <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-medium">{ask.kind === "none" ? "Marked as done" : ask.kind === "action" ? "Done" : "Answered"}</span>
          {answer.person ? ` by ${answer.person.name}` : ""} · {when}
          {answer.choices.length > 0 ? `\n${answer.choices.join(", ")}` : ""}
          {answer.text ? `\n${answer.text}` : ""}
        </p>
      ) : (
        <p className="mt-1 text-ink-2">Waiting for an answer on Waiting on you.</p>
      )}
    </div>
  );
}
