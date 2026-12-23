/**
 * How a person starts Catervas or gets its link again. scripts/start.sh does both: when Catervas runs already, it
 * prints the link and opens the dashboard.
 */
export const START_WORDS = {
  offline: "The dashboard cannot reach Catervas on this computer. Open a terminal in the Catervas folder and run scripts/start.sh. Then press Try again.",
  signedOut:
    "For safety, the dashboard opens only from the link that Catervas prints when it starts. To get the link again, open a terminal in the Catervas folder and run scripts/start.sh.",
  lost: "Lost the connection to Catervas, trying again… Until it is back, this page can be out of date. If it stays away, run scripts/start.sh in the Catervas folder.",
  noAnswer: "The dashboard cannot reach Catervas. If this stays, run scripts/start.sh in the Catervas folder.",
  again: "Try again. If it fails again, run scripts/stop.sh and then scripts/start.sh in the Catervas folder.",
};
