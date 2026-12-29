import { askReviewer, runReview, type ReviewProfile, type ReviewApi } from "./review-engine.js";
import { CatervasError } from "./errors.js";
import { reviewContext } from "./review-context.js";

/** The workflow runs the same reviewer on the default branch, even when Catervas is offline.
 * Only validated repository and branch names appear in the condition. The profile stays encoded inside the script. */
export function reviewWorkflow(profile: ReviewProfile): string {
  const encoded = Buffer.from(JSON.stringify(profile)).toString("base64");
  const program = [
    'const inputs = (' + reviewContext.toString() + ')(require("node:crypto").createHash);',
    'const review = ' + runReview.toString() + ';',
    'const ask = ' + askReviewer.toString() + ';',
    'const profile = JSON.parse(Buffer.from("' + encoded + '", "base64").toString());',
    'const event = JSON.parse(require("node:fs").readFileSync(process.env.GITHUB_EVENT_PATH));',
    'const pull = event.pull_request;',
    'async function api(path, method = "GET", body) {',
    '  const res = await fetch(process.env.GITHUB_API_URL + "/repos/" + process.env.GITHUB_REPOSITORY + path, {',
    '    method, redirect: "error", signal: AbortSignal.timeout(30000), body: JSON.stringify(body),',
    '    headers: {authorization: "Bearer " + process.env.GH_TOKEN, "content-type": "application/json"}',
    '  });',
    '  if (!res.ok) throw Error("GitHub request failed (" + res.status + ").");',
    '  return res.json();',
    '}',
    'if (process.env.GITHUB_REPOSITORY.toLowerCase() === profile.repository.toLowerCase() && pull.base.ref === profile.branch) {',
    '  review(profile, pull.number, pull.head.sha, api, prompt => {',
    '    if (!process.env.MODEL_KEY) throw Error("Missing model key.");',
    '    return ask(profile, process.env.MODEL_KEY, prompt, fetch);',
    '  }, () => true, "github-actions[bot]", inputs).catch(() => { console.error("Review incomplete. Check the model secret, permissions and patch size."); process.exitCode = 1; });',
    '}',
  ].join("\n");
  return [
    "# Catervas reads patches as data. Never check out or execute proposed code here.",
    "name: Catervas code review",
    "on:",
    "  pull_request_target:",
    "    types: [opened, reopened, synchronize, edited, ready_for_review]",
    "permissions:",
    "  contents: read",
    "  issues: read",
    "  pull-requests: write",
    "  checks: write",
    "jobs:",
    "  review:",
    "    if: github.repository == '" + profile.repository + "' && github.event.pull_request.base.ref == '" + profile.branch + "'",
    "    concurrency:",
    "      group: catervas-${{ github.workflow_ref }}-${{ github.event.number }}",
    "      cancel-in-progress: false",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 12",
    "    steps:",
    "      - name: Review the proposed changes",
    "        env:",
    "          GH_TOKEN: ${{ github.token }}",
    "          MODEL_KEY: ${{ secrets.CATERVAS_" + profile.provider.toUpperCase() + "_KEY }}",
    // GitHub limits the run command to 21,000 characters. Pass the trusted program to
    // Node on stdin, keeping it readable in the proposal and out of shell expansion.
    "          CATERVAS_PROGRAM: |",
    ...program.split("\n").map(line => "            " + line),
    "        run: |",
    '          printf "%s\\n" "$CATERVAS_PROGRAM" | node --input-type=commonjs',
    "",
  ].join("\n");
}

export function workflowPath(id: string) {
  return ".github/workflows/catervas-" + id + ".yml";
}

/** Only propose a change through a pull request. A repository owner controls activation and removal. */
export async function proposeWorkflow(api: ReviewApi, id: string, profile: ReviewProfile, remove: boolean) {
  const repo = await api("");
  const base = repo.default_branch;
  const branch = "catervas/" + (remove ? "remove-" : "") + id;
  const head = await api("/commits/" + encodeURIComponent(base));
  const path = "/contents/" + workflowPath(id);
  const message = (remove ? "Remove" : "Enable") + " Catervas code review for " + profile.branch;
  const body = remove ? { sha: (await api(path + "?ref=" + head.sha)).sha }
    : { content: Buffer.from(reviewWorkflow(profile)).toString("base64") };
  await api("/git/refs", "POST", { ref: "refs/heads/" + branch, sha: head.sha });
  try {
    await api(path, remove ? "DELETE" : "PUT", { ...body, message, branch });
    const pr = await api("/pulls", "POST", {
      title: message, base, head: branch,
      body: remove ? "Merge this pull request to stop automatic reviews." :
        "This workflow reads pull request changes as data. It never runs proposed code.\n\n" +
        "It uses the " + profile.provider + " model " + profile.model + ". Add the Actions secret CATERVAS_" +
        profile.provider.toUpperCase() + "_KEY before the merge. Each review can cost money, including reviews of forks.",
    });
    return { number: pr.number as number, url: pr.html_url as string };
  } catch {
    throw new CatervasError(409, "GitHub could not finish the proposal. Check the workflow permissions and branch " + branch + ".");
  }
}
