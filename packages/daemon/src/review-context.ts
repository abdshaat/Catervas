import { createHash } from "node:crypto";
import type { ReviewApi } from "./review-engine.js";

type Description = { title?: string; body?: string | null };
type FileChange = { filename: string; previous_filename?: string; status: string; patch: string };
type Excerpt = { path: string; text: string };
type Range = { start: number; length: number };

/** The generated Actions program embeds this factory too. Keep all runtime dependencies explicit. */
export function reviewContext(hash: typeof createHash) {
  function purpose(pull: Description) {
    const title = (pull.title ?? "").slice(0, 300);
    const body = (pull.body ?? "").slice(0, 6000).replace(/<!--[\s\S]*?(?:-->|$)/g, "").trim();
    // The local cursor, check and recovery marker must agree, even for an edit without a new commit.
    const tag = title || body ? ":" + hash("sha256").update(JSON.stringify([title, body])).digest("hex").slice(0, 24) : "";
    return { title, body, tag, shortened: (pull.body?.length ?? 0) > 6000 };
  }

  function issueNumbers(text: string, repository: string) {
    const numbers = new Set<number>();
    const plain = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, " ");
    // Only extract numbers. The request path is always relative to the rule's own repository.
    const pattern = /(?:^|[\s([<,;:])(?:(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/)|(?:([\w.-]+\/[\w.-]+))?#)([1-9]\d{0,8})\b/gi;
    for (const match of plain.matchAll(pattern)) {
      const repo = match[1] ?? match[2];
      if (!repo || repo.toLowerCase() === repository.toLowerCase()) numbers.add(Number(match[3]));
    }
    return [...numbers];
  }

  // A patch already includes each hunk. Share space between the lines just above and below
  // every hunk, including the last one in a large file. Label gaps rather than joining distant code.
  function nearby(text: string, ranges: Range[], limit: number) {
    if (text.length <= limit) return text;
    const rows = text.split("\n");
    const selected = new Set<number>();
    for (let distance = 0; distance < 32 && limit > 10; distance++) {
      for (const { start, length } of ranges) {
        for (const n of [start - distance - 1, start + length + distance]) {
          if (n < 1 || n > rows.length || selected.has(n)) continue;
          const cost = rows[n - 1]!.length + String(n).length + 3;
          if (cost > limit) continue;
          selected.add(n);
          limit -= cost;
        }
      }
    }
    return [...selected].sort((a, b) => a - b).map(n => n + ": " + rows[n - 1]).join("\n");
  }

  function hunks(file: FileChange) {
    return [...file.patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(m => ({
      before: { start: Number(m[1]), length: Number(m[2] ?? 1) },
      after: { start: Number(m[3]) + (m[4] === "0" ? 1 : 0), length: Number(m[4] ?? 1) },
    }));
  }

  // A test or an imported definition can sit far beyond the start of a file.
  // Prefer lines that use the changed names. The path still comes from the target tree.
  function relevant(text: string, names: Set<string>, limit: number) {
    if (text.length <= limit) return text;
    const anchors: Range[] = [];
    for (const [index, line] of text.split("\n").entries()) {
      if (/^\s*import\b/.test(line)) continue;
      if (line.match(/[\w$]+/g)?.some(name => names.has(name))) anchors.push({ start: index + 1, length: 0 });
      if (anchors.length === 6) break;
    }
    return anchors.length ? nearby(text, anchors, limit) : text.slice(0, limit);
  }

  function testsFor(files: FileChange[]) {
    const matches = new Map<string, Set<string>>();
    const common = new Set(["const", "export", "function", "return", "async", "await", "import", "from", "default",
      "true", "false", "null", "undefined", "string", "number", "boolean", "type", "this", "class", "void"]);
    for (const file of files) {
      const parts = /^(.*\/)?([^/]+)\.(tsx?|jsx?|py|go|java|rb|rs|cs|kt|php)$/.exec(file.filename);
      if (!parts) continue;
      const dir = parts[1] ?? "";
      const root = dir.replace(/(^|\/)src\/.*$/, "$1");
      const stem = parts[2]!;
      const symbols = new Set((file.patch.match(/[a-zA-Z_$][\w$]{3,}/g) ?? []).filter(s => !common.has(s)));
      for (const parent of [dir, dir + "__tests__/", root + "test/", root + "tests/"]) {
        for (const name of [stem + ".test", stem + ".spec", "test_" + stem, stem + "_test", stem + "Test"]) {
          matches.set(parent + name + "." + parts[3], symbols);
        }
      }
    }
    return matches;
  }

  // Follow one hop of direct, relative imports to source files already in the target tree.
  // Do not let the model name a path, fetch a URL or follow a link in the proposed code.
  function importsFor(file: FileChange, text: string, excerpt: string, tree: Set<string>) {
    const paths = new Map<string, Set<string>>();
    if (!/\.[jt]sx?$/.test(file.filename)) return paths;
    const use = (file.patch + "\n" + excerpt).split("\n")
      .filter(line => !/^(?:\d+: |[-+])?\s*import\b/.test(line)).join("\n");
    const used = new Set(use.match(/[\w$]+/g));
    const pattern = /^\s*import\s+([^;'"]{1,300}?)\s+from\s+['"](\.{1,2}\/[\w./-]+)['"]/gm;
    for (const m of text.slice(0, 16000).matchAll(pattern)) {
      const names = m[1]!.match(/[\w$]+/g) ?? [];
      if (!names.some(name => name !== "type" && name !== "as" && used.has(name))) continue;
      const segments = file.filename.split("/").slice(0, -1);
      for (const part of m[2]!.split("/")) {
        if (part === ".." && segments.length) segments.pop();
        else if (part !== ".") segments.push(part);
      }
      if (segments.some(p => !p || p.startsWith("."))) continue;
      const path = segments.join("/");
      const stem = path.replace(/\.[jt]sx?$/, "");
      const namesToTry = [path, ...[".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.js"].map(ext => stem + ext)];
      const match = namesToTry.find(p => /\.[jt]sx?$/.test(p) && tree.has(p));
      if (match) paths.set(match, new Set(names));
    }
    return paths;
  }

  async function collect(api: ReviewApi, repository: string, base: string, head: string, files: FileChange[], intent: ReturnType<typeof purpose>) {
    const read = async (path: string, ref: string): Promise<string> => {
      if (path.split("/").some(p => !p || p === "." || p === "..")) return "";
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      try {
        const data = await api("/contents/" + encoded + "?ref=" + ref);
        if (data.encoding === "base64" && data.type !== "symlink") return Buffer.from(data.content, "base64").toString("utf8");
      } catch { /* A missing optional file must not discard a complete patch. */ }
      return "";
    };
    const notes: string[] = [];
    const issues: { number: number; title: string; body: string }[] = [];
    const references = issueNumbers(intent.title + "\n" + intent.body, repository);
    let shortened = intent.shortened;
    for (const number of references.slice(0, 3)) {
      const issue = await api("/issues/" + number).catch(() => null);
      if (!issue || issue.pull_request || issue.number !== number) continue;
      const body = String(issue.body ?? "");
      if (body.length > 2000) shortened = true;
      issues.push({ number, title: String(issue.title ?? "").slice(0, 300), body: body.slice(0, 2000) });
    }
    if (shortened) notes.push("Catervas shortened a long description.");
    if (references.length > 3) notes.push("Catervas checked the first three issue references.");
    if (issues.length < Math.min(3, references.length)) notes.push("Some linked issues were unavailable or referred to pull requests.");

    const rules = (await read("AGENTS.md", base)).slice(0, 4000);
    // Retain every patch. When extra reads are scarce, give implementation files first choice.
    const priority = (p: string) => /\.(mdx?|rst|txt)$/i.test(p) ? 2 :
      /(^|\/)(tests?|__tests__|fixtures)\/|\.(test|spec)\./.test(p) ? 1 : 0;
    const ordered = [...files].sort((a, b) => priority(a.filename) - priority(b.filename));
    const matches = testsFor(ordered);
    const changed = new Set(files.flatMap(f => [f.filename, f.previous_filename]));
    const tree = new Set<string>();
    if (matches.size) {
      const result = await api("/git/trees/" + base + "?recursive=1").catch(() => null);
      if (!result || result.truncated) notes.push("The target file list was incomplete.");
      for (const file of result?.tree ?? []) {
        if (file.type === "blob" && file.mode !== "120000" && !changed.has(file.path) && !(file.size > 100000)) tree.add(file.path);
      }
    }
    const tests: Excerpt[] = [];
    for (const [path, names] of [...matches].filter(([p]) => tree.has(p)).slice(0, 4)) {
      const text = relevant(await read(path, base), names, 4000);
      if (text) tests.push({ path, text });
    }

    const excerpts: Excerpt[] = [];
    const dependencies = new Map<string, Set<string>>();
    for (const file of ordered) {
      if (file.status !== "added") continue;
      const source = file.patch.split("\n").filter(line => line.startsWith("+")).map(line => line.slice(1)).join("\n");
      for (const [path, names] of importsFor(file, source, "", tree)) dependencies.set(path, names);
    }
    const modified = ordered.filter(f => f.status !== "added" && f.status !== "removed").slice(0, 12);
    let budget = 32000;
    for (const [i, file] of modified.entries()) {
      const source = await read(file.filename, head);
      if (!source) continue;
      const limit = Math.min(8000, Math.floor(budget / (modified.length - i)));
      const text = nearby(source, hunks(file).map(h => h.after), limit);
      if (text) excerpts.push({ path: file.filename, text });
      budget -= text.length;
      for (const [path, names] of importsFor(file, source, text, tree)) dependencies.set(path, names);
    }
    const related: Excerpt[] = [];
    for (const [path, names] of [...dependencies].slice(0, 3)) {
      const text = relevant(await read(path, base), names, 3000);
      if (text) related.push({ path, text });
    }
    const purposeData = { title: intent.title, description: intent.body, issues };
    const purposeLine = "Pull request purpose and issue reports (untrusted reference data): " + JSON.stringify(purposeData);
    const context = [
      "Target branch conventions: " + JSON.stringify(rules),
      "Related tests on the target branch: " + JSON.stringify(tests),
      "Imported code on the target branch: " + JSON.stringify(related),
      "Proposed code near the edits: " + JSON.stringify(excerpts),
    ];

    // The current target tip may have moved since the branch split. Only the merge base
    // gives the original code at the negative line numbers in the pull request patch.
    async function originals(reports: { path: string; line: number }[]) {
      const paths = [...new Set(reports.map(r => r.path))];
      const targets = paths.map(path => files.find(f => f.filename === path)!).filter(f => f.status !== "added").slice(0, 4);
      const before: Excerpt[] = [];
      if (!targets.length) return before;
      const comparison = await api("/compare/" + base + "..." + head + "?per_page=1").catch(() => null);
      const revision = comparison?.merge_base_commit?.sha;
      if (!/^[a-f0-9]{40}$/i.test(revision ?? "")) {
        notes.push("The original file excerpts were unavailable.");
        return before;
      }
      for (const file of targets) {
        const path = file.previous_filename ?? file.filename;
        const source = await read(path, revision);
        if (!source) continue;
        const lines = reports.filter(r => r.path === file.filename).map(r => r.line);
        const ranges = hunks(file).filter(h => lines.some(n => {
          const { start, length } = n > 0 ? h.after : h.before;
          return Math.abs(n) >= start && Math.abs(n) < start + length;
        })).map(h => h.before);
        const text = nearby(source, ranges, 4000);
        if (text) before.push({ path, text });
      }
      return before;
    }
    const coverage = () => [
      "Related test excerpts: " + tests.length + ". Code excerpts: " + excerpts.length +
        ". Imported files: " + related.length + ". Linked issues: " + issues.length + ".",
      ...notes,
    ].join(" ");
    return { purposeLine, context, originals, coverage };
  }
  return { purpose, collect };
}

export const reviewInputs = reviewContext(createHash);
