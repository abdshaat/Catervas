import {
  BookOpen,
  CircleCheck,
  ClipboardList,
  Clock,
  Copy,
  CopyPlus,
  FileText,
  House,
  Info,
  Kanban,
  LayoutGrid,
  Library,
  Palette,
  Plug,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  type LucideIcon,
} from "lucide-react";

/**
 * The symbols of the places, of connectors and skills, and of the sections of an agent's settings. Each is a plain
 * line drawing in the colour of the words beside it, like Search, New thread, Chat, Loops and Customize (owner, 20
 * December 2026: "Option B: all plain grey", after the mockups "Proposal: All symbols plain" and "Proposal: All
 * symbols coloured" in the design system "Catervas dashboard"). From 27 November to 20 December 2026 these symbols
 * were solid coloured shapes with their details cut out, beside grey line symbols for everything else.
 *
 * Only signals keep a colour: the pink count of what waits on the person, the blue dot of an agent at work, the
 * workspace's tile and each agent's Cato.
 */

export interface SymbolProps {
  size?: number;
  className?: string;
}

/** A symbol of the dashboard made from one line drawing of the shared set. */
export function lineSymbol(Icon: LucideIcon, defaultSize = 20) {
  return function LineSymbol({ size = defaultSize, className }: SymbolProps) {
    return <Icon size={size} className={className} aria-hidden="true" />;
  };
}

/** Home: a house. */
export const HomeSymbol = lineSymbol(House);

/** Waiting on you: a clock. */
export const WaitingSymbol = lineSymbol(Clock);

/** Settled: a circle with a check mark (threads, 19 December 2026). */
export const SettledSymbol = lineSymbol(CircleCheck);

/** Pages, and a page's kind: a page with lines of writing. */
export const PagesSymbol = lineSymbol(FileText);

/** Artifacts: two cards, one in front of the other, for everything people and agents make. */
export const ArtifactsSymbol = lineSymbol(Copy);

/** Library: books on a shelf. */
export const LibrarySymbol = lineSymbol(Library);

/** Board: columns of cards. */
export const BoardSymbol = lineSymbol(Kanban);

/** Schedule, and a job: a stopwatch. */
export const ScheduleSymbol = lineSymbol(Timer);

/** Design System: a painter's palette, for a project's look and voice. */
export const DesignSystemSymbol = lineSymbol(Palette);

/** Apps: four squares. */
export const AppsSymbol = lineSymbol(LayoutGrid);

/** Connectors, and an agent's Access: a plug. */
export const ConnectorsSymbol = lineSymbol(Plug);

/** Skills: an open book. */
export const SkillsSymbol = lineSymbol(BookOpen);

/* The sections of an agent's settings. */

/** Details: an i in a circle. */
export const DetailsSymbol = lineSymbol(Info);

/** General: a gear. */
export const GeneralSymbol = lineSymbol(Settings);

/** Instructions: a clipboard with lines of writing. */
export const InstructionsSymbol = lineSymbol(ClipboardList);

/** Agent program: sliders. */
export const AgentProgramSymbol = lineSymbol(SlidersHorizontal);

/** Safety: a shield with a tick. */
export const SafetySymbol = lineSymbol(ShieldCheck);

/** Manage: a card with a plus, for copying, moving and deleting the agent. */
export const ManageSymbol = lineSymbol(CopyPlus);
