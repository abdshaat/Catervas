# Sourced by scripts/start.sh and scripts/build.sh. An installation prints more than 800 lines, which say nothing to a
# new person. So scripts/start.sh shows one line for each step, and keeps everything else in a file.
#
# CATERVAS_INSTALL_LOG names that file, and only scripts/start.sh sets it. Without it, as in an update, each command
# prints as always.

# begin_step <words> <usual time>: says which step comes now.
begin_step() {
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then return 0; fi
  CATERVAS_STEP=$((${CATERVAS_STEP:-0} + 1))
  export CATERVAS_STEP
  step_from=$SECONDS
  echo
  echo "Step $CATERVAS_STEP of $CATERVAS_STEPS: $1${2:+ ($2)}"
}

end_step() {
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then return 0; fi
  echo "  Done. It took $(time_words $((SECONDS - step_from)))."
}

time_words() {
  if [ "$1" -lt 60 ]; then echo "$1 s"; else echo "$(($1 / 60)) min $(($1 % 60)) s"; fi
}

# quiet <command>: runs it with its output in the file. In a terminal the seconds count on, so that a person sees that
# it is alive. Another program that reads this output gets no moving characters.
quiet() {
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then "$@"; return; fi
  local code=0 clock=""
  if [ -t 1 ]; then
    # It ends by itself when this script is gone, also after Ctrl and C.
    while kill -0 $$ 2>/dev/null; do printf '\r  %s ' "$(time_words $((SECONDS - step_from)))"; sleep 1; done &
    clock=$!
  fi
  printf '\n$ %s\n' "$*" >> "$CATERVAS_INSTALL_LOG"
  "$@" >> "$CATERVAS_INSTALL_LOG" 2>&1 </dev/null || code=$?
  if [ -n "$clock" ]; then
    kill "$clock" 2>/dev/null || true
    wait "$clock" 2>/dev/null || true
    printf '\r\033[K'
  fi
  return "$code"
}

# The end of the file, for a step that failed.
last_lines() {
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then return 0; fi
  echo
  echo "The last lines of its output:"
  tail -n 15 "$CATERVAS_INSTALL_LOG" | sed 's/^/  /'
}

log_place() {
  if [ -z "${CATERVAS_INSTALL_LOG:-}" ]; then return 0; fi
  echo "The full output is in $CATERVAS_INSTALL_LOG"
}
