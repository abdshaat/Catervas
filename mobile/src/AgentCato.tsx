import { phone } from "./app";
import { Cato } from "./drawings";
import { usePart } from "./phone";
import { useWorkspaceColour } from "./theme";

/** An agent's own mark: its body shows the agent's program, and its tuft the workspace. */
export function AgentCato({ id, size = 30 }: { id: string; size?: number }) {
  const agent = usePart(phone, (state) => state.agents.find((each) => each.id === id));
  const group = usePart(phone, (state) => state.groups.find((each) => each.id === agent?.groupId));
  const tuft = useWorkspaceColour(group?.colour);
  return <Cato size={size} program={agent?.program ?? ""} {...(group && { tuft })} />;
}
