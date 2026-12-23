/**
 * How a person starts Catervas or gets its link again. The page cannot ask Catervas how it was installed while it is
 * stopped or before the browser is let in, so each text names both ways: the script of the repository's folder, which
 * has no `catervas` command, and the installed command.
 */
export const START_WORDS = {
  offline:
    "The dashboard cannot reach Catervas on this computer. Start it in a terminal, then press Try again. In the Catervas folder, run scripts/start.sh. If you installed the catervas command, run catervas start.",
  signedOut:
    "For safety, the dashboard opens only from the link that Catervas prints when it starts. To get the link again, open a terminal in the Catervas folder and run scripts/catervas.sh open. If you installed the catervas command, run catervas open.",
  lost: "Lost the connection to Catervas, trying again… Until it is back, this page can be out of date. If it stays away, start Catervas with scripts/start.sh in its folder, or with catervas start.",
};
