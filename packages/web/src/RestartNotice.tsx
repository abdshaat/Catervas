import { useEffect, useRef } from "react";
import type { AgentView } from "@catervas/daemon";
import { waitingWords } from "./restartWords";
import { store, useCatervas } from "./store";
import { Button } from "./ui";

/** Above every page of an agent: a change that it takes only at its next start. */
export function RestartNotice({ agent }: { agent: AgentView }) {
  const words = waitingWords(agent);
  if (words === null) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-wait-soft px-4 py-2 text-[13px] md:px-5">
      <span className="min-w-0 flex-1 basis-52 text-pretty">{words}</span>
      <Button dense onClick={() => store.askRestart(agent.id)}>
        Restart now
      </Button>
    </div>
  );
}

/** The question before a restart that stops work. It opens only when the person asked for the restart. */
export function RestartDialog() {
  const { askingRestart } = useCatervas();
  return askingRestart === null ? null : <Question key={askingRestart.map((each) => each.agentId).join(" ")} asked={askingRestart} />;
}

function Question({ asked }: { asked: NonNullable<ReturnType<typeof useCatervas>["askingRestart"]> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="restart-title"
      onClose={() => store.answerRestart(false)}
      onClick={(event) => {
        // A click on the veil around the card closes it, as Escape does.
        if (event.target === dialog.current) dialog.current?.close();
      }}
      className="command m-0 mx-auto mt-[16vh] w-[min(460px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50 max-sm:mt-auto max-sm:mb-0 max-sm:w-full"
    >
      <div className="pop flex max-h-[70vh] flex-col !rounded-xl p-5 max-sm:!rounded-b-none">
        <h2 id="restart-title" className="text-[16px] leading-snug font-semibold text-balance [overflow-wrap:anywhere]">
          {asked.length === 1 ? asked[0]!.title : `Restart ${asked.length} agents in the middle of their work?`}
        </h2>
        <div className="mt-2 min-h-0 space-y-2 overflow-y-auto text-[13px] text-pretty text-ink-2 [overflow-wrap:anywhere]">
          {asked.map((each) => (
            <p key={each.agentId}>
              {asked.length > 1 && <strong className="font-medium text-ink">{each.name}: </strong>}
              {each.words}
            </p>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button onClick={() => dialog.current?.close()} autoFocus>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => store.answerRestart(true)}>
            Restart now
          </Button>
        </div>
      </div>
    </dialog>
  );
}
