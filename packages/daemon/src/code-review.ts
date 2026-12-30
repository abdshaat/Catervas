import { retiredProgram } from "@catervas/adapters";
import type { HttpFetch } from "@catervas/core";
import { z } from "zod";
import { CatervasError } from "./errors.js";
import type { GitHub } from "./github.js";
import type { ModelCenter } from "./model-center.js";
import { upstreamOf } from "./model-proxy.js";
import { newId } from "./names.js";
import { reviewInputs } from "./review-context.js";
import { askReviewer, runReview, type ReviewApi, type ReviewProfile } from "./review-engine.js";
import { proposeWorkflow, workflowPath } from "./review-workflow.js";
import type { Store } from "./store.js";

const branchName = z.string().trim().max(120).regex(/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/)
  .refine(s => !s.includes("..") && s.split("/").every(p => p && !p.startsWith(".") && !p.endsWith(".lock") && !p.endsWith(".")));
export const ReviewInput = z.object({
  repository: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/),
  agentId: z.string().min(1),
  branch: branchName,
  mode: z.enum(["local", "actions"]).default("local"),
  provider: z.enum(["openai", "anthropic", "google"]),
  model: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/),
  instructions: z.string().trim().max(2000).default(""),
});

type Rule = z.infer<typeof ReviewInput> & {
  id: string;
  accountId: string;
  agent: string;
  status: string;
  proposal?: { number: number; url: string };
  removing?: boolean;
  reviewed: Record<string, string>;
};
export interface ReviewSettings {
  repositories: string[];
  rules: Omit<Rule, "reviewed" | "accountId">[];
}

const key = (group: string) => "code-review/" + group;
const problem = (message: string) => new CatervasError(409, message);

/** Persist rules and the last reviewed revision of open pulls. No credentials or patches enter settings. */
export class CodeReview {
  private timer?: NodeJS.Timeout;
  private closed = false;
  private readonly busy = new Set<string>();
  private readonly changing = new Set<string>();

  constructor(private store: Store, private github: GitHub, private models: ModelCenter,
    private http: HttpFetch = (url, init) => fetch(upstreamOf(url), init)) {}

  start(interval = 60_000) {
    const scan = () => {
      for (const { spec } of this.store.listGroups()) {
        for (const rule of this.read(spec.id)) void this.tick(spec.id, rule);
      }
    };
    this.timer = setInterval(scan, interval).unref();
    scan();
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
  }

  private read(group: string): Rule[] {
    return JSON.parse(this.store.hostSetting(key(group)) ?? "[]");
  }

  private save(group: string, rule: Rule, remove = false) {
    if (this.closed) return;
    const rows = this.read(group).filter(r => r.id !== rule.id);
    if (!remove) rows.push(rule);
    this.store.setHostSetting(key(group), JSON.stringify(rows));
  }

  settings(group: string): ReviewSettings {
    return {
      repositories: this.store.getGroup(group)?.spec.repositories ?? [],
      rules: this.read(group).map(({ reviewed: _seen, accountId: _account, ...rest }) => rest),
    };
  }

  accountId(group: string) {
    return this.store.getGroup(group)?.spec.github?.accountId;
  }

  forAgent(group: string) {
    const { repositories, rules } = this.settings(group);
    const agents = this.store.agentsIn(group).filter(a => retiredProgram(a.spec.harness.id) === null)
      .map(({ spec }) => ({ id: spec.id, name: spec.name }));
    return { repositories, agents, rules: rules.map(({ instructions: _private, ...rule }) => rule) };
  }

