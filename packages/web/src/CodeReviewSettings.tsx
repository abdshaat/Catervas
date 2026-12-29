import { useEffect, useRef, useState } from "react";
import { GitPullRequest, Monitor, Plus, Workflow } from "lucide-react";
import type { AgentView, GroupView, ReviewSettings } from "@catervas/daemon";
import { Chooser } from "./Chooser";
import { Section } from "./Settings";
import { Button, ConfirmButton, EmptyNote, FIELD } from "./ui";
import { call, store } from "./store";

const label = "flex min-w-0 flex-col gap-1 text-[13px] font-medium";
const hint = "text-[12px] text-ink-3";
const models = { openai: "gpt-5-mini", anthropic: "claude-haiku-5-5", google: "gemini-3.8-flash" };
function providerOf(agent?: AgentView) {
  if (agent?.harness.id === "claude-code") return "anthropic";
  if (agent?.harness.id === "gemini") return "google";
  return "openai";
}

export function CodeReviewSettings({ groups, agents, space }: { groups: GroupView[]; agents: AgentView[]; space: string | null }) {
  const [selected, select] = useState(space);
  const group = groups.find(g => g.id === selected) ?? groups[0];
  if (!group) return <EmptyNote>Create a workspace to assign a reviewer.</EmptyNote>;
  return <>
    <div className={label}>Workspace
      <Chooser label="Workspace" look="field" value={group.id} onChange={select}
        choices={groups.map(g => ({ value: g.id, name: g.name }))} />
    </div>
    <ReviewRules key={group.id} group={group} agents={agents.filter(a => group.members.includes(a.id) && !a.retired)} />
  </>;
}

