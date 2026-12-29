import { expect, it, vi } from "vitest";
import { askReviewer, runReview, type ReviewProfile } from "../src/review-engine.js";

const profile: ReviewProfile = { repository: "catervas/site", agent: "Willow", branch: "main", model: "gpt-5-mini", provider: "openai", instructions: "" };
const finding = { path: "src/total.ts", line: 12, severity: "high", cause: "The loop skips the first item.",
  impact: "A single item gives zero.", fix: "Start at index zero." };
const decision = (id: number, evidence = "for (let i=1; i<n; i++)") =>
  ({ id, fact: "A one-item input never reaches the loop.", evidence, confirmed: true });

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
    return JSON.stringify(calls === 1 ? { findings: [finding, finding] } : { decisions: [decision(1), decision(2)] });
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

it("preserves comparison operators in a suggested fix without rendering markup or sending mentions", async () => {
  const f = fixture();
  const report = { ...finding, cause: "With i > 0 the loop skips the first item.", fix: "Use i >= 0 && i < n. <b>@reviewer</b>" };
  const answers = [{ findings: [report] }, { decisions: [decision(1)] }];
  await runReview(profile, 5, f.pull.head.sha, f.api, async () => JSON.stringify(answers.shift()));
  const body = f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments[0].body;
  expect(body).toContain("i &gt; 0");
  expect(body).toContain("i &gt;= 0 &amp;&amp; i &lt; n");
  expect(body).not.toContain("<b>");
  expect(body).not.toContain("@reviewer");
});

it("leaves an existing comment in place after a push but keeps the defect in the check", async () => {
  const first = fixture();
  await runReview(profile, 5, first.pull.head.sha, first.api, first.ask);
  const user = { login: "reviewer" };
  const review = { ...first.posts.find(p => p.path.endsWith("/reviews"))!.body, user, id: 33 };
  const previous = { ...review.comments[0], user, pull_request_review_id: review.id };
  for (const comment of [previous, { ...previous, line: null }, { ...previous, user: { login: "someone" } },
    { ...previous, body: "Different problem." }, { ...previous, pull_request_review_id: 77 }]) {
    const f = fixture();
    f.pull.head.sha = "ac".repeat(20);
    const api = async (path: string, method = "GET", body?: unknown) => {
      if (path.includes("/reviews?")) return [review];
      if (path.includes("/comments?")) return [comment];
      return f.api(path, method, body);
    };
    await runReview(profile, 5, f.pull.head.sha, api, f.ask, () => true, user.login);
    const posted = f.posts.find(p => p.path.endsWith("/reviews"))!.body;
    expect(posted.comments).toHaveLength(comment === previous ? 0 : 1);
    if (comment === previous) expect(posted.body).toContain("earlier comment");
    expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
  }
});

it("gives each provider two minutes per pass and refuses redirects in either mode", async () => {
  const timer = vi.spyOn(AbortSignal, "timeout");
  try {
    for (const provider of ["openai", "anthropic", "google"] as const) {
      const content = '{"findings":[]}';
      const answer = await askReviewer({ ...profile, provider }, "synthetic", "trial", async (_url, init) => {
        expect(init).toMatchObject({ redirect: "error", signal: expect.any(AbortSignal) });
        expect(timer).toHaveBeenLastCalledWith(120_000);
        return Response.json({ choices: [{ message: { content } }], content: [{ type: "text", text: content }],
          candidates: [{ content: { parts: [{ text: content }] } }] });
      });
      expect(answer).toBe(content);
    }
  } finally {
    timer.mockRestore();
  }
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

it.each([false, true])("runs the hosted reviewer without a checkout and keeps untrusted text out of the shell (defect: %s)", async defect => {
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
        const minor = Array.from({ length: 20 }, () => ({ ...finding, severity: "low", cause: "Rename." }));
        const answer = prompts.length === 1 ? { findings: defect ? [...minor, finding, finding] : minor }
          : { decisions: [decision(1), decision(2)] };
        return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
      }
      return Response.json(await f.api(url.slice("https://api.github.com/repos/catervas/site".length),
        options.method, options.body ? JSON.parse(String(options.body)) : undefined));
    },
  });
  expect(failures).toEqual([]);
  expect(prompts).toHaveLength(defect ? 2 : 1);
  expect(prompts[0]).toContain(instructions);
  expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments).toHaveLength(defect ? 1 : 0);
  expect(f.posts.at(-1)!.body.conclusion).toBe(defect ? "failure" : "success");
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
    const workflow = reviewWorkflow({ ...profile, repository, branch });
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
  const answers = [{ findings: [finding] }, { decisions: [{ id: 1, fact: "The claim is unsupported.", confirmed: false, evidence: "" }] }];
  await runReview(profile, 5, f.pull.head.sha, f.api, async prompt => {
    expect(prompt).toContain("+12: for (let i=1; i<n; i++)");
    if (answers.length === 1) expect(prompt).toContain('"sourceLine":"for (let i=1; i<n; i++)"');
    return JSON.stringify(answers.shift());
  });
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
    pass++ ? { decisions: reports.map((r, i) => decision(i + 1, "value(" + (r.line - 1) + ");")) } : { findings: reports }));
  const review = f.posts.find(p => p.path.endsWith("/reviews"))!.body;
  expect(review.comments.map((c: any) => c.line)).toEqual([20, 1, 2]);
  expect(review.body).toMatch(/20 confirmed issues/);
  expect(review.body).not.toContain("Item 18 is missing.");
  expect(f.posts.at(-1)!.body.output.text).toContain("Item 18 is missing.");
  expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
});

