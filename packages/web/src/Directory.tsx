import { MailLibrary, matchesMail } from "./PersonalMail";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronDown,
  CodeXml,
  Database,
  FileText,
  Globe,
  Kanban,
  Megaphone,
  NotebookPen,
  Palette,
  Plus,
  Search,
  Server,
  Shapes,
  Sparkles,
  Telescope,
  UserRound,
  Wallet,
  Webhook,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { AgentView, EcosystemOffer, GroupView } from "@catervas/daemon";
import { ServiceLogo } from "./Catalog";
import { AddEcosystem } from "./Ecosystems";
import { EcosystemLogo } from "./ecosystemLogos";
import { agentsOn, spaceOn } from "./space";
import { WorkspaceMark } from "./Rail";
import { SkillCard } from "./SkillCard";
import { store, useCatervas, type SkillSource } from "./store";
import { Button, FIELD, Seal, SymbolTile } from "./ui";
import {
  DIRECTORY_CATEGORIES,
  NEWEST,
  ROW_LENGTH,
  STARTERS,
  TRENDING,
  categoryCounts,
  directoryItems,
  giveRoute,
  holderState,
  mostUsed,
  ofKind,
  pick,
  searchDirectory,
  usage,
  type DirectoryCategoryId,
  type DirectoryItem,
  type HolderState,
  type KindFilter,
} from "./directoryLogic";

const CATEGORY_ICONS: Record<(typeof DIRECTORY_CATEGORIES)[number]["icon"], LucideIcon> = {
  webhook: Webhook,
  wallet: Wallet,
  megaphone: Megaphone,
  server: Server,
  notebook: NotebookPen,
  kanban: Kanban,
  file: FileText,
  calendar: CalendarDays,
  code: CodeXml,
  database: Database,
  chart: ChartColumn,
  activity: Activity,
  palette: Palette,
  telescope: Telescope,
  sparkles: Sparkles,
  globe: Globe,
  user: UserRound,
  shapes: Shapes,
};

/**
 * Take the person to the directory: on Home, scrolled to it, when there is an agent and so a Home to show it on;
 * otherwise to the page "Connectors and skills", which shows the directory itself.
 */
export function openDirectory(): void {
  const { agents, offers } = store.snapshot();
  if (!offers.agents || agents.length === 0) {
    store.showPage("library");
    return;
  }
  store.showPage("home");
  // Home is drawn on the next frame; the directory is near its end.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.getElementById("directory")?.scrollIntoView({ block: "start", behavior: "smooth" })),
  );
}

function categoryOf(id: DirectoryCategoryId) {
  return DIRECTORY_CATEGORIES.find((each) => each.id === id)!;
}

/** A skill's mark: the symbol of its category on the same small tile a connector's logo sits on. */
function ItemMark({ item, size = 36 }: { item: DirectoryItem; size?: number }) {
  const { agents } = useCatervas();
  if (item.kind === "connector") return <ServiceLogo name={item.name} size={size} />;
  const maker = item.by && agents.find((agent) => agent.id === item.by!.id);
  if (maker) return <AgentMark agent={maker} size={size} />;
  return <CategoryMark category={item.category} size={size} />;
}

/** The mark of a skill that an agent made: the agent, on the tile that other skills have their symbol on. */
export function AgentMark({ agent, size = 36 }: { agent: AgentView; size?: number }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-sunken" style={{ width: size, height: size }}>
      <Seal agent={agent} size={Math.round(size * 0.6)} />
    </span>
  );
}

/** Where an item belongs, in a word: its category, or the agent that made it. */
const placeWords = (item: DirectoryItem) => (item.by ? `Made by ${item.by.name}` : categoryOf(item.category).title);

/** The symbol of a category of the directory on a small tile, as a skill is shown. */
export function CategoryMark({ category, size = 36 }: { category: DirectoryCategoryId; size?: number }) {
  return <SymbolTile icon={CATEGORY_ICONS[categoryOf(category).icon]} size={size} />;
}

/** The small word on a card that says what it is. */
function KindTag({ kind }: { kind: DirectoryItem["kind"] }) {
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-[5px] border border-line px-1.5 text-[11px] font-medium text-ink-3">
      {kind === "connector" ? "Connector" : "Skill"}
    </span>
  );
}

