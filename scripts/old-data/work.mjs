// The work of a made-up person, made in a running Catervas through its own routes, and read again after an update.
// make.mjs fills an earlier release with it for the samples in packages/daemon/test/old-data, and
// scripts/check-update.mjs fills the newest release with it before that is updated.

/** Calls to the Catervas in the folder `home`. */
export function caller({ port, token }) {
  return async (method, route, body) => {
    const ask = () =>
      fetch(`http://127.0.0.1:${port}${route}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    // Node.js keeps connections for later calls. One to a Catervas that an update stopped is gone, so it asks once more.
    const answer = await ask().catch((error) => {
      if (!["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"].includes(error.cause?.code)) throw error;
      return ask();
    });
    const text = await answer.text();
    if (!answer.ok) throw Object.assign(new Error(`${method} ${route} answered ${answer.status}: ${text}`), { status: answer.status });
    return text === "" ? undefined : JSON.parse(text);
  };
}

export const FIRST = "Build a page for the bakery";
export const SECOND = "Add the opening hours";
export const PAGE = "Launch plan";

/** What a conversation said on the agent's side. */
export async function replies(call, agentId) {
  const events = await call("GET", `/api/agents/${agentId}/events?after=0&limit=1000`);
  return events.filter(({ event }) => event.type === "message.delta" && event.role === "assistant").map(({ event }) => event.text).join("");
}

export async function say(call, agentId, sessionId, text) {
  await call("POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text });
  for (let tries = 0; tries < 200; tries++) {
    if ((await replies(call, agentId)).includes(`echo: ${text}`)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`The agent did not answer "${text}".`);
}

/** Do the work. What an earlier release does not know, such as a board or a sheet, is passed over and named. */
export async function fill(call) {
  const passed = [];
  const perhaps = async (what, work) => {
    try {
      return await work();
    } catch (error) {
      if (error.status !== 404) throw new Error(`${what}: ${error.message}`);
      passed.push(what);
      return null;
    }
  };
  const group = await call("POST", "/api/groups", { name: "Catervas website" });
  // A new workspace can bring an agent of its own, which is not started here.
  const agent = await call("POST", "/api/agents", { harness: { id: "fake" }, name: "Website agent", groupId: group.id, start: true });
  const thread = await call("POST", `/api/agents/${agent.id}/sessions`);
  await say(call, agent.id, thread.id, FIRST);
  await say(call, agent.id, thread.id, SECOND);

  const page = await call("POST", `/api/groups/${group.id}/items`, { kind: "page", name: PAGE, emoji: "🚀" });
  const saved = await call("GET", `/api/items/${page.id}`);
  const written = await call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "We open in May.", blocks: null }, revision: saved.revision });
  await call("PUT", `/api/items/${page.id}/content`, { content: { markdown: "We open in May.\n\nBread first, cake later.", blocks: null }, revision: written.revision });
  await call("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Notes", parentId: page.id });
  await call("POST", `/api/groups/${group.id}/jobs`, {
    name: "Morning check",
    schedule: { days: "every day", time: "07:00" },
    runner: agent.id,
    steps: [{ key: "look", kind: "task", instructions: "Look at the website and say what changed." }],
  });
  await call("POST", `/api/groups/${group.id}/design-systems`, { name: "Bakery look" });
  await perhaps("sheets", () => call("POST", `/api/groups/${group.id}/sheets`, { name: "Prices" }));
  // These left Catervas later. What a person had of them must not stop an update.
  await perhaps("whiteboards", () => call("POST", `/api/groups/${group.id}/boards`, { name: "Ideas" }));
  await perhaps("folders", () => call("POST", `/api/groups/${group.id}/folders`, { name: "Old plans" }));
  await perhaps("cards", () => call("POST", `/api/groups/${group.id}/kanban/cards`, { title: "Take pictures of the bread", assignee: agent.id }));
  return passed;
}

/** Stop every agent. They would go on without Catervas. */
export async function stopAgents(call) {
  for (const agent of await call("GET", "/api/agents")) if (agent.state === "running") await call("POST", `/api/agents/${agent.id}/stop`);
}

/** Everything that `fill` made and every version still has, as the dashboard gets it. Throws when some of it is gone. */
export async function check(call) {
  const gone = (what) => {
    throw new Error(`After the update, ${what} is not there.`);
  };
  const group = (await call("GET", "/api/groups")).find((each) => (each.name ?? each.spec?.name) === "Catervas website") ?? gone("the workspace");
  const agent = (await call("GET", "/api/agents")).find((each) => each.name === "Website agent") ?? gone("the agent");
  const said = await replies(call, agent.id);
  for (const text of [FIRST, SECOND]) if (!said.includes(`echo: ${text}`)) gone(`the answer to "${text}"`);
  const threads = await call("GET", `/api/agents/${agent.id}/sessions`);
  if (threads.length === 0) gone("the thread");
  const found = await call("GET", `/api/groups/${group.id}/items`);
  const items = Array.isArray(found) ? found : found.items;
  const page = items.find((each) => each.name === PAGE) ?? gone("the page");
  const text = JSON.stringify(await call("GET", `/api/items/${page.id}`));
  for (const words of ["We open in May.", "Bread first, cake later."]) if (!text.includes(words)) gone(`the text "${words}"`);
  if (!items.some((each) => each.name === "Notes")) gone("the page inside the page");
  if (!JSON.stringify(await call("GET", `/api/groups/${group.id}/jobs`)).includes("Morning check")) gone("the job");
  if (!JSON.stringify(await call("GET", `/api/groups/${group.id}/design-systems`)).includes("Bakery look")) gone("the design system");
  return { group, agent, thread: threads[0], page };
}
