import { useState } from "react";
import type { GroupView } from "@catervas/daemon";
import { shownAddress } from "./pageKey";
import { store } from "./store";
import { Button, FIELD } from "./ui";

/**
 * Hand the workspace over to its client when the work ends: first download the whole workspace
 * as one zip file of ordinary files for the client, then close the workspace with its agents and sign-ins. Closing
 * asks for the workspace's name, because nothing of it is kept after.
 */
export function WorkspaceHandover({ group }: { group: GroupView }) {
  const [downloaded, setDownloaded] = useState(false);
  const [closing, setClosing] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === group.name;
  return (
    <ol className="max-w-prose list-decimal space-y-4 pl-5 text-[13px]">
      <li className="space-y-2">
        <p>
          One zip file of the workspace: pages, sheets, whiteboards, design systems, threads, jobs and files. It holds no key,
          password or sign-in. It also does not hold the code of the project: check that all code is on GitHub.
        </p>
        <a
          href={shownAddress(`/api/groups/${group.id}/export/download`)}
          download
          onClick={() => setDownloaded(true)}
          className="inline-flex h-8 items-center rounded-md border border-line px-3 font-medium hover:bg-hover"
        >
          Download for the client
        </a>
      </li>
      <li className="space-y-2">
        <p>
          Catervas deletes the agents, their files, keys and sign-ins, and the workspace with its pages and files.
          Download the zip file first. Nothing is kept after.
        </p>
        {!closing ? (
          <Button variant="danger" onClick={() => setClosing(true)}>
            Close {group.name}…
          </Button>
        ) : (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!matches || busy) return;
              setBusy(true);
              void store.closeGroup(group.id).finally(() => setBusy(false));
            }}
          >
            {!downloaded && <p className="text-fail-ink">You did not download the zip file in this window yet.</p>}
            <label className="block">
              <span className="text-ink-2">Type {group.name} to close it for good.</span>
              <input className={`${FIELD} mt-1 w-full`} value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="The workspace's name" />
            </label>
            <div className="flex gap-2">
              <Button variant="danger" type="submit" disabled={!matches || busy}>
                Close the workspace
              </Button>
              <Button variant="quiet" type="button" onClick={() => setClosing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </li>
    </ol>
  );
}
