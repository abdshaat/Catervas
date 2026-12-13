import {
  ArrowUp,
  BookOpen,
  CalendarClock,
  ChevronDown,
  CircleCheck,
  FileText,
  GitBranch,
  KeyRound,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Paperclip,
  Plug,
  Plus,
  Search,
  Settings as SettingsIcon,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Panel, PanelEmpty } from "../Dashboard";
import { WorkspaceMark } from "../Rail";
import { GitHubMark } from "../WorkspaceGitHub";
import { AppsSymbol, BoardSymbol, HomeSymbol, LibrarySymbol, PagesSymbol, ScheduleSymbol, WaitingSymbol } from "../placeSymbols";
import { Button, Cato, LogoMark, StatusDot, StatusPill } from "../ui";
import { MAKE_ICON, MAKE_TONE } from "../itemIcon";
import type { SampleAgent, SampleCard, SampleEvent, SampleItem, SampleQuestion, SampleWorkspace } from "./sample";

/*
 * A preview of a new look for a workspace's Home, for the owner to approve before it replaces the Overview tab in
 * Groups.tsx. It uses the dashboard's own colours, type and pieces (Panel, Cato, Button, the rail's symbols), and
 * made-up data from sample.ts. The frame around it (rail, top bar, sidebar) is drawn here in a simple form, only so
 * that the page is seen in its place.
 *
 * What is new on the page, against the Overview of today:
 * - The header says what the workspace keeps apart, instead of counting agents.
 * - The workspace's agent leads the page: its Cato, its state and what it is doing now, with the message box inside
 *   the same panel, so that the person sees who the message goes to.
 * - The page has a main column and a side column. The main column holds the agent, the board's cards in Doing and
 *   what happened today. The side column holds Waiting on you, the schedule, recent pages and what the workspace keeps.
 *
 * Two parts need data that Catervas does not keep yet: the sentence that says what the agent is doing now, with its
 * start time, and the list of what happened today. Everything else is on the dashboard already.
 */

const RAIL: { label: string; icon: ReactNode; count?: number; lit?: boolean }[] = [
  { label: "Home", icon: <HomeSymbol size={20} />, lit: true },
  { label: "Waiting on you", icon: <WaitingSymbol size={20} /> },
  { label: "Pages", icon: <PagesSymbol size={20} /> },
  { label: "Board", icon: <BoardSymbol size={20} /> },
  { label: "Library", icon: <LibrarySymbol size={20} /> },
  { label: "Apps", icon: <AppsSymbol size={20} /> },
];

