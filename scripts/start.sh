#!/usr/bin/env bash
# Ask once, before any download. Leave an unchanged installation alone.
set -euo pipefail
cd "$(dirname "$0")/.."

install=true
source scripts/use-node.sh
source scripts/build-tools.sh
need_node=false
if ! node_ready; then
  need_node=true
elif [ -x node_modules/.bin/tsc ] && cmp -s pnpm-lock.yaml node_modules/.pnpm/lock.yaml &&
     node scripts/build-key.mjs ready; then
  install=false
  if [ -f packages/runner/dist/runner.bundle.cjs ] && [ -f packages/cli/dist/main.js ] && [ -f packages/daemon/dist/main.js ] &&
     [ -f packages/web/dist/index.html ] && [ -f node_modules/.catervas-build ] &&
     [ "$(cat node_modules/.catervas-build)" = "$(node scripts/build-key.mjs build)" ]; then
    exec node packages/cli/dist/main.js start "$@"
  fi
fi

if $install || ! command -v pnpm >/dev/null; then
  missing=""
  command=""
  download_tool=""
  if $need_node && ! command -v curl >/dev/null && ! command -v wget >/dev/null; then
    download_tool=curl
  fi
  if $install; then
    missing=$(missing_tools)
    if [ -n "$download_tool" ]; then missing="${missing:+$missing and }curl"; fi
    if [ -n "$missing" ]; then
      command=$(tools_command)
      if [ -n "$command" ] && [ -n "$download_tool" ]; then command="$command curl ca-certificates"; fi
      if [ -z "$command" ] || { [ "$(id -u)" != 0 ] && [ "$(uname -s)" != Darwin ] && ! command -v sudo >/dev/null; }; then
        if $need_node; then echo "Catervas also needs Node.js 24. Run bash scripts/install-node.sh after you install the tools." >&2; fi
        if [ -n "$download_tool" ]; then echo "Install curl or wget, then run scripts/start.sh again." >&2; exit 1; fi
        need_tools
      fi
    fi
  fi
  {
    echo "Catervas needs these items before it can start."
    if $need_node; then
      echo "  Node.js 24 from nodejs.org for your account (Catervas needs Node.js 22 or newer)."
      echo "  bash scripts/install-node.sh"
    fi
    if [ -n "$missing" ]; then
      echo "  $missing. This command can ask for your password."
      echo "  $command"
    fi
    if ! command -v pnpm >/dev/null; then echo "  pnpm, the tool that builds Catervas."; fi
    if $install; then echo "  The packages that Catervas needs (pnpm install)."; fi
    printf "Install these items now? [y/N] "
  } >&2
  read -r answer || answer=""
  case "$answer" in
    y|Y|[Yy][Ee][Ss]) ;;
    *) echo "Setup stopped. Run scripts/start.sh again when you are ready." >&2; exit 1 ;;
  esac
  if [ -n "$missing" ]; then
    if ! bash -c "$command" || [ -n "$(missing_tools)" ]; then
      echo "Complete the installation of $missing, then run scripts/start.sh again." >&2
      exit 1
    fi
  fi
  if $need_node; then
    if ! bash scripts/install-node.sh; then
      echo "Catervas could not install Node.js. Install Node.js 24 from https://nodejs.org/en/download and run scripts/start.sh again." >&2
      exit 1
    fi
    export PATH="$node_home/bin:$PATH"
  fi
fi
if $install; then
  scripts/build.sh
else
  scripts/build.sh --build-only
fi
exec node packages/cli/dist/main.js start "$@"
