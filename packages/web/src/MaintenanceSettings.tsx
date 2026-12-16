import { CirclePause, CirclePlay, Plus, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { MaintenancePolicy, ReleaseRights } from "@catervas/core";
import type { GroupView, HealthStatus, MaintainedApplication } from "@catervas/daemon";
import { Section } from "./Settings";
import { store } from "./store";
import { Button, FIELD } from "./ui";

/** The day groups a person picks from, as the workspace's jobs name them (0 is Sunday). */
const DAYS: { label: string; days: number[] }[] = [
  { label: "Every day", days: [0, 1, 2, 3, 4, 5, 6] },
  { label: "Weekdays", days: [1, 2, 3, 4, 5] },
  { label: "Weekends", days: [0, 6] },
];

const RIGHTS: { value: ReleaseRights; label: string }[] = [
  { value: "none", label: "Report only, change nothing" },
  { value: "pull-request", label: "Open a tested pull request" },
  { value: "deploy-test", label: "Deploy to the test environment" },
];

interface Target {
  metric: string;
  baseline: string;
  goal: string;
  direction: "down" | "up";
}

interface Draft {
  environment: string;
  releaseId: string;
  healthUrl: string;
  days: number;
  timed: boolean;
  time: string;
  everyMinutes: string;
  journeys: string;
  allowedFixes: string;
  allowedEnhancements: string;
  targets: Target[];
  budget: string;
  releaseRights: ReleaseRights;
  stopConditions: string;
}

const lines = (text: string) => text.split("\n").map((each) => each.trim()).filter(Boolean);

function draftOf(app: MaintainedApplication): Draft {
  const policy = app.policy;
  const days = policy ? DAYS.findIndex((each) => each.days.join() === policy.schedule.days.join()) : 0;
  const budget = policy ? policy.budgetCents : app.defaults.budgetCents;
  return {
    environment: policy?.environment ?? "test",
    // After a verified rollout the test environment runs its commit, so a changed policy names that one by default.
    releaseId: app.health?.expectedRelease ?? policy?.releaseId ?? app.releases[0] ?? "",
    healthUrl: policy?.healthUrl ?? "",
    days: days === -1 ? 0 : days,
    timed: policy ? policy.schedule.time !== undefined : false,
    time: policy?.schedule.time ?? "07:00",
    everyMinutes: String(policy?.schedule.everyMinutes ?? 15),
    journeys: (policy?.journeys ?? app.defaults.journeys).join("\n"),
    allowedFixes: (policy?.allowedFixes ?? []).join("\n"),
    allowedEnhancements: (policy?.allowedEnhancements ?? []).join("\n"),
    targets: (policy?.targets ?? []).map((each) => ({ metric: each.metric, baseline: String(each.baseline), goal: String(each.goal), direction: each.direction })),
    budget: budget === null ? "" : (budget / 100).toFixed(2),
    releaseRights: policy?.releaseRights ?? app.defaults.releaseRights,
    stopConditions: (policy?.stopConditions ?? []).join("\n"),
  };
}

/** What the form sends. A target's name comes from its words, so that the person never types an id. */
function bodyOf(app: MaintainedApplication, draft: Draft): Record<string, unknown> {
  const slug = (text: string, index: number) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || `target-${index + 1}`;
  return {
    applicationId: app.applicationId,
    environment: draft.environment,
    releaseId: draft.releaseId,
    healthUrl: draft.healthUrl,
    schedule: { days: DAYS[draft.days]!.days, ...(draft.timed ? { time: draft.time } : { everyMinutes: Number(draft.everyMinutes) }) },
    journeys: lines(draft.journeys),
    allowedFixes: lines(draft.allowedFixes),
    allowedEnhancements: lines(draft.allowedEnhancements),
    targets: draft.targets
      .filter((each) => each.metric.trim())
      .map((each, index) => ({ id: slug(each.metric, index), metric: each.metric.trim(), baseline: Number(each.baseline), goal: Number(each.goal), direction: each.direction })),
    budgetCents: draft.budget.trim() === "" ? null : Math.round(Number(draft.budget) * 100),
    releaseRights: draft.releaseRights,
    stopConditions: lines(draft.stopConditions),
  };
}

function approvedLine(policy: MaintenancePolicy, lastCheckAt: number | null): string {
  const when = new Date(policy.approvedAt).toLocaleString();
  const check = lastCheckAt ? `The last health check passed on ${new Date(lastCheckAt).toLocaleString()}.` : "No health check ran yet.";
  return `Revision ${policy.revision}, approved on ${when}. ${check}`;
}

const when = (at: number) => new Date(at).toLocaleString();
const checkWords = (count: number) => (count === 1 ? "1 scheduled check" : `${count} scheduled checks`);

/** The words for a symptom that a health check found, from its fixed name. */
function symptomWords(symptom: string): string {
  if (symptom === "unreachable") return "The health address gave no answer";
  if (symptom === "unexpected-release") return "It runs another release than the policy names";
  const status = symptom.match(/^(health|journey)-status-(\dxx)(?:: (.*))?$/);
  if (status) return status[1] === "health" ? `The health address answered with a ${status[2]} status` : `The journey "${status[3]}" answered with a ${status[2]} status`;
  const journey = symptom.match(/^journey-unreachable: (.*)$/);
  if (journey) return `The journey "${journey[1]}" gave no answer`;
  if (symptom === "rollout-failed") return "A rollout to the test environment failed its check";
  return symptom;
}

/**
 * How the health checks of one application stand (card kcard_1fe3900834): the release it says it runs, the last
 * success, the checks that did not run, the incidents, and Stop.
 */
function HealthPanel({ health, policy, onStop, busy }: { health: HealthStatus; policy: MaintenancePolicy; onStop: (stopped: boolean) => void; busy: boolean }) {
  const stopped = health.stoppedAt !== null;
  const hold = health.hold ?? null;
  const lastVerified = (health.deployments ?? []).find((each) => each.state === "verified") ?? null;
  // A change whose rollout Catervas verified is live on the test environment; every other one is a pull request only.
  const live = new Set((health.deployments ?? []).filter((each) => each.state === "verified" && each.change).map((each) => each.change!.id));
  const open = health.incidents.filter((each) => each.state === "open");
  const recovered = health.incidents.filter((each) => each.state === "recovered").slice(0, 3);
  const minutes = policy.schedule.everyMinutes;
  const every = minutes ? (minutes === 1 ? "every minute" : `every ${minutes} minutes`) : `at ${policy.schedule.time}`;
  return (
    <div className="space-y-2 rounded-lg border border-line p-3" aria-label="Health checks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px]">
          <span className="font-medium">Health checks</span>{" "}
          {stopped ? <span className="text-fail-ink">stopped on {when(health.stoppedAt!)}. Nothing is checked.</span> : health.jobOn ? <span className="text-ink-2">run {every}.</span> : <span className="text-wait-ink">are switched off on the Schedule.</span>}
        </p>
        <Button variant="plain" disabled={busy} onClick={() => onStop(!stopped)}>
          {stopped ? <CirclePlay size={14} aria-hidden /> : <CirclePause size={14} aria-hidden />} {stopped ? "Resume" : "Stop"}
        </Button>
      </div>
      {hold && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line p-2 text-[13px] text-fail-ink">
          <p>
            The rollout of <span className="font-mono">{hold.commit.slice(0, 12)}</span> failed on {when(hold.endedAt ?? hold.startedAt)}. Cato writes nothing more, except a rollback to{" "}
            <span className="font-mono">{hold.previous.slice(0, 12)}</span>, the release before.
          </p>
          {!stopped && (
            <Button variant="plain" disabled={busy} onClick={() => onStop(false)}>
              <CirclePlay size={14} aria-hidden /> Resume
            </Button>
          )}
        </div>
      )}
      <dl className="grid gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[max-content_1fr]">
        <dt className="text-ink-3">Last verified rollout</dt>
        <dd>{lastVerified ? <><span className="font-mono">{lastVerified.commit.slice(0, 12)}</span> on {when(lastVerified.endedAt ?? lastVerified.startedAt)}</> : "None yet."}</dd>
        <dt className="text-ink-3">Release it runs</dt>
        <dd>{health.release ? <span className="font-mono">{health.release.slice(0, 12)}</span> : "Not known yet: no answer named a release."}</dd>
        <dt className="text-ink-3">Last success</dt>
        <dd>{health.lastSuccessAt ? when(health.lastSuccessAt) : "No check passed yet."}</dd>
        <dt className="text-ink-3">Last check</dt>
        <dd>{health.lastCheck ? `${health.lastCheck.outcome === "passed" ? "Passed" : "Failed"} on ${when(health.lastCheck.at)}. ${health.lastCheck.summary}` : "No check ran yet."}</dd>
      </dl>
      {health.overdue && (
        <p role="status" className="text-[13px] text-wait-ink">
          {checkWords(health.overdue.count)} did not run since {when(health.overdue.from)}. The next check keeps this gap in the record.
        </p>
      )}
      {health.gaps.length > 0 && (
        <div className="text-[13px]">
          <p className="font-medium">Checks that did not run</p>
          <ul className="list-disc pl-5 text-ink-2">
            {health.gaps.slice(0, 3).map((gap) => (
              <li key={gap.id}>
                {checkWords(gap.missed?.count ?? 1)}, from {when(gap.missed?.from ?? gap.slotAt)} to {when(gap.missed?.to ?? gap.slotAt)}.
              </li>
            ))}
          </ul>
        </div>
      )}
      {(open.length > 0 || recovered.length > 0) && (
        <div className="text-[13px]">
          <p className="font-medium">Incidents</p>
          <ul className="space-y-1">
            {[...open, ...recovered].map((incident) => (
              <li key={incident.id} className={incident.state === "open" ? "text-fail-ink" : "text-ink-2"}>
                {incident.state === "open" ? "Open" : "Recovered"}: {symptomWords(incident.symptom)}, on release <span className="font-mono">{incident.release.slice(0, 12)}</span>.{" "}
                {incident.count === 1 ? "1 failed check" : `${incident.count} failed checks`}, first on {when(incident.firstAt)}, last on {when(incident.lastAt)}.
              </li>
            ))}
          </ul>
        </div>
      )}
      {(health.repairs ?? []).length > 0 && (
        <div className="text-[13px]">
          <p className="font-medium">Repairs</p>
          <ul className="space-y-1 text-ink-2">
            {health.repairs.slice(0, 5).map((repair) => (
              <li key={repair.id}>
                {symptomWords(repair.symptom)}, under the fix "{repair.scope}": {repairWords(repair, live.has(repair.id))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(health.deployments ?? []).length > 0 && (
        <div className="text-[13px]">
          <p className="font-medium">Rollouts</p>
          <ul className="space-y-1 text-ink-2">
            {health.deployments.slice(0, 5).map((deployment) => (
              <li key={deployment.id} className={deployment.state === "failed" ? "text-fail-ink" : undefined}>
                <span className="font-mono">{deployment.commit.slice(0, 12)}</span>, {deployment.purpose === "recovery" ? "a rollback to the release before" : `${deployment.change?.kind ?? "change"} from pull request ${deployment.change?.pullRequest ?? "?"}`}: {deploymentWords(deployment)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(health.improvements ?? []).length > 0 && (
        <div className="text-[13px]">
          <p className="font-medium">Improvements</p>
          <ul className="space-y-1 text-ink-2">
            {health.improvements.slice(0, 5).map((improvement) => (
              <li key={improvement.id}>
                {improvement.metric} ({improvement.direction === "down" ? "at most" : "at least"} {improvement.goal}): {improvementWords(improvement, live.has(improvement.id))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** How one repair stands, in plain words (card kcard_488bb74605). */
function repairWords(repair: HealthStatus["repairs"][number], live: boolean): string {
  if (repair.state === "reproducing") return "Cato is reproducing the fault.";
  if (repair.state === "repairing") return `Cato reproduced it and is fixing it, attempt ${repair.attempt} of ${repair.attemptLimit}.`;
  if (repair.state === "delivered") return `Tested pull request ${repair.pullRequest}. ${live ? "Its rollout to the test environment passed Catervas's check." : "It is not deployed yet."}`;
  if (repair.state === "unreproduced") return "The fault did not show in a clean copy, so nothing was released.";
  if (repair.state === "failed") return `No fix passed in ${repair.attemptLimit} attempts, so nothing was released.`;
  return repair.outcome ?? "Stopped. Nothing was released.";
}

/** How one rollout to the test environment stands, in plain words (card kcard_37a2fcc3ec). */
function deploymentWords(deployment: HealthStatus["deployments"][number]): string {
  if (deployment.state === "deploying") return `Cato is rolling it out to ${deployment.environment}, and Catervas has not verified it yet.`;
  if (deployment.state === "verified") return `Catervas verified it on ${deployment.environment} on ${when(deployment.endedAt ?? deployment.startedAt)}.`;
  return deployment.outcome ?? "It failed its check.";
}

/** How one improvement against a target stands, in plain words (card kcard_9871f621fb). */
function improvementWords(improvement: HealthStatus["improvements"][number], live: boolean): string {
  if (improvement.state === "waiting") return "Cato has a card for it and has not started yet.";
  if (improvement.state === "measuring") return `Cato is measuring the release, under the enhancement "${improvement.scope}".`;
  if (improvement.state === "improving") return `The release measured ${improvement.baseline}. Cato is improving it, attempt ${improvement.attempt} of ${improvement.attemptLimit}.`;
  if (improvement.state === "delivered") return `${improvement.baseline} became ${improvement.outcome} with the same results. Tested pull request ${improvement.pullRequest}. ${live ? "Its rollout to the test environment passed Catervas's check." : "It is not deployed yet."}`;
  if (improvement.state === "met") return `The release already measured ${improvement.baseline}, so nothing changed.`;
  return improvement.ended ?? "Ended. Nothing was released.";
}

/**
 * The maintenance policy of each application that a software factory run delivered (MVP epic, card kcard_39a2f74f2d).
 * A person approves here what Catervas may check and change on the test environment. The section shows only when
 * the workspace has a delivered application.
 */
export function MaintenanceSection({ group }: { group: GroupView }) {
  const [apps, setApps] = useState<MaintainedApplication[]>([]);
  const [chosen, setChosen] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void store.maintenance(group.id).then((list) => {
      if (!live) return;
      setApps(list);
      setChosen(0);
      setDraft(list[0] ? draftOf(list[0]) : null);
    });
    return () => {
      live = false;
    };
  }, [group.id]);

  const app = apps[chosen];
  if (!app || !draft) return null;
  const change = (part: Partial<Draft>) => setDraft({ ...draft, ...part });
  const id = (name: string) => `maintenance-${name}-${group.id}`;

  const approve = async () => {
    setBusy(true);
    setMessage(null);
    const answer = await store.approveMaintenancePolicy(group.id, bodyOf(app, draft));
    setBusy(false);
    if ("error" in answer) return setMessage({ error: true, text: answer.error });
    const fresh = await store.maintenance(group.id);
    const next = fresh.length > 0 ? fresh : apps.map((each, index) => (index === chosen ? { ...each, policy: answer.policy } : each));
    setApps(next);
    setDraft(draftOf(next[chosen]!));
    setMessage({ error: false, text: `Approved as revision ${answer.policy.revision}.` });
  };

  const stop = async (stopped: boolean) => {
    setBusy(true);
    setMessage(null);
    const problem = await store.stopHealthChecks(group.id, app.applicationId, stopped);
    const list = await store.maintenance(group.id);
    setBusy(false);
    if (list.length > 0) setApps(list);
    setMessage(problem ? { error: true, text: problem.error } : { error: false, text: stopped ? "The health checks are stopped." : "The health checks run again." });
  };

  const area = (name: keyof Draft, label: string, hint: string) => (
    <div className="space-y-1">
      <label htmlFor={id(name)} className="text-[13px] font-medium">
        {label}
      </label>
      <p className="text-[12px] text-ink-3">{hint}</p>
      <textarea id={id(name)} rows={3} value={draft[name] as string} onChange={(event) => change({ [name]: event.target.value })} className={`${FIELD} w-full`} />
    </div>
  );

  return (
    <Section
      title="Maintenance"
      icon={<ShieldCheck size={15} aria-hidden />}
      hint="What Catervas may check and change after delivery."
      info="Catervas looks after a delivered application only under the policy you approve here. It works on the one test environment you name, never on production, and only on the release you choose. A change outside the fixes and enhancements you list stays a proposal for you."
    >
      <div className="space-y-4">
        {apps.length > 1 && (
          <select
            aria-label="Application"
            value={chosen}
            onChange={(event) => {
              const index = Number(event.target.value);
              setChosen(index);
              setDraft(draftOf(apps[index]!));
              setMessage(null);
            }}
            className={`${FIELD} w-auto`}
          >
            {apps.map((each, index) => (
              <option key={each.applicationId} value={index}>
                {each.title}
              </option>
            ))}
          </select>
        )}
        <p className="text-[13px] text-ink-2">
          <span className="font-medium">{app.title}</span>. {app.policy ? approvedLine(app.policy, app.lastCheckAt) : "No policy is approved yet, so Catervas checks and changes nothing."}
        </p>
        {app.policy && app.health && <HealthPanel health={app.health} policy={app.policy} busy={busy} onStop={(stopped) => void stop(stopped)} />}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={id("environment")} className="text-[13px] font-medium">
              Environment
            </label>
            <input id={id("environment")} value={draft.environment} maxLength={100} onChange={(event) => change({ environment: event.target.value })} className={`${FIELD} w-full`} />
          </div>
          <div className="space-y-1">
            <label htmlFor={id("release")} className="text-[13px] font-medium">
              Release that runs there
            </label>
            <select id={id("release")} value={draft.releaseId} onChange={(event) => change({ releaseId: event.target.value })} className={`${FIELD} w-full`}>
              {app.releases.map((each) => (
                <option key={each} value={each}>
                  {each.slice(0, 12)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor={id("health")} className="text-[13px] font-medium">
              Health address
            </label>
            <input
              id={id("health")}
              type="url"
              placeholder="https://test.example.com/health"
              value={draft.healthUrl}
              onChange={(event) => change({ healthUrl: event.target.value })}
              className={`${FIELD} w-full`}
            />
          </div>
        </div>

        <fieldset className="space-y-1">
          <legend className="text-[13px] font-medium">Health checks</legend>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Days" value={draft.days} onChange={(event) => change({ days: Number(event.target.value) })} className={`${FIELD} w-auto shrink-0`}>
              {DAYS.map((each, index) => (
                <option key={each.label} value={index}>
                  {each.label}
                </option>
              ))}
            </select>
            <select aria-label="How often" value={draft.timed ? "time" : "minutes"} onChange={(event) => change({ timed: event.target.value === "time" })} className={`${FIELD} w-auto shrink-0`}>
              <option value="minutes">every few minutes</option>
              <option value="time">once, at a time</option>
            </select>
            {draft.timed ? (
              <input aria-label="Time" type="time" value={draft.time} onChange={(event) => change({ time: event.target.value })} className={`${FIELD} w-auto shrink-0`} />
            ) : (
              <label className="flex items-center gap-1 text-[13px]">
                every
                <input aria-label="Minutes between checks" type="number" min={1} max={720} value={draft.everyMinutes} onChange={(event) => change({ everyMinutes: event.target.value })} className={`${FIELD} w-20 shrink-0`} />
                minutes
              </label>
            )}
          </div>
        </fieldset>

        {area("journeys", "Journeys to test", "One on each line. Left empty, the tests of the approved run.")}
        {area("allowedFixes", "Fixes Catervas may make", "One kind of fault on each line, such as \"failed sign-in\".")}
        {area("allowedEnhancements", "Enhancements Catervas may make", "One on each line. Anything else stays a proposal for you.")}

        <fieldset className="space-y-2">
          <legend className="text-[13px] font-medium">Measurable targets</legend>
          {draft.targets.map((target, index) => {
            const set = (part: Partial<Target>) => change({ targets: draft.targets.map((each, at) => (at === index ? { ...each, ...part } : each)) });
            return (
              <div key={index} className="flex flex-wrap items-center gap-2">
                <input aria-label="What is measured" placeholder="List requests for 50 expenses" value={target.metric} onChange={(event) => set({ metric: event.target.value })} className={`${FIELD} min-w-48 flex-1`} />
                <input aria-label="Now" placeholder="Now" type="number" value={target.baseline} onChange={(event) => set({ baseline: event.target.value })} className={`${FIELD} w-20 shrink-0`} />
                <select aria-label="Better is" value={target.direction} onChange={(event) => set({ direction: event.target.value as Target["direction"] })} className={`${FIELD} w-auto shrink-0`}>
                  <option value="down">down to</option>
                  <option value="up">up to</option>
                </select>
                <input aria-label="Goal" placeholder="Goal" type="number" value={target.goal} onChange={(event) => set({ goal: event.target.value })} className={`${FIELD} w-20 shrink-0`} />
                <Button variant="plain" aria-label="Remove target" onClick={() => change({ targets: draft.targets.filter((_, at) => at !== index) })}>
                  <X size={14} aria-hidden />
                </Button>
              </div>
            );
          })}
          <Button variant="plain" onClick={() => change({ targets: [...draft.targets, { metric: "", baseline: "", goal: "", direction: "down" }] })}>
            <Plus size={14} aria-hidden /> Add target
          </Button>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={id("budget")} className="text-[13px] font-medium">
              Budget in US dollars
            </label>
            <input id={id("budget")} type="number" min={0} step="0.01" placeholder="No limit" value={draft.budget} onChange={(event) => change({ budget: event.target.value })} className={`${FIELD} w-full`} />
          </div>
          <div className="space-y-1">
            <label htmlFor={id("rights")} className="text-[13px] font-medium">
              Release rights
            </label>
            <select id={id("rights")} value={draft.releaseRights} onChange={(event) => change({ releaseRights: event.target.value as ReleaseRights })} className={`${FIELD} w-full`}>
              {RIGHTS.map((each) => (
                <option key={each.value} value={each.value}>
                  {each.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {area("stopConditions", "Stop when", "One condition on each line, such as \"a deployment check fails\".")}

        <div className="flex items-center gap-3">
          <Button variant="primary" disabled={busy} onClick={() => void approve()}>
            Approve policy
          </Button>
          {message && (
            <p role={message.error ? "alert" : "status"} className={`text-[13px] ${message.error ? "text-fail-ink" : "text-ink-2"}`}>
              {message.text}
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}
