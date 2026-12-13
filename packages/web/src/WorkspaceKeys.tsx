import { KeyRound, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import type { GroupView } from "@catervas/daemon";
import { Panel } from "./Dashboard";
import { mayManagePeople, type Members } from "./people";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton, FIELD } from "./ui";
import { checkModelKey, dollars, keptKindWords, levelOf, monthName, parseLimit, shareUsed, spendingWords, TOKEN_NOTE, TOKEN_SPENDING, type Spending } from "./workspaceKeys";

/**
 * The "Spending" tab of a workspace in the cloud, once called "Model and spending". Where the host keeps a Model
 * center, its keys are there, in the workspace's Settings, and this tab shows only the spending. Otherwise the
 * workspace's agents use one model key, which an Owner
 * pastes once and which is never shown again, and spend against one monthly limit, which an Owner sets. Everyone in
 * the workspace sees whether a key is kept and how much of the month's limit is used; only an Owner changes them.
 */
export function WorkspaceKeysView({ group, people }: { group: GroupView; people: Members | undefined }) {
  const { keys, offers } = useCatervas();
  const held = keys[group.id];
  const [failed, setFailed] = useState(false);
  const read = () => {
    setFailed(false);
    void store.loadKeys(group.id).then((ok) => setFailed(!ok));
  };
  useEffect(read, [group.id]);
  const owner = mayManagePeople(people);
  if (!held) {
    return (
      <Panel title="Model key" icon={<KeyRound size={14} aria-hidden />}>
        {failed ? (
          <div className="flex flex-wrap items-center gap-3 px-4 py-5 text-[13px]">
            <p className="min-w-0 flex-1 text-ink-2">Catervas could not read the model key and spending of {group.name}.</p>
            <Button onClick={read}>Try again</Button>
          </div>
        ) : (
          <p className="px-4 py-5 text-[13px] text-ink-3">Reading the model key and spending of {group.name}…</p>
        )}
      </Panel>
    );
  }
  const savedBy = held.key.savedBy ? people?.members.find((member) => member.personId === held.key.savedBy)?.name : undefined;
  // Where the Model center keeps the keys, in the workspace's Settings, this tab shows only the spending.
  const keysHere = !offers.modelCenter;
  return (
    <div className="max-w-3xl space-y-4">
      {keysHere && (
      <Panel title="Model key" icon={<KeyRound size={14} aria-hidden />}>
        <div className="space-y-3 px-4 py-4 text-[13px]">
          {held.key.saved ? (
            <p className="text-ink-2">
              {keptKindWords(held.key.kind)} is saved
              {held.key.savedAt ? ` since ${new Date(held.key.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}` : ""}
              {savedBy ? `, by ${savedBy}` : ""}. Every agent here uses it. Nobody can see the key again, not even an Owner.
            </p>
          ) : (
            <p className="text-ink-2">
              No model key yet, so the agents here cannot answer. Catervas provides no AI model.{" "}
              {owner
                ? held.key.tokensOffered
                  ? "Paste an API key from console.anthropic.com, or a Claude subscription token from claude setup-token."
                  : "Paste a key from your model provider's account."
                : "Ask an Owner to add one."}
            </p>
          )}
          {held.key.tokensOffered && <p className="text-[12px] text-ink-3">{TOKEN_NOTE}</p>}
          {owner && <ModelKeyForm groupId={group.id} replacing={held.key.saved} tokens={held.key.tokensOffered === true} />}
        </div>
      </Panel>
      )}
      <Panel title="Spending" icon={<Wallet size={14} aria-hidden />}>
        <div className="space-y-3 px-4 py-4 text-[13px]">
          {held.key.saved && held.key.kind === "subscription-token" && <p className="text-ink-2">{TOKEN_SPENDING}</p>}
          <SpendingMeter spending={held.spending} />
          {owner ? (
            <LimitForm groupId={group.id} spending={held.spending} />
          ) : (
            <p className="text-[12px] text-ink-3">Only an Owner can change the limit.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}

/** Where an Owner pastes the key. The box is cleared once it is saved, so the key is never on the screen afterwards. */
function ModelKeyForm({ groupId, replacing, tokens }: { groupId: string; replacing: boolean; tokens: boolean }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  async function save() {
    const checked = checkModelKey(text);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    setSaving(true);
    const saved = await store.saveModelKey(groupId, checked.key);
    setSaving(false);
    if (saved) {
      setText("");
      // The host refuses a token where it takes none, so a saved key that begins as a token is one.
      setDone(checked.key.startsWith("sk-ant-oat") ? "The Claude subscription token is saved. It will not be shown again." : "The API key is saved. It will not be shown again.");
    }
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor={`model-key-${groupId}`} className="sr-only">
        {replacing ? "Replace the key" : "Model key"}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={`model-key-${groupId}`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} min-w-0 flex-1`}
          value={text}
          placeholder={tokens ? "API key or subscription token" : "Paste the key"}
          onChange={(event) => {
            setText(event.target.value);
            setDone(null);
            setProblem(null);
          }}
        />
        <Button variant="primary" type="submit" disabled={saving || text.trim() === ""} aria-busy={saving}>
          {saving ? "Saving…" : "Save the key"}
        </Button>
        {replacing && (
          <ConfirmButton
            confirmLabel="Remove the key"
            question="The agents in this workspace stop answering until a key is saved again."
            onConfirm={() => void store.forgetModelKey(groupId)}
          >
            Remove
          </ConfirmButton>
        )}
      </div>
      {problem && (
        <p role="alert" className="text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
      {done && (
        <p role="status" className="text-[12px] text-run-ink">
          {done}
        </p>
      )}
    </form>
  );
}

/** The month's spending: a bar against the limit, and the same in words, so that nothing rests on colour alone. */
export function SpendingMeter({ spending }: { spending: Spending }) {
  const share = shareUsed(spending);
  const level = levelOf(spending);
  // Four fifths is amber and the limit reached is red, so that the two are told apart at a glance.
  const bar = level === "reached" ? "bg-fail" : level === "near" ? "bg-brand" : "bg-run";
  return (
    <div className="space-y-2">
      <p className="text-[12px] font-medium text-ink-3">{monthName(spending.month)}</p>
      {share !== null && (
        <div
          role="meter"
          aria-label="Share of the monthly limit used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          className="h-2 overflow-hidden rounded-full bg-active"
        >
          <div className={`h-full ${bar}`} style={{ width: `${Math.max(2, share * 100)}%` }} />
        </div>
      )}
      <p className={level === "reached" ? "font-medium text-fail-ink" : level === "near" ? "font-medium text-ink" : "text-ink-2"}>{spendingWords(spending)}</p>
      {!spending.priced && (
        <p className="text-[12px] text-ink-3">This Catervas has no prices for the models yet, so what the agents use cannot be counted in money.</p>
      )}
      <p className="text-[12px] text-ink-3">
        {spending.calls.toLocaleString("en-US")} {spending.calls === 1 ? "call" : "calls"} to the model this month.
      </p>
    </div>
  );
}

/** Where an Owner sets the monthly limit in dollars. Leaving it empty takes the limit away. */
function LimitForm({ groupId, spending }: { groupId: string; spending: Spending }) {
  const [text, setText] = useState(spending.limitUsd === null ? "" : String(spending.limitUsd));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(spending.limitUsd === null ? "" : String(spending.limitUsd)), [spending.limitUsd]);
  async function save() {
    const parsed = parseLimit(text);
    if (!parsed.ok) return setProblem(parsed.problem);
    setProblem(null);
    setSaving(true);
    await store.setSpendingLimit(groupId, parsed.limitUsd);
    setSaving(false);
  }
  const unchanged = text.trim() === (spending.limitUsd === null ? "" : String(spending.limitUsd));
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor={`limit-${groupId}`} className="block text-[12px] font-medium text-ink-2">
        Monthly limit, in US dollars
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={`limit-${groupId}`}
          inputMode="decimal"
          className={`${FIELD} w-40`}
          value={text}
          placeholder="No limit"
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
          }}
        />
        <Button type="submit" disabled={saving || unchanged} aria-busy={saving}>
          {saving ? "Saving…" : "Save the limit"}
        </Button>
      </div>
      <p className="text-[12px] text-ink-3">
        Owners are told at four fifths of the limit{spending.limitUsd !== null ? ` (${dollars(spending.limitUsd * 0.8)})` : ""}. At the limit the agents stop using the model until an Owner raises it or the month ends.
      </p>
      {problem && (
        <p role="alert" className="text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
    </form>
  );
}
