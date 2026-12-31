import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { runReview, type ReviewProfile } from "../retired/code-review/review-engine.js";
import { reviewWorkflow } from "../retired/code-review/review-workflow.js";
import { hostedReviewProgram } from "./hosted-review.js";

const profile: ReviewProfile = {
  agent: "Willow", repository: "catervas/store", branch: "dev/store", provider: "openai", model: "gpt-5-mini", instructions: "",
};
const head = "a".repeat(40), base = "b".repeat(40), original = "c".repeat(40);
const source = "src/cart.ts";
const report = { path: source, line: 603, severity: "medium", cause: "A zero quantity passes.", impact: "An empty order is sent.", fix: "Reject zero." };

function trial() {
  const pull = { number: 8, title: "Allow drafts", body: "Drafts may have zero items. Fixes #34", state: "open",
    head: { sha: head }, base: { ref: profile.branch, sha: base }, changed_files: 1 };
  const files = [{ filename: source, status: "modified", additions: 2, deletions: 2,
    patch: "@@ -603 +603 @@\n-return count > 0;\n+return count >= 0;\n@@ -1203 +1203 @@\n-save(cart);\n+save(draft);" }];
  const requests: string[] = [];
  const posts: { path: string; method: string; body: any }[] = [];
  const prompts: string[] = [];
  const checks: any[] = [];
  const content = new Map<string, string>();
  const rows = Array<string>(1210).fill("// ordinary filler");
  rows[0] = 'import { minimum } from "./limits.js";';
  rows[597] = "if (!draft && count < minimum) return false;";
  rows[602] = "return count >= 0;";
  rows[1197] = "if (!canSaveDraft) return;";
  rows[1202] = "save(draft);";
  content.set(source + "?ref=" + head, rows.join("\n"));
  rows[597] = "if (alreadyEmpty) return false;";
  rows[602] = "return count > 0;";
  rows[1202] = "save(cart);";
  content.set(source + "?ref=" + original, rows.join("\n"));
  content.set("src/limits.ts?ref=" + base, "export const minimum = 1;");
  const api = async (path: string, method = "GET", body?: any) => {
    if (method !== "GET") {
      posts.push({ path, method, body });
      return { id: 42 };
    }
    requests.push(path);
    if (path === "/pulls/8") return { ...pull };
    if (path.startsWith("/pulls/8/files?")) return files;
    if (path.startsWith("/pulls/8/reviews?")) return [];
    if (path.includes("/check-runs?")) return { check_runs: checks };
    if (path.startsWith("/compare/" + base + "..." + head)) return { merge_base_commit: { sha: original } };
    if (path === "/issues/34") return { number: 34, title: "Order minimum", body: "Final orders need an item." };
    if (path === "/issues/35") return { number: 35, title: "Another PR", pull_request: {}, body: "Do not copy this." };
    if (path === "/issues/36") throw Error("Private error details");
    if (path.startsWith("/git/trees/" + base)) return { tree: [
      { type: "blob", path: "src/limits.ts" }, { type: "blob", path: "src/unrelated.ts" },
    ] };
    if (path.startsWith("/contents/")) {
      const text = content.get(path.slice("/contents/".length));
      if (text) return { encoding: "base64", content: Buffer.from(text).toString("base64") };
    }
    throw Error(path);
  };
  const ask = async (prompt: string) => { prompts.push(prompt); return '{"findings":[]}'; };
  return { pull, api, posts, prompts, checks, requests, files, content, ask };
}

it("uses only explicit same-repository issues, without treating another PR as an issue or exposing API errors", async () => {
  const f = trial();
  f.pull.body += " Also catervas/store#34, elsewhere/project#12, https://github.com/other/store/issues/13. " +
    "<!-- Closes #11 --> `#14` [link](https://github.com/Catervas/store/issues/35) and #36, #37.";
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.requests.filter(p => p.startsWith("/issues/"))).toEqual(["/issues/34", "/issues/35", "/issues/36"]);
  expect(f.prompts[0]).toContain("Allow drafts");
  expect(f.prompts[0]).toContain("Drafts may have zero items.");
  expect(f.prompts[0]).toContain("Final orders need an item.");
  expect(f.prompts[0]).not.toMatch(/Do not copy this|Private error details/);
  expect(f.posts.at(-1)!.body.output.summary).toMatch(/issue.*unavailable|could not read.*issue/i);
  expect(JSON.stringify(f.posts)).not.toMatch(/Final orders need|Private error details/);
});

