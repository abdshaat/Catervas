import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A controlled list workload for the improvement tests (card kcard_9871f621fb): a small expense application in a real
 * git repository, with one commit for each version of the code that lists the expenses. measure() serves 50 fixed
 * expenses, runs one commit's list code against them, counts the requests it made, and gives a digest of the rows it
 * returned, as an agent does in a clean copy before it records a measurement.
 */

/** The list code of each commit. Each exports listExpenses(base), which gives the rows a manager sees. */
const VERSIONS = {
  // One request for the ids, then one request for each row: 51 requests for 50 rows.
  perRow: `export async function listExpenses(base) {
  const ids = await (await fetch(base + "/api/expenses")).json();
  const rows = [];
  for (const id of ids) rows.push(await (await fetch(base + "/api/expenses/" + id)).json());
  return rows;
}
`,
  // The ids, then every row in one request: 2 requests, the same rows.
  batched: `export async function listExpenses(base) {
  const ids = await (await fetch(base + "/api/expenses")).json();
  return await (await fetch(base + "/api/expenses/batch?ids=" + ids.join(","))).json();
}
`,
  // Faster, but it rounds each amount to whole dollars: a regression of the results.
  rounds: `export async function listExpenses(base) {
  const ids = await (await fetch(base + "/api/expenses")).json();
  const rows = await (await fetch(base + "/api/expenses/batch?ids=" + ids.join(","))).json();
  return rows.map((row) => ({ ...row, amountCents: Math.round(row.amountCents / 100) * 100 }));
}
`,
  // The same rows in two halves: 3 requests, which misses a goal of at most 2.
  halves: `export async function listExpenses(base) {
  const ids = await (await fetch(base + "/api/expenses")).json();
  const half = Math.ceil(ids.length / 2);
  const a = await (await fetch(base + "/api/expenses/batch?ids=" + ids.slice(0, half).join(","))).json();
  const b = await (await fetch(base + "/api/expenses/batch?ids=" + ids.slice(half).join(","))).json();
  return [...a, ...b];
}
`,
};
export type ListVersion = keyof typeof VERSIONS;

export const WORKLOAD = "list 50 expenses as a manager";

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" }).trim();

/** Make the repository and give the commit of each version, in the order they were committed. */
export function listRepository(dir: string): Record<ListVersion, string> {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  const commits = {} as Record<ListVersion, string>;
  for (const [version, code] of Object.entries(VERSIONS) as [ListVersion, string][]) {
    fs.writeFileSync(path.join(dir, "list.mjs"), code);
    git(dir, "add", "list.mjs");
    git(dir, "commit", "-q", "-m", `List expenses: ${version}`);
    commits[version] = git(dir, "rev-parse", "HEAD");
  }
  return commits;
}

/** The 50 expenses the server holds, always the same. */
const EXPENSES = Array.from({ length: 50 }, (_, index) => ({ id: index + 1, owner: `person-${(index % 7) + 1}`, amountCents: 1000 + index * 37, state: index % 3 === 0 ? "approved" : "submitted" }));

/**
 * Run the list code of one commit against a fresh server, in a clean copy of that commit's file, and say what it
 * did: how many requests, how many rows the workload lists, how many came back, and a sha256 digest of the rows.
 */
export async function measure(dir: string, commit: string): Promise<{ value: number; rows: number; returned: number; results: string }> {
  let requests = 0;
  const server = http.createServer((request, response) => {
    requests += 1;
    const url = new URL(request.url ?? "/", "http://x");
    const send = (body: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/api/expenses") return send(EXPENSES.map((each) => each.id));
    if (url.pathname === "/api/expenses/batch") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
      return send(ids.map((id) => EXPENSES.find((each) => each.id === id)));
    }
    const one = url.pathname.match(/^\/api\/expenses\/(\d+)$/);
    if (one) return send(EXPENSES.find((each) => each.id === Number(one[1])));
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const copy = path.join(dir, `.measure-${commit.slice(0, 12)}-${Date.now()}.mjs`);
  try {
    fs.writeFileSync(copy, git(dir, "show", `${commit}:list.mjs`));
    const { listExpenses } = (await import(pathToFileURL(copy).href)) as { listExpenses: (base: string) => Promise<unknown[]> };
    const rows = await listExpenses(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    return { value: requests, rows: EXPENSES.length, returned: rows.length, results: `sha256:${createHash("sha256").update(JSON.stringify(rows)).digest("hex")}` };
  } finally {
    fs.rmSync(copy, { force: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
