import { useEffect, useState } from "react";
import type { GroupView } from "@catervas/daemon";
import { Modal } from "./Directory";
import { useCatervas } from "./store";
import { Button } from "./ui";
import { GitHubMark, WorkspaceGitHubPanel } from "./WorkspaceGitHub";

/**
 * Where a workspace can be signed in to GitHub from the start page and the checklist: the workspace picks one of the
 * computer's GitHub accounts. Null where this Catervas does not offer GitHub.
 */
export function gitHubWay(offers: { github: boolean }): "computer" | null {
  return offers.github ? "computer" : null;
}

/**
 * The GitHub sign-in of a workspace, shown in place: on the start page right after the workspace is made, so that the
 * person signs in before they leave it (owner, 6 December 2026). `onConnected` is called once the workspace is signed in.
 */
export function GitHubConnectPanel({ group, onConnected, autoStart }: { group: GroupView; autoStart?: boolean; onConnected?: () => void }) {
  const { offers, github } = useCatervas();
  const connected = group.github != null;
  useEffect(() => {
    if (connected) onConnected?.();
  }, [connected, onConnected]);
  if (gitHubWay(offers) === "computer") return <WorkspaceGitHubPanel group={group} github={github} autoStart={autoStart ?? false} />;
  return null;
}

/** The checklist's "Connect GitHub" button: it opens the workspace's GitHub sign-in in a window over the page. */
export function GitHubConnectButton({ group, label, onConnected }: { group: GroupView; label: string; onConnected: () => void }) {
  const [open, setOpen] = useState(false);
  const connected = group.github != null;
  useEffect(() => {
    if (connected) onConnected();
  }, [connected, onConnected]);
  // GitHub's mark stands for the word "GitHub" in the button, which keeps its full words as its label and tooltip.
  const shown = withoutGitHub(label);
  const named = shown === label ? {} : { "aria-label": label, title: label };
  return (
    <>
      <Button className="mt-2" variant="primary" icon={<GitHubMark size={14} />} onClick={() => setOpen(true)} {...named}>
        {shown}
      </Button>
      {open && (
        <Modal label={`GitHub for ${group.name}`} onClose={() => setOpen(false)}>
          <GitHubConnectPanel group={group} onConnected={onConnected} autoStart />
        </Modal>
      )}
    </>
  );
}

/** A button's words with the word "GitHub" left out, where GitHub's mark stands beside them: "Connect GitHub" is "Connect". */
export function withoutGitHub(label: string): string {
  return label.replace(/\s*\bGitHub\b/, "").trim() || label;
}