it("provides context near both deep edits and their imported rule, and original code only to the verifier", async () => {
  const f = trial();
  const answers = [{ findings: [report] }, { decisions: [{ id: 1, confirmed: false, fact: "The non-draft guard rejects zero.", evidence: "" }] }];
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    return JSON.stringify(answers.shift());
  });
  for (const prompt of f.prompts) {
    expect(prompt).toContain("!draft && count < minimum");
    expect(prompt).toContain("!canSaveDraft");
    expect(prompt).toContain("export const minimum = 1");
    expect(prompt).toContain("Final orders need an item.");
  }
  expect(f.requests.some(p => p.includes("unrelated"))).toBe(false);
  expect(f.prompts[0]).not.toContain("if (alreadyEmpty)");
  expect(f.prompts[1]).toContain("if (alreadyEmpty)");
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
  expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments).toEqual([]);
});

it("does not spend the excerpt allowance on files already supplied in full", async () => {
  const f = trial();
  for (let i = 1; i <= 12; i++) {
    f.files.unshift({ filename: "src/new" + i + ".ts", status: "added", patch: "@@ -0,0 +1 @@\n+export {};", additions: 1, deletions: 0 });
  }
  f.pull.changed_files = f.files.length;
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.requests.some(p => p.startsWith("/contents/src/new"))).toBe(false);
  expect(f.prompts[0]).toContain("!canSaveDraft");
  expect(f.prompts[0]).toContain("src/new12.ts");
});

it("includes the policy that a new module imports without downloading the whole new file again", async () => {
  const f = trial();
  f.files[0] = { filename: source, status: "added", additions: 2, deletions: 0,
    patch: '@@ -0,0 +1,2 @@\n+import { minimum } from "./limits.js";\n+export const count = minimum - 1;' };
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.requests.some(p => p.startsWith("/contents/src/cart.ts"))).toBe(false);
  expect(f.prompts[0]).toContain("export const minimum = 1");
});

it("keeps the repository and exact target visible and prioritizes edited source over documentation", async () => {
  const f = trial();
  for (let i = 0; i < 12; i++) {
    f.files.unshift({ filename: "docs/note-" + i + ".md", status: "modified", additions: 1, deletions: 1,
      patch: "@@ -1 +1 @@\n-old\n+new" });
  }
  f.pull.changed_files = f.files.length;
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts[0]).toContain("catervas/store");
  expect(f.prompts[0]).toContain("dev/store");
  expect(f.prompts[0]).toContain("!canSaveDraft");
  expect(f.prompts[0]).toContain("docs/note-0.md");
  expect(f.requests.filter(p => p.endsWith("?ref=" + head))).toHaveLength(12);
});

it("selects the test and imported definition near the changed behavior even late in long files", async () => {
  const f = trial();
  const padding = "// another policy\n".repeat(400);
  f.files[0]!.patch = "@@ -603 +603 @@ export function canOrder(count: number) {\n-return count > minimum;\n+return count >= minimum;";
  f.files[0]!.additions = f.files[0]!.deletions = 1;
  f.content.set("src/limits.ts?ref=" + base, padding + "export const minimum = 12;\n" + padding);
  f.content.set("test/cart.test.ts?ref=" + base, padding + "it('allow a full pack', () => expect(canOrder(12)).toBe(true));\n" + padding);
  const api = async (path: string, method?: string, body?: any) => {
    const response = await f.api(path, method, body);
    if (path.startsWith("/git/trees/")) (response as any).tree.push({ type: "blob", path: "test/cart.test.ts" });
    return response;
  };
  await runReview(profile, 8, head, api, f.ask);
  expect(f.prompts[0]).toContain("export const minimum = 12;");
  expect(f.prompts[0]).toContain("allow a full pack");
  expect(f.prompts[0]!.length).toBeLessThan(20000);
});

it("reserves import space for symbols that the change uses before other imports in the excerpt", async () => {
  const f = trial();
  const unrelated = ["sidebar", "header", "footer"];
  const imports = unrelated.map(name => "import { " + name + " } from './" + name + ".js';").join("\n");
  f.content.set(source + "?ref=" + head, imports + "\nimport { minimum } from './limits.js';\nreturn count >= minimum;");
  f.files[0] = { filename: source, status: "modified", additions: 1, deletions: 1,
    patch: "@@ -5 +5 @@\n-return count > minimum;\n+return count >= minimum;" };
  const api = async (path: string, method?: string, body?: any) => {
    const response = await f.api(path, method, body);
    if (path.startsWith("/git/trees/")) (response as any).tree.push(...unrelated.map(name => ({ type: "blob", path: "src/" + name + ".ts" })));
    return response;
  };
  await runReview(profile, 8, head, api, f.ask);
  expect(f.prompts[0]).toContain("export const minimum = 1;");
  expect(f.requests.filter(p => /\/(sidebar|header|footer)\.ts\?/.test(p))).toHaveLength(0);
});

