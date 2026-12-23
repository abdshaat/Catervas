#!/usr/bin/env bash
# Builds Catervas in this folder: installs or updates dependencies and rebuilds the whole project
# from scratch. scripts/start.sh runs it before it starts Catervas, and `catervas update` runs it
# after it fetched a new release.
set -euo pipefail

cd "$(dirname "$0")/.."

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

# Two parts of Catervas are built on this computer while they are installed, which takes three tools. A new Ubuntu,
# also the one inside Windows, has no make and no C++ compiler. Without this check the person reads a page of errors
# from the build and not one word about what to do (customer review, 22 December 2026).
missing_tools() {
  local missing=()
  if [ "$(uname -s)" = "Darwin" ]; then
    # On a Mac the tools come together, and their names are on the PATH also when they are not installed.
    xcode-select -p >/dev/null 2>&1 || missing=("Apple's command line tools")
  else
    command -v python3 >/dev/null 2>&1 || command -v python >/dev/null 2>&1 || missing+=("python3")
    command -v make >/dev/null 2>&1 || missing+=("make")
    command -v "${CXX:-g++}" >/dev/null 2>&1 || missing+=("g++")
  fi
  case ${#missing[@]} in
    0) ;;
    1) echo "${missing[0]}" ;;
    2) echo "${missing[0]} and ${missing[1]}" ;;
    *) echo "${missing[0]}, ${missing[1]} and ${missing[2]}" ;;
  esac
}

# The command that installs them here, or nothing where Catervas does not know one.
tools_command() {
  local admin="sudo "
  if [ "$(id -u)" = "0" ]; then admin=""; fi
  if [ "$(uname -s)" = "Darwin" ]; then echo "xcode-select --install"
  elif command -v apt-get >/dev/null 2>&1; then echo "${admin}apt-get update && ${admin}apt-get install -y python3 make g++"
  elif command -v dnf >/dev/null 2>&1; then echo "${admin}dnf install -y python3 make gcc-c++"
  elif command -v pacman >/dev/null 2>&1; then echo "${admin}pacman -S --needed --noconfirm python make gcc"
  elif command -v zypper >/dev/null 2>&1; then echo "${admin}zypper install -y python3 make gcc-c++"
  fi
}

# Says which tools are missing and how to get them. In a terminal it offers to install them, and comes back when they
# are there. It ends the build when they are still missing.
need_tools() {
  local missing command answer
  missing="$(missing_tools)"
  if [ -z "$missing" ]; then return 0; fi
  command="$(tools_command)"
  {
    echo
    echo "One more step: Catervas needs $missing."
    echo "Catervas builds two of its parts on your computer, and it uses these tools for that."
    echo
  } >&2
  if [ -z "$command" ]; then
    echo "Install them with the package manager of your system, then run scripts/start.sh again." >&2
    exit 1
  fi
  if [ "$(uname -s)" = "Darwin" ]; then
    {
      echo "Paste this command, and choose Install in the window that opens:"
      echo
      echo "  $command"
      echo
      echo "When the installation is finished, run scripts/start.sh again."
    } >&2
    exit 1
  fi
  if [ "$(id -u)" != "0" ] && ! command -v sudo >/dev/null 2>&1; then
    {
      echo "An administrator of this computer must install them with this command:"
      echo
      echo "  ${command//sudo /}"
      echo
      echo "Then run scripts/start.sh again."
    } >&2
    exit 1
  fi
  if [ -t 0 ] && [ -t 2 ]; then
    {
      echo "This command installs them:"
      echo
      echo "  $command"
      echo
      if [ "$(id -u)" != "0" ]; then echo "It can ask for your password. The password does not show while you type it."; fi
      printf "Install them now? [Y/n] "
    } >&2
    read -r answer || answer="n"
    case "$answer" in
      "" | [Yy]*)
        if bash -c "$command" && [ -z "$(missing_tools)" ]; then
          echo >&2
          echo "The tools are installed. Catervas goes on." >&2
          return 0
        fi
        echo >&2
        echo "The tools are not installed. Read the lines above for the reason, then run scripts/start.sh again." >&2
        exit 1
        ;;
    esac
    echo "Run the command when you are ready, then run scripts/start.sh again." >&2
    exit 1
  fi
  {
    echo "Install them with this command, then run scripts/start.sh again:"
    echo
    echo "  $command"
  } >&2
  exit 1
}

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

# A copy that is installed already seldom builds these parts again, so it is asked only when the installation fails.
if [ ! -d node_modules ]; then need_tools; fi

# Always install: after a pull the lockfile may name new packages, and a
# check for node_modules alone would miss them. This is quick when nothing changed.
if ! pnpm install; then
  if [ -n "$(missing_tools)" ]; then
    need_tools
    pnpm install || not_finished "install its parts"
  else
    not_finished "install its parts"
  fi
fi
pnpm clean
rm -rf packages/web/dist
pnpm build || not_finished "build its parts"
