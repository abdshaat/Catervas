import type { AgentView } from "@catervas/daemon";
import { store } from "./store";
import { Button, onSinglePress, orderedAnswers } from "./ui";

/** The answers to a step that waits for the person's yes. */
export function Answers({ agent, permission, dense }: { agent: Pick<AgentView, "id" | "name">; permission: Pick<AgentView["pendingPermissions"][number], "id" | "sessionId" | "options">; dense?: boolean }) {
  return orderedAnswers(permission.options).map(({ option, variant }) => (
    <Button key={option.id} variant={variant} dense={dense ?? false} className="max-w-full min-w-0" title={option.label} onClick={onSinglePress(() => void store.answer(agent.id, permission.id, option.id))}>
      <span className="truncate">{option.label}</span>
    </Button>
  ));
}