it("bounds untrusted content and never follows a reference inside an issue", async () => {
  const f = trial();
  f.pull.body = "Fixes #34\n" + "x".repeat(10000) + "hidden-tail";
  const api = async (path: string, method?: string, data?: any) => path === "/issues/34"
    ? { number: 34, title: "Keep discounts", body: "See #46. " + "y".repeat(5000) + "hidden-issue" } : f.api(path, method, data);
  await runReview(profile, 8, head, api, f.ask);
  expect(f.prompts[0]).toContain("Keep discounts");
  expect(f.prompts[0]).not.toMatch(/hidden-tail|hidden-issue/);
  expect(f.requests).not.toContain("/issues/46");
  expect(f.posts.at(-1)!.body.output.summary).toMatch(/shortened|truncated|excerpt/i);
});

it("keeps the acceptance rule next to each decision on a long change without copying the issue twice", async () => {
  const f = trial();
  f.files.push({ filename: "src/labels.ts", status: "added", additions: 1, deletions: 0,
    patch: "@@ -0,0 +1 @@\n+export const label = '" + "long".repeat(9000) + "';" });
  f.pull.changed_files = f.files.length;
  const replies = [
    { examples: [{ input: "a final order", expected: "reject", actual: "accept" }], findings: [] },
    { findings: [report] },
    { decisions: [{ id: 1, confirmed: false, fact: "The guard rejects zero.", evidence: "" }] },
  ];
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    return JSON.stringify(replies.shift());
  });
  expect(f.prompts).toHaveLength(3);
  for (const prompt of f.prompts) {
    expect(prompt.split("Final orders need an item.")).toHaveLength(2);
    expect(prompt.indexOf("Final orders need an item.")).toBeGreaterThan(prompt.lastIndexOf("longlonglong"));
    expect(prompt.slice(-1500)).toContain("Final orders need an item.");
  }
});

it("does not reuse a completed check after a description edit on the same commit", async () => {
  const f = trial();
  await runReview(profile, 8, head, f.api, f.ask);
  f.checks.push({ ...f.posts[0]!.body, status: "completed", conclusion: "success" });
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts).toHaveLength(1);
  f.pull.body = "Require a minimum of two items.";
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts).toHaveLength(2);
  expect(f.prompts[1]).toContain("Require a minimum of two items.");
  expect(JSON.stringify(f.posts)).not.toContain("Require a minimum of two items.");
});

it("cancels a stale report if the title changes while the model works", async () => {
  const f = trial();
  await runReview(profile, 8, head, f.api, async () => {
    f.pull.title = "Change the minimum for all orders";
    return '{"findings":[]}';
  });
  expect(f.posts.at(-1)!.body.conclusion).toBe("cancelled");
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
});

it("reconciles a contradictory clean response and still requires independent line verification", async () => {
  for (const confirmed of [true, false]) {
    const f = trial();
    f.pull.body = "Every order needs an item, including a draft.";
    const replies = [
      { examples: [{ input: "draft, count=0", expected: "reject", actual: "accept" }], findings: [] },
      { findings: [report] },
      { decisions: [{ id: 1, confirmed, fact: "The comparison includes zero.", evidence: "return count >= 0;" }] },
    ];
    await runReview(profile, 8, head, f.api, async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    });
    expect(f.prompts[1]).toContain("draft, count=0");
    expect(f.prompts[2]).toContain("return count >= 0;");
    expect(f.posts.at(-1)!.body.conclusion).toBe(confirmed ? "failure" : "success");
    expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments).toHaveLength(confirmed ? 1 : 0);
  }
});

it("requires an explanation for different results, but spends no extra pass on a matching example", async () => {
  for (const result of ["equal", "explained", "unresolved"]) {
    const f = trial();
    const replies = [
      { examples: [{ input: "draft", expected: true, actual: result === "equal" ? true : "allowed" }], findings: [] },
      { findings: [], reason: result === "explained" ? "The word allowed also means true here." : "" },
    ];
    const run = runReview(profile, 8, head, f.api, async () => JSON.stringify(replies.shift()));
    if (result === "unresolved") await expect(run).rejects.toThrow();
    else await run;
    expect(replies).toHaveLength(result === "equal" ? 1 : 0);
    expect(f.posts.at(-1)!.body.conclusion).toBe(result === "unresolved" ? "action_required" : "success");
  }
});

it("requires a behavioral comparison and refuses a confirmation that says the result already matches", async () => {
  const f = trial();
  const answers = [
    { findings: [report] },
    { decisions: [{ id: 1, confirmed: true, input: "a zero-item draft", required: "accept", before: "reject",
      after: "accept", counterevidence: "The request explicitly allows this.", fact: "Zero passes.", evidence: "return count >= 0;" }] },
  ];
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    return JSON.stringify(answers.shift());
  });
  expect(f.prompts[1]).toContain("counterevidence");
  expect(f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments).toEqual([]);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

