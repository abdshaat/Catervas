/**
 * What a paired phone may ask of this computer. Everything that is not named here is refused, so a new route of
 * Catervas is closed to phones until somebody adds it on purpose. Nothing here reaches a key, a connector, a setting,
 * an export, a deletion or a command line. phone-routes.test.ts pins the list.
 */
export const PHONE_ROUTES: readonly string[] = [
  "GET /api/groups",
  "GET /api/agents",
  "GET /api/agents/:id",
  "GET /api/groups/:id/threads",
  "GET /api/agents/:id/sessions",
  "GET /api/agents/:id/sessions/:session/history",
  "POST /api/agents/:id/sessions",
  "POST /api/agents/:id/sessions/:session/prompt",
  "POST /api/agents/:id/sessions/:session/steer",
  "POST /api/agents/:id/sessions/:session/cancel",
  "POST /api/agents/:id/sessions/:session/settle",
  "POST /api/agents/:id/sessions/:session/questions/:question",
  "POST /api/agents/:id/permissions/:permission",
  "POST /api/agents/:id/start",
  "POST /api/agents/:id/stop",
];

/** An id as Catervas writes them. It starts with a letter or a digit, so that no part of a path can be "..". */
const ID = "[A-Za-z0-9][A-Za-z0-9_-]{0,99}";

const PATTERNS = PHONE_ROUTES.map((route) => {
  const [method, path] = route.split(" ") as [string, string];
  // Only the history takes something after the path: the number of the event to read back from.
  const query = path.endsWith("/history") ? "(?:\\?before=\\d{1,15})?" : "";
  return { route, method, pattern: new RegExp(`^${path.replace(/:[a-z]+/g, ID)}${query}$`) };
});

/** The route a phone's call goes to, or null when a phone may not make it. */
export function phoneRoute(method: string, path: string): string | null {
  return PATTERNS.find((each) => each.method === method && each.pattern.test(path))?.route ?? null;
}
