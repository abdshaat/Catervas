#!/usr/bin/env bash
# The `catervas` command for a copy of the repository, which has no command of its own: scripts/catervas.sh open,
# scripts/catervas.sh doctor and every other command that `scripts/catervas.sh` alone lists.
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/use-node.sh

if ! command -v node >/dev/null 2>&1 || [ ! -f packages/cli/dist/main.js ]; then
  echo "Catervas is not built in this folder yet. Run scripts/start.sh first." >&2
  exit 1
fi

exec node packages/cli/dist/main.js "$@"