async function runHosted(f: ReturnType<typeof trial>) {
  const workflow = reviewWorkflow(profile);
  const program = hostedReviewProgram(workflow);
  const env = { GH_TOKEN: "github", MODEL_KEY: "model", GITHUB_API_URL: "https://api.github.com", GITHUB_REPOSITORY: profile.repository };
  const requireNode = createRequire(import.meta.url);
  const process = { env, exitCode: 0 };
  await runInNewContext(program, {
    require: (name: string) => name === "node:fs" ? { readFileSync: () => JSON.stringify({ pull_request: f.pull }) } : requireNode(name),
    Buffer, AbortSignal, process, console: { error: () => {} }, crypto,
    fetch: async (url: string, options: RequestInit) => {
      const body = options.body ? JSON.parse(String(options.body)) : undefined;
      if (url.startsWith("https://api.openai.com/")) {
        return Response.json({ choices: [{ message: { content: await f.ask(body.messages[0].content) } }] });
      }
      return Response.json(await f.api(url.slice((env.GITHUB_API_URL + "/repos/" + profile.repository).length), options.method, body));
    },
  });
  return process.exitCode;
}

const strictRule = { title: "Require an item in every order", body: "Drafts also need an item. Fixes #34" };
const draft = { ...report, cause: "A draft with no items passes.", impact: "The store saves an empty draft." };
const claim = { findings: [draft] };
const verdict = { id: 1, confirmed: true, input: "zero-item draft", required: "reject", before: "reject", after: "accept",
  counterevidence: "The minimum applies only to final orders.", fact: "The comparison accepts zero.", evidence: "return count >= 0;" };
const deleted = { findings: [{ ...draft, line: -603 }] };

it.each([
  { scenario: "a clean change", result: "success", change: {}, line: 0, replies: [{ findings: [] }] },
  { scenario: "an intentional change", result: "success", change: {}, line: 0, replies: [
    claim, { decisions: [{ id: 1, confirmed: false, fact: "Drafts can be empty.", evidence: "" }] },
  ] },
  { scenario: "a contradictory example", result: "failure", change: strictRule, line: 603, replies: [
    { examples: [{ input: "zero-item draft", expected: "reject", actual: "accept" }], findings: [] },
    claim, { decisions: [verdict] },
  ] },
  { scenario: "a verified deletion", result: "failure", change: strictRule, line: -603, replies: [
    deleted, { decisions: [{ ...verdict, evidence: "return count > 0;" }] },
  ] },
  { scenario: "evidence from another deletion", result: "action_required", change: strictRule, line: 0, replies: [
    deleted, { decisions: [{ ...verdict, evidence: "save(cart);" }] },
  ] },
  { scenario: "a new return value cited for a removed line", result: "action_required", change: strictRule, line: 0, replies: [
    deleted, { decisions: [verdict] },
  ] },
])("replays $scenario with the same inputs and GitHub results in both modes", async ({ result, replies, change, line }) => {
  function replay() {
    const f = trial();
    Object.assign(f.pull, change);
    f.ask = async prompt => {
      f.prompts.push(prompt);
      const reply = replies[f.prompts.length - 1];
      if (!reply) throw Error("Unexpected model request.");
      return JSON.stringify(reply);
    };
    return f;
  }
  const local = replay(), hosted = replay();
  const run = runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  if (result === "action_required") await expect(run).rejects.toThrow("Invalid verification");
  else await run;
  const exitCode = await runHosted(hosted);
  expect(exitCode).toBe(result === "action_required" ? 1 : 0);
  expect(local.prompts).toHaveLength(replies.length);
  expect(local.prompts[0]).toContain(local.pull.body);
  expect(local.prompts[0]).toContain("Final orders need an item.");
  if (replies.length > 1) expect(local.prompts.at(-1)).toContain("if (alreadyEmpty)");
  expect(local.prompts.some(p => p.includes("For a negative line, copy the deleted code from sourceLine"))).toBe(replies[0] === deleted);
  expect(hosted.prompts).toEqual(local.prompts);
  expect(hosted.requests).toEqual(local.requests);
  expect(hosted.posts).toEqual(local.posts);
  expect(local.posts.map(p => p.method + " " + p.path)).toEqual([
    "POST /check-runs",
    ...(result === "action_required" ? [] : ["POST /pulls/8/reviews"]),
    "PATCH /check-runs/42",
  ]);
  expect(local.posts[0]!.body.head_sha).toBe(head);
  expect(local.posts.at(-1)!.body.conclusion).toBe(result);
  const review = local.posts.find(p => p.path.endsWith("/reviews"))?.body;
  if (result === "action_required") {
    expect(review).toBeUndefined();
    return;
  }
  expect(review).toMatchObject({ commit_id: head, event: "COMMENT" });
  if (line < 0) {
    expect(review.body).toContain("original line " + -line);
    expect(review.comments).toEqual([]);
  } else if (line > 0) {
    expect(review.comments).toMatchObject([{ path: source, line, side: "RIGHT" }]);
  } else expect(review.comments).toEqual([]);
});

