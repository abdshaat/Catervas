import type { PhoneAgent, PhoneArtifact, PhoneGroup, PhoneService } from "@catervas/remote";
import type { PhoneThread } from "./phone";
import { needsYou, waitingOf } from "./words";

/** The pure choices of the sidebar and the first screen: which workspace, which agent and which threads. */

/** The agents in no workspace, as if they were in one. No workspace has an empty id. */
export const LOOSE = "";

export interface Space {
  id: string;
  name: string;
  colour: string | undefined;
}

export function spacesOf(groups: readonly PhoneGroup[], agents: readonly PhoneAgent[]): Space[] {
  const spaces: Space[] = groups.map(({ id, name, colour }) => ({ id, name, colour }));
  if (agentsIn(agents, LOOSE).length > 0) spaces.push({ id: LOOSE, name: "No workspace", colour: undefined });
  return spaces;
}

/** The workspace on the screen: the one of last time while it is there, else the first that has an agent. */
export function shownSpace(spaces: readonly Space[], agents: readonly PhoneAgent[], remembered: string | null): string | null {
  return (spaces.find((each) => each.id === remembered) ?? spaces.find((each) => agentsIn(agents, each.id).length > 0) ?? spaces[0])?.id ?? null;
}

/** The agents of one workspace that a person can write to. */
export function agentsIn(agents: readonly PhoneAgent[], space: string | null): PhoneAgent[] {
  return agents.filter((agent) => (agent.groupId ?? LOOSE) === space && !agent.jobsOnly && agent.retired === null);
}

export function offeredAgent(agents: readonly PhoneAgent[], remembered: string | null | undefined): PhoneAgent | null {
  return agents.find((agent) => agent.id === remembered) ?? agents.find((agent) => agent.state === "running") ?? agents[0] ?? null;
}

/** How many things wait on the person in each workspace, without the workspaces where nothing does. */
export function waitingBySpace(agents: readonly PhoneAgent[], threads: Readonly<Record<string, readonly PhoneThread[]>>): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (space: string, many: number) => many > 0 && (counts[space] = (counts[space] ?? 0) + many);
  const waiting = waitingOf(agents);
  for (const each of waiting) add(each.agent.groupId ?? LOOSE, 1);
  for (const [space, list] of Object.entries(threads)) add(space, needsYou(list, waiting).length);
  return counts;
}

/** How many threads of an agent the sidebar shows. All of them are on the agent's own page. */
export const RECENT = 5;

export function threadsOfAgent(threads: readonly PhoneThread[], agentId: string): PhoneThread[] {
  return threads.filter((thread) => thread.agentId === agentId).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

export const recentThreads = (threads: readonly PhoneThread[], agentId: string): PhoneThread[] => threadsOfAgent(threads, agentId).slice(0, RECENT);

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Threads under the day of `when`, newest first. The days are those of the phone's own clock. */
export function byDay(threads: readonly PhoneThread[], now: number, when: (thread: PhoneThread) => number): { label: string; threads: PhoneThread[] }[] {
  const today = startOfDay(now);
  const yesterday = startOfDay(today - 1);
  const labelOf = (at: number) => {
    const day = startOfDay(at);
    if (day === today) return "Today";
    if (day === yesterday) return "Yesterday";
    const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
    return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(!sameYear && { year: "numeric" }) });
  };
  const days: { label: string; threads: PhoneThread[] }[] = [];
  for (const thread of [...threads].sort((a, b) => when(b) - when(a))) {
    const label = labelOf(when(thread));
    const last = days[days.length - 1];
    if (last?.label === label) last.threads.push(thread);
    else days.push({ label, threads: [thread] });
  }
  return days;
}

/** When a thread was settled: by hand or with its last request, whichever is later. */
export function settledAt(thread: PhoneThread): number {
  return Math.max(0, thread.settledByPersonAt ?? 0, ...thread.requests.map((request) => request.endedAt ?? 0)) || thread.lastActiveAt;
}

/** The first screen's question (owner, 22 December 2026). */
export const greeting = (space: string | null): string => (space ? `What should happen on ${space} today?` : "What should happen today?");

/** Services that many workspaces use, shown first. */
const KNOWN = ["notion", "linear", "github", "gitlab", "cloudflare", "vercel", "supabase", "sentry", "stripe", "atlassian", "asana", "clickup", "airtable", "canva"];

/** The services in the parts of their page: what is connected, what lost its sign-in, the known ones, then by kind. */
export function servicesFor(services: readonly PhoneService[], words: string): { title: string; services: PhoneService[] }[] {
  const wanted = words.trim().toLowerCase();
  if (wanted !== "") {
    const found = services.filter((each) => `${each.title} ${each.name} ${each.description}`.toLowerCase().includes(wanted));
    // A service of that name comes before one that only speaks of it.
    found.sort((a, b) => Number(b.title.toLowerCase().includes(wanted)) - Number(a.title.toLowerCase().includes(wanted)));
    return found.length > 0 ? [{ title: "Found", services: found }] : [];
  }
  const offered = services.filter((each) => each.state === "offered");
  const known = KNOWN.flatMap((name) => offered.filter((each) => each.name === name));
  const kinds = new Map<string, PhoneService[]>();
  for (const each of offered) if (!known.includes(each)) kinds.set(each.category, [...(kinds.get(each.category) ?? []), each]);
  return [
    { title: "Needs a sign-in", services: services.filter((each) => each.state === "sign-in") },
    { title: "Connected", services: services.filter((each) => each.state === "connected") },
    { title: "Often used", services: known },
    ...[...kinds].map(([title, list]) => ({ title, services: list })),
  ].filter((part) => part.services.length > 0);
}

/** The artifacts as one list, each under the one it sits inside, with how deep it sits. */
export function artifactTree(artifacts: readonly PhoneArtifact[], words = ""): { artifact: PhoneArtifact; depth: number }[] {
  const wanted = words.trim().toLowerCase();
  if (wanted !== "") return artifacts.filter((each) => each.name.toLowerCase().includes(wanted)).map((artifact) => ({ artifact, depth: 0 }));
  const known = new Set(artifacts.map((each) => each.id));
  const under = new Map<string | null, PhoneArtifact[]>();
  for (const each of artifacts) {
    // One whose place is gone stands at the top, so that nothing is ever left out.
    const place = each.parentId !== null && known.has(each.parentId) ? each.parentId : null;
    under.set(place, [...(under.get(place) ?? []), each]);
  }
  const rows: { artifact: PhoneArtifact; depth: number }[] = [];
  const seen = new Set<string>();
  const add = (place: string | null, depth: number) => {
    for (const artifact of under.get(place) ?? []) {
      if (seen.has(artifact.id)) continue;
      seen.add(artifact.id);
      rows.push({ artifact, depth });
      add(artifact.id, depth + 1);
    }
  };
  add(null, 0);
  return rows;
}
