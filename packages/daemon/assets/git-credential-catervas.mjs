#!/usr/bin/env node
// Git calls this program when it needs a sign-in for GitHub. It asks the Catervas
// daemon for the sign-in that belongs to this agent, at the moment of use, so
// the sign-in is never written into a file in the agent's folder.
const [action] = process.argv.slice(2);
if (action !== "get") process.exit(0);

let input = "";
for await (const chunk of process.stdin) input += chunk;
const wanted = Object.fromEntries(
  input
    .split("\n")
    .filter((line) => line.includes("="))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

const { CATERVAS_DAEMON_URL, CATERVAS_AGENT_ID, CATERVAS_AGENT_SECRET } = process.env;
if (!CATERVAS_DAEMON_URL || !CATERVAS_AGENT_ID || !CATERVAS_AGENT_SECRET) process.exit(0);

try {
  const response = await fetch(
    // The path names the repository, such as "catervas/billing.git", because the agent's git setup asks git to give it.
    `${CATERVAS_DAEMON_URL}/agent/${CATERVAS_AGENT_ID}/git-credential?host=${encodeURIComponent(wanted.host ?? "")}&path=${encodeURIComponent(wanted.path ?? "")}`,
    { headers: { authorization: `Bearer ${CATERVAS_AGENT_SECRET}` } },
  );
  if (response.ok) {
    const { username, password } = await response.json();
    process.stdout.write(`username=${username}\npassword=${password}\n`);
  } else if (response.status === 403) {
    // The workspace keeps its agents to the repositories connected to it. Git shows this, so the agent knows why.
    const { error } = await response.json().catch(() => ({}));
    if (typeof error === "string") process.stderr.write(`Catervas: ${error}\n`);
  }
} catch {
  // The daemon is not reachable. Git will report that it has no sign-in.
}