it("keeps the runner command within GitHub's 21,000 character limit even with long instructions", () => {
  const workflow = reviewWorkflow({ ...profile, instructions: "界".repeat(2000) });
  const command = workflow.split("        run: |\n")[1]!.replace(/^ {10}/gm, "");
  expect(command.length).toBeLessThanOrEqual(21000);
  const output = execFileSync("bash", ["-c", command], {
    env: { PATH: process.env.PATH, CATERVAS_PROGRAM: 'console.log("$MODEL_KEY")', MODEL_KEY: "private" }, encoding: "utf8",
  });
  expect(output.trim()).toBe("$MODEL_KEY");
});

function distant(file: string, edit: string, definitions: string) {
  const f = trial();
  const gap = "// details from another part of the file\n".replace("//", file.endsWith(".py") ? "#" : "//").repeat(320);
  const text = definitions + "\n" + gap + edit;
  const line = text.split("\n").length;
  f.files[0] = { filename: file, status: "modified", additions: 1, deletions: 1,
    patch: "@@ -" + line + " +" + line + " @@\n-return 0;\n+" + edit };
  f.content.set(file + "?ref=" + head, text);
  return f;
}

it("follows an instance call through a second method without another read in either mode", async () => {
  const make = () => distant(source, "return this.load(draft);", [
    "  private async load(item: Order) {",
    "    return this.recount(item);",
    "  }",
    "  private recount(item: Order) {",
    "    const rows = this.lines(item);",
    "    return rows.length + this.pending;",
    "  }",
    "  lines(item: Order) { return this.unrelatedStore.get(item); }",
  ].join("\n"));
  const local = make(), actions = make();
  await runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  expect(await runHosted(actions)).toBe(0);
  expect(local.prompts).toHaveLength(1);
  expect(local.prompts[0]).toContain("return this.recount(item);");
  expect(local.prompts[0]).toContain("return rows.length + this.pending;");
  expect(local.prompts[0]).not.toContain("unrelatedStore");
  expect(local.requests.filter(p => p.endsWith("?ref=" + head))).toHaveLength(1);
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
});

it.each([
  ["src/totals.py", "return compute(items)", "def compute(xs):\n    return sum(xs)\ndef spare():\n    return hiddenExample", "return sum(xs)"],
  ["src/totals.js", "return compute(items);", "const compute = xs => xs.length + 5;\nconst spare = hiddenExample;", "xs.length + 5"],
  ["src/totals.cpp", "return compute(items);", "static int compute(int x) { return x + 7; }\nint spare = hiddenExample;", "return x + 7;"],
])("includes a bounded definition from %s only once", async (file, edit, code, visible) => {
  const f = distant(file, edit, code);
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts[0]!.split(visible)).toHaveLength(2);
  expect(f.prompts[0]).not.toContain("hiddenExample");
});

it("ignores unrelated receivers, comments, strings and ambiguous definitions", async () => {
  const f = distant(source, 'return other.find("lookup()") || count() || total(); // load()', [
    "function find() { return unseen1; }",
    "function lookup() { return unseen2; }",
    "function load() { return unseen3; }",
    "class A {",
    "  count() { return unseen4; }",
    "}",
    "class B {",
    "  count() { return unseen5; }",
    "}",
    "function total() { return 11; }",
  ].join("\n"));
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts[0]).toContain("return 11;");
  expect(f.prompts[0]).not.toMatch(/unseen[1-5]/);
});

it("bounds the combined size of distant calls and terminates on recursion", async () => {
  const names = Array.from({ length: 18 }, (_, i) => "helper" + i);
  const edit = "return " + names.map(n => n + "()").join(" + ") + ";";
  const code = names.map(n => "function " + n + "() {\n" + "  addEntry(1);\n".repeat(48) + "  return " + n + "();\n}").join("\n");
  const f = distant(source, edit, code);
  const plain = distant(source, edit, "// no helpers");
  await runReview(profile, 8, head, f.api, f.ask);
  await runReview(profile, 8, head, plain.api, plain.ask);
  expect(f.prompts[0]!.split("function helper0(")).toHaveLength(2);
  expect(f.prompts[0]!.match(/function helper\d+\(/g)!.length).toBeLessThanOrEqual(6);
  expect(f.prompts[0]!.length - plain.prompts[0]!.length).toBeLessThan(6100);
});

it("follows a local helper inside an imported file without a second download", async () => {
  const f = trial();
  f.files[0] = { filename: source, status: "modified", additions: 1, deletions: 1,
    patch: "@@ -2 +2 @@\n-return count;\n+return minimum(count);" };
  f.content.set(source + "?ref=" + head, "import { minimum } from './limits.js';\nreturn minimum(count);");
  f.content.set("src/limits.ts?ref=" + base,
    "export function minimum(x: number) { return rounded(x); }\n" + "// another policy\n".repeat(400) +
    "function rounded(x: number) { return Math.ceil(x / 12); }");
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts[0]).toContain("Math.ceil(x / 12)");
  expect(f.requests.filter(p => p.startsWith("/contents/src/limits.ts?"))).toHaveLength(1);
});

