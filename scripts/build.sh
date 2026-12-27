#!/usr/bin/env bash
# Builds Catervas in this folder: installs or updates dependencies and rebuilds the whole project
# from scratch. scripts/start.sh runs it before it starts Catervas, and `catervas update` runs it
# after it fetched a new release. With `--prepared <folder>` it takes the build of the same release from
# that folder, where `catervas update` made it while Catervas still ran. `--beside` makes that build: it asks and
# advises nothing, because the update goes on in Catervas's own folder when it fails.
set -euo pipefail

cd "$(dirname "$0")/.."

source scripts/build-tools.sh
source scripts/steps.sh
beside=""
if [ "${1:-}" = --beside ]; then beside=yes; fi

# The last words of a build that failed, under the output of the program that failed.
not_finished() {
  if [ -n "$beside" ]; then exit 1; fi
  {
    last_lines
    echo
    echo "Catervas could not $1. The lines above say where it stopped."
    if [ "$1" = "install its parts" ]; then
      echo "Most often a download stopped. Check your internet connection, then run scripts/start.sh again."
    else
      echo "Most often the computer had too little free memory or disk space. Close other programs, then run scripts/start.sh again."
    fi
    echo "If it stops at the same place again, open an issue with those lines: https://github.com/abdshaat/Catervas/issues"
    log_place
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

if [ "${1:-}" != --build-only ]; then begin_step "download the packages" "about 1 minute"; fi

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
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then
    echo "pnpm is not installed, so Catervas uses pnpm $version through Node.js. The first time, fetching it takes a minute."
  fi
  fetch_pnpm() { if [ -n "${CATERVAS_INSTALL_LOG:-}" ]; then quiet pnpm --version; else pnpm --version >/dev/null 2>&1; fi; }
  if ! fetch_pnpm; then
    echo >&2
    echo "Catervas could not download pnpm, the program that installs its parts." >&2
    echo "Check your internet connection, then run scripts/start.sh again." >&2
    echo "If the connection works, install pnpm yourself from https://pnpm.io/installation, then run scripts/start.sh again." >&2
    log_place >&2
    exit 1
  fi
fi

# A copy that is installed already seldom builds these parts again, so it is asked only when the installation fails.
if [ -z "$beside" ] && [ ! -d node_modules ]; then need_tools; fi

if [ "${1:-}" != --build-only ] && ! quiet pnpm install --frozen-lockfile; then
  if [ -z "$beside" ] && [ -n "$(missing_tools)" ]; then
    need_tools
    quiet pnpm install --frozen-lockfile || not_finished "install its parts"
  else
    not_finished "install its parts"
  fi
fi
if [ "${1:-}" != --build-only ]; then end_step; fi
begin_step "build Catervas" "about 1 minute"
if [ -f scripts/build-key.mjs ]; then
  rm -f node_modules/.catervas-build
  node scripts/build-key.mjs install > node_modules/.catervas-install
  build_key=$(node scripts/build-key.mjs build)
fi
quiet pnpm clean
rm -rf packages/web/dist

# The build of the second folder counts only when it was made from the very same files, for the same Node.js, and is
# whole. In every other case the build below runs, as without it.
take_prepared() {
  local from="$1" dist name
  [ -n "${build_key:-}" ] && [ "$(cat "$from/node_modules/.catervas-build" 2>/dev/null)" = "$build_key" ] || return 1
  for name in runner/dist/runner.bundle.cjs cli/dist/main.js daemon/dist/main.js web/dist/index.html; do
    [ -f "$from/packages/$name" ] || return 1
  done
  for dist in "$from"/packages/*/dist; do
    name="$(basename "$(dirname "$dist")")"
    if [ -f "packages/$name/package.json" ]; then mv "$dist" "packages/$name/dist" || return 1; fi
  done
}
if [ "${1:-}" = --prepared ] && [ -n "${2:-}" ]; then
  if take_prepared "$2"; then
    printf '%s\n' "$build_key" > node_modules/.catervas-build
    exit 0
  fi
  rm -rf packages/*/dist
fi
quiet pnpm build || not_finished "build its parts"
if [ -n "${build_key:-}" ]; then printf '%s\n' "$build_key" > node_modules/.catervas-build; fi
end_step
