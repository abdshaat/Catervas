import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { call, type DesignLibraryView, type DesignSystemSummary } from "./designSystemApi";

/*
 * What the Artifacts place knows of a workspace's design systems besides the tree: the first colours and the fonts of
 * each, for its card (owner, 7 December 2026; the library screen of design systems became the
 * Artifacts place on 19 December 2026). The place asks Catervas every few seconds whether anything changed, so a
 * design system that an agent makes or fills shows as it happens.
 */

/**
 * An agent may be filling a design system while the person watches: ask every three seconds whether anything in the
 * library changed since `stamp`, and `load` it again only when it did. A hidden tab asks every fifteen.
 */
export function useReadAgainOnChange(library: string, stamp: RefObject<number | null>, load: () => Promise<void>, wanted = true): void {
  useEffect(() => {
    if (!wanted) return;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      try {
        const { stamp: now } = await call<{ stamp: number }>("GET", `${library}/stamp`);
        if (stamp.current !== null && now !== stamp.current) await load();
      } catch {
        // Asked again next time.
      }
      timer = setTimeout(() => void look(), document.hidden ? 15_000 : 3_000);
    };
    timer = setTimeout(() => void look(), 3_000);
    return () => clearTimeout(timer);
  }, [library, stamp, load, wanted]);
}

/** The design systems of a workspace as Catervas lists them, kept up to date, or null until they are read. */
export function useDesignLibrary(groupId: string, wanted = true): DesignLibraryView | null {
  const library = `/api/groups/${encodeURIComponent(groupId)}/design-systems`;
  const [view, setView] = useState<DesignLibraryView | null>(null);
  const stamp = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await call<DesignLibraryView>("GET", library);
      stamp.current = next.stamp;
      setView(next);
    } catch {
      // The cards then show no colours; the next change reads them again.
    }
  }, [library]);

  useEffect(() => {
    if (wanted) void load();
  }, [load, wanted]);

  useReadAgainOnChange(library, stamp, load, wanted);

  return view;
}

/** Make a new, empty design system in a workspace, which the person or the agent then fills. */
export function makeDesignSystem(groupId: string): Promise<DesignSystemSummary> {
  return call<DesignSystemSummary>("POST", `/api/groups/${encodeURIComponent(groupId)}/design-systems`, {});
}