const disputedClaim = {
  ...claim,
  examples: [{ input: "zero-item draft", expected: "reject", actual: "accept" }],
};
const rejection = {
  ...verdict, confirmed: false, evidence: "", fact: "The earlier verifier assumed that the new rule exempts drafts.",
};
const secondCheck = { ...verdict, rule: "Drafts also need an item." };

it("checks the input contract before it accepts an ordinary claim in either mode", async () => {
  function make() {
    const f = trial();
    f.pull.body = "The caller supplies 1 to 50 items. The store accepts all supplied counts.";
    const excluded = { ...rejection, outcome: "unknown", input: "zero items", fact: "The caller supplies at least one item." };
    const replies = [claim, { decisions: [excluded] }];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  await runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  expect(await runHosted(actions)).toBe(0);
  expect(local.prompts).toHaveLength(2);
  expect(local.prompts[1]).toContain(local.pull.body);
  expect(local.prompts[1]).toContain("Treat stated input ranges, uniqueness, ordering and caller guarantees as promises");
  expect(local.prompts[1]).toContain("Do not substitute a different failure for a wrong example.");
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
  expect(local.posts.at(-1)!.body.conclusion).toBe("success");
});

it.each([
  { name: "an explicit requirement", decision: secondCheck, result: "failure" },
  { name: "an allowed example", decision: { ...secondCheck, outcome: "rule" }, result: "failure" },
  { name: "a trigger outside the input contract", decision: { ...secondCheck, outcome: "unknown" }, result: "success" },
  { name: "a result that meets the contract", decision: { ...secondCheck, outcome: "match" }, result: "success" },
  { name: "an invalid dispute outcome", decision: { ...secondCheck, outcome: "different" }, result: "action_required" },
  { name: "a second rejection", decision: rejection, result: "success" },
  { name: "an invented rule", decision: { ...secondCheck, rule: "Each draft needs two customers." }, result: "success" },
  { name: "a matching outcome", decision: { ...secondCheck, after: "reject" }, result: "success" },
  { name: "a different line", decision: { ...secondCheck, evidence: "save(draft);" }, result: "action_required" },
  { name: "an unknown ID", decision: { ...secondCheck, id: 2 }, result: "action_required" },
])("checks a dispute independently in both modes for $name", async ({ decision, result }) => {
  function make() {
    const f = trial();
    Object.assign(f.pull, strictRule);
    const replies = [disputedClaim, { decisions: [rejection] }, { decisions: [decision] }];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  const run = runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  if (result === "action_required") await expect(run).rejects.toThrow();
  else await run;
  expect(await runHosted(actions)).toBe(result === "action_required" ? 1 : 0);
  expect(local.prompts).toHaveLength(3);
  expect(local.prompts[2]).toContain("if (alreadyEmpty)");
  expect(local.prompts[2]).toContain(strictRule.body);
  expect(local.prompts[2]).not.toContain(rejection.fact);
  expect(local.prompts[2]).toContain('"outcome":"match|unknown|rule"');
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
  expect(local.posts.at(-1)!.body.conclusion).toBe(result);
  const review = local.posts.find(p => p.path.endsWith("/reviews"))?.body;
  if (result === "action_required") expect(review).toBeUndefined();
  else expect(review.comments.map((c: { line: number }) => c.line)).toEqual(result === "failure" ? [603] : []);
});

it("does not send another model request when the target changes before a dispute", async () => {
  const f = trial();
  Object.assign(f.pull, strictRule);
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    if (f.prompts.length === 1) return JSON.stringify(disputedClaim);
    f.pull.body = "Allow empty drafts.";
    return JSON.stringify({ decisions: [rejection] });
  });
  expect(f.prompts).toHaveLength(2);
  expect(f.posts.at(-1)!.body.conclusion).toBe("cancelled");
});

it("does not publish a clean result when a dispute check fails", async () => {
  const f = trial();
  Object.assign(f.pull, strictRule);
  const replies = [disputedClaim, { decisions: [rejection] }];
  await expect(runReview(profile, 8, head, f.api, async () => {
    if (!replies.length) throw Error("Model unavailable.");
    return JSON.stringify(replies.shift());
  })).rejects.toThrow("Model unavailable");
  expect(f.posts.some(p => p.path.endsWith("/reviews"))).toBe(false);
  expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
});

