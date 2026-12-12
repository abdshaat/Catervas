#!/usr/bin/env bash
# Starts Catervas: installs or updates dependencies, rebuilds the whole project from scratch,
# then starts the daemon and prints the link that opens the dashboard.
# Any extra arguments go to `catervas start`, for example --no-open.
set -euo pipefail

cd "$(dirname "$0")/.."

scripts/build.sh

exec node packages/cli/dist/main.js start "$@"
