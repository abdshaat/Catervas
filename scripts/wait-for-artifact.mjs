// Waits until another job of the same run has uploaded a file, for the checks on GitHub (.github/workflows/desktop.yml):
//
//   node scripts/wait-for-artifact.mjs <artifact> <job that makes it>
//
// A job that names another one in "needs" starts only when all of that one is over, and prepares its computer only then.
// This way it prepares its computer while the file is made. It stops at once when the job that makes the file failed.
const [, , artifact, maker] = process.argv;
const { GITHUB_API_URL: api = "https://api.github.com", GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run, GH_TOKEN: token } = process.env;
const EVERY = Number(process.env.WAIT_EVERY_MS ?? 3_000);
const LONGEST = Number(process.env.WAIT_LONGEST_MS ?? 12 * 60_000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function read(what) {
  const answer = await fetch(`${api}/repos/${repository}/actions/runs/${run}/${what}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status} for ${what}`);
  return answer.json();
}

const began = Date.now();
const took = () => `${((Date.now() - began) / 1000).toFixed(0)} s`;
async function there() {
  const { artifacts } = await read(`artifacts?per_page=100&name=${encodeURIComponent(artifact)}`);
  if (!artifacts.some((each) => each.name === artifact && !each.expired)) return;
  console.log(`${artifact} is there after ${took()}.`);
  process.exit(0);
}

let said = "";
for (let round = 1; Date.now() - began < LONGEST; round++) {
  try {
    await there();
    // GitHub answers 5,000 questions of a repository's checks in an hour (measured), so it is asked less often for the jobs.
    if (round % 4 === 0) {
      const { jobs } = await read("jobs?per_page=100");
      // A workflow that another one calls puts its own name before that of the job, as in "desktop / installer".
      const job = jobs.find(({ name }) => name === maker || name.endsWith(` / ${maker}`));
      if (job?.status === "completed") {
        // It can have uploaded the file since the first question of this round.
        await there();
        console.log(`The job "${maker}" ended (${job.conclusion}) and made no ${artifact}.`);
        process.exit(1);
      }
    }
  } catch (error) {
    // One question that GitHub did not answer is no reason to stop.
    if (said !== error.message) console.log((said = error.message));
  }
  await sleep(EVERY);
}
console.log(`${artifact} did not come in ${took()}.`);
process.exit(1);
