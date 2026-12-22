import type { AgentView } from "@catervas/daemon";
import { ServiceLogo } from "./Catalog";
import { Directory, RowGrid, Shelf } from "./Directory";
import { DIRECTORY_CATEGORIES, connectedRows, type ConnectedRow } from "./directoryLogic";
import { MissingKeys } from "./Settings";
import { store, useCatervas } from "./store";
import { Button, ConfirmButton } from "./ui";

/**
 * The Connectors tab of an agent on a computer, drawn like the directory on Home so that both look and work the
 * same: first the connectors the agent has, as rows of the directory with what each still needs, and below them
 * the directory itself, only its connectors, adding to this agent alone. Levels of access to each connector will sit on these rows once they are built.
 */
export function AgentConnectors({ agent }: { agent: AgentView }) {
  const { catalog } = useCatervas();
  const rows = connectedRows(agent.connectors, catalog, agent.group?.name);
  const own = rows.filter((row) => !row.inherited).length;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="max-w-5xl space-y-10 px-4 pt-5 pb-12 md:px-6">
        <Shelf
          title={`Connected to ${agent.name}`}
          note={
            rows.length === 0
              ? "Nothing yet."
              : `A new connection restarts the agent, and its task carries on.${
                  agent.group && own < rows.length
                    ? ` The ones from “${agent.group.name}” change on the workspace's screen. To use another account for one, add it here.`
                    : ""
                }`
          }
        >
          {rows.length > 0 && (
            <RowGrid>
              {rows.map((row) => (
                <HeldRow key={`${row.inherited ? "workspace" : "own"}:${row.name}`} agent={agent} row={row} />
              ))}
            </RowGrid>
          )}
        </Shelf>
        <Directory
          only="connector"
          forAgent={agent}
          title="Add a connector"
          intro={`Each one added to ${agent.name} gets its own sign-in.`}
        />
      </div>
    </div>
  );
}

/** One connector the agent has: its mark, name and what it does as on Home, whether it is ready, and what can be done. */
function HeldRow({ agent, row }: { agent: AgentView; row: ConnectedRow }) {
  const connector = agent.connectors.find((each) => each.name === row.name && each.inherited === row.inherited)!;
  const category = DIRECTORY_CATEGORIES.find((each) => each.id === row.category)!.title;
  const tone = row.tone === "ready" ? "text-run-ink" : row.tone === "waiting" ? "text-wait-ink" : "text-ink-3";
  return (
    <li className="px-2 pt-3">
      <div className="rule flex items-start gap-3.5 border-b border-line pb-3">
        <span className="pt-0.5">
          <ServiceLogo name={row.name} size={36} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] leading-5 font-medium" title={row.title}>
            {row.title}
          </span>
          <span className="block truncate text-[13px] leading-5 text-ink-2" title={row.description}>
            {row.description}
          </span>
          <span className="block truncate text-[12px] leading-5 text-ink-3">
            {category}
            {"  ·  "}
            <span className={tone}>{row.status}</span>
          </span>
          {connector.missing.length > 0 && !row.inherited && (
            <MissingKeys agentId={agent.id} name={row.name} missing={connector.missing} />
          )}
        </span>
        {!row.inherited && (
          <span className="flex shrink-0 items-center gap-1.5">
            {connector.signedIn === false && (
              <Button dense onClick={() => void store.signIn(agent.id, row.name)}>
                Connect
              </Button>
            )}
            {connector.signedIn === true && (
              <Button dense variant="quiet" onClick={() => void store.signOut(agent.id, row.name)}>
                Sign out
              </Button>
            )}
            <ConfirmButton
              dense
              aria-label={`Remove ${row.title}`}
              confirmLabel={`Remove ${row.title}`}
              onConfirm={() => void store.detachConnector(agent.id, row.name)}
            >
              Remove
            </ConfirmButton>
          </span>
        )}
      </div>
    </li>
  );
}