  async branches(group: string, repository: unknown, page: unknown = 1) {
    const spec = this.store.getGroup(group)?.spec;
    if (!spec?.github || typeof repository !== "string" || !spec.repositories?.includes(repository)) {
      throw new CatervasError(400, "Choose a connected repository in this workspace.");
    }
    if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) {
      throw new CatervasError(400, "Choose a page number of 1 or more.");
    }
    const rows = await this.github.reviewRequest(spec.github.accountId,
      "/repos/" + repository + "/branches?per_page=100&page=" + page);
    // A missing local grant must not hide the branches needed for a GitHub Actions proposal.
    const localGitHubAccess = await this.checkLocalAccess(spec.github.accountId, repository)
      .then(() => ({ granted: true }), error => ({ granted: false, problem: this.message(error) }));
    return { repository, branches: rows.map((row: { name: string }) => row.name), localGitHubAccess,
      nextPage: rows.length === 100 ? page + 1 : null };
  }

  private context(group: string, rule: Rule) {
    const spec = this.store.getGroup(group)?.spec;
    if (!spec?.github || spec.github.accountId !== rule.accountId || !spec.repositories?.includes(rule.repository)) {
      throw new CatervasError(400, "Choose a connected repository in this workspace.");
    }
    const agent = this.store.getAgent(rule.agentId)?.spec;
    if (agent?.group?.groupId !== group || retiredProgram(agent.harness.id) !== null) {
      throw new CatervasError(400, "Choose an agent in this workspace.");
    }
    const profile: ReviewProfile = {
      agent: agent.name, repository: rule.repository, provider: rule.provider, branch: rule.branch,
      model: rule.model, instructions: rule.instructions,
    };
    const api: ReviewApi = (path, method, data) =>
      this.github.reviewRequest(rule.accountId, "/repos/" + rule.repository + path, method, data);
    return { api, profile };
  }

  private modelKey(rule: Rule) {
    const model = this.models.pick(rule.agentId, new Set([rule.provider]));
    if (!model) throw problem("Add an available " + rule.provider + " API key to this agent in Model center.");
    return model.secret;
  }

  private async checkLocalAccess(accountId: string, repository: string) {
    const owner = repository.split("/")[0]!;
    for (let page = 1; page <= 10; page++) {
      const { installations } = await this.github.reviewRequest(accountId, "/user/installations?per_page=100&page=" + page);
      const grant = installations.find((i: any) => i.account?.login?.toLowerCase() === owner.toLowerCase());
      if (grant) {
        if (grant.suspended_at) throw problem("GitHub suspended the Catervas installation for " + owner + ".");
        const missing: string[] = [];
        if (grant.permissions?.checks !== "write") missing.push("write access to Checks");
        if (grant.permissions?.pull_requests !== "write") missing.push("write access to Pull requests");
        if (!["read", "write"].includes(grant.permissions?.contents)) missing.push("read access to Contents");
        if (!missing.length) return;
        throw problem("The Catervas installation for " + owner + " needs " + missing.join(", ") +
          ". Ask the account owner to approve the permission update on GitHub.");
      }
      if (installations.length < 100) break;
    }
    throw problem("Check that the Catervas GitHub App has access to " + repository + " under " + owner + ".");
  }

  async add(group: string, input: z.infer<typeof ReviewInput>) {
    const target = JSON.stringify([group, input.repository.toLowerCase(), input.branch]);
    if (this.changing.has(target)) throw problem("Another rule change for this branch is in progress.");
    this.changing.add(target);
    try {
      const rule: Rule = { ...input, id: newId("review"), accountId: this.store.getGroup(group)?.spec.github?.accountId ?? "",
        agent: "", status: "Waiting for the first review.", reviewed: {} };
      const { api, profile } = this.context(group, rule);
      rule.agent = profile.agent;
      if (this.read(group).some(r => r.repository.toLowerCase() === rule.repository.toLowerCase() && r.branch === rule.branch)) {
        throw problem("This branch already has a rule. Remove that rule first.");
      }
      if (rule.mode === "local") {
        this.modelKey(rule);
        await this.checkLocalAccess(rule.accountId, rule.repository);
      }
      const branch = await api("/branches/" + encodeURIComponent(rule.branch));
      if (branch.name !== rule.branch) throw problem("Choose the exact target branch in this repository.");
      this.context(group, rule);
      if (rule.mode === "actions") {
        rule.proposal = await proposeWorkflow(api, rule.id, profile, false);
        rule.status = "Merge the setup pull request to start reviews.";
      }
      this.save(group, rule);
      if (rule.mode === "local") void this.tick(group, rule);
      return this.settings(group);
    } finally {
      this.changing.delete(target);
    }
  }

  async change(group: string, id: string, action: "remove" | "retry") {
    const rule = this.read(group).find(r => r.id === id);
    if (!rule) throw problem("This rule no longer exists.");
    if (action === "retry") {
      if (this.busy.has(id)) throw problem("This review is still in progress.");
      rule.reviewed = Object.fromEntries(Object.entries(rule.reviewed).filter(([, value]) => !value.startsWith("error:")));
      this.save(group, rule);
      void this.tick(group, rule);
    } else if (rule.mode === "local") {
      this.save(group, rule, true);
    } else {
      if (this.busy.has(id) || rule.removing) throw problem("This rule already has a change in progress.");
      this.busy.add(id);
      try {
        const { api, profile } = this.context(group, rule);
        if (rule.proposal) {
          const pr = await api("/pulls/" + rule.proposal.number);
          if (pr.state === "open") throw problem("Close the setup pull request on GitHub first.");
          if (!pr.merged) {
            this.save(group, rule, true);
            return this.settings(group);
          }
        }
        rule.proposal = await proposeWorkflow(api, rule.id, profile, true);
        rule.removing = true;
        rule.status = "Reviews continue until you merge the removal pull request.";
        this.save(group, rule);
      } finally {
        this.busy.delete(id);
      }
    }
    return this.settings(group);
  }

  private async hosted(group: string, rule: Rule, api: ReviewApi) {
    if (rule.proposal) {
      const pr = await api("/pulls/" + rule.proposal.number);
      if (pr.state === "open") return;
      if (Boolean(pr.merged) === Boolean(rule.removing)) {
        this.save(group, rule, true);
        return;
      }
      delete rule.proposal;
      delete rule.removing;
      rule.status = "GitHub Actions is ready.";
      this.save(group, rule);
    }
    const file = workflowPath(rule.id).split("/").pop();
    const runs = await api("/actions/workflows/" + file + "/runs?per_page=1&exclude_pull_requests=true");
    const last = runs.workflow_runs?.[0];
    rule.status = last ? "GitHub Actions · " + (last.conclusion ?? last.status) + " · " + last.created_at : "Waiting for a change on GitHub.";
    this.save(group, rule);
  }

  private async tick(group: string, rule: Rule) {
    if (this.closed || this.busy.has(rule.id)) return;
    this.busy.add(rule.id);
    const active = () => !this.closed && this.read(group).some(r => r.id === rule.id) &&
      this.store.getGroup(group)?.spec.github?.accountId === rule.accountId &&
      this.store.getGroup(group)?.spec.repositories?.includes(rule.repository) === true &&
      this.store.getAgent(rule.agentId)?.spec.group?.groupId === group;
    try {
      const { api, profile } = this.context(group, rule);
      if (rule.mode === "actions") return await this.hosted(group, rule, api);
      const actor = this.github.account(rule.accountId).login;
      const open = new Set<string>();
      let count = 0;
      for (let page = 1; ; page++) {
        const pulls = await api("/pulls?state=open&base=" + encodeURIComponent(rule.branch) + "&per_page=100&page=" + page);
        for (const pull of pulls) {
          if (!active()) return;
          if (pull.base.ref !== rule.branch) continue;
          const revision = pull.head.sha + ":" + pull.base.sha + reviewInputs.purpose(pull).tag;
          open.add(String(pull.number));
          if ([revision, "error:" + revision].includes(rule.reviewed[pull.number] ?? "")) continue;
          if (++count > 5) return;
          rule.status = "Review in progress for #" + pull.number + ".";
          this.save(group, rule);
          try {
            rule.status = await runReview(profile, pull.number, pull.head.sha, api,
              prompt => askReviewer(profile, this.modelKey(rule), prompt, this.http), active, actor);
            if (rule.status.startsWith("Cancelled") || rule.status.startsWith("Skipped")) continue;
            rule.reviewed[pull.number] = revision;
          } catch (error) {
            rule.reviewed[pull.number] = "error:" + revision;
            rule.status = "Review incomplete for #" + pull.number + ". " + this.message(error);
          }
          if (!active()) return;
          this.save(group, rule);
        }
        if (pulls.length < 100) break;
      }
      for (const number of Object.keys(rule.reviewed)) if (!open.has(number)) delete rule.reviewed[number];
      if (active()) this.save(group, rule);
    } catch (error) {
      if (!this.closed && this.read(group).some(r => r.id === rule.id)) {
        rule.status = this.message(error);
        this.save(group, rule);
      }
    } finally {
      this.busy.delete(rule.id);
    }
  }

  private message(error: unknown) {
    if (error instanceof CatervasError) return error.message;
    if (error instanceof Error && /^(The model |GitHub |Review needs |The changes exceed )/.test(error.message)) return error.message;
    return "Check the model, account and repository access, then retry.";
  }
}
