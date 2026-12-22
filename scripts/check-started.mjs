// Proves that the Catervas that runs on this computer works: it serves the dashboard with its program, and an agent
// answers one message. GitHub's checks run it on a Mac after scripts/start.sh, on a Catervas that holds nothing else.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = process.env.CATERVAS_HOME ?? path.join(os.homedir(), ".catervas");
const { port } = JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8"));
const { token } = JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8"));
const base = `http://127.0.0.1:${port}`;

const call = async (method, route, body) => {
  const response = await fetch(base + route, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${route} answered ${response.status}: ${text}`);
  return text === "" ? undefined : JSON.parse(text);
};

const page = await (await fetch(`${base}/`)).text();
const program = /<script[^>]+src="([^"]+)"/.exec(page)?.[1];
if (!page.includes('<div id="root">') || program === undefined) throw new Error("Catervas does not serve the dashboard.");
if (!(await fetch(new URL(program, base))).ok) throw new Error("Catervas does not serve the dashboard's program.");

// The stand-in agent needs no account and no model.
const agent = await call("POST", "/api/agents", { harness: { id: "fake" }, name: "start check", start: true });
const session = await call("POST", `/api/agents/${agent.id}/sessions`);
await call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "hello" });
let reply = "";
for (let tries = 0; tries < 100 && !reply.includes("echo: hello"); tries++) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  const events = await call("GET", `/api/agents/${agent.id}/events?after=0&limit=100`);
  reply = events
    .filter(({ event }) => event.type === "message.delta" && event.role === "assistant")
    .map(({ event }) => event.text)
    .join("");
}
if (!reply.includes("echo: hello")) throw new Error("The agent did not answer.");
await call("DELETE", `/api/agents/${agent.id}`);
console.log("Catervas serves the dashboard and runs an agent.");
