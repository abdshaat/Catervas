import { designSectionNamed, type Place } from "./place";
import type { AgentTab } from "./agentTabs";
import type { GlobalSection } from "./globalSettingsLogic";

/**
 * Each place in the dashboard has an address of its own (decided 25 November 2026). Until then every screen was at
 * `/`, so a newcomer who pressed the browser's Back button to undo a step left Catervas altogether, and a screen could
 * not be bookmarked or sent as a link. The daemon already answers any address that is not a file or under `/api/` with
 * the dashboard: its not-found handler in `api.ts`.
 *
 * | Place                              | Address                                         |
 * | ---------------------------------- | ----------------------------------------------- |
 * | Home (or Welcome, with no agents)  | `/`                                             |
 * | The first-use question             | `/start`                                        |
 * | Waiting on you, Catervas Skills, … | `/waiting`, `/library`, `/discord`, `/voice`    |
 * | Settings and one of its sections   | `/settings`, `/settings/backups`                |
 * | Every agent                        | `/agents`                                       |
 * | An agent, on a tab, in a chat      | `/agents/ag_1`, `/agents/ag_1/skills`, `?conversation=ses_1` |
 * | A workspace, on a tab              | `/workspaces/grp_1`, `/workspaces/grp_1/jobs`   |
 * | The Artifacts place                | `/workspaces/grp_1/artifacts`                   |
 * | A design system                    | `/workspaces/grp_1/design-system/dsy_1`         |
 * | A page                             | `/workspaces/grp_1/items/page_1`                |
 * | A workspace's deleted artifacts    | `/workspaces/grp_1/deleted`                     |
 *
 * Addresses of before 19 December 2026 still open something (`placeToOpen` decides): `/workspaces/grp_1/pages` and
 * the Design System's library `/workspaces/grp_1/design-system` open the Artifacts place, the second on its chip
 * "Design systems", and `/workspaces/grp_1/items/dsy_1` opens that design system. A mockup's own browser tab,
 * `/workspaces/grp_1/design-system/dsy_1/mockup/dse_1`, is read by `mockupAddress.ts` before the dashboard starts.
 *
 * Whiteboards had addresses of their own, `/whiteboards/brd_1`, until whiteboards left Catervas in December 2026. Such
 * an address now names no place, so the dashboard opens as it does at `/`.
 */

const ALONE = new Set(["waiting", "library", "discord", "voice"]);
const AGENT_TABS = new Set<string>(["chat", "claude-connectors", "chatgpt-connectors", "skills", "loops", "terminal", "customize", "jobs"]);
const SECTIONS = new Set<string>(["appearance", "notices", "questions", "accounts", "usage", "loops", "backups", "check"]);

const part = (value: string) => encodeURIComponent(value);

/** The address of a place: a path, and for an agent's conversation a query. */
export function addressOf(place: Place): string {
  switch (place.page) {
    case "home":
      return "/";
    case "start":
      return "/start";
    case "agent-list":
      return "/agents";
    case "agents": {
      const tab = place.tab && place.tab !== "chat" ? `/${part(place.tab)}` : "";
      const conversation = place.sessionId ? `?conversation=${part(place.sessionId)}` : "";
      return `/agents/${part(place.agentId)}${tab}${conversation}`;
    }
    case "groups":
      if (place.tab === "design-system" && place.designSystem) {
        const section = place.designSection ? `/${part(place.designSection)}${place.designItem ? `/${part(place.designItem)}` : ""}` : "";
        return `/workspaces/${part(place.groupId)}/design-system/${part(place.designSystem)}${section}`;
      }
      return `/workspaces/${part(place.groupId)}${place.tab === "overview" ? "" : `/${part(place.tab)}`}`;
    case "item":
      return `/workspaces/${part(place.groupId)}/items/${part(place.itemId)}`;
    case "deleted":
      // A place kept before workspaces were named in it can only be shown as the workspace's own address.
      return place.groupId ? `/workspaces/${part(place.groupId)}/deleted` : "/";
    case "settings":
      return place.section && place.section !== "appearance" ? `/settings/${part(place.section)}` : "/settings";
    default:
      return `/${place.page}`;
  }
}