it("rejects substituted claims and invalid votes without a false success", async () => {
  for (const vote of [{ findings: [{ ...finding, cause: "Use a shorter name." }] },
    { confirmed: [1] }, { decisions: [] }, { decisions: [decision(0)] }, { decisions: [decision(2)] },
    { decisions: [decision(1, "")] }, { decisions: [decision(1, "for (let i=0; i<n; i++)")] },
    { decisions: [decision(1, "const total = 0;")] }, { decisions: [{ ...decision(1), fact: "" }] },
    { decisions: [decision(1.5)] }]) {
    const f = fixture();
    let pass = 0;
    await expect(runReview(profile, 5, f.pull.head.sha, f.api, async () =>
      JSON.stringify(pass++ ? vote : { findings: [finding] }))).rejects.toThrow("Invalid verification");
    expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
    expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
  }
});

it("requires evidence from a removed line for a deletion-only report", async () => {
  const f = fixture();
  const api = async (path: string, method = "GET", body?: unknown) => {
    if (path.includes("/files?")) return [{ filename: finding.path, additions: 0, deletions: 2,
      patch: "@@ -1,3 +1 @@\n const total = 0;\n-console.log(total);\n-return total;" }];
    return f.api(path, method, body);
  };
  const reports = { findings: [{ ...finding, line: -3, cause: "The return statement is gone." }] };
  const unrelated = [reports, { decisions: [decision(1, "console.log(total);")] }];
  await expect(runReview(profile, 5, f.pull.head.sha, api, async () =>
    JSON.stringify(unrelated.shift()))).rejects.toThrow("Invalid verification");
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
  const answers = [reports, { decisions: [decision(1, "return total;")] }];
  await runReview(profile, 5, f.pull.head.sha, api, async () => JSON.stringify(answers.shift()));
  const review = f.posts.find(p => p.path.endsWith("/reviews"))!.body;
  expect(review.comments).toEqual([]);
  expect(review.body).toContain("original line 3");
  expect(review.body).toContain("The return statement is gone.");
  expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
});

it("anchors a complete, unique quote on an adjacent added line but refuses ambiguous quotes", async () => {
  const source = "for (let i=1; i<n; i++)";
  for (const repeated of [false, true]) {
    const f = fixture();
    const api = async (path: string, method = "GET", body?: unknown) => {
      if (path.includes("/files?")) return [{ filename: finding.path, additions: 3, deletions: 0,
        patch: "@@ -10,0 +11,3 @@\n+" + source + "\n+   total += values[i];\n+" + (repeated ? source : "return total;") }];
      return f.api(path, method, body);
    };
    const answers = [{ findings: [finding] }, { decisions: [decision(1, source)] }];
    const review = runReview(profile, 5, f.pull.head.sha, api, async () => JSON.stringify(answers.shift()));
    if (repeated) await expect(review).rejects.toThrow("Invalid verification");
    else {
      await review;
      expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments[0].line).toBe(11);
    }
  }
});
