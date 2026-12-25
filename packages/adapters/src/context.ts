import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { AgentPaths } from "@catervas/core";
import type { HostInfo } from "./types.js";

/**
 * Where a harness keeps what it has accumulated for the user: instructions,
 * settings and skills. Catervas uses this to offer "bring over your
 * existing setup" when an agent is created. An import is a one-time copy and
 * never a link: afterwards the agent's context is its own.
 *
 * Text values may use {{home}} (the real user's home folder) and {{profile}}
 * (the agent's own home folder).
 */
export const ContextRules = z.object({
  /** The folder holding the user's own setup of this harness. */
  source: z.string(),
  /** A variable that, when the user has set it, names that folder instead. */
  sourceEnv: z.string().optional(),
  /** The matching folder inside an agent's profile. */
  target: z.string(),
  /** Files and folders to copy, relative to the source, with what to call each. */
  copy: z.array(z.object({ path: z.string(), label: z.string() })).default([]),
});
export type ContextRules = z.infer<typeof ContextRules>;

export interface ContextSummary {
  /** What was found, in words: "instructions", "3 skills". */
  items: string[];
}

function sourceDir(rules: ContextRules, host: HostInfo): string {
  const override = rules.sourceEnv ? host.env[rules.sourceEnv] : undefined;
  return override ?? rules.source.replaceAll("{{home}}", host.home);
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Say what the user's existing setup holds, without copying anything. */
export function inspectContext(rules: ContextRules, host: HostInfo): ContextSummary {
  const source = sourceDir(rules, host);
  const items: string[] = [];
  for (const entry of rules.copy) {
    const target = path.join(source, entry.path);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      const count = fs.readdirSync(target).filter((name) => !name.startsWith(".")).length;
      if (count > 0) items.push(plural(count, entry.label));
    } else items.push(entry.label);
  }
  return { items };
}

/** Copy the user's existing setup into an agent's profile. */
export function importContext(
  rules: ContextRules,
  host: HostInfo,
  paths: AgentPaths,
): void {
  const source = sourceDir(rules, host);
  const target = rules.target.replaceAll("{{profile}}", paths.home);
  fs.mkdirSync(target, { recursive: true });
  for (const entry of rules.copy) {
    const from = path.join(source, entry.path);
    if (!fs.existsSync(from)) continue;
    // Follow links, so the agent gets real files of its own and not pointers
    // back into the user's setup.
    fs.cpSync(from, path.join(target, entry.path), { recursive: true, dereference: true });
  }
}
