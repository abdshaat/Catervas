/**
 * What a paired phone may ask of this computer. Everything that is not named here is refused, so a new route of
 * Catervas is closed to phones until somebody adds it on purpose. A phone makes a workspace, signs an agent in to its
 * plan and signs a workspace in to a service (owner, 22 December 2026). It reads the names of an agent's commands and
 * chooses the model and the effort of one thread (24 December 2026), never the agent's mode. Nothing here gives out or takes a key, removes a
 * connector, or reaches a setting, an export, a deletion or a command line. phone-routes.test.ts pins the list.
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
  // The "/" menu, in the few steps of phone-commands.ts.
  "GET /api/agents/:id/commands",
  "GET /api/agents/:id/sessions/:session/commands",
  "PUT /api/agents/:id/sessions/:session/choice",
  // A new workspace with its agent, and the programs that an agent can run on.
  "GET /api/harnesses",
  "POST /api/new-workspace",
  // Sign-ins, in the few steps of phone-setup.ts.
  "GET /api/agents/:id/plan",
  "POST /api/agents/:id/plan/sign-in",
  "POST /api/agents/:id/plan/code",
  "POST /api/agents/:id/plan/stop",
  "GET /api/groups/:id/services",
  "POST /api/groups/:id/services/:name/sign-in",
  "POST /api/services/signed-in",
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
  // Only the history takes something after the path: the number of the event to read back from.
  const query = path.endsWith("/history") ? "(?:\\?before=\\d{1,15})?" : "";
  return { route, method, pattern: new RegExp(`^${path.replace(/:[a-z]+/g, ID)}${query}$`) };
});

/** The route a phone's call goes to, or null when a phone may not make it. */
export function phoneRoute(method: string, path: string): string | null {
  return PATTERNS.find((each) => each.method === method && each.pattern.test(path))?.route ?? null;
}

// Keep this list independent of the mobile app. A new phone feature grants no browser rights.
const CHAT = new Set([
  "GET /api/groups",
  "GET /api/agents",
  "GET /api/groups/:id/threads",
  "GET /api/agents/:id/sessions/:session/history",
  "POST /api/agents/:id/start",
  "POST /api/agents/:id/sessions",
  "POST /api/agents/:id/sessions/:session/prompt",
  "POST /api/agents/:id/sessions/:session/steer",
  "POST /api/agents/:id/sessions/:session/cancel",
  "POST /api/agents/:id/sessions/:session/questions/:question",
  "POST /api/agents/:id/permissions/:permission",
]);

export function dashboardRoute(method: string, path: string): string | null {
  if (method === "GET" && (path === "/api/dashboard" || /^\/api\/dashboard\/receipts\/[a-zA-Z0-9_-]{8,64}$/.test(path))) return "GET " + path;
  const route = phoneRoute(method, path);
  return route && CHAT.has(route) ? route : null;
}

/** A browser never gets local attachment, model or session overrides. */
export function dashboardBody(route: string, body: unknown): boolean {
  if (!route.startsWith("POST ")) return body === undefined;
  const only = (field: string, value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 1 && Object.hasOwn(value, field);
  if (route.endsWith("/prompt") || route.endsWith("/steer"))
    return only("text", body) && typeof body.text === "string" && body.text.trim().length > 0;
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
  return body === undefined;
}