export function HomePreview({ workspace }: { workspace: SampleWorkspace }) {
  const [answered, setAnswered] = useState<string[]>([]);
  const waiting = workspace.waiting.filter((question) => !answered.includes(question.id));
  return (
    <div className="flex h-dvh min-h-0 bg-canvas text-ink">
      <PreviewRail waiting={waiting.length} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar workspace={workspace} waiting={waiting.length} />
        <div className="flex min-h-0 flex-1">
          <Sidebar workspace={workspace} />
          <main className="fade-in flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            <div aria-hidden className="h-[3px] shrink-0" style={{ background: `var(--color-ws-${workspace.colour})` }} />
            <Header workspace={workspace} />
            <div className="@container px-4 pt-5 pb-12 md:px-6">
              <div className="mx-auto grid max-w-6xl items-start gap-4 @5xl:grid-cols-[minmax(0,1fr)_320px]">
                <div className="stagger grid min-w-0 gap-4">
                  <AgentDesk workspace={workspace} />
                  {/* On a narrow page Waiting on you comes straight after the agent, because it is what needs the person. */}
                  {waiting.length > 0 && (
                    <div className="grid @5xl:hidden">
                      <WaitingPanel questions={waiting} onAnswer={(id) => setAnswered([...answered, id])} />
                    </div>
                  )}
                  <BoardPanel workspace={workspace} />
                  <TodayPanel workspace={workspace} />
                </div>
                <div className="stagger grid min-w-0 gap-4 @3xl:max-@5xl:grid-cols-2">
                  {waiting.length > 0 && (
                    <div className="hidden @5xl:grid">
                      <WaitingPanel questions={waiting} onAnswer={(id) => setAnswered([...answered, id])} />
                    </div>
                  )}
                  <SchedulePanel workspace={workspace} />
                  <ItemsPanel items={workspace.items} />
                  <KeepsPanel workspace={workspace} />
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the frame, drawn simply */

function PreviewRail({ waiting }: { waiting: number }) {
  return (
    <nav aria-label="Places" className="hidden w-[88px] shrink-0 flex-col bg-rail px-2 pb-3 md:flex">
      <div className="flex h-14 shrink-0 items-center justify-center text-rail-ink [--color-brand-edge:transparent]">
        <LogoMark size={30} />
      </div>
      <ul className="flex flex-1 flex-col gap-1">
        {RAIL.map((place) => {
          const count = place.label === "Waiting on you" ? waiting : 0;
          return (
            <li key={place.label}>
              <span
                className={`relative flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 text-center ${
                  place.lit ? "bg-rail-active text-rail-ink" : "text-rail-ink-3"
                }`}
              >
                {place.icon}
                <span className={`text-[11px] leading-tight ${place.lit ? "font-medium" : ""}`}>{place.label}</span>
                {count > 0 && (
                  <span className="tabular absolute top-1 right-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-wait px-1 text-[10px] font-semibold text-white">
                    {count}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <ul className="flex flex-col gap-1 text-rail-ink-3">
        {[
          { label: "Voice", icon: <Mic size={20} aria-hidden /> },
          { label: "Settings", icon: <SettingsIcon size={20} aria-hidden /> },
        ].map((place) => (
          <li key={place.label} className="flex flex-col items-center gap-1 rounded-xl px-1 py-2">
            {place.icon}
            <span className="text-[11px] leading-tight">{place.label}</span>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function TopBar({ workspace, waiting }: { workspace: SampleWorkspace; waiting: number }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 md:px-4">
      <span className="flex h-9 min-w-0 items-center gap-2 rounded-lg border border-line-mid px-2.5 md:w-[280px]">
        <WorkspaceMark name={workspace.name} logo={null} colour={workspace.colour} size={20} />
        <span className="truncate text-[13px] font-semibold">{workspace.name}</span>
        <ChevronDown size={14} aria-hidden className="ml-auto shrink-0 text-ink-3" />
      </span>
      <span className="mx-auto hidden h-9 w-full max-w-[460px] items-center gap-2 rounded-lg border border-line-mid px-3 text-[13px] text-ink-3 md:flex">
        <Search size={14} aria-hidden />
        Search pages, agents and chats
        <span className="ml-auto text-[11px]">Ctrl K</span>
      </span>
      <span className="ml-auto flex items-center gap-2 md:ml-0">
        {waiting > 0 && (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-wait-soft px-3 text-[13px] whitespace-nowrap font-medium text-wait-ink">
            <span aria-hidden className="size-1.5 rounded-full bg-wait" />
            {waiting} waiting<span className="max-sm:hidden"> on you</span>
          </span>
        )}
        <span className="inline-flex size-8 items-center justify-center rounded-full bg-active text-ink-2">
          <UserRound size={15} aria-hidden />
        </span>
      </span>
    </header>
  );
}

function Sidebar({ workspace }: { workspace: SampleWorkspace }) {
  const row = "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] text-ink-2";
  return (
    <aside className="hidden w-[248px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-sidebar px-2 py-3 lg:flex">
      <div className="flex h-9 items-center px-2">
        <span className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-display)" }}>
          Home
        </span>
        <Plus size={15} aria-hidden className="ml-auto text-ink-3" />
      </div>
      <div className={`${row} bg-active font-medium text-ink`}>
        <ChevronDown size={14} aria-hidden className="text-ink-3" />
        <WorkspaceMark name={workspace.name} logo={null} colour={workspace.colour} size={18} />
        <span className="truncate">{workspace.name}</span>
      </div>
      <div className="pl-4">
        <div className={row}>
          <BoardSymbol size={15} className="shrink-0" />
          Board
        </div>
        <div className={row}>
          <ScheduleSymbol size={15} className="shrink-0" />
          Schedule
        </div>
        <p className="px-2 pt-3 pb-1 text-[12px] font-medium text-ink-3">Agent</p>
        <div className={row}>
          <Cato program={workspace.agent.program} workspaceColour={workspace.colour} size={18} />
          <span className="truncate">{workspace.agent.name}</span>
          <span className="ml-auto">
            <StatusDot status={workspace.agent.status} />
          </span>
        </div>
        {workspace.items.length > 0 && (
          <>
            <p className="px-2 pt-3 pb-1 text-[12px] font-medium text-ink-3">Pages</p>
            {workspace.items
              .filter((item) => item.kind === "page")
              .map((item) => (
                <div key={item.name} className={row}>
                  <FileText size={15} aria-hidden className={MAKE_TONE.page} />
                  <span className="truncate">{item.name}</span>
                </div>
              ))}
          </>
        )}
      </div>
    </aside>
  );
}

/* ---------------------------------------------------------------- the page */

const TABS = ["Overview", "Board", "Pages", "Sheets"];

function Header({ workspace }: { workspace: SampleWorkspace }) {
  return (
    <header className="shrink-0 px-4 pt-5 md:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <WorkspaceMark name={workspace.name} logo={null} colour={workspace.colour} size={36} />
          <div className="min-w-[12rem] flex-1">
            <h1 className="truncate text-[20px] leading-7 font-semibold tracking-tight">{workspace.name}</h1>
            {/* The promise, said once where it is true: what this workspace keeps to itself. */}
            <p className="text-[12px] text-pretty text-ink-3">
              Its own agent, GitHub account, connectors and files. Nothing here reaches your other workspaces.
            </p>
          </div>
          <Button variant="quiet" iconOnly aria-label="More about this workspace" title="More about this workspace">
            <MoreHorizontal size={16} aria-hidden />
          </Button>
        </div>
        <div role="tablist" aria-label={`Views of ${workspace.name}`} className="mt-4 flex items-center gap-1 overflow-x-auto border-b border-line pb-2">
          {TABS.map((tab, index) => (
            <span
              key={tab}
              role="tab"
              aria-selected={index === 0}
              className={`flex h-8 shrink-0 items-center rounded-md px-3 text-[13px] font-medium ${
                index === 0 ? "bg-active text-ink" : "text-ink-2"
              }`}
            >
              {tab}
            </span>
          ))}
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md text-ink-3">
            <Plus size={15} aria-hidden />
          </span>
          {/* Customise moves to the end of the tab row, so it no longer takes a line of its own above the panels. */}
          <span className="ml-auto flex shrink-0 items-center gap-1 pl-2">
            <Button variant="quiet" dense icon={<SlidersHorizontal size={14} aria-hidden />}>
              <span className="max-sm:hidden">Customise</span>
            </Button>
            {/* The workspace's GitHub account stays at the right end of the tab row, as today. */}
            <Button variant="quiet" dense icon={<GitHubMark size={16} className="text-ink" />}>
              <span className="max-w-[10rem] truncate">{workspace.keeps.github ?? "Connect GitHub"}</span>
            </Button>
          </span>
        </div>
      </div>
    </header>
  );
}

/** Each way to start, with the symbol of what it makes: a page in its blue, a job and a card as on the rail. */
const MODES = [
  { id: "ask", label: "Ask", icon: <MessageSquare size={13} aria-hidden /> },
  { id: "page", label: "Write a page", icon: <FileText size={13} aria-hidden className={MAKE_TONE.page} /> },
  { id: "job", label: "Schedule a job", icon: <ScheduleSymbol size={13} /> },
  { id: "card", label: "Add a card", icon: <BoardSymbol size={13} /> },
] as const;

const PLACEHOLDER: Record<(typeof MODES)[number]["id"], (agent: string) => string> = {
  ask: (agent) => `Ask ${agent} to do something…`,
  page: (agent) => `What should ${agent} write about?`,
  job: (agent) => `What should ${agent} do, and when?`,
  card: () => "What is the work on the card?",
};

/**
 * The workspace's agent and the message box, in one panel. The top of the panel takes a very pale tint of the
 * workspace's colour, so that the agent reads as this workspace's own.
 */
function AgentDesk({ workspace }: { workspace: SampleWorkspace }) {
  const { agent } = workspace;
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("ask");
  const [text, setText] = useState("");
  const tint = { background: `color-mix(in srgb, var(--color-ws-${workspace.colour}) 7%, var(--color-surface))` } as CSSProperties;
  return (
    <section aria-label={`${agent.name}, the agent of this workspace`} className="panel overflow-hidden">
      <div className="flex items-start gap-4 border-b border-line px-5 py-5" style={tint}>
        <Cato program={agent.program} workspaceColour={workspace.colour} size={56} alive />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[18px] leading-7 font-semibold tracking-tight" style={{ fontFamily: "var(--font-display)" }}>
              {agent.name}
            </h2>
            <StatusPill status={agent.status} />
            <span className="inline-flex h-5 items-center rounded-[5px] border border-line-mid px-1.5 text-[12px] text-ink-2">
              {agent.programName}
            </span>
          </div>
          <AgentNow agent={agent} />
        </div>
        <Button variant="quiet" dense className="max-sm:hidden">
          Open chat
        </Button>
      </div>
      <div className="px-5 pt-3 pb-4">
        <div role="tablist" aria-label="What to start" className="mb-2 flex flex-wrap gap-1">
          {MODES.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => setMode(id)}
              className={`press inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                mode === id ? "bg-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
        <div className="rounded-xl border border-line-strong bg-input focus-within:border-focus">
          <textarea
            aria-label={PLACEHOLDER[mode](agent.name)}
            placeholder={PLACEHOLDER[mode](agent.name)}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={2}
            className="block w-full resize-none bg-transparent px-3.5 pt-3 text-[14px] outline-none placeholder:text-ink-3"
          />
          <div className="flex items-center gap-2 px-2 pt-1 pb-2">
            <Button variant="quiet" iconOnly aria-label="Attach files" title="Attach files">
              <Paperclip size={15} aria-hidden />
            </Button>
            <span className="text-[12px] text-ink-3">
              Opens a new chat with {agent.name}.
            </span>
            <Button variant="primary" iconOnly disabled={text.trim() === ""} aria-label="Send" title="Send" className="ml-auto">
              <ArrowUp size={16} aria-hidden />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function AgentNow({ agent }: { agent: SampleAgent }) {
  if (agent.doing === null) {
    return <p className="mt-1 text-[13px] text-pretty text-ink-2">Ready for work. Write below, or give it a card on the board.</p>;
  }
  return (
    <p className="mt-1 text-[13px] text-pretty text-ink-2">
      {agent.doing} <span className="text-ink-3">{agent.since}.</span>
    </p>
  );
}

function WaitingPanel({ questions, onAnswer }: { questions: SampleQuestion[]; onAnswer: (id: string) => void }) {
  return (
    <Panel
      title="Waiting on you"
      icon={<WaitingSymbol size={16} />}
      count={questions.length}
      action={
        <Button variant="quiet" dense>
          See all
        </Button>
      }
    >
      <ul className="divide-y divide-line">
        {questions.map((question) => (
          <li key={question.id} className="px-4 py-3">
            <p className="text-[12px] text-ink-3">{question.from}</p>
            <p className="mt-0.5 text-[13px] font-medium text-pretty">{question.text}</p>
            {question.command && (
              <code className="mt-1.5 block rounded-md bg-sunken px-2 py-1 font-mono text-[12px] text-ink-2">{question.command}</code>
            )}
            {/* As orderedAnswers in ui.tsx: only the one-time yes to a command is the main button; a choice has none. */}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {question.answers.map((answer, index) => (
                <Button key={answer} variant={question.command && index === 0 ? "primary" : "plain"} dense onClick={() => onAnswer(question.id)}>
                  {answer}
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function BoardPanel({ workspace }: { workspace: SampleWorkspace }) {
  const total = workspace.columns.reduce((sum, column) => sum + column.count, 0);
  return (
    <Panel
      title="On the board"
      icon={<BoardSymbol size={16} />}
      action={
        <Button variant="quiet" dense>
          Open board
        </Button>
      }
    >
      {total === 0 ? (
        <PanelEmpty action={<Button icon={<Plus size={14} aria-hidden />}>Add a card</Button>}>
          No cards yet. A card is a piece of work. Give one to {workspace.agent.name} and it starts on it.
        </PanelEmpty>
      ) : (
        <>
          {/* Where the work stands, in words; the columns keep no colour of their own. */}
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line px-4 py-2.5 text-[12px] text-ink-2">
            {workspace.columns.map((column) => (
              <span key={column.name}>
                <span className="tabular font-medium text-ink">{column.count}</span> {column.name.toLowerCase()}
              </span>
            ))}
          </div>
          <p className="px-4 pt-3 pb-1 text-[12px] font-medium text-ink-3">In Doing</p>
          <ul className="pb-1">
            {workspace.doing.map((card) => (
              <CardRow key={card.title} card={card} workspace={workspace} />
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function CardRow({ card, workspace }: { card: SampleCard; workspace: SampleWorkspace }) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-4 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{card.title}</span>
        {card.labels.length > 0 && (
          <span className="mt-0.5 flex gap-1">
            {card.labels.map((label) => (
              <span key={label} className="inline-flex h-5 items-center rounded-[5px] bg-active px-1.5 text-[11px] text-ink-2">
                {label}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink-2">
        {card.holder === "agent" ? (
          <>
            <Cato program={workspace.agent.program} workspaceColour={workspace.colour} size={20} />
            <span className="hidden sm:inline">{workspace.agent.name}</span>
            <StatusDot status={workspace.agent.status} />
          </>
        ) : (
          <>
            <span className="inline-flex size-5 items-center justify-center rounded-[5px] bg-active text-[10px] font-semibold text-ink-2">Y</span>
            <span className="hidden sm:inline">You</span>
          </>
        )}
      </span>
      {card.due && <span className={`w-20 shrink-0 text-right text-[12px] ${card.late ? "text-fail-ink" : "text-ink-3"}`}>{card.due}</span>}
    </li>
  );
}

function TodayPanel({ workspace }: { workspace: SampleWorkspace }) {
  return (
    <Panel title="Today in this workspace" icon={<CalendarClock size={14} aria-hidden />}>
      {workspace.today.length === 0 ? (
        <PanelEmpty>What happens here today shows in this list: chats, cards that move, pages that change and jobs that run.</PanelEmpty>
      ) : (
        <ol className="relative px-4 py-2">
          {workspace.today.map((event, index) => (
            <TodayRow key={`${event.time}-${index}`} event={event} workspace={workspace} last={index === workspace.today.length - 1} />
          ))}
        </ol>
      )}
    </Panel>
  );
}

function TodayRow({ event, workspace, last }: { event: SampleEvent; workspace: SampleWorkspace; last: boolean }) {
  return (
    <li className="relative flex gap-3 py-1.5">
      <span className="tabular w-10 shrink-0 pt-0.5 text-[12px] text-ink-3">{event.time}</span>
      <span className="relative flex w-5 shrink-0 justify-center pt-0.5">
        {/* A thin line joins the marks, so the list reads as one day from the top down. */}
        {!last && <span aria-hidden className="absolute top-6 -bottom-2 w-px bg-line" />}
        {event.who === "agent" && <Cato program={workspace.agent.program} workspaceColour={workspace.colour} size={18} />}
        {event.who === "you" && (
          <span className="inline-flex size-[18px] items-center justify-center rounded-[5px] bg-active text-[9px] font-semibold text-ink-2">Y</span>
        )}
        {event.who === "job" && <ScheduleSymbol size={16} />}
      </span>
      <span className="min-w-0 flex-1 text-[13px] text-pretty text-ink-2">{event.text}</span>
    </li>
  );
}

function SchedulePanel({ workspace }: { workspace: SampleWorkspace }) {
  return (
    <Panel title="Coming up" icon={<ScheduleSymbol size={16} />} count={workspace.jobs.length}>
      {workspace.jobs.length === 0 ? (
        <PanelEmpty action={<Button icon={<Plus size={14} aria-hidden />}>New job</Button>}>
          No jobs yet. A job is work that wakes up on a schedule, such as a check of the site every morning.
        </PanelEmpty>
      ) : (
        <ul className="divide-y divide-line">
          {workspace.jobs.map((job) => (
            <li key={job.name} className="flex min-h-11 items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{job.name}</span>
                <span className="block text-[12px] text-ink-3">
                  {job.steps} {job.steps === 1 ? "step" : "steps"}
                </span>
              </span>
              <span className="tabular shrink-0 text-[12px] text-ink-2">{job.when}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const ITEM_ICON: Record<SampleItem["kind"], { icon: typeof FileText; tone: string; word: string }> = {
  page: { icon: MAKE_ICON.page, tone: MAKE_TONE.page, word: "Page" },
  sheet: { icon: MAKE_ICON.spreadsheet, tone: MAKE_TONE.spreadsheet, word: "Spreadsheet" },
};

function ItemsPanel({ items }: { items: SampleItem[] }) {
  return (
    <Panel
      title="Pages and sheets"
      icon={<PagesSymbol size={16} />}
      action={
        items.length > 0 && (
          <Button variant="quiet" dense>
            Open all
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <PanelEmpty>Pages and spreadsheets that you or the agent make here show in this list, newest first.</PanelEmpty>
      ) : (
        <ul className="py-1">
          {items.map((item) => {
            const { icon: Icon, tone, word } = ITEM_ICON[item.kind];
            return (
              <li key={item.name} className="flex h-10 items-center gap-2.5 px-4">
                {item.emoji ? (
                  <span aria-hidden className="w-[15px] shrink-0 text-center text-[14px] leading-none">
                    {item.emoji}
                  </span>
                ) : (
                  <Icon size={15} aria-hidden className={`shrink-0 ${tone}`} />
                )}
                <span className="min-w-0 flex-1 truncate text-[13px]">{item.name}</span>
                <span className="shrink-0 text-[12px] text-ink-3">
                  {word} · {item.changed}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** What this workspace keeps to itself, so the separation is something the person can see, not only read. */
function KeepsPanel({ workspace }: { workspace: SampleWorkspace }) {
  const { keeps } = workspace;
  const rows: { icon: ReactNode; label: string; value: string; empty: string }[] = [
    { icon: <GitBranch size={14} aria-hidden />, label: "GitHub account", value: keeps.github ?? "", empty: "Not connected" },
    { icon: <Plug size={14} aria-hidden />, label: "Connectors", value: keeps.connectors.join(", "), empty: "None yet" },
    { icon: <BookOpen size={14} aria-hidden />, label: "Skills", value: keeps.skills.join(", "), empty: "None yet" },
    { icon: <KeyRound size={14} aria-hidden />, label: "Model", value: keeps.model, empty: "" },
  ];
  return (
    <Panel
      title="Only in this workspace"
      icon={<CircleCheck size={14} aria-hidden />}
      footer="Catervas provides no AI model. The agent uses your own sign-in or key."
    >
      <dl className="divide-y divide-line">
        {rows.map((row) => (
          <div key={row.label} className="flex items-start gap-2.5 px-4 py-2.5">
            <span className="mt-0.5 text-ink-3">{row.icon}</span>
            <dt className="w-[92px] shrink-0 text-[12px] text-ink-3">{row.label}</dt>
            <dd className={`min-w-0 flex-1 text-[13px] text-pretty ${row.value ? "text-ink" : "text-ink-3"}`}>{row.value || row.empty}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