/** The switch between everything, only connectors and only skills, beside the search box. */
function KindSwitch({ kind, onKind }: { kind: KindFilter; onKind: (next: KindFilter) => void }) {
  const choices: [KindFilter, string][] = [
    ["all", "All"],
    ["connector", "Connectors"],
    ["skill", "Skills"],
  ];
  return (
    <div role="group" aria-label="Show" className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface p-1">
      {choices.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={kind === id}
          onClick={() => onKind(id)}
          className={`h-8 rounded-md px-3 text-[13px] font-medium transition-colors ${
            kind === id ? "bg-active text-ink" : "text-ink-2 hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Which row of the directory is opened in full by its "Show all". */
type FullRow = "used" | "trending" | "new";

/**
 * The directory of connectors and skills, shown on Home and on the Library page. It is laid out as Claude's
 * directory of plugins is: a search box with a switch for connectors or skills, then rows of two columns for
 * what the agents here use most, a hand-picked list and what is new, and every category under its symbol. A
 * search, a category or a row's "Show all" shows every entry that fits in place of the rows. Pressing an entry
 * opens it, with every agent listed and a button to add it to each one.
 *
 * The Library page passes its title, its Add button and the rows only it has: what is on the shelf and the
 * ecosystems. They are shown above the directory's own rows and hidden while a search or a category is open.
 */
export function Directory({
  headingLevel = 2,
  title = "Connectors and skills",
  intro,
  actions,
  lead,
  footer,
  only,
  forAgent,
  own = [],
}: {
  headingLevel?: 1 | 2;
  title?: string;
  /** The line under the title. */
  intro?: ReactNode;
  /** Buttons at the end of the search line, such as Add. */
  actions?: ReactNode;
  /** Rows shown before the directory's own, given the switch's choice. */
  lead?: (kind: KindFilter) => ReactNode;
  /** Shown after the categories. */
  footer?: ReactNode;
  /** Show only connectors or only skills, with no switch between them, as an agent's own tab does. */
  only?: DirectoryItem["kind"];
  /**
   * The one agent whose tab this is. An item then opens with only this agent to add it to, and its row says
   * whether this agent has it rather than how many have it.
   */
  forAgent?: AgentView;
  /** Skills that one agent has in its own home folder, which count as added too. */
  own?: string[];
}) {
  const { agents, groups, catalog, skillCatalog, connectors, skills, offers } = useCatervas();
  const [query, setQuery] = useState("");
  const [chosenKind, setKind] = useState<KindFilter>("all");
  const kind: KindFilter = only ?? chosenKind;
  const [category, setCategory] = useState<DirectoryCategoryId | null>(null);
  const [full, setFull] = useState<FullRow | null>(null);
  const [open, setOpen] = useState<DirectoryItem | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const searchId = useId();

  const items = useMemo(
    () =>
      directoryItems({
        catalog,
        skillCatalog,
        connectors: offers.shelf ? connectors : [],
        skills: offers.shelf ? skills : [],
      }),
    [catalog, skillCatalog, connectors, skills, offers.shelf],
  );
  const counts = useMemo(() => usage([...agents, ...groups]), [agents, groups]);
  const shown = ofKind(items, kind);
  const used = mostUsed(shown, counts, Number.POSITIVE_INFINITY);
  // While little has been given yet, the row is filled up with good places to start, so it is never nearly empty.
  const starters = ofKind(pick(items, STARTERS), kind).filter((item) => !used.items.includes(item));
  const usedItems = used.counted && used.items.length >= ROW_LENGTH ? used.items : [...(used.counted ? used.items : []), ...starters];
  const rows: Record<FullRow, { title: string; note: string; items: DirectoryItem[] }> = {
    used: {
      title: "Most used",
      note: used.counted
        ? used.items.length >= ROW_LENGTH
          ? "What the agents and workspaces here have been given most."
          : "What the agents and workspaces here have been given most, then good places to start."
        : "Nothing has been given to an agent yet, so these are good places to start.",
      items: usedItems,
    },
    trending: { title: "Trending", note: "Hand-picked for the work people most often give agents now.", items: ofKind(pick(items, TRENDING), kind) },
    new: { title: "New", note: "Newest first.", items: ofKind(pick(items, NEWEST.map((each) => each.key)), kind) },
  };
  const perCategory = categoryCounts(shown);
  const found = searchDirectory(shown, query);
  const mailMatches = headingLevel === 1 && kind !== "skill" ? matchesMail(query).length : 0;
  const searching = query.trim() !== "";
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const what = kind === "connector" ? "connectors" : kind === "skill" ? "skills" : "connectors and skills";

  function back() {
    setCategory(null);
    setFull(null);
    top.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function showCategory(next: DirectoryCategoryId) {
    setCategory(next);
    setFull(null);
    setQuery("");
    top.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  const row = (item: DirectoryItem) => (
    <ItemRow
      key={item.key}
      item={item}
      given={counts.get(item.key) ?? 0}
      held={forAgent ? holderState(item, { ...forAgent, skills: [...forAgent.skills, ...own] }) : undefined}
      onOpen={() => setOpen(item)}
    />
  );
  const backLabel = forAgent ? `Back to all ${only === "skill" ? "skills" : "connectors"}` : "Back to Catervas Skills & Connectors";

  return (
    <section aria-labelledby="directory-title" id="directory" className="@container scroll-mt-4 space-y-8">
      <div ref={top} className="space-y-4">
        <div className="min-w-0">
          <Heading
            id="directory-title"
            className={headingLevel === 1 ? "text-[26px] leading-9 font-semibold tracking-[-0.01em]" : "text-[16px] font-semibold"}
          >
            {title}
          </Heading>
          <p className="mt-1 max-w-[68ch] text-[13px] text-ink-2">
            {intro ??
              "A connector lets an agent use a service, such as Notion or Stripe, signed in as you. A skill is a set of instructions it reads when a task calls for it. Each agent gets its own copy and its own sign-in."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={searchId} className="relative block min-w-[220px] flex-1">
            <span className="sr-only">Search {what}</span>
            <Search size={16} aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3" />
            <input
              id={searchId}
              type="search"
              value={query}
              autoComplete="off"
              spellCheck={false}
              placeholder={`Search ${shown.length} ${what}`}
              className="h-10 w-full rounded-lg border border-line bg-surface pr-3 pl-10 text-[14px] text-ink placeholder:text-ink-3 focus:border-line-strong focus:outline-none"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {!only && <KindSwitch kind={kind} onKind={setKind} />}
          {actions}
        </div>
      </div>

      {searching ? (
        <Shelf title={found.length + mailMatches === 1 ? "1 found" : `${found.length + mailMatches} found`}>
          {mailMatches > 0 && <MailLibrary query={query} />}
          {found.length + mailMatches === 0 ? (
            <p className="text-[13px] text-ink-2">
              Nothing matches “{query.trim()}”. Try a shorter word, or the name of the service.
              {offers.shelf && " A service that is not here can be added by its address with Add."}
            </p>
          ) : (
            <RowGrid>{found.map(row)}</RowGrid>
          )}
        </Shelf>
      ) : category ? (
        <CategoryView
          category={category}
          items={shown.filter((item) => item.category === category)}
          onBack={back}
          backLabel={backLabel}
          row={row}
        />
      ) : full ? (
        <section aria-label={rows[full].title} className="space-y-4">
          <Button variant="quiet" dense icon={<ArrowLeft size={14} aria-hidden />} onClick={back}>
            {backLabel}
          </Button>
          <Shelf title={rows[full].title} note={rows[full].note}>
            <RowGrid>{rows[full].items.map(row)}</RowGrid>
          </Shelf>
        </section>
      ) : (
        <>
          {mailMatches > 0 && <MailLibrary />}
          {lead?.(kind)}
          {(["used", "trending", "new"] as const).map(
            (id) =>
              rows[id].items.length > 0 && (
                <Shelf
                  key={id}
                  title={rows[id].title}
                  note={rows[id].note}
                  onShowAll={rows[id].items.length > ROW_LENGTH ? () => setFull(id) : undefined}
                >
                  <RowGrid>{rows[id].items.slice(0, ROW_LENGTH).map(row)}</RowGrid>
                </Shelf>
              ),
          )}
          <Shelf title="Categories">
            <ul className="grid grid-cols-1 gap-x-6 gap-y-1 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4">
              {DIRECTORY_CATEGORIES.filter((each) => (perCategory.get(each.id) ?? 0) > 0).map((each) => {
                const Icon = CATEGORY_ICONS[each.icon];
                return (
                  <li key={each.id}>
                    <button
                      onClick={() => showCategory(each.id)}
                      className="flex h-10 w-full items-center gap-3 rounded-md px-2 text-left text-[14px] text-ink transition-colors hover:bg-hover"
                    >
                      <Icon size={17} aria-hidden className="shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1 truncate">{each.title}</span>
                      <span className="text-[12px] text-ink-3">{perCategory.get(each.id)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Shelf>
          {footer}
        </>
      )}

      {open && <ItemDialog key={open.key} item={open} forAgent={forAgent} own={own} onClose={() => setOpen(null)} />}
    </section>
  );
}

/**
 * The ecosystems, shown on the Library page: each is a ready-made set of connectors and skills for one kind of work,
 * such as marketing, that is added to an agent in one step. Pressing one opens it, with the agents to add it to.
 * Nothing is shown where this Catervas offers no ecosystems, or none are listed.
 */
export function EcosystemsSection() {
  const { offers } = useCatervas();
  const [ecosystems, setEcosystems] = useState<EcosystemOffer[]>([]);
  const [open, setOpen] = useState<EcosystemOffer | null>(null);

  useEffect(() => {
    if (!offers.ecosystems) return;
    let current = true;
    void store.ecosystems().then((listed) => {
      if (current) setEcosystems(listed ?? []);
    });
    return () => {
      current = false;
    };
  }, [offers.ecosystems]);

  if (!offers.ecosystems || ecosystems.length === 0) return null;
  return (
    <div id="ecosystems" className="scroll-mt-4">
      <Shelf
        title="Ready-made sets"
        note="Connectors and skills for one kind of work, added to an agent in one step."
      >
        <RowGrid>
          {ecosystems.map((ecosystem) => (
            <ListRow
              key={ecosystem.id}
              mark={<EcosystemLogo id={ecosystem.id} title={ecosystem.title} />}
              title={ecosystem.title}
              description={ecosystem.description}
              meta={["Ready-made set", `${ecosystem.connectors.core.length} connectors and ${ecosystem.skills.core.length} skills`]}
              onOpen={() => setOpen(ecosystem)}
            />
          ))}
        </RowGrid>
      </Shelf>
      {open && <WorkflowDialog key={open.id} ecosystem={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One row of the page: a heading, a line on what it holds, a "Show all" when there is more, and its entries. */
export function Shelf({
  title,
  note,
  onShowAll,
  children,
}: {
  title: string;
  note?: string;
  onShowAll?: () => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          {note && <p className="text-[12px] text-ink-3">{note}</p>}
        </div>
        {onShowAll && (
          <button
            type="button"
            onClick={onShowAll}
            aria-label={`Show all of ${title}`}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-ink transition-colors hover:bg-hover"
          >
            Show all
            <ArrowRight size={15} aria-hidden />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

/** Entries in two columns on a wide page and one on a narrow one, with a thin line between entries. */
export function RowGrid({ children }: { children: ReactNode }) {
  return (
    <ul className="-mx-2 grid grid-cols-1 gap-x-6 @2xl:grid-cols-2 [&>li:last-child_.rule]:border-transparent @2xl:[&>li:nth-last-child(2):nth-child(odd)_.rule]:border-transparent">
      {children}
    </ul>
  );
}

/**
 * One entry of a list: its mark, its name, one line on what it does and a quiet line on what it is. Pressing it
 * opens it. A plus shows at its end while the pointer is over it, as a hint that it can be added; it is part of
 * the one button, not a second one.
 */
export function ListRow({
  mark,
  title,
  description,
  meta,
  onOpen,
  end,
  label,
}: {
  mark: ReactNode;
  title: string;
  description: string;
  /** The parts of the quiet line, such as "Connector" and its category. */
  meta: string[];
  onOpen: () => void;
  /** Something to show at the end in place of the plus, such as a menu button beside the row. */
  end?: ReactNode;
  /** What a screen reader says for the row, when its title is not enough. */
  label?: string;
}) {
  return (
    <li className="group/row relative">
      <button
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-label={label}
        className="flex w-full items-start gap-3.5 rounded-xl px-2 pt-3 text-left transition-colors hover:bg-hover focus-visible:bg-hover"
      >
        <span className="pt-0.5">{mark}</span>
        <span className="rule flex min-w-0 flex-1 items-start gap-3 border-b border-line pb-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-5 font-medium" title={title}>
              {title}
            </span>
            <span className="block truncate text-[13px] leading-5 text-ink-2" title={description}>
              {description}
            </span>
            <span className="block truncate text-[12px] leading-5 text-ink-3">{meta.join("  ·  ")}</span>
          </span>
          {!end && (
            <span
              aria-hidden
              className="mt-0.5 hidden size-8 shrink-0 items-center justify-center rounded-lg bg-active text-ink group-hover/row:inline-flex"
            >
              <Plus size={16} />
            </span>
          )}
        </span>
      </button>
      {end && <span className="absolute top-3 right-2">{end}</span>}
    </li>
  );
}

/** A connector's or a skill's entry in the directory. */
function ItemRow({
  item,
  given,
  held,
  onOpen,
}: {
  item: DirectoryItem;
  given: number;
  /** On one agent's tab: whether that agent has it. The row then says so instead of how many have it. */
  held?: HolderState;
  onOpen: () => void;
}) {
  // On one agent's tab the list holds one kind only, so the row does not say which.
  const meta = held === undefined ? [item.kind === "connector" ? "Connector" : "Skill", placeWords(item)] : [placeWords(item)];
  if (held === "has") meta.push("Added");
  else if (held === "workspace") meta.push("Has it from its workspace");
  else if (held === undefined && given > 0) meta.push(given === 1 ? "Added to 1" : `Added to ${given}`);
  return <ListRow mark={<ItemMark item={item} />} title={item.title} description={item.description} meta={meta} onOpen={onOpen} />;
}

/** Every entry of one category, connectors first, with the way back to the rows. */
function CategoryView({
  category,
  items,
  onBack,
  backLabel,
  row,
}: {
  category: DirectoryCategoryId;
  items: DirectoryItem[];
  onBack: () => void;
  backLabel: string;
  row: (item: DirectoryItem) => ReactNode;
}) {
  const about = categoryOf(category);
  const Icon = CATEGORY_ICONS[about.icon];
  return (
    <section aria-label={about.title} className="space-y-4">
      <Button variant="quiet" dense icon={<ArrowLeft size={14} aria-hidden />} onClick={onBack}>
        {backLabel}
      </Button>
      <div className="flex items-center gap-3">
        <span aria-hidden className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-sunken text-ink-2">
          <Icon size={18} />
        </span>
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold">{about.title}</h3>
          <p className="text-[12px] text-ink-2">{about.about}</p>
        </div>
      </div>
      {items.length === 0 ? (
        <p className="text-[13px] text-ink-2">Nothing of this kind in this category. Choose All above to see everything.</p>
      ) : (
        <RowGrid>{[...items.filter((item) => item.kind === "connector"), ...items.filter((item) => item.kind === "skill")].map(row)}</RowGrid>
      )}
    </section>
  );
}

/** A dialog in the middle of the page, closed by its button, by Escape or by a press outside it. */
export function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="m-auto w-[min(600px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50"
    >
      <div className="pop relative max-h-[min(720px,calc(100vh-2rem))] overflow-y-auto p-5 text-[13px]">
        <Button
          variant="quiet"
          iconOnly
          aria-label="Close"
          title="Close (Esc)"
          className="!absolute top-3 right-3"
          onClick={() => dialog.current?.close()}
        >
          <X size={16} aria-hidden />
        </Button>
        {children}
      </div>
    </dialog>
  );
}

export function WorkflowDialog({ ecosystem, onClose }: { ecosystem: EcosystemOffer; onClose: () => void }) {
  const state = useCatervas();
  const { catalog, skillCatalog } = state;
  const agents = agentsOn(spaceOn(state), state.agents, state.groups);
  return (
    <Modal label={`The ${ecosystem.title} ready-made set`} onClose={onClose}>
      <div className="space-y-3 pr-8">
        <div className="flex items-center gap-3">
          <EcosystemLogo id={ecosystem.id} title={ecosystem.title} size={44} />
          <div>
            <p className="text-[12px] text-ink-3">Ready-made set</p>
            <h2 className="text-[16px] font-semibold">{ecosystem.title}</h2>
          </div>
        </div>
        <p className="text-ink-2">{ecosystem.description}</p>
      </div>
      <div className="mt-4 border-t border-line pt-4">
        <AddEcosystem ecosystem={ecosystem} agents={agents} catalog={catalog} skillCatalog={skillCatalog} onClose={onClose} />
      </div>
    </Modal>
  );
}

/** A button on a card with a small panel under it. Escape and a press outside close the panel, and leave the card open. */
function Drop({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    // Heard before the card hears it, because Escape would close the whole card.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <Button ref={button} variant="primary" aria-expanded={open} className="max-sm:w-full" onClick={() => setOpen(!open)}>
        {label}
        <ChevronDown size={14} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {/* It stays on the page while it is closed, so that what it says after an add is still there when it opens again. */}
      <div hidden={!open} className="pop absolute top-full right-0 z-20 mt-1.5 max-h-[min(420px,60dvh)] w-[min(360px,calc(100vw-3rem))] overflow-y-auto p-4 text-[13px] max-sm:left-0 max-sm:w-auto">{children}</div>
    </div>
  );
}

/** Someone the dialog can add to: an agent, or on a computer a whole workspace. */
interface Recipient {
  id: string;
  name: string;
  agent?: AgentView;
  group?: GroupView;
  connectors: { name: string; inherited?: boolean }[];
  skills: string[];
  inheritedSkills?: string[];
}

/**
 * One connector or skill, opened from its card: what it does, what it needs, where it comes from, and every
 * agent with whether it has it and a button to add it. Adding needs one press for each agent, because a
 * connector that signs in opens the service's page, and a browser lets one press open only one page.
 */
export function ItemDialog({
  item,
  forAgent,
  own = [],
  foot,
  onClose,
}: {
  item: DirectoryItem;
  forAgent?: AgentView;
  /** Skills that this one agent has in its own home folder. */
  own?: string[];
  /** For a skill: what else can be done with it from here, under its files. */
  foot?: ReactNode;
  onClose: () => void;
}) {
  const state = useCatervas();
  const space = spaceOn(state);
  const scoped = !forAgent;
  const agents = scoped ? agentsOn(space, state.agents, state.groups) : state.agents;
  const groups = scoped ? state.groups.filter((group) => group.id === space) : state.groups;
  // On one agent's tab, the dialog adds to that agent alone, as it is when the dialog opens.
  const live = forAgent ? (agents.find((agent) => agent.id === forAgent.id) ?? forAgent) : undefined;
  const route = giveRoute(item);
  /** The agent whose keys are being typed. */
  const [asking, setAsking] = useState<string | null>(null);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  /** What was said after an add, by whom it was for. Shown only once the change has arrived. */
  const [said, setSaid] = useState<Record<string, string>>({});
  // A skill on the shelf can come from an agent here, which has it in its home folder and needs no copy.
  const makerId = item.kind === "skill" && !live ? (item.by?.id ?? null) : null;
  const [maker, setMaker] = useState<string | null>(null);
  useEffect(() => {
    if (makerId === null) return;
    let current = true;
    void store.homeSkills(makerId).then((skills) => {
      if (current && skills.some((skill) => skill.name === item.name)) setMaker(makerId);
    });
    return () => {
      current = false;
    };
  }, [makerId, item.name]);

  const recipients: Recipient[] = [
    ...(live ? [live] : agents).map((agent) => ({
      id: agent.id,
      name: agent.name,
      agent,
      connectors: agent.connectors,
      skills: live ? [...agent.skills, ...own] : maker === agent.id ? [...agent.skills, item.name] : agent.skills,
      inheritedSkills: agent.inheritedSkills,
    })),
    ...(live ? [] : groups).map((group) => ({ id: group.id, name: group.name, group, connectors: group.connectors, skills: group.skills })),
  ];
  const secrets = item.entry?.connector.secrets ?? item.shelved?.config.secrets ?? [];
  const signsIn = (() => {
    const config = item.entry?.connector ?? item.shelved?.config;
    return config?.kind === "http" && config.signIn;
  })();
  const has = recipients.filter((each) => holderState(item, each) !== "none").length;

  async function add(recipient: Recipient) {
    if (secrets.length > 0 && asking !== recipient.id) {
      setAsking(recipient.id);
      setKeys({});
      return;
    }
    setBusy(recipient.id);
    let text: string | null = null;
    // A running agent restarts by itself once a sign-in works; any other change waits for its next start.
    const after = recipient.group
      ? `Every agent in ${recipient.name} has it from its next start.`
      : recipient.agent?.state !== "running"
        ? `${recipient.name} uses it from its next start.`
        : signsIn
          ? `${recipient.name} restarts by itself to use it once the sign-in works.`
          : `${recipient.name} uses it after a restart. Its page offers Restart now.`;
    try {
      switch (route) {
        case "shelf-catalog-connector":
          if (await store.connectFromCatalog(recipient.id, item.entry!, keys)) text = signsIn ? `Finish the sign-in in the tab that opened. ${after}` : after;
          break;
        case "shelf-own-connector":
          if (await store.giveConnector(recipient.id, item.shelved!, keys)) text = signsIn ? `Finish the sign-in in the tab that opened. ${after}` : after;
          break;
        case "shelf-catalog-skill":
          await store.giveCatalogSkill(recipient.id, item.name);
          text = after;
          break;
        case "shelf-own-skill":
          await store.attachSkill(recipient.id, item.name);
          text = after;
          break;
        case "none":
          break;
      }
    } finally {
      setBusy(null);
    }
    if (text !== null) {
      setSaid((before) => ({ ...before, [recipient.id]: text }));
      setAsking(null);
      setKeys({});
    }
  }

  const about = categoryOf(item.category);
  const giving = (
    <>
      <h3 className="text-[13px] font-semibold">
        {live ? `Add to ${live.name}` : "Add to your agents"}
        {recipients.length > 0 && !live && (
        <span className="ml-2 text-[12px] font-normal text-ink-3">
          {has} of {recipients.length} have it, counting workspaces
        </span>
        )}
      </h3>
      {route === "none" ? (
        <p className="mt-2 text-ink-2">This one cannot be added here.</p>
      ) : recipients.length === 0 ? (
        <p className="mt-2 text-ink-2">There is no agent to add it to yet. Make an agent first, then come back here.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {recipients.map((recipient) => {
            const state = holderState(item, recipient);
            return (
              <li key={recipient.id} className="py-2">
                <div className="flex min-h-9 items-center gap-2.5">
                  {recipient.agent ? <Seal agent={recipient.agent} size={24} /> : <WorkspaceMark name={recipient.name} logo={recipient.group?.logo ?? null} colour={recipient.group?.colour} size={24} />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{recipient.name}</span>
                    <span className="block truncate text-[12px] text-ink-3">
                      {recipient.group
                        ? "The whole workspace: every agent in it gets it"
                        : (recipient.agent?.group?.name ?? "In no workspace")}
                    </span>
                  </span>
                  {state === "has" ? (
                    <span className="flex items-center gap-1 text-[12px] text-ink-2">
                      <Check size={14} aria-hidden />
                      Added
                    </span>
                  ) : state === "workspace" && item.kind === "skill" ? (
                    <span className="text-[12px] text-ink-2">On through its workspace</span>
                  ) : (
                    <Button
                      dense
                      variant={asking === recipient.id ? "quiet" : "plain"}
                      disabled={busy !== null}
                      aria-expanded={secrets.length > 0 ? asking === recipient.id : undefined}
                      aria-label={
                        asking === recipient.id
                          ? `Cancel adding ${item.title} to ${recipient.name}`
                          : `${state === "workspace" ? "Add its own copy of" : "Add"} ${item.title} to ${recipient.name}`
                      }
                      onClick={() => (asking === recipient.id ? setAsking(null) : void add(recipient))}
                    >
                      {busy === recipient.id
                        ? "Adding…"
                        : asking === recipient.id
                          ? "Cancel"
                          : state === "workspace"
                            ? "Add its own"
                            : signsIn
                              ? "Add and sign in"
                              : "Add"}
                    </Button>
                  )}
                </div>
                {said[recipient.id] && state !== "none" && (
                  <p role="status" className="mt-1 pl-[34px] text-[12px] text-ink-2">
                    {said[recipient.id]}
                  </p>
                )}
                {asking === recipient.id && (
                  <form
                    className="mt-2 space-y-2 pl-[34px]"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (secrets.every((key) => keys[key])) void add(recipient);
                    }}
                  >
                    {item.entry?.note && <p className="text-[12px] text-ink-2">{item.entry.note}</p>}
                    {secrets.map((key) => (
                      <label key={key} className="flex items-center gap-2">
                        <span className="w-40 truncate font-mono text-[12px] text-ink-2">{key}</span>
                        <input
                          type="password"
                          autoComplete="off"
                          value={keys[key] ?? ""}
                          className={`${FIELD} flex-1`}
                          onChange={(event) => setKeys({ ...keys, [key]: event.target.value })}
                        />
                      </label>
                    ))}
                    <p className="text-[12px] text-ink-3">
                      The key is kept encrypted, for this agent alone.
                    </p>
                    <Button type="submit" dense variant="primary" disabled={busy !== null || !secrets.every((key) => keys[key])}>
                      Add {item.title}
                    </Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );

  if (item.kind === "skill") {
    const one = live ? recipients[0]! : null;
    const held = one ? holderState(item, one) : "none";
    const source: SkillSource = item.readyMade && !state.skills.some((skill) => skill.name === item.name) ? "catalog" : "shelf";
    return (
      <SkillCard
        name={item.name}
        title={item.title}
        from={source}
        mark={<ItemMark item={item} />}
        meta={["Skill", placeWords(item), ...(item.license ? [`Licence: ${item.license}`] : [])]}
        description={item.description}
        action={
          route === "none" ? undefined : one ? (
            held === "none" ? (
              <Button variant="primary" disabled={busy !== null} onClick={() => void add(one)}>
                {busy ? "Adding…" : `Add to ${one.name}`}
              </Button>
            ) : (
              <span className="flex h-8 items-center gap-1.5 px-2 text-[13px] text-ink-2">
                <Check size={15} aria-hidden />
                {held === "has" ? "Added" : "On through its workspace"}
              </span>
            )
          ) : (
            <Drop label="Add to an agent">{giving}</Drop>
          )
        }
        notice={one ? said[one.id] : undefined}
        foot={
          (item.source || foot) && (
            <>
              {item.source && (
                <a href={item.source} target="_blank" rel="noreferrer" className="block underline">
                  Where it comes from
                </a>
              )}
              {foot}
            </>
          )
        }
        onClose={onClose}
      />
    );
  }

  return (
    <Modal label={item.title} onClose={onClose}>
      <div className="space-y-3 pr-8">
        <div className="flex items-center gap-3">
          <ItemMark item={item} size={44} />
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[12px] text-ink-3">
              <KindTag kind={item.kind} />
              {about.title}
            </p>
            <h2 className="truncate text-[16px] font-semibold">{item.title}</h2>
          </div>
        </div>
        <p className="text-ink-2">{item.description}</p>
        <ul className="space-y-1 text-[12px] text-ink-2">
          {item.needs && <li>{item.needs}</li>}
          {item.license && <li>Licence: {item.license}.</li>}
          {item.source && (
            <li>
              <a href={item.source} target="_blank" rel="noreferrer" className="underline">
                Where it comes from
              </a>
            </li>
          )}
        </ul>
      </div>

      <div className="mt-4 border-t border-line pt-4">{giving}</div>
    </Modal>
  );
}
