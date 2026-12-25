import type { AgentSpec, ConnectorConfig, GroupSpec } from "@catervas/core";

/*
 * The connectors of Catervas itself left on 25 December 2026 (owner): an agent connects services with its own program
 * now, Claude Code or Codex, and that program keeps the sign-in in the agent's own folder. What an agent or a
 * workspace held before stays written in its spec, and its keys and sign-ins stay in the vault, but nothing uses them.
 * This file tells the agent what it had, without any secret, so that it can connect the same services again.
 */

/** Something an agent or its workspace was connected to through Catervas, in words for the agent. */
export interface FormerConnection {
  name: string;
  /** The service's address, or the program's command. Null for one that Catervas answered itself, which has no address of its own. */
  where: string | null;
}

function where(config: ConnectorConfig): string | null {
  if (config.kind === "stdio") return [config.command, ...config.args].join(" ");
  // Catervas answered these from its own program, with its own app at the service.
  return config.google || config.microsoft || config.slack ? null : config.url;
}

/** What Catervas once connected this agent to: its own, then its workspace's that it had no own one of. */
export function formerConnections(spec: AgentSpec, group: GroupSpec | null): FormerConnection[] {
  const own = spec.connectors;
  const shared = (group?.connectors ?? []).filter((each) => !own.some((mine) => mine.name === each.name));
  return [...own, ...shared].map((config) => ({ name: config.name, where: where(config) }));
}

/**
 * How an agent connects a service with its own program, for its briefing. Each command was tried on 25 December 2026
 * with two agents and two accounts of one service (Claude Code 2.1.354, Codex 0.177.4). `claude mcp login` refuses to
 * run without a terminal, which `script` gives it. Codex can keep sign-ins in the computer's keychain under the
 * service's name and address alone, where two agents would share one sign-in. So both its server
 * (chatgpt-connectors.ts) and these commands are told to use the agent's own folder.
 */
export function nativeConnectionGuide(program: string, container: boolean): string[] {
  const how =
    program === "claude-code"
      ? [
          "  Add it with `claude mcp add --scope user --transport http NAME ADDRESS`, or a program with",
          "  `claude mcp add --scope user NAME -- COMMAND`. For a sign-in, `claude mcp login` needs a terminal and",
          "  an input that stays open. Run this in the background, with files in your home folder:",
          "  `mkfifo IN; tail -f /dev/null > IN & script -qfc \"claude mcp login --no-browser NAME\" OUT < IN > /dev/null &`",
          "  (on a Mac: `script -q OUT claude mcp login --no-browser NAME < IN > /dev/null &`). Read the sign-in",
          "  link from OUT, give the whole link to the person, and leave the command running until they signed in.",
          "  If their browser cannot open the page after the sign-in, for example on a phone, ask for the address",
          "  of that page. It works one time only. Write it to IN with `printf '%s\\r' 'ADDRESS' > IN`.",
        ]
      : program === "codex"
        ? [
            "  Run this in the background, with OUT in your home folder. It adds the service and starts its sign-in:",
            "  `codex mcp add -c 'mcp_oauth_credentials_store=\"file\"' NAME --url ADDRESS > OUT 2>&1 < /dev/null &`",
            "  Always give that setting: it keeps the sign-in in your own folder, not in a place that other agents",
            "  share. Read the sign-in link from OUT, give the whole link to the person, and leave the command",
            "  running until they signed in. To sign in again, use `codex mcp login` with the same setting and NAME.",
            "  Add a program with `codex mcp add NAME -- COMMAND`.",
          ]
        : ["  Read the help of your own program first, and use its commands or its settings file for MCP servers."];
  return [
    "- You connect to outside services yourself, such as Notion, Linear or Vercel, with the MCP connections",
    "  of your own program. Catervas has no connectors of its own. When the person asks for a service that",
    "  you do not have, find the address of its official MCP server and connect it.",
    ...how,
    "  The new tools reach you in a new thread, so ask the person to open one after the sign-in.",
    container
      ? "  You run in a container, so the page after the sign-in cannot open in the person's browser."
      : "  The person opens the link in a browser on this computer.",
    "- A connection and its sign-in stay in your own home folder, so another workspace can use another",
    "  account of the same service. Tell the person which project the account is for before they sign in.",
    "  Never copy a sign-in from another folder, and never ask for a password or a key in the chat.",
  ];
}

/** What the briefing says about connections from before, or nothing when there were none. */
export function formerConnectionLines(former: readonly FormerConnection[]): string[] {
  if (former.length === 0) return [];
  const again = former.filter((each) => each.where !== null);
  const gone = former.filter((each) => each.where === null);
  return [
    "- Catervas gave you connections itself before 25 December 2026. They no longer work. If the work needs",
    "  one and you did not connect it yourself yet, tell the person and connect it again as above.",
    ...again.map((each) => `  - ${each.name}: \`${each.where}\``),
    ...(gone.length > 0 ? [`  - ${gone.map((each) => each.name).join(", ")}: Catervas answered these itself, so they have no address to connect to.`] : []),
  ];
}
