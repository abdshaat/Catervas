#!/usr/bin/env node
// Claude Code runs this before each call to a connector of the person's own Claude account (a PreToolUse hook that
// Catervas gives each conversation). It asks Catervas whether the person switched that connector on for this agent.
// It covers a connector that was connected at claude.ai after Catervas last read the list, and one switched off while
// the agent works. If Catervas cannot be reached, the call is refused: exit code 2 stops it, and Claude reads why.
const refuse = (why) => {
  process.stderr.write(`${why}\n`);
  process.exit(2);
};
try {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  const { tool_name: tool } = JSON.parse(text);
  const { CATERVAS_DAEMON_URL: daemon, CATERVAS_AGENT_ID: agent, CATERVAS_AGENT_SECRET: secret } = process.env;
  const response = await fetch(`${daemon}/agent/${agent}/claude-connector-gate`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify({ tool }),
  });
  const answer = await response.json();
  if (!response.ok || answer.allow !== true) refuse(answer.message ?? answer.error ?? "Catervas refused this call.");
} catch (error) {
  refuse(`Catervas could not check this call, so it was not made: ${error.message}`);
}
