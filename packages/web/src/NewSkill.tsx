import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "./Directory";
import { skillNameFrom } from "./skillLibrary";
import { store } from "./store";
import { Button, FIELD } from "./ui";

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {hint && <p className="text-[12px] text-ink-2">{hint}</p>}
      <div className="mt-1">{children}</div>
    </div>
  );
}

/**
 * The window in which a person writes a skill of their own. It goes to Catervas Skills, and `onAdded` gets its name.
 * What is wrong shows in this window, because the page behind it is dimmed.
 */
export function NewSkill({ intro, onAdded, onClose }: { intro: string; onAdded?: (name: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  // An open window puts the focus on Close, where the first space that the person types would close it.
  useEffect(() => first.current?.focus(), []);
  const name = skillNameFrom(typed);
  const nameless = typed.trim() !== "" && name === "";
  const aboutName = nameless ? "Write a name with letters or digits." : problem !== null && /\bnamed?\b/i.test(problem) ? problem : null;

  async function submit() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const refused = await store.addSkill({ name, description, body });
    setBusy(false);
    if (refused) return setProblem(refused.problem);
    onAdded?.(name);
    onClose();
  }

  // A box of spaces passes the browser's "required", so the trimmed text is what counts.
  const ready = name !== "" && description.trim() !== "" && body.trim() !== "" && !busy;

  return (
    <Modal label="Write a skill" onClose={onClose}>
      <h2 className="pr-8 text-[16px] font-semibold">Write a skill</h2>
      <p className="mt-1 pr-8 text-[13px] text-ink-2">{intro}</p>
      <form
        className="mt-4 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field id="skill-name" label="Name">
          <input
            ref={first}
            id="skill-name"
            value={typed}
            required
            autoComplete="off"
            spellCheck={false}
            placeholder="Code review"
            className={FIELD}
            aria-invalid={aboutName !== null}
            aria-describedby="skill-name-note"
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(null);
            }}
          />
          <p id="skill-name-note" role={aboutName !== null ? "alert" : undefined} className={`mt-1 text-[12px] ${aboutName !== null ? "text-fail-ink" : "text-ink-2"}`}>
            {aboutName ?? (name !== "" && name !== typed ? <>Catervas saves it as <code>{name}</code>.</> : "A few words. Catervas writes them in small letters with dashes.")}
          </p>
        </Field>
        <Field id="skill-description" label="When to use it" hint="One sentence. The agent reads this to decide whether the skill applies.">
          <input id="skill-description" value={description} required className={FIELD} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <Field id="skill-body" label="Instructions">
          <textarea id="skill-body" value={body} required rows={8} className={`${FIELD} font-mono text-[12px]`} onChange={(event) => setBody(event.target.value)} />
        </Field>
        {problem !== null && aboutName === null && <p role="alert" className="text-[12px] text-fail-ink">{problem}</p>}
        <div className="flex gap-2">
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!ready}>
            {busy ? "Adding…" : "Add skill"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
