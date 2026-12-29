import { useColorScheme } from "react-native";

/** The colours of the design system "Catervas dashboard", in its light and its dark look. */
const light = {
  canvas: "#FFFFFF",
  /** A quiet panel, such as "Nothing waits on you". */
  panel: "#F7F7F5",
  /** A well inside a card, such as a command. */
  sunken: "#F3F3F1",
  /** The person's own messages, and what they answered. */
  bubble: "#F3F3F1",
  raised: "#FFFFFF",
  active: "#EBEBE8",
  press: "rgba(20,22,26,0.045)",
  line: "#E8E8E5",
  lineStrong: "#D4D4D0",
  ink: "#14161A",
  ink2: "#3A3E45",
  ink3: "#61656D",
  primary: "#14161A",
  primaryInk: "#FFFFFF",
  /** On a workspace's own colour. */
  onColour: "#FFFFFF",
  link: "#2450C8",
  ready: "#169B66",
  working: "#1A86CF",
  merge: "#7951CA",
  waiting: "#E0336E",
  waitingSoft: "#FFE5EE",
  waitingInk: "#9C1846",
  problem: "#D63A2E",
  problemSoft: "#FCE6E3",
  /** The texts between quotes and the words of the language, in a block of code. */
  codeString: "#22744A",
  codeWord: "#7A3FB8",
  /** Over the page while the sidebar is open, and the soft shade at its edge. */
  veil: "rgba(20,22,26,0.07)",
  shade: "rgba(20,22,26,0.10)",
  menuShade: "rgba(20,22,26,0.18)",
  boxShade: "rgba(20,22,26,0.07)",
};
export type Colours = typeof light;
const dark: Colours = {
  canvas: "#121316",
  panel: "#17191C",
  sunken: "#0E0F12",
  bubble: "#1D2024",
  raised: "#1D2024",
  active: "#262A30",
  press: "rgba(247,244,238,0.05)",
  line: "#25282D",
  lineStrong: "#363B43",
  ink: "#F2F0EB",
  ink2: "#C9C6C0",
  ink3: "#9A9EA6",
  primary: "#F2F0EB",
  primaryInk: "#14161A",
  onColour: "#FFFFFF",
  link: "#7FA6FF",
  ready: "#2ECF9A",
  working: "#3FB6FF",
  merge: "#8E6DD2",
  waiting: "#FF5C8A",
  waitingSoft: "#3A1C27",
  waitingInk: "#FFA3BD",
  problem: "#FF6B5E",
  problemSoft: "#3A1F1C",
  codeString: "#8FD0A5",
  codeWord: "#C5A3F5",
  veil: "rgba(0,0,0,0.45)",
  shade: "rgba(0,0,0,0.40)",
  menuShade: "rgba(0,0,0,0.60)",
  boxShade: "rgba(0,0,0,0.25)",
};

export const useColours = (): Colours => (useColorScheme() === "dark" ? dark : light);
export const YELLOW = "#FFC23D";

/** The colour of each workspace, for its tile and for the tuft of its agents' Cato: light, then dark. */
const WORKSPACES: Record<string, [string, string]> = {
  teal: ["#007F8A", "#1A8C96"],
  violet: ["#7951CA", "#8E6DD2"],
  moss: ["#5B7F1D", "#68892F"],
  plum: ["#973787", "#AE63A1"],
  indigo: ["#3550B3", "#657AC5"],
  ochre: ["#9B690B", "#A3751F"],
  slate: ["#52657A", "#718192"],
  clay: ["#93573B", "#A4725A"],
};
export function useWorkspaceColour(name: string | undefined): string {
  const pair = WORKSPACES[name ?? ""] ?? WORKSPACES.slate!;
  return useColorScheme() === "dark" ? pair[1] : pair[0];
}

/** The typefaces of the design system. Each weight is a family of its own on a phone. */
export const FONT = { text: "Geist_400Regular", medium: "Geist_500Medium", bold: "Geist_600SemiBold", title: "SchibstedGrotesk_600SemiBold", mono: "GeistMono_400Regular" } as const;