/**
 * The place an address names, or null where it names none, such as `/` or a mistyped address. Whether the agent,
 * workspace or page still exists is not known here; `placeToOpen` decides that, as it does for a reload.
 */
export function placeAt(pathname: string, search = ""): Place | null {
  let parts: string[];
  try {
    parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [first, second, third, fourth] = parts;
  if (first === undefined) return null;
  if (parts.length === 1) {
    if (first === "start") return { page: "start" };
    if (first === "agents") return { page: "agent-list" };
    if (first === "settings") return { page: "settings" };
    if (ALONE.has(first)) return { page: first as "waiting" };
    return null;
  }
  if (first === "settings" && parts.length === 2 && second === "code-review") return { page: "settings" };
  if (first === "settings" && parts.length === 2 && SECTIONS.has(second!)) return { page: "settings", section: second as GlobalSection };
  if (first === "agents" && parts.length <= 3) {
    if (third !== undefined && !AGENT_TABS.has(third)) return null;
    const sessionId = new URLSearchParams(search).get("conversation");
    const tab = third as AgentTab | undefined;
    return { page: "agents", agentId: second!, sessionId: sessionId || null, ...(tab && tab !== "chat" && { tab }) };
  }
  if (first === "workspaces") {
    if (parts.length === 2) return { page: "groups", groupId: second!, tab: "overview" };
    if (parts.length === 3) return third === "deleted" ? { page: "deleted", groupId: second! } : { page: "groups", groupId: second!, tab: third! };
    if (parts.length === 4 && third === "items") return { page: "item", groupId: second!, itemId: fourth! };
    if (third === "design-system" && parts.length <= 6) {
      const system = { page: "groups" as const, groupId: second!, tab: "design-system", designSystem: fourth! };
      const section = designSectionNamed(parts[4]);
      if (section) return { ...system, designSection: section, ...(parts[5] !== undefined && { designItem: parts[5] }) };
      // A mistyped section opens the design system. With an item after it, the address is another page's, such as the
      // tab of one mockup alone (mockupAddress.ts).
      return parts.length <= 5 ? system : null;
    }
    return null;
  }
  return null;
}

/**
 * Whether going from one place to the next adds a step to the browser's history. A step is added for every move the
 * person makes, so that Back undoes it. Choosing another conversation of the same agent, or the conversation
 * Catervas picks once an agent's list of them arrives, only changes the address: otherwise Back would land on the
 * agent without a conversation, Catervas would pick one again, and Back would never get further.
 */
export function addsStep(before: Place | null, after: Place): boolean {
  if (before === null) return false;
  if (before.page === "agents" && after.page === "agents" && before.agentId === after.agentId && (before.tab ?? "chat") === (after.tab ?? "chat")) {
    return false;
  }
  return addressOf(before) !== addressOf(after);
}

/** The browser's history and address, or what a test stands in for them. */
export interface AddressBar {
  location: Pick<Location, "pathname" | "search" | "hash">;
  history: Pick<History, "pushState" | "replaceState">;
}

/**
 * Put a place's address in the address bar: as a new step in the browser's history, or in place of the address
 * shown. Nothing changes when the address is already the one shown.
 */
export function showAddress(place: Place, step: boolean, bar: AddressBar | undefined = browserBar()): void {
  if (!bar) return;
  const address = addressOf(place);
  if (bar.location.pathname + bar.location.search === address) return;
  try {
    if (step) bar.history.pushState(null, "", address);
    else bar.history.replaceState(null, "", address);
  } catch {
    // A browser that refuses (too many changes in a short time) keeps the old address; the screen is still right.
  }
}

function browserBar(): AddressBar | undefined {
  return typeof window === "undefined" ? undefined : { location: window.location, history: window.history };
}
