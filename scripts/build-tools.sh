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
      echo "Type y and press Enter to install them. Enter alone stops here."
      printf "Install them now? [y/N] "
    } >&2
    read -r answer || answer="n"
    case "$answer" in
      y|Y|[Yy][Ee][Ss])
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
