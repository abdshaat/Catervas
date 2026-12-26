import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));
let github: http.Server | undefined;
afterEach(() => void github?.close());

type Job = { name: string; status: string; conclusion?: string };

/** Runs the script against a stand-in for GitHub, which gives `answers` one after the other and then the last again. */
async function wait(answers: ({ artifacts: string[]; jobs: Job[] } | "broken")[]): Promise<{ code: number | null; said: string }> {
  let asked = -1;
  github = http.createServer((request, response) => {
    // The script asks for the file first, so a question for it starts a round.
    if (request.url!.includes("/artifacts")) asked++;
    const answer = answers[Math.min(asked, answers.length - 1)]!;
    if (answer === "broken") return void response.writeHead(502).end();
    response.end(JSON.stringify(request.url!.includes("/jobs") ? { jobs: answer.jobs } : { artifacts: answer.artifacts.map((name) => ({ name, expired: false })) }));
  });
  await new Promise<void>((resolve) => github!.listen(0, "127.0.0.1", resolve));
  const env = { ...process.env, GITHUB_API_URL: `http://127.0.0.1:${(github.address() as AddressInfo).port}`, GITHUB_REPOSITORY: "catervas/shop", GITHUB_RUN_ID: "7", GH_TOKEN: "x", WAIT_EVERY_MS: "10", WAIT_LONGEST_MS: "3000" };
  const child = spawn(process.execPath, [`${root}/scripts/wait-for-artifact.mjs`, "app", "build"], { env });
  let said = "";
  child.stdout.on("data", (bytes) => (said += bytes));
  return { code: await new Promise((resolve) => child.once("close", resolve)), said };
}

const works = { name: "desktop / build", status: "in_progress" };

it("waits until the file is there, also when GitHub once gives no answer", async () => {
  const { code, said } = await wait([{ artifacts: [], jobs: [] }, "broken", { artifacts: ["other"], jobs: [works] }, { artifacts: ["app"], jobs: [works] }]);
  expect(said).toContain("app is there");
  expect(code).toBe(0);
});

it("stops when the job that makes the file ended without it", async () => {
  const { code, said } = await wait([{ artifacts: [], jobs: [works] }, { artifacts: [], jobs: [{ ...works, status: "completed", conclusion: "failure" }] }]);
  expect(said).toContain('The job "build" ended (failure)');
  expect(code).toBe(1);
});

it("is asked only for files that a job of the workflow makes", () => {
  const workflow = fs.readFileSync(`${root}/.github/workflows/desktop.yml`, "utf8");
  const jobs = new Map(workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?=  [a-z-]+:\n)/).slice(1).map((text) => [text.trim().split(":")[0]!, text]));
  const waits = [...workflow.matchAll(/\bwait-for-artifact\.mjs ([\w-]+) ([\w-]+)\n|'([\w-]+) ([\w-]+)' (?:\|\||\}\})|archive: ([\w-]+), maker: ([\w-]+)/g)].map((found) => found.slice(1).filter(Boolean) as [string, string]);
  expect([...new Set(waits.map(([file]) => file))].sort()).toEqual(["Catervas-Setup", "Store-package", "built", "next-installer", "runtime-darwin-arm64", "runtime-linux-x64", "walk-browser"]);
  for (const [file, job] of waits) expect(jobs.get(job), `${job} makes ${file}`).toMatch(new RegExp(`upload-artifact@[0-9a-f]{40} # v4[.\\d]*\\n(?: +#.*\\n)? +with: \\{ name: ${file},`));
});