it("checks several disputed issues in one pass without substituting or repeating a claim", async () => {
  const f = trial();
  Object.assign(f.pull, strictRule);
  const other = { ...draft, line: 1203, cause: "The save call uses a draft in place of the cart." };
  const replies = [
    { ...disputedClaim, findings: [draft, other, draft] },
    { decisions: [rejection, { ...rejection, id: 2 }, { ...rejection, id: 3 }] },
    { decisions: [{ ...rejection, id: 2 }, secondCheck] },
  ];
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    return JSON.stringify(replies.shift());
  });
  expect(f.prompts).toHaveLength(3);
  expect(f.prompts[2]!.split(draft.cause)).toHaveLength(2);
  const comments = f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments;
  expect(comments).toHaveLength(1);
  expect(comments[0]).toMatchObject({ line: 603, path: source });
  expect(comments[0].body).toContain(draft.cause);
});

it.each([
  { name: "a paraphrase", outcome: "match", expected: "reject", actual: "blocked", calls: 1 },
  { name: "an unsupported assumption", outcome: "unknown", expected: "unknown", actual: "accept", calls: 1 },
  { name: "a violated rule", outcome: "rule", expected: "reject", actual: "accept", calls: 2 },
])("checks a clean answer against the classified example for $name", async test => {
  const f = trial();
  const { outcome, expected, actual } = test;
  const replies = [
    { examples: [{ input: "draft", outcome, expected, actual }], findings: [] },
    { reason: "The input is outside the contract.", findings: [] },
  ];
  await runReview(profile, 8, head, f.api, async prompt => {
    f.prompts.push(prompt);
    return JSON.stringify(replies.shift());
  });
  expect(f.prompts).toHaveLength(test.calls);
  expect(f.posts.at(-1)!.body.conclusion).toBe("success");
});

