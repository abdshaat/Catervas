#!/usr/bin/env bash
# Closes Catervas off completely:
#   1. asks the running daemon to stop every agent, so local agents end too;
#   2. stops the daemon;
#   3. removes every Docker container and private network Catervas made.
# It touches only what Catervas made: containers labelled catervas.agent, networks named
# catervas-<agent>, and any one-off container still attached to those networks.
# Docker images are kept, so the next start does not rebuild them.
set -uo pipefail

cd "$(dirname "$0")/.."
source scripts/use-node.sh
home="${CATERVAS_HOME:-$HOME/.catervas}"

if [ -f "$home/daemon.json" ] && [ -f "$home/auth.json" ] && [ -f packages/cli/dist/main.js ]; then
  echo "Stopping agents..."
  CATERVAS_HOME_DIR="$home" node --input-type=module -e '
    import fs from "node:fs";
    import path from "node:path";
    const home = process.env.CATERVAS_HOME_DIR;
    try {
      const { port } = JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8"));
      const { token } = JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8"));
      const headers = { authorization: `Bearer ${token}` };
      const base = `http://127.0.0.1:${port}/api/agents`;
      const agents = await (await fetch(base, { headers })).json();
      for (const agent of agents) {
        if (agent.state !== "running") continue;
        // "closing": work that breaks off now waits under Needs you after the next start.
        await fetch(`${base}/${agent.id}/stop`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ closing: true }) });
        console.log(`  stopped ${agent.name}`);
      }
    } catch {
      console.log("  the daemon could not be reached; Docker is cleaned up below anyway");
    }
  '
fi

[ -f packages/cli/dist/main.js ] && node packages/cli/dist/main.js stop

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "Docker is not available, so there are no Catervas containers to remove."
  exit 0
fi

echo "Removing Catervas containers..."
containers="$(docker ps -aq --filter label=catervas.agent)"
networks=$(docker network ls --format '{{.Name}}' | grep -E '^catervas-' || true)
for network in $networks; do
  containers="$containers $(docker ps -aq --filter "network=$network")"
done
containers=$(printf '%s\n' $containers | sort -u)
if [ -n "$containers" ]; then
  # shellcheck disable=SC2086
  docker rm -f $containers >/dev/null && echo "  removed $(echo "$containers" | wc -w | tr -d ' ') container(s)"
else
  echo "  none found"
fi

echo "Removing Catervas networks..."
if [ -n "$networks" ]; then
  for network in $networks; do
    docker network rm "$network" >/dev/null && echo "  removed $network"
  done
else
  echo "  none found"
fi

echo "Catervas is closed off."