function ReviewRules({ group, agents }: { group: GroupView; agents: AgentView[] }) {
  const route = "/api/groups/" + group.id + "/code-review";
  const [data, setData] = useState<ReviewSettings>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [repo, setRepo] = useState("");
  // A refresh can change the first repository. Never send a draft to a different one.
  const [drafts, setDrafts] = useState<Record<string, { branch: string; instructions: string }>>({});
  const [agentId, setAgent] = useState(agents[0]?.id ?? "");
  const [mode, setMode] = useState<"local" | "actions">("local");
  const [provider, setProvider] = useState<keyof typeof models>(providerOf(agents[0]));
  const [model, setModel] = useState(models[provider]);
  const pending = useRef(0);
  const repository = data?.repositories.includes(repo) ? repo : data?.repositories[0] ?? "";
  const { branch, instructions } = drafts[repository] ?? { branch: "", instructions: "" };
  function draft(branch: string, instructions: string) {
    setDrafts(all => ({ ...all, [repository]: { branch, instructions } }));
  }
  const agent = agents.find(a => a.id === agentId);

  useEffect(() => {
    if (busy) return;
    const load = async () => {
      const n = ++pending.current;
      try {
        const response = await call<ReviewSettings>("GET", route);
        if (n === pending.current) setData(response);
      } catch (e) {
        if (n === pending.current) setError((e as Error).message);
      }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => { pending.current++; clearInterval(timer); };
  }, [route, busy]);

  async function save(action?: "remove" | "retry", id?: string) {
    if (busy) return;
    pending.current++;
    setBusy(true);
    setError("");
    try {
      setData(await call<ReviewSettings>(action ? "PUT" : "POST", route, action ? { action, id } :
        { repository, agentId, branch, mode, model, provider, instructions }));
      if (!action) draft("", "");
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  const choose = (next: keyof typeof models) => {
    setProvider(next);
    setModel(models[next]);
  };
  const actions = mode === "actions";
  const duplicate = data?.rules.some(r => r.branch === branch.trim() && r.repository === repository);
  return <>
    <Section title="Review rules" icon={<GitPullRequest size={16} />} hint="Each rule covers pull requests into one branch. People decide when to merge.">
      {data?.rules.map(rule => <div key={rule.id} className="flex flex-wrap items-center gap-2 border-b border-line py-3 text-[13px] last:border-0">
        <div className="min-w-0 flex-1 basis-60 space-y-1 break-words">
          <div className="font-medium">{rule.repository} → <code>{rule.branch}</code></div>
          <p>{rule.agent} · {rule.mode === "local" ? "This computer" : "GitHub Actions"} · {rule.model}</p>
          <p className={hint}>{rule.status}</p>
          {rule.proposal && <a href={rule.proposal.url} target="_blank" rel="noreferrer" className="underline">Open pull request #{rule.proposal.number}</a>}
        </div>
        <div className="flex items-center gap-1">
          <Button dense disabled={busy} onClick={() => void save("retry", rule.id)}>{rule.mode === "local" ? "Retry" : "Refresh"}</Button>
        {!rule.removing && <ConfirmButton confirmLabel={rule.mode === "local" ? "Remove rule" : "Open removal PR"}
          question={rule.mode === "local" ? "Stop reviews for this branch?" : "Open a pull request to remove the workflow?"}
          onConfirm={() => void save("remove", rule.id)} dense>Remove</ConfirmButton>}
        </div>
      </div>)}
      <p className={hint} role="status">{!data && !error ? "Loading rules…" : data?.rules.length === 0 ? "No rules yet." : ""}</p>
    </Section>
    {data && (!data.repositories.length || !agents.length ?
      <EmptyNote>{!data.repositories.length ? "Connect a GitHub repository in this workspace first." : "Add an agent to this workspace first."}
        <Button className="ml-2" onClick={() => store.showGroup(group.id, "settings")}>Workspace settings</Button>
      </EmptyNote> :
      <Section title="New rule" icon={<Plus size={16} />}>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className={label}>Repository
              <Chooser label="Repository" look="field" value={repository} onChange={name => { setError(""); setRepo(name); }}
                choices={data.repositories.map(name => ({ value: name, name }))} />
            </div>
            <label className={label}>Target branch
              <input className={FIELD} value={branch} required maxLength={120} placeholder="development" onChange={e => draft(e.target.value, instructions)} />
            </label>
            <div className={label}>Agent
              <Chooser label="Agent" look="field" value={agentId} onChange={id => {
                setAgent(id);
                choose(providerOf(agents.find(a => a.id === id)));
              }} choices={agents.map(a => ({ value: a.id, name: a.name, agent: { id: a.id, name: a.name } }))} />
            </div>
            <div className={label}><label htmlFor="review-model">Review model</label>
              <div className="flex gap-1.5">
                <Chooser label="Model provider" look="field" className="!w-32 shrink-0" value={provider}
                  onChange={value => choose(value as keyof typeof models)}
                  choices={[{ value: "openai", name: "OpenAI" }, { value: "anthropic", name: "Anthropic" }, { value: "google", name: "Google" }]} />
                <input id="review-model" className={FIELD + " min-w-0"} value={model} required maxLength={100} onChange={e => setModel(e.target.value)} />
              </div>
            </div>
          </div>
          <label className={label}>Review instructions (optional)
            <textarea rows={2} className={FIELD} maxLength={2000} value={instructions} onChange={e => draft(branch, e.target.value)}
              placeholder="Check that each change to a workspace respects its access rules." />
          </label>
          <fieldset className="space-y-2">
            <legend className="text-[13px] font-medium">Where reviews run</legend>
            <div className="flex flex-wrap gap-4 text-[13px]">
              <label className="flex items-center gap-2"><input type="radio" name="location" checked={!actions} onChange={() => setMode("local")} /><Monitor size={15} />This computer</label>
              <label className="flex items-center gap-2"><input type="radio" name="location" checked={actions} onChange={() => setMode("actions")} /><Workflow size={15} />GitHub Actions</label>
            </div>
            <p className={hint}>{actions ?
              "GitHub runs reviews after you merge the workflow. Anyone who can read the workflow can read the agent name, model and review instructions." :
              "Catervas uses the agent’s API key from Model center. Personal subscriptions do not cover reviews. Reviews wait while this computer is offline. The GitHub App needs write access to Checks and Pull requests."}</p>
            {actions && <p className={hint}>Add <code className="break-all">CATERVAS_{provider.toUpperCase()}_KEY</code> to the repository’s Actions secrets before the merge. GitHub can charge for runner time.</p>}
            <p className={hint}>Warning: Check what you share and the cost. Both locations send the repository name, target branch, code, pull request text and linked issue excerpts to the model provider. Each review can cost money, even for a fork.</p>
          </fieldset>
          {duplicate && <p className={hint}>This branch already has a rule.</p>}
          <Button type="submit" variant="primary" disabled={busy || !agent || !branch.trim() || !model.trim() || duplicate}>
            {busy ? "Please wait…" : actions ? "Open setup pull request" : "Add rule"}
          </Button>
        </form>
      </Section>)}
    {error && <p role="alert" className="text-[13px] text-fail-ink">{error}</p>}
  </>;
}
