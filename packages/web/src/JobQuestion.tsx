import { useState } from "react";
import type { AgentView, PendingPermission } from "@catervas/daemon";
import { jobQuestionParts, questionAbout } from "./jobAnswers";
import { store } from "./store";
import { Button, onSinglePress, orderedAnswers } from "./ui";

/**
 * A job's question to the person, with its answers. Ask for changes opens a
 * box for saying what to change, which the agent is then told.
 */
export function JobQuestion({ agent, question }: { agent: Pick<AgentView, "id" | "name">; question: Pick<PendingPermission, "id" | "tool" | "options"> }) {
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState("");
  const parts = jobQuestionParts(question.tool);
  const field = `job-note-${question.id}`;
  return (
    <div className="text-[13px]">
      <p className="text-ink-2">
        <span className="font-medium text-ink">{agent.name}</span> asks you{questionAbout(parts)}:
      </p>
      <p className="mt-1 text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{parts.question}</p>
      {parts.reported && (
        <p className="mt-2 max-h-48 overflow-auto rounded-md bg-sunken px-3 py-2 text-pretty whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">
          {parts.reported}
        </p>
      )}
      {changing ? (
        <form
          className="mt-2.5 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void store.answer(agent.id, question.id, "changes", note.trim());
          }}
        >
          <label htmlFor={field} className="block text-[12px] text-ink-2">
            What should {agent.name} change?
          </label>
          <textarea
            id={field}
            className="field min-h-20 w-full"
            value={note}
            autoFocus
            maxLength={4000}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" type="submit" disabled={note.trim() === ""}>
              Send back for changes
            </Button>
            <Button variant="quiet" type="button" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {orderedAnswers(question.options).map(({ option, variant }) => (
            <Button
              key={option.id}
              variant={variant}
              onClick={onSinglePress(() => (option.id === "changes" ? setChanging(true) : void store.answer(agent.id, question.id, option.id)))}
            >
              {option.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
