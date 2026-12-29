import { expect, it } from "vitest";
import { runReview, type ReviewProfile } from "../src/review-engine.js";

const profile = { repository: "catervas/site", agent: "Willow", branch: "main", model: "gpt-5-mini", provider: "openai", instructions: "" } as const;
const finding = { path: "src/total.ts", line: 12, severity: "high", cause: "The loop skips the first item.",
  impact: "A single item gives zero.", fix: "Start at index zero." };

function fixture() {
  const pull = { number: 5, state: "open", head: { sha: "ab".repeat(20) }, base: { ref: "main", sha: "cd".repeat(20) }, changed_files: 1 };
  const posts: { path: string; body: any }[] = [];
  let calls = 0;
  const api = async (path: string, method = "GET", body?: unknown) => {
    if (method !== "GET") {
      posts.push({ path, body });
      return { id: 42 };
    }
    if (path === "/pulls/5") return pull;
    if (path.startsWith("/pulls/5/files")) return [{ filename: finding.path, status: "modified", additions: 1, deletions: 1, patch: "@@ -11,2 +11,2 @@\n const total = 0;\n-for (let i=0; i<n; i++)\n+for (let i=1; i<n; i++)" }];
    if (path.includes("/reviews")) return [];
    if (path.includes("/check-runs")) return { check_runs: [] };
    if (path.startsWith("/contents/")) return { content: Buffer.from("function total() {}").toString("base64") };
    throw Error(path);
  };
  const ask = async () => {
    calls++;
    return JSON.stringify(calls === 1 ? { findings: [finding, finding] } : { confirmed: [1, 2] });
  };
  return { pull, api, posts, ask, count: () => calls };
}

it("verifies issues and posts one comment per defect on the reviewed commit", async () => {
  const f = fixture();
  await runReview(profile, 5, f.pull.head.sha, f.api, f.ask);
  expect(f.count()).toBe(2);
  const review = f.posts.find(p => p.path === "/pulls/5/reviews")!.body;
  expect(review).toMatchObject({ commit_id: f.pull.head.sha, event: "COMMENT", comments: [{ path: finding.path, line: 12, side: "RIGHT" }] });
  expect(review.comments[0].body).toContain(finding.impact);
  expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
});

it("skips another target and cancels a review when the head changes", async () => {
  const f = fixture();
  await runReview({ ...profile, branch: "release" }, 5, f.pull.head.sha, f.api, f.ask);
  expect(f.posts).toEqual([]);
  await runReview(profile, 5, f.pull.head.sha, f.api, async () => {
    f.pull.head.sha = "ef".repeat(20);
    return f.ask();
  });
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
  expect(f.posts.at(-1)!.body.conclusion).toBe("cancelled");
});

it("never reports success for malformed output or a missing patch", async () => {
  for (const missing of [false, true]) {
    const f = fixture();
    if (missing) f.pull.changed_files = 2;
    await expect(runReview(profile, 5, f.pull.head.sha, f.api, async () => "bad")).rejects.toThrow();
    expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
  }
});

