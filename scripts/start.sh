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
  tools=""
  if $need_node; then tools="Node.js 24"; fi
  if [ -n "$missing" ]; then tools="${tools:+$tools, }$missing"; fi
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
    if $install; then echo "The installation takes about 3 minutes."; fi
    # Enter alone is a yes only where everything goes into the person's own account. A program for the whole computer
    # needs a clear yes, and so does an input that is closed, because nobody read the question.
    if [ -n "$missing" ]; then
      echo "Type y and press Enter to install them. Enter alone stops here."
      printf "Install these items now? [y/N] "
    else
      echo "Press Enter to install them. Type n to stop here."
      printf "Install these items now? [Y/n] "
    fi
  } >&2
  if ! read -r answer; then answer="${answer:-n}"; elif [ -z "$answer" ] && [ -z "$missing" ]; then answer=y; fi
  # A person's Enter ends the line of the question. An answer from another program does not.
  if [ ! -t 0 ]; then echo >&2; fi
  case "$answer" in
    y|Y|[Yy][Ee][Ss]) ;;
    *) echo "Setup stopped. Run scripts/start.sh again when you are ready." >&2; exit 1 ;;
  esac
fi

# From here on each step shows as one line, and the output of its programs goes into a file. Where that file cannot be
# made, the output shows as before.
source scripts/steps.sh
log="${CATERVAS_HOME:-$HOME/.catervas}/logs/install.log"
if (umask 077 && mkdir -p "${log%/*}" && : > "$log") 2>/dev/null; then
  export CATERVAS_INSTALL_LOG="$log"
  CATERVAS_STEPS=2
  if $install; then CATERVAS_STEPS=3; fi
  if [ -n "${tools:-}" ]; then CATERVAS_STEPS=$((CATERVAS_STEPS + 1)); fi
  export CATERVAS_STEPS
fi
if [ -n "${tools:-}" ]; then
  begin_step "install $tools" "about 1 minute"
  if [ -n "$missing" ]; then
    # The question for the password goes to the terminal, so it comes before the seconds that count on.
    case "$command" in sudo*) if [ -t 0 ]; then sudo true || true; fi ;; esac
    if ! quiet bash -c "$command" || [ -n "$(missing_tools)" ]; then
      last_lines >&2
      echo "Catervas could not install $missing. Complete that installation, then run scripts/start.sh again." >&2
      log_place >&2
      exit 1
    fi
  fi
  if $need_node; then
    if ! quiet bash scripts/install-node.sh; then
      last_lines >&2
      echo "Catervas could not install Node.js. Install Node.js 24 from https://nodejs.org/en/download and run scripts/start.sh again." >&2
      log_place >&2
      exit 1
    fi
    export PATH="$node_home/bin:$PATH"
  fi
  end_step
fi
if $install; then
  scripts/build.sh
else
  scripts/build.sh --build-only
fi
# build.sh counted its own steps.
CATERVAS_STEP=$((${CATERVAS_STEPS:-1} - 1))
begin_step "start Catervas" ""
unset CATERVAS_INSTALL_LOG CATERVAS_STEP CATERVAS_STEPS
exec node packages/cli/dist/main.js start "$@"
