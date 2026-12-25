import { useEffect, useState } from "react";
import type { WorkspaceActivity } from "@catervas/core";
import type { GroupView } from "@catervas/daemon";
import { ago } from "./overview";
import { store, useCatervas } from "./store";
import { Button, EmptyNote } from "./ui";

/**
 * The workspace's record of what its agents did, and as which account: the pages and cards they
 * changed, the services they used, and their pushes and pull requests on GitHub. A person can show it to a client, as
 * proof that the workspace's agent worked only with this workspace's own things.
 */
export function ActivityView({ group }: { group: GroupView }) {
  const changes = useCatervas().activityChanges[group.id] ?? 0;
  const [entries, setEntries] = useState<WorkspaceActivity[] | null>(null);
  const [more, setMore] = useState(false);

  // The newest page is read when the tab opens, and again whenever an agent of the workspace does something.
  useEffect(() => {
    let current = true;
    void store.loadActivity(group.id).then((page) => {
      if (!current || !page) return;
      setEntries((before) => {
        // Older pages already read stay below the newest one.
        const older = (before ?? []).filter((entry) => entry.id < (page.entries.at(-1)?.id ?? 0));
        return [...page.entries, ...older];
      });
      // "Show older" stays while older entries are left below what is shown.
      setMore((was) => was || page.more);
    });
    return () => {
      current = false;
    };
  }, [group.id, changes]);

  const older = async () => {
    const last = entries?.at(-1);
    if (!last) return;
    const page = await store.loadActivity(group.id, last.id);
    if (!page) return;
    setEntries([...(entries ?? []), ...page.entries]);
    setMore(page.more);
  };

  if (entries === null) return <p className="px-1 py-4 text-[13px] text-ink-3">Reading…</p>;
  return (
    <section aria-label="Activity" className="mx-auto max-w-[860px]">
      <p className="mb-3 text-[13px] text-ink-2">
        What the agents of {group.name} did, newest first, with the account they used on each outside service.
      </p>
      {entries.length === 0 ? (
        <EmptyNote>Nothing yet. When an agent of this workspace changes a page, moves a card or uses a service, it shows here.</EmptyNote>
      ) : (
        <ol className="panel divide-y divide-line">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]">
              <span className="w-20 shrink-0 text-[12px] text-ink-3" title={new Date(entry.at).toLocaleString()}>
                {ago(entry.at)}
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="font-medium">{entry.agent.name}</span> · {entry.what}
                {entry.service && (
                  <span className="text-ink-3">
                    {" "}
                    · {entry.service}
                    {entry.account ? ` as ${entry.account}` : ""}
                  </span>
                )}
              </span>
              {entry.itemId && (
                <button type="button" className="text-[12px] underline underline-offset-2" onClick={() => store.showItem(group.id, entry.itemId!)}>
                  Open
                </button>
              )}
              {entry.itemId && entry.versionBefore !== null && (
                <button
                  type="button"
                  className="text-[12px] underline underline-offset-2"
                  title={`Open version ${entry.versionBefore} of the page, as it was just before this change`}
                  onClick={() => {
                    store.showItem(group.id, entry.itemId!);
                    store.viewVersion(entry.itemId!, entry.versionBefore);
                  }}
                >
                  Before the change
                </button>
              )}
              {entry.link && (
                <a href={entry.link} target="_blank" rel="noreferrer" className="text-[12px] underline underline-offset-2">
                  Open on GitHub
                </a>
              )}
            </li>
          ))}
        </ol>
      )}
      {more && (
        <div className="mt-3">
          <Button dense onClick={() => void older()}>
            Show older
          </Button>
        </div>
      )}
    </section>
  );
}