it("keeps untrusted instructions out of the shell and runs the hosted reviewer without a checkout", async () => {
  const { reviewWorkflow } = await import("../src/review-workflow.js");
  const { runInNewContext } = await import("node:vm");
  const f = fixture();
  const instructions = "CATERVAS_REVIEW\n" + "$" + "{{ github.token }}\nexample";
  const workflow = reviewWorkflow({ ...profile, instructions });
  expect(workflow).not.toContain(instructions);
  const program = workflow.split("<<'CATERVAS_REVIEW'\n")[1]!.split("\n          CATERVAS_REVIEW")[0]!;
  const env = { GH_TOKEN: "github", MODEL_KEY: "model", GITHUB_API_URL: "https://api.github.com", GITHUB_REPOSITORY: "catervas/site" };
  const failures: string[] = [];
  const prompts: string[] = [];
  await runInNewContext(program, {
    require: () => ({ readFileSync: () => JSON.stringify({ pull_request: f.pull }) }),
    Buffer, AbortSignal, process: { env }, console: { error: (s: string) => failures.push(s) },
    fetch: async (url: string, options: RequestInit) => {
      if (url.startsWith("https://api.openai.com/")) {
        prompts.push(JSON.parse(String(options.body)).messages[0].content);
        return Response.json({ choices: [{ message: { content: '{"findings":[]}' } }] });
      }
      return Response.json(await f.api(url.slice("https://api.github.com/repos/catervas/site".length),
        options.method, options.body ? JSON.parse(String(options.body)) : undefined));
    },
  });
  expect(failures).toEqual([]);
  expect(prompts[0]).toContain(instructions);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

it("recovers an accepted review beyond the first page without trusting another author", async () => {
  const f = fixture();
  const marker = "<!-- catervas-review:5:" + f.pull.head.sha + ":" + f.pull.base.sha + " -->";
  const posted = { commit_id: f.pull.head.sha, body: "No confirmed issues\n\n" + marker, user: { login: "reviewer" } };
  const api = async (path: string, method = "GET", body?: unknown) => {
    if (method === "GET" && path.includes("/reviews")) {
      if (path.includes("page=2")) return [posted];
      return Array(100).fill({ ...posted, user: { login: "other" } });
    }
    return f.api(path, method, body);
  };
  await runReview(profile, 5, f.pull.head.sha, api, f.ask, () => true, "reviewer");
  expect(f.count()).toBe(0);
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

it("keeps hosted reviews on the selected repository and its exact development branch", async () => {
  const { reviewWorkflow } = await import("../src/review-workflow.js");
  const { runInNewContext } = await import("node:vm");
  for (const [repository, branch] of [["catervas/site", "development"], ["catervas/docs", "dev/docs"]] as const) {
    const workflow = reviewWorkflow({ ...profile, repository, branch } as ReviewProfile);
    const program = workflow.split("<<'CATERVAS_REVIEW'\n")[1]!.split("\n          CATERVAS_REVIEW")[0]!;
    expect(workflow).toContain("base.ref == '" + branch + "'");
    for (const [repo, target] of [["other/copy", branch], [repository, "main"], [repository, branch.toUpperCase()]] as const) {
      let calls = 0;
      await runInNewContext(program, {
        require: () => ({ readFileSync: () => JSON.stringify({ pull_request: { base: { ref: target }, head: { sha: "a" } } }) }),
        Buffer, AbortSignal, process: { env: { GITHUB_REPOSITORY: repo } }, console: { error: () => {} },
        fetch: async () => { calls++; throw Error("Wrong target"); },
      });
      expect(calls).toBe(0);
    }
  }
});

it("does not accept a claim the verification pass rejects", async () => {
  const f = fixture();
  await runReview(profile, 5, f.pull.head.sha, f.api, async () => f.count() ? '{"confirmed":[]}' : f.ask());
  expect(f.posts.find(p => p.path.endsWith("/reviews"))?.body.comments).toEqual([]);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

it("does not post an unsupported location or claim a clean review", async () => {
  const f = fixture();
  await expect(runReview(profile, 5, f.pull.head.sha, f.api, async () =>
    JSON.stringify({ findings: [{ ...finding, line: 11 }] }))).rejects.toThrow();
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
  expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
});

it("reads relevant unchanged tests from the target revision, without other project files", async () => {
  const f = fixture();
  const reads: string[] = [];
  const api = async (path: string, method = "GET", body?: unknown) => {
    if (path.startsWith("/git/trees/")) return { tree: [
      { path: "test/total.test.ts", type: "blob" }, { path: "test/orders.test.ts", type: "blob" },
    ] };
    if (path.startsWith("/contents/test/")) {
      reads.push(path);
      return { encoding: "base64", content: Buffer.from("expect(total([5])).toEqual(5)").toString("base64") };
    }
    return f.api(path, method, body);
  };
  let input = "";
  await runReview(profile, 5, f.pull.head.sha, api, async prompt => { input = prompt; return '{"findings":[]}'; });
  expect(reads).toEqual(["/contents/test/total.test.ts?ref=" + f.pull.base.sha]);
  expect(input).toContain("expect(total([5])).toEqual(5)");
});

it("keeps twenty style suggestions out of both the review and the check result", async () => {
  const f = fixture();
  const noise = Array.from({ length: 20 }, (_, i) => ({ ...finding, severity: "low", cause: "Rename variable " + i }));
  await runReview(profile, 5, f.pull.head.sha, f.api, async () => JSON.stringify({ findings: noise }));
  expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments).toEqual([]);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

it("ranks twenty verified reports, collapses paraphrases and publishes at most three", async () => {
  const f = fixture();
  const api = async (path: string, method = "GET", body?: unknown) => {
    if (path.includes("/files?")) return [{ filename: finding.path, additions: 20, deletions: 0,
      patch: "@@ -0,0 +1,20 @@\n" + Array.from({length:20}, (_,i) => "+value(" + i + ");").join("\n") }];
    return f.api(path, method, body);
  };
  const reports = Array.from({length:20}, (_,i) => ({ ...finding, line: i+1, cause: "The loop skips item " + i, severity: i === 19 ? "high" : "medium", impact: "Item " + i + " is missing." }));
  reports.splice(1, 0, { ...reports[0]!, cause: "The first item is missing." });
  let pass = 0;
  await runReview(profile, 5, f.pull.head.sha, api, async () => JSON.stringify(
    pass++ ? { confirmed: reports.map((_, i) => i + 1) } : { findings: reports }));
  const review = f.posts.find(p => p.path.endsWith("/reviews"))!.body;
  expect(review.comments.map((c: any) => c.line)).toEqual([20, 1, 2]);
  expect(review.body).toMatch(/20 confirmed issues/);
  expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
});

it("rejects substituted claims and invalid votes without a false success", async () => {
  for (const vote of [{ findings: [{ ...finding, cause: "Use a shorter name." }] },
    { confirmed: [0] }, { confirmed: [2] }, { confirmed: ["1"] }, { confirmed: [1.5] }]) {
    const f = fixture();
    let pass = 0;
    await expect(runReview(profile, 5, f.pull.head.sha, f.api, async () =>
      JSON.stringify(pass++ ? vote : { findings: [finding] }))).rejects.toThrow("Invalid verification");
    expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
    expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
  }
});
