import { useId, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import type { PermissionOption } from "@catervas/core";
import { store } from "./store";
import { Button, onSinglePress, orderedAnswers } from "./ui";

/** Whether an answer of the agent's program itself promises that the person can say what to do instead. */
const asksWhat = (option: PermissionOption) => option.kind.startsWith("reject") && /\btell\b/i.test(option.label);

/** The box takes more room than the answers did, so the page brings all of it into view. */
const intoView = (form: HTMLElement | null) => form?.scrollIntoView({ block: "nearest" });

/**
 * The answers to a step that waits for the person's yes. A no can carry words for the agent: what to do instead. In
 * the user test of 29 December 2026 a person had to say no, and then write a message that waited for the agent.
 */
export function Answers({ agent, permission, dense = false }: { agent: Pick<AgentView, "id" | "name">; permission: Pick<AgentView["pendingPermissions"][number], "id" | "sessionId" | "options">; dense?: boolean }) {
  const [saying, setSaying] = useState(false);
  const [note, setNote] = useState("");
  const field = useId();
  const answers = orderedAnswers(permission.options);
  const own = answers.find(({ option }) => asksWhat(option))?.option;
  // Without a thread, nobody reads the words.
  const no = permission.sessionId === null ? undefined : (own ?? answers.find(({ option }) => option.kind === "reject_once")?.option);
  if (saying && no) {
    return (
      <form
        ref={intoView}
        className="w-full scroll-mb-4 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void store.answer(agent.id, permission.id, no.id, note.trim() || undefined);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          setSaying(false);
        }}
      >
        <label htmlFor={field} className="block text-[13px] text-ink">
          What must {agent.name} do instead?
        </label>
        <textarea id={field} className="field min-h-20 w-full" value={note} autoFocus maxLength={4000} onChange={(event) => setNote(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit" dense={dense} disabled={note.trim() === "" && !own}>
            {note.trim() === "" && own ? "Say no" : "Say no and send"}
          </Button>
          <Button variant="quiet" type="button" dense={dense} onClick={() => setSaying(false)}>
            Back
          </Button>
        </div>
      </form>
    );
  }
  return (
    <>
      {answers.map(({ option, variant }) => (
        <Button key={option.id} variant={variant} dense={dense} className={`!h-auto max-w-full min-w-0 py-1 text-left !whitespace-normal pointer-coarse:min-h-11 ${dense ? "min-h-7" : "min-h-8"}`} title={option.label} onClick={onSinglePress(() => (no && option === own ? setSaying(true) : void store.answer(agent.id, permission.id, option.id)))}>
          {/* Never cut: the end of a long answer says what it allows. */}
          <span className="min-w-0 break-words">{option.label}</span>
        </Button>
      ))}
      {no && !own && (
        <Button variant="quiet" dense={dense} onClick={() => setSaying(true)}>
          No, and say why
        </Button>
      )}
    </>
  );
}
