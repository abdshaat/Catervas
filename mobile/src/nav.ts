import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useSidebar } from "./Shell";

/**
 * The two ways through the app. A place that the sidebar opens takes the place of what was there, unseen behind the
 * sidebar. A thread that a list opens comes in from the right, and its Back leads to that list.
 */
export function useNav(): { open: (href: Href) => void; push: (pathname: string, params?: Record<string, string>) => void; apart: (href: Href) => void; back: (() => void) | null } {
  const router = useRouter();
  const sidebar = useSidebar();
  const { back } = useLocalSearchParams<{ back?: string }>();
  return {
    open: (href) => {
      // The first screen always lies at the bottom, where Android's own Back leads to.
      if (router.canDismiss()) router.dismissAll();
      if (href !== "/") router.push(href);
      sidebar.hide();
    },
    push: (pathname, params) => router.push({ pathname, params: { ...params, back: "1" } } as unknown as Href),
    // A screen with one thing to do comes over what is there, and leads back to it.
    apart: (href) => {
      sidebar.hide();
      router.push(href);
    },
    back: back === "1" ? () => (router.canGoBack() ? router.back() : router.replace("/")) : null,
  };
}
