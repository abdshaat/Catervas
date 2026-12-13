import { useEffect, useRef, useState } from "react";
import type { GroupView } from "@catervas/daemon";
import { asksForName, workspaceLoss } from "./deleteWords";
import { store } from "./store";
import { Button, FIELD } from "./ui";

/**
 * The question asked before a workspace with no agents is deleted. It says
 * what will be lost, and, when the workspace holds pages, spreadsheets or
 * whiteboards, asks for the workspace's name to be typed, because
 * that work cannot be got back.
 */
export function WorkspaceDeleteQuestion({
  group,
  dense = false,
  onCancel,
  onDelete,
}: {
  group: GroupView;
  dense?: boolean;
  onCancel: () => void;
  /** Called as the delete is asked for, so that a menu can close. */
  onDelete?: () => void;
}) {
  const needsName = asksForName(group);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (needsName) box.current?.focus();
  }, [needsName]);
  const matches = typed.trim() === group.name;
  const remove = () => {
    if (needsName && !matches) return;
    onDelete?.();
    void store.removeGroup(group.id);
  };
  return (
    <form
      role="group"
      aria-label={`Confirm deleting ${group.name}`}
      className={dense ? "space-y-2 text-[13px]" : "max-w-prose space-y-3 text-[13px]"}
      onSubmit={(event) => {
        event.preventDefault();
        remove();
      }}
      onKeyDown={(event) => {
        // Escape answers the question with Cancel, and closes nothing behind it.
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <p>
        Delete {group.name}? {workspaceLoss(group)}
      </p>
      {needsName && (
        <label className="block space-y-1">
          <span className="block text-ink-2">To confirm, type the workspace's name, {group.name}.</span>
          <input
            ref={box}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
            className={`${FIELD} w-full`}
          />
        </label>
      )}
      <div className={`flex gap-2 ${dense ? "justify-end" : ""}`}>
        <Button variant="quiet" dense={dense} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" dense={dense} disabled={needsName && !matches}>
          Delete {dense ? "" : group.name}
        </Button>
      </div>
    </form>
  );
}
