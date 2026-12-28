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

stopped=""
if [ -f packages/cli/dist/main.js ]; then
  echo "Stopping agents..."
  # The command sends the secret of the dashboard only to a program that it knows as Catervas.
  if ! stopped="$(node packages/cli/dist/main.js stop-agents)"; then
    stopped=""
    echo "  This copy of Catervas is older than this script, so agents on this computer keep running."
  elif [ -n "$stopped" ]; then echo "$stopped"; else echo "  no agent was running"; fi
  node packages/cli/dist/main.js stop
fi

next_start() {
  if [ -n "$stopped" ]; then
    echo "Work that was not finished waits for you: after the next start, open \"Waiting on you\" and press Go on."
  fi
  echo "To start Catervas again, run scripts/start.sh"
}
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  next_start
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

next_start
