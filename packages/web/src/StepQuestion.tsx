import type { ReactNode } from "react";
import type { AgentView } from "@catervas/daemon";
import { AskedStep } from "./AskedStep";
import { store } from "./store";
import { Button, onSinglePress, orderedAnswers } from "./ui";

/**
 * A step of a run that waits for the person's Yes, answered in place on the Schedule and the Loops tab. `children` are
 * further buttons, at the end of the line of answers.
 */
export function StepQuestion({ agent, permission, children }: { agent: Pick<AgentView, "id" | "name">; permission: AgentView["pendingPermissions"][number]; children?: ReactNode }) {
  return (
    <div>
      <AskedStep permission={permission} className="max-h-60">
        <span className="font-medium">{agent.name}</span> wants to <span className="font-mono text-[12px]">{permission.tool}</span>
      </AskedStep>
      <div className="mt-2 flex flex-wrap gap-2">
        {orderedAnswers(permission.options).map(({ option, variant }) => (
          <Button key={option.id} variant={variant} className="max-w-full min-w-0" title={option.label} onClick={onSinglePress(() => void store.answer(agent.id, permission.id, option.id))}>
            <span className="truncate">{option.label}</span>
          </Button>
        ))}
        {children && <span className="ml-auto flex flex-wrap gap-1">{children}</span>}
      </div>
    </div>
  );
}
