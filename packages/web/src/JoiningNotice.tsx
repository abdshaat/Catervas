import { useEffect, useRef, useState } from "react";
import type { GroupView } from "@catervas/daemon";
import { inviterWords, joinedKey, roleWord, workspaceToWelcome, type Me, type Members } from "./people";
import { Button } from "./ui";
import { GitHubMark } from "./WorkspaceGitHub";

/** Whether this browser has a note, read without failing where storage is closed. */
function hasNote(key: string): boolean {
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/**
 * The notice a person reads when they first open a workspace they were added
 * to, before their first message: the agents here act through the workspace's
 * own accounts, not the person's, and everyone in it sees
 * every conversation. It is shown once for each person and workspace, and this
 * browser remembers that it was read. Rule 1 of "People in a workspace" in the
 * cloud hosting plan.
 */
export function JoiningNotice({ groups, people, me }: { groups: GroupView[]; people: Record<string, Members>; me: Me | null }) {
  // Read once a session: a notice dismissed here is not brought back by the next drawing.
  const [read, setRead] = useState<string[]>([]);
  const group = workspaceToWelcome(groups, people, me, (key) => read.includes(key) || hasNote(key));
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (group && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [group]);
  if (!group || !me) return null;
  const list = people[group.id]!;
  const role = list.you.role ?? "member";
  const inviter = inviterWords(list, me.personId);
  const done = () => {
    const key = joinedKey(me.personId, group.id);
    try {
      window.localStorage.setItem(key, String(Date.now()));
    } catch {
      // Without storage it is shown again next time, which does no harm.
    }
    setRead((before) => [...before, key]);
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      aria-labelledby="joining-title"
      aria-describedby="joining-lead"
      // Escape is one way to say "I understand"; the notice must not come back at once.
      onCancel={done}
      className="command m-0 mx-auto mt-[10vh] w-[min(600px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50 max-sm:mt-auto max-sm:mb-0 max-sm:w-full"
    >
      <div className="pop flex max-h-[85vh] flex-col overflow-y-auto !rounded-xl max-sm:!rounded-b-none">
        <div className="px-6 pt-6 pb-2 max-sm:px-5">
          <h2 id="joining-title" className="font-display text-[22px] leading-tight font-semibold tracking-tight">
            Welcome to {group.name}
            {me.name ? `, ${me.name.split(" ")[0]}` : ""}
          </h2>
          <p id="joining-lead" className="mt-2 text-[14px] leading-relaxed text-ink-2">
            {inviter ?? "An Owner"} added you as {role === "owner" ? "an Owner" : "a Member"}.{" "}
            <strong className="font-semibold text-ink">The agents here use the workspace&rsquo;s own accounts</strong>, not yours.
          </p>
        </div>
        <ul className="mx-6 mt-3 rounded-lg border border-line max-sm:mx-5">
          <li className="flex items-center gap-3 border-b border-line px-3.5 py-3 last:border-b-0">
            {/* GitHub's mark stands for the word "GitHub", which it keeps as its label. */}
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-ink text-canvas">
              <GitHubMark size={16} label="GitHub" />
            </span>
            <div className="min-w-0 text-[14px]">
              {group.github ? (
                <>
                  <strong className="font-semibold">@{group.github.login}</strong>
                  <p className="text-[12px] text-ink-3">The agents push code as this account.</p>
                </>
              ) : (
                "No account yet"
              )}
            </div>
          </li>
        </ul>
        <ul className="list-disc space-y-1.5 px-6 pt-4 pl-11 text-[14px] leading-relaxed text-ink-2 max-sm:px-5 max-sm:pl-10">
          <li>Everyone in {group.name} sees every conversation, and your name is on each message you write.</li>
          <li>Only an Owner can add or remove an account.{role === "owner" ? ` You are an ${roleWord(role)}.` : ""}</li>
        </ul>
        <div className="flex flex-wrap items-center justify-end gap-2 px-6 pt-5 pb-6 max-sm:flex-col-reverse max-sm:items-stretch max-sm:px-5">
          <Button variant="primary" className="justify-center" onClick={done} autoFocus>
            I understand, open the workspace
          </Button>
        </div>
      </div>
    </dialog>
  );
}
