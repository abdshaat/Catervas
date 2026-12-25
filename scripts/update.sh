#!/usr/bin/env bash
# Installs the newest release of Catervas into this folder: it shows the release note, fetches the
# release, builds it, and starts Catervas again if it was running. Agents that are running keep running. The Update
# button of the dashboard does the same. When the release cannot be built or does not start, the version from before
# comes back.
# It does nothing when this folder already holds the newest release.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/use-node.sh

if [ ! -f packages/cli/dist/main.js ]; then
  echo "Catervas is not built in this folder yet. Run scripts/start.sh first." >&2
  exit 1
fi

exec node packages/cli/dist/main.js update "$@"
