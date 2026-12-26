import path from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * About how many seconds each slow test file takes on GitHub's computers, from ten runs on 26 December 2026. For
 * new files, three runs of development give the times. A file that is not here counts as one second. The numbers
 * only decide where and when a file runs. Each run reports the time of each file at the end of the log.
 */
const SECONDS: Record<string, number> = {
  "packages/daemon/test/claude-connectors.test.ts": 82,
  "packages/daemon/test/docker.test.ts": 74,
  "packages/daemon/test/job-runs.test.ts": 64,
  "packages/daemon/test/slow-texts.test.ts": 43,
  "packages/daemon/test/discord.test.ts": 34,
  "packages/cli/test/desktop.test.ts": 33,
  "packages/daemon/test/model-center.test.ts": 33,
  "packages/daemon/test/start-answers.test.ts": 32,
  "packages/daemon/test/restart.test.ts": 30,
  "packages/daemon/test/limit-resume-edges.test.ts": 28,
  "packages/daemon/test/agents.test.ts": 24,
  "packages/daemon/test/loops.test.ts": 23,
  "packages/daemon/test/options.test.ts": 23,
  "packages/daemon/test/phones.test.ts": 22,
  "packages/daemon/test/connected-pages.test.ts": 18,
  "packages/daemon/test/briefing.test.ts": 17,
  "packages/daemon/test/slack.test.ts": 17,
  "packages/daemon/test/thread-news-live.test.ts": 16,
  "packages/daemon/test/knowledge-base.test.ts": 15,
  "packages/daemon/test/old-data.test.ts": 15,
  "packages/daemon/test/code-jobs.test.ts": 14,
  "packages/daemon/test/connect-restart.test.ts": 14,
  "packages/daemon/test/job-limit.test.ts": 14,
  "packages/daemon/test/thread-news.test.ts": 14,
  "packages/daemon/test/thread-rest.test.ts": 14,
  "packages/daemon/test/workspace-repositories.test.ts": 14,
  "packages/daemon/test/backup.test.ts": 13,
  "packages/daemon/test/storage.test.ts": 12,
  "packages/daemon/test/artifact-tools.test.ts": 11,
  "packages/daemon/test/usage.test.ts": 11,
  "packages/daemon/test/connections.test.ts": 10,
  "packages/daemon/test/attachments.test.ts": 9,
  "packages/daemon/test/pr-template.test.ts": 9,
  "packages/daemon/test/threads.test.ts": 9,
  "packages/daemon/test/workspace-tools.test.ts": 9,
  "packages/daemon/test/chatgpt-connectors.test.ts": 8,
  "packages/daemon/test/files.test.ts": 8,
  "packages/daemon/test/history.test.ts": 8,
  "packages/daemon/test/phone-setup.test.ts": 8,
  "packages/daemon/test/screen-speed.test.ts": 8,
  "packages/daemon/test/access.test.ts": 7,
  "packages/daemon/test/former-connections.test.ts": 7,
  "packages/daemon/test/github.test.ts": 7,
  "packages/daemon/test/groups.test.ts": 7,
  "packages/daemon/test/item-changed.test.ts": 7,
  "packages/daemon/test/modes.test.ts": 7,
  "packages/daemon/test/previews.test.ts": 7,
  "packages/daemon/test/recurring-failures.test.ts": 7,
  "packages/daemon/test/steer.test.ts": 7,
  "packages/daemon/test/journal.test.ts": 6,
  "packages/daemon/test/model-center-sign-in.test.ts": 6,
  "packages/daemon/test/runner-address.test.ts": 6,
  "packages/daemon/test/small-reads.test.ts": 6,
  "packages/daemon/test/workspace-starter.test.ts": 6,
  "packages/daemon/test/account.test.ts": 5,
  "packages/daemon/test/agent-links.test.ts": 5,
  "packages/daemon/test/commands.test.ts": 5,
  "packages/daemon/test/fair-turns.test.ts": 5,
  "packages/daemon/test/file-skills.test.ts": 5,
  "packages/daemon/test/github-renewal.test.ts": 5,
  "packages/daemon/test/items.test.ts": 5,
  "packages/daemon/test/own-skills.test.ts": 5,
  "packages/daemon/test/page-export.test.ts": 5,
  "packages/daemon/test/page-history.test.ts": 5,
  "packages/daemon/test/personal-mail-account.test.ts": 5,
  "packages/daemon/test/phones-hostile.test.ts": 5,
  "packages/adapters/test/detect.test.ts": 4,
  "packages/daemon/test/artifact-pins.test.ts": 4,
  "packages/daemon/test/aside.test.ts": 4,
  "packages/daemon/test/bridge-files.test.ts": 4,
  "packages/daemon/test/context-cleanup.test.ts": 4,
  "packages/daemon/test/context-codemap-kept.test.ts": 4,
  "packages/daemon/test/context-proposals.test.ts": 4,
  "packages/daemon/test/ecosystem.test.ts": 4,
  "packages/daemon/test/items-delete.test.ts": 4,
  "packages/daemon/test/jobs.test.ts": 4,
  "packages/daemon/test/limit-own-turn.test.ts": 4,
  "packages/daemon/test/limit-resume-manager.test.ts": 4,
  "packages/daemon/test/outside-chat.test.ts": 4,
  "packages/daemon/test/page-removal.test.ts": 4,
  "packages/daemon/test/personal-mail.test.ts": 4,
  "packages/daemon/test/ready-made-spaces.test.ts": 4,
  "packages/daemon/test/workspace-agents.test.ts": 4,
};

const root = import.meta.dirname;
const name = (file: string) => path.relative(root, file).replaceAll(path.sep, "/");
const seconds = (file: string) => SECONDS[name(file)] ?? 1;

/** The slowest first, and by name where two take as long, so that every computer comes to the same order. */
export function slowestFirst(files: string[]): string[] {
  return [...files].sort((a, b) => seconds(b) - seconds(a) || (name(a) < name(b) ? -1 : 1));
}

/** Deals the files out to `count` computers: each goes, the slowest first, to the one that has the least to do. */
export function deal(files: string[], count: number): string[][] {
  const parts = Array.from({ length: count }, () => ({ files: [] as string[], work: 0 }));
  for (const file of slowestFirst(files)) {
    const least = parts.reduce((best, part) => (part.work < best.work ? part : best));
    least.files.push(file);
    least.work += seconds(file);
  }
  return parts.map((part) => part.files);
}

/**
 * Divides the test files by the time they take. Vitest's own way divides them by number, and then one of four computers
 * worked twice as long as another. The slowest file starts first, so that no worker is left alone with it at the end.
 */
export class ByTime extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const mine = new Set(deal(files.map((file) => file.moduleId), count)[index - 1]);
    return files.filter((file) => mine.has(file.moduleId));
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const order = new Map(slowestFirst(files.map((file) => file.moduleId)).map((file, at) => [file, at]));
    return [...files].sort((a, b) => order.get(a.moduleId)! - order.get(b.moduleId)!);
  }
}
