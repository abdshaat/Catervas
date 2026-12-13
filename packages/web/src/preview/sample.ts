import type { WorkspaceColour } from "@catervas/core";
import type { CatoProgram } from "../cato";
import type { Status } from "../ui";

/*
 * Made-up data for the preview of the new Home. Nothing here comes from a real workspace, and the preview never
 * talks to a Catervas daemon: it only shows how the screen looks.
 */

export interface SampleAgent {
  name: string;
  program: CatoProgram;
  programName: string;
  status: Status;
  /** What the agent is doing now, as a sentence, or null when it has nothing to do. */
  doing: string | null;
  since: string | null;
}

export interface SampleQuestion {
  id: string;
  /** Where the question comes from, such as a card or a chat. */
  from: string;
  text: string;
  /** The answers, the first one the main one. */
  answers: string[];
  /** A command the agent asks to run, shown in mono. */
  command?: string;
}

export interface SampleCard {
  title: string;
  holder: "agent" | "you";
  due: string | null;
  late?: boolean;
  labels: string[];
}

export interface SampleEvent {
  time: string;
  who: "agent" | "you" | "job";
  text: string;
}

export interface SampleJob {
  name: string;
  when: string;
  steps: number;
}

export interface SampleItem {
  name: string;
  kind: "page" | "sheet";
  changed: string;
  /** A page's own emoji, which the list shows in place of the page symbol, as the sidebar does. */
  emoji?: string;
}

export interface SampleWorkspace {
  name: string;
  colour: WorkspaceColour;
  agent: SampleAgent;
  waiting: SampleQuestion[];
  columns: { name: string; count: number }[];
  doing: SampleCard[];
  today: SampleEvent[];
  jobs: SampleJob[];
  items: SampleItem[];
  keeps: {
    github: string | null;
    connectors: string[];
    skills: string[];
    model: string;
  };
}

export const BUSY: SampleWorkspace = {
  name: "Harbour Bakery website",
  colour: "teal",
  agent: {
    name: "Harbour-agent",
    program: "claude",
    programName: "Claude Code",
    status: { label: "Working", tone: "work", pulse: true },
    doing: "Writing the menu page from the notes on the page “Menu notes”.",
    since: "Started 14 minutes ago",
  },
  waiting: [
    {
      id: "q1",
      from: "Chat · Menu page",
      text: "Harbour-agent asks to run this command:",
      command: "npm run build",
      answers: ["Allow once", "Deny"],
    },
    {
      id: "q2",
      from: "Card · Menu page",
      text: "Which photo goes at the top of the menu page?",
      answers: ["The bread shelf", "The front window"],
    },
  ],
  columns: [
    { name: "To do", count: 5 },
    { name: "Doing", count: 2 },
    { name: "Done", count: 11 },
  ],
  doing: [
    { title: "Menu page", holder: "agent", due: "Fri 5 Dec", labels: ["Website"] },
    { title: "Opening hours in the footer", holder: "you", due: "Yesterday", late: true, labels: [] },
  ],
  today: [
    { time: "10:31", who: "agent", text: "Harbour-agent asked which photo goes at the top of the menu page." },
    { time: "10:17", who: "agent", text: "Harbour-agent started the card “Menu page”." },
    { time: "09:40", who: "you", text: "You changed the page “Brand voice”." },
    { time: "09:12", who: "agent", text: "Harbour-agent finished “Contact form” and moved it to Done." },
    { time: "08:00", who: "job", text: "The job “Morning check of the site” ran. Every link works." },
  ],
  jobs: [
    { name: "Morning check of the site", when: "Tomorrow, 08:00", steps: 3 },
    { name: "Weekly summary for you", when: "Friday, 16:00", steps: 2 },
  ],
  items: [
    { name: "Menu notes", kind: "page", changed: "Today", emoji: "🍽️" },
    { name: "Brand voice", kind: "page", changed: "Today" },
    { name: "Prices for 2027", kind: "sheet", changed: "Yesterday" },
  ],
  keeps: {
    github: "harbour-bakery",
    connectors: ["Cloudflare", "Google Drive", "Stripe"],
    skills: ["Menu writing", "Photo sizes"],
    model: "Your own Claude Code sign-in",
  },
};

export const NEW: SampleWorkspace = {
  name: "Harbour Bakery website",
  colour: "teal",
  agent: {
    name: "Harbour-agent",
    program: "claude",
    programName: "Claude Code",
    status: { label: "Ready", tone: "run", pulse: false },
    doing: null,
    since: null,
  },
  waiting: [],
  columns: [
    { name: "To do", count: 0 },
    { name: "Doing", count: 0 },
    { name: "Done", count: 0 },
  ],
  doing: [],
  today: [],
  jobs: [],
  items: [],
  keeps: {
    github: null,
    connectors: [],
    skills: [],
    model: "Your own Claude Code sign-in",
  },
};
