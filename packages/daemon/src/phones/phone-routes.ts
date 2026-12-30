/**
 * What a paired phone may ask of this computer. Everything that is not named here is refused, so a new route of
 * Catervas is closed to phones until somebody adds it on purpose. A phone makes a workspace and signs an agent in to its
 * plan (owner, 22 December 2026). It reads the names of an agent's commands and
 * chooses the model and the effort of one thread (24 December 2026), never the agent's mode. It sends files with a message
 * and reads what a thread holds: its files, and one step at a time (27 December 2026). Nothing here gives out or takes a key,
 * or reaches a setting, an export, a deletion or a command line. phone-routes.test.ts pins the list.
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
  // A message that waits for the agent. A phone shows it, and the person can take it back to change it.
  "POST /api/agents/:id/sessions/:session/waiting/:message/take-back",
  "POST /api/agents/:id/sessions/:session/cancel",
  "POST /api/agents/:id/sessions/:session/settle",
  "POST /api/agents/:id/sessions/:session/questions/:question",
  "POST /api/agents/:id/permissions/:permission",
  "POST /api/agents/:id/start",
  "POST /api/agents/:id/stop",
  // The "/" menu, in the few steps of phone-commands.ts.
  "GET /api/agents/:id/commands",
  "GET /api/agents/:id/sessions/:session/commands",
  "PUT /api/agents/:id/sessions/:session/choice",
  // Files, steps and what a thread came to, in the pieces of phone-reading.ts.
  "PUT /api/agents/:id/uploads/:upload",
  "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece",
  "GET /api/groups/:id/given/:file/:piece",
  "GET /api/agents/:id/sessions/:session/steps/:event",
  "GET /api/agents/:id/sessions/:session/about",
  "GET /api/groups/:id/messages/search",
  // A new workspace with its agent, and the programs that an agent can run on.
  "GET /api/harnesses",
  "POST /api/new-workspace",
  // Sign-ins, in the few steps of phone-setup.ts.
  "GET /api/agents/:id/plan",
  "POST /api/agents/:id/plan/sign-in",
  "POST /api/agents/:id/plan/code",
  "POST /api/agents/:id/plan/stop",
  // What the workspace made, to read, and its schedule.
  "GET /api/groups/:id/artifacts",
  "GET /api/groups/:id/artifacts/:artifact",
  "GET /api/groups/:id/jobs",
  "PUT /api/jobs/:id/switch",
  "POST /api/jobs/:id/run",
];

/** An id as Catervas writes them. It starts with a letter or a digit, so that no part of a path can be "..". */
const ID = "[A-Za-z0-9][A-Za-z0-9_-]{0,99}";

const PATTERNS = PHONE_ROUTES.map((route) => {
  const [method, path] = route.split(" ") as [string, string];
  // Only two take something after the path: the number of the event to read back from, and the words to look for.
  const query = path.endsWith("/history") ? "(?:\\?before=\\d{1,15})?" : path.endsWith("/messages/search") ? "\\?words=[A-Za-z0-9_.!~*'()%-]{1,1200}" : "";
  return { route, method, pattern: new RegExp(`^${path.replace(/:[a-z]+/g, ID)}${query}$`) };
});

/** The route a phone's call goes to, or null when a phone may not make it. */
export function phoneRoute(method: string, path: string): string | null {
  return PATTERNS.find((each) => each.method === method && each.pattern.test(path))?.route ?? null;
}

/**
 * What a signed-in browser may ask of this computer. This list is apart from the one of phones, so that a new route for
 * phones grants no browser anything. A browser talks to agents, so it also settles their threads, reads what the
 * workspace made, and switches and starts its jobs. An agent that a browser writes to can do all of that. Since 27
 * December 2026 it also sends files, chooses the model and the effort of one thread, and reads the files and single
 * steps of a thread when the person opens them. A browser never reaches a sign-in, the mode of an agent, a new
 * workspace, a setting or a key.
 */
const BROWSER = new Set([
  "GET /api/groups",
  "GET /api/agents",
  "GET /api/groups/:id/threads",
  "GET /api/agents/:id/sessions/:session/history",
  "POST /api/agents/:id/start",
  "POST /api/agents/:id/stop",
  "POST /api/agents/:id/sessions",
  "POST /api/agents/:id/sessions/:session/prompt",
  "POST /api/agents/:id/sessions/:session/steer",
  "POST /api/agents/:id/sessions/:session/waiting/:message/take-back",
  "POST /api/agents/:id/sessions/:session/cancel",
  "POST /api/agents/:id/sessions/:session/settle",
  "POST /api/agents/:id/sessions/:session/questions/:question",
  "POST /api/agents/:id/permissions/:permission",
  "GET /api/groups/:id/artifacts",
  "GET /api/groups/:id/artifacts/:artifact",
  "GET /api/groups/:id/jobs",
  "PUT /api/jobs/:id/switch",
  "POST /api/jobs/:id/run",
  "GET /api/agents/:id/commands",
  "GET /api/agents/:id/sessions/:session/commands",
  "PUT /api/agents/:id/sessions/:session/choice",
  "PUT /api/agents/:id/uploads/:upload",
  "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece",
  "GET /api/groups/:id/given/:file/:piece",
  "GET /api/agents/:id/sessions/:session/steps/:event",
  "GET /api/agents/:id/sessions/:session/about",
  "GET /api/groups/:id/messages/search",
]);

export function dashboardRoute(method: string, path: string): string | null {
  if (method === "GET" && (path === "/api/dashboard" || /^\/api\/dashboard\/receipts\/[a-zA-Z0-9_-]{8,64}$/.test(path))) return "GET " + path;
  const route = phoneRoute(method, path);
  return route && BROWSER.has(route) ? route : null;
}

/** Only what each call of the dashboard holds. The routes check the values. */
export function dashboardBody(route: string, body: unknown): boolean {
  if (route.startsWith("GET ")) return body === undefined;
  const only = (field: string, value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 1 && Object.hasOwn(value, field);
  const fields = (...names: string[]) => !!body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).every((field) => names.includes(field));
  if (route.endsWith("/prompt") || route.endsWith("/steer")) {
    if (!fields("text", "uploads")) return false;
    const { text, uploads = [] } = body as { text?: unknown; uploads?: unknown };
    return typeof text === "string" && Array.isArray(uploads) && uploads.every((id) => typeof id === "string") && (text.trim() !== "" || uploads.length > 0);
  }
  if (route.endsWith("/:upload")) return fields("name", "size", "at", "data");
  if (route.endsWith("/choice")) return fields("what", "value");
  if (route.endsWith("/switch")) return only("on", body) && typeof body.on === "boolean";
  if (route.endsWith("/:permission")) return only("optionId", body) && typeof body.optionId === "string";
  if (route.endsWith("/:question")) {
    return (
      only("answers", body) &&
      Array.isArray(body.answers) &&
      body.answers.length > 0 &&
      body.answers.every(
        (a) =>
          a &&
          Object.keys(a).every((field) => field === "picked" || field === "own") &&
          Array.isArray(a.picked) &&
          a.picked.every((text: unknown) => typeof text === "string") &&
          (a.own === null || typeof a.own === "string"),
      )
    );
  }
  // A new thread in the place of one that cannot be picked up again takes that one's mode. No mode comes from a phone.
  if (route === "POST /api/agents/:id/sessions" && body !== undefined) return only("inPlaceOf", body) && typeof body.inPlaceOf === "string";
  return body === undefined;
}