it.each([
  { outcome: "rule", rule: "Drafts also need an item.", result: "failure" },
  { outcome: "rule", rule: '“Drafts also need an item.”', result: "failure" },
  { outcome: "rule", rule: "Reject empty forms in every store.", result: "success" },
  { outcome: "rule", rule: "return count >= 0;", result: "success" },
  { outcome: "regression", rule: "return count > 0;", result: "failure" },
  { outcome: "regression", rule: "if (alreadyEmpty) return false;", result: "failure" },
  { outcome: "regression", rule: "return count >= 0;", result: "success" },
  { outcome: "direct", rule: "", result: "failure" },
  { outcome: "unknown", rule: "", result: "success" },
  { outcome: "match", rule: "", result: "success" },
  { outcome: "maybe", rule: "", result: "action_required" },
])("checks the evidence for $outcome ($rule) in both programs", async ({ outcome, rule, result }) => {
  function make() {
    const f = trial();
    Object.assign(f.pull, strictRule);
    const replies = [claim, { decisions: [{ ...verdict, outcome, rule }] }];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  const run = runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  if (result === "action_required") await expect(run).rejects.toThrow();
  else await run;
  expect(await runHosted(actions)).toBe(result === "action_required" ? 1 : 0);
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
  expect(local.posts.at(-1)!.body.conclusion).toBe(result);
  expect(local.posts.some(p => p.path.endsWith("/reviews"))).toBe(result !== "action_required");
});

it.each([
  { name: "an unknown cause", outcome: "unknown", valid: true },
  { name: "a permitted result", outcome: "match", valid: true },
  { name: "a rejection without a reason", outcome: "unknown", reason: " ", valid: false },
  { name: "a confirmation without a fact", outcome: "rule", valid: false },
  { name: "a missing outcome", outcome: undefined, valid: false },
])("keeps an independent confirmed claim only after a complete decision for $name", async ({ outcome, reason, valid }) => {
  function make() {
    const f = trial();
    Object.assign(f.pull, strictRule);
    const other = { ...draft, line: 1203, cause: "The draft is saved twice." };
    const decision = { ...rejection, id: 2, outcome, fact: "", confirmed: outcome === "rule",
      evidence: outcome === "rule" ? "save(draft);" : "", rule: strictRule.body,
      counterevidence: reason ?? "The code calls save once." };
    const replies = [{ findings: [draft, other] }, { decisions: [{ ...secondCheck, outcome: "rule" }, decision] }];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  const run = runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  if (valid) await run;
  else await expect(run).rejects.toThrow("Invalid verification");
  expect(await runHosted(actions)).toBe(valid ? 0 : 1);
  expect(actions.posts).toEqual(local.posts);
  expect(actions.prompts).toEqual(local.prompts);
  expect(local.prompts).toHaveLength(2);
  expect(local.posts.at(-1)!.body.conclusion).toBe(valid ? "failure" : "action_required");
  const review = local.posts.find(p => p.path.endsWith("/reviews"))?.body;
  if (valid) expect(review.comments.map((c: { line: number }) => c.line)).toEqual([603]);
  else expect(review).toBeUndefined();
});

it("keeps the same order for equal severity when the verifier changes its order", async () => {
  const other = { ...draft, line: 1203, cause: "The save call uses the wrong object." };
  const later = { ...verdict, evidence: "save(draft);" }, earlier = { ...verdict, id: 2 };
  for (const decisions of [[later, earlier], [earlier, later]]) {
    const f = trial();
    const replies = [{ findings: [other, draft] }, { decisions }];
    await runReview(profile, 8, head, f.api, async () => JSON.stringify(replies.shift()));
    const comments = f.posts.find(p => p.path.endsWith("/reviews"))!.body.comments;
    expect(comments.map((c: { line: number }) => c.line)).toEqual([603, 1203]);
  }
});

it("checks the words inside quotation marks in an independent decision", async () => {
  const f = trial();
  Object.assign(f.pull, strictRule);
  const replies = [
    disputedClaim, { decisions: [rejection] }, { decisions: [{ ...secondCheck, rule: '"Drafts also need an item."' }] },
  ];
  await runReview(profile, 8, head, f.api, async () => JSON.stringify(replies.shift()));
  expect(f.posts.at(-1)!.body.conclusion).toBe("failure");
});

it("lets the verifier decide the reason for a concrete difference", async () => {
  function make() {
    const f = trial();
    Object.assign(f.pull, strictRule);
    const replies = [
      { examples: [{ input: "empty draft", expected: "reject", actual: "accept", outcome: "different" }], findings: [] },
      claim, { decisions: [{ ...secondCheck, outcome: "rule" }] },
    ];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  await runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  expect(await runHosted(actions)).toBe(0);
  expect(local.prompts).toHaveLength(3);
  expect(local.prompts[0]).toContain('"outcome":"match|different"');
  expect(local.prompts[1]).toContain("empty draft");
  expect(local.prompts[2]).toContain('"outcome":"match|unknown|rule|regression|direct"');
  expect(local.posts.at(-1)!.body.conclusion).toBe("failure");
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
});

it("does not let a bare difference take the place of a verified cause", async () => {
  const f = trial();
  const replies = [claim, { decisions: [{ ...secondCheck, outcome: "different" }] }];
  await expect(runReview(profile, 8, head, f.api, async () => JSON.stringify(replies.shift()))).rejects.toThrow("Invalid review outcome");
  expect(f.posts.some(post => post.path.endsWith("/reviews"))).toBe(false);
  expect(f.posts.at(-1)!.body.conclusion).toBe("action_required");
});

const removalHint = "Deletions without replacements (untrusted locations): ";

it("reminds both reviewers of the signed location of a lost guard, including on clarification", async () => {
  function make() {
    const f = trial();
    Object.assign(f.pull, strictRule);
    f.files[0] = { filename: source, status: "modified", additions: 1, deletions: 3,
      patch: "@@ -601,5 +601,3 @@\n open();\n-if (alreadyEmpty)\n-  return false;\n mark();\n-save(cart);\n+save(draft);" };
    const replies = [
      { examples: disputedClaim.examples, findings: [] }, { findings: [{ ...draft, line: -602 }] },
      { decisions: [{ ...secondCheck, outcome: "rule", evidence: "if (alreadyEmpty)" }] },
    ];
    f.ask = async prompt => {
      f.prompts.push(prompt);
      return JSON.stringify(replies.shift());
    };
    return f;
  }
  const local = make(), actions = make();
  await runReview(profile, 8, head, local.api, local.ask, () => true, "catervas-reviewer");
  expect(await runHosted(actions)).toBe(0);
  expect(actions.prompts).toEqual(local.prompts);
  expect(actions.posts).toEqual(local.posts);
  expect(local.prompts).toHaveLength(3);
  for (const prompt of local.prompts.slice(0, 2)) {
    expect(prompt).toContain(removalHint + JSON.stringify([{ path: source, lines: [-602, -603] }]));
  }
  expect(local.prompts[2]).not.toContain(removalHint);
  expect(local.prompts[2]).toContain("For a negative line, copy the deleted code from sourceLine");
  const review = local.posts.find(p => p.path.endsWith("/reviews"))!.body;
  expect(review.body).toContain("original line 602");
  expect(review.comments).toEqual([]);
});

it("distinguishes a replacement from a deletion at the end of a patch and bounds the reminder", async () => {
  const ordinary = trial();
  await runReview(profile, 8, head, ordinary.api, ordinary.ask);
  expect(ordinary.prompts[0]).not.toContain(removalHint);
  const f = trial();
  const rows = Array.from({ length: 40 }, (_, i) => "-previous(" + i + ");");
  f.files[0] = { filename: source, status: "modified", additions: 1, deletions: 41,
    patch: "@@ -3 +3 @@\n-previous();\n\\ No newline at end of file\n+now();\n@@ -10,40 +9,0 @@\n" + rows.join("\n") };
  await runReview(profile, 8, head, f.api, f.ask);
  expect(f.prompts[0]).toContain(removalHint + JSON.stringify([{ path: source, lines: rows.slice(0, 12).map((_, i) => -10 - i) }]));
});
