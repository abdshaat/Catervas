#!/usr/bin/env bash
# Builds Catervas in this folder: installs or updates dependencies and rebuilds the whole project
# from scratch. scripts/start.sh runs it before it starts Catervas, and `catervas update` runs it
# after it fetched a new release.
set -euo pipefail

cd "$(dirname "$0")/.."

source scripts/build-tools.sh

# The last words of a build that failed, under the output of the program that failed.
not_finished() {
  {
    echo
    echo "Catervas could not $1. The lines above say where it stopped."
    if [ "$1" = "install its parts" ]; then
      echo "Most often a download stopped. Check your internet connection, then run scripts/start.sh again."
    else
      echo "Most often the computer had too little free memory or disk space. Close other programs, then run scripts/start.sh again."
    fi
    echo "If it stops at the same place again, open an issue with those lines: https://github.com/abdshaat/Catervas/issues"
  } >&2
  exit 1
}

if ! command -v node >/dev/null 2>&1; then
  echo "Catervas needs Node.js 22 or newer, and Node.js is not installed on this computer." >&2
  echo "Install it by following \"Install Node.js\" in site/guide/getting-started.md (https://docs.catervas.com/guide/getting-started), then run scripts/start.sh again." >&2
  exit 1
fi
if [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "Catervas needs Node.js 22 or newer, and this computer has Node.js $(node -p 'process.versions.node')." >&2
  echo "Install a newer one by following \"Install Node.js\" in site/guide/getting-started.md (https://docs.catervas.com/guide/getting-started), then run scripts/start.sh again." >&2
  exit 1
fi

# pnpm builds Catervas. Where it is not installed, Catervas fetches the version this
# repository names, through Node.js's own helper (corepack) or, in Node.js versions that
# no longer have it, through npx, which comes with every Node.js. So a newcomer installs
# one thing fewer. The build calls pnpm again by name, so a small stand-in named pnpm is
# put first on the PATH.
if ! command -v pnpm >/dev/null 2>&1; then
  version="$(node -p 'require("./package.json").packageManager.split("@")[1]')"
  shim="$(mktemp -d)"
  if command -v corepack >/dev/null 2>&1; then
    printf '#!/bin/sh\nCOREPACK_ENABLE_DOWNLOAD_PROMPT=0 exec corepack pnpm "$@"\n' > "$shim/pnpm"
  elif command -v npx >/dev/null 2>&1; then
    printf '#!/bin/sh\nexec npx --yes "pnpm@%s" "$@"\n' "$version" > "$shim/pnpm"
  else
    echo "Catervas needs pnpm, and could not fetch it because Node.js's helpers (corepack and npx) were not found." >&2
    echo "Install pnpm from https://pnpm.io/installation, then run scripts/start.sh again." >&2
    exit 1
  fi
  chmod +x "$shim/pnpm"
  export PATH="$shim:$PATH"
  echo "pnpm is not installed, so Catervas uses pnpm $version through Node.js. The first time, fetching it takes a minute."
  if ! pnpm --version >/dev/null 2>&1; then
    echo >&2
    echo "Catervas could not download pnpm, the program that installs its parts." >&2
    echo "Check your internet connection, then run scripts/start.sh again." >&2
    echo "If the connection works, install pnpm yourself from https://pnpm.io/installation, then run scripts/start.sh again." >&2
    exit 1
  fi
fi

# A copy that is installed already seldom builds these parts again, so it is asked only when the installation fails.
if [ ! -d node_modules ]; then need_tools; fi

if [ "${1:-}" != --build-only ] && ! pnpm install --frozen-lockfile; then
  if [ -n "$(missing_tools)" ]; then
    need_tools
    pnpm install --frozen-lockfile || not_finished "install its parts"
  else
    not_finished "install its parts"
  fi
fi
if [ -f scripts/build-key.mjs ]; then
  rm -f node_modules/.catervas-build
  node scripts/build-key.mjs install > node_modules/.catervas-install
  build_key=$(node scripts/build-key.mjs build)
fi
pnpm clean
rm -rf packages/web/dist
pnpm build || not_finished "build its parts"
if [ -n "${build_key:-}" ]; then printf '%s\n' "$build_key" > node_modules/.catervas-build; fi
