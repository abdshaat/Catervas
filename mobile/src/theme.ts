import { useColorScheme } from "react-native";

/** The colours of the design system "Catervas dashboard", in its light and its dark look. */
const light = {
  canvas: "#FFFFFF",
  sunken: "#F3F3F1",
  raised: "#FFFFFF",
  line: "#E8E8E5",
  lineStrong: "#D4D4D0",
  ink: "#14161A",
  ink2: "#3A3E45",
  ink3: "#61656D",
  primary: "#14161A",
  primaryInk: "#FFFFFF",
  link: "#2450C8",
  ready: "#169B66",
  working: "#1A86CF",
  waiting: "#E0336E",
  waitingSoft: "#FFE5EE",
  waitingInk: "#9C1846",
  problem: "#D63A2E",
  problemSoft: "#FCE6E3",
};
export type Colours = typeof light;
const dark: Colours = {
  canvas: "#121316",
  sunken: "#1D2024",
  raised: "#1D2024",
  line: "#25282D",
  lineStrong: "#363B43",
  ink: "#F2F0EB",
  ink2: "#C9C6C0",
  ink3: "#9A9EA6",
  primary: "#F2F0EB",
  primaryInk: "#14161A",
  link: "#7FA6FF",
  ready: "#2ECF9A",
  working: "#3FB6FF",
  waiting: "#FF5C8A",
  waitingSoft: "#3A1C27",
  waitingInk: "#FFA3BD",
  problem: "#FF6B5E",
  problemSoft: "#3A1F1C",
};

export const useColours = (): Colours => (useColorScheme() === "dark" ? dark : light);
export const YELLOW = "#FFC23D";
