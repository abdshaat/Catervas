import type { ReactNode } from "react";
import Svg, { G, Path, Rect } from "react-native-svg";
import { programOf, TUFT_PATH } from "../../packages/web/src/cato";
import { useColours, YELLOW, type Colours } from "./theme";

/** The line symbols of the design system, drawn in the colour of the words beside them. */
const CIRCLE = "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0";
const PATHS = {
  clock: [CIRCLE, "M12 7v5l3 2"],
  agent: ["M7 7V3.5L10.5 7", "M8.5 7h7A4.5 4.5 0 0 1 20 11.5v5a4.5 4.5 0 0 1-4.5 4.5h-7A4.5 4.5 0 0 1 4 16.5v-5A4.5 4.5 0 0 1 8.5 7z", "M9.5 13v2M14.5 13v2"],
  laptop: ["M6 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M2 20h20"],
  next: ["m10 7 5 5-5 5"],
  back: ["m14 6-6 6 6 6"],
  down: ["m7 10 5 5 5-5"],
  up: ["M12 19V5M6 11l6-6 6 6"],
  ok: [CIRCLE, "m8.5 12.2 2.4 2.4 4.6-4.8"],
  no: [CIRCLE, "m9 9 6 6M15 9l-6 6"],
  tick: ["m5 12.5 4.5 4.5L19 7.5"],
  list: ["M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"],
  out: ["M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"],
  code: ["M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M8.5 8.5h7v7h-7z"],
  alert: [CIRCLE, "M12 7.5v5M12 16h.01"],
  menu: ["M4 8.5h16M4 15.5h10"],
  edit: ["M12 3.5H6A2.5 2.5 0 0 0 3.500 6v12A2.5 2.5 0 0 0 6 20.500h12a2.500 2.500 0 0 0 2.500-2.500v-6", "M18.300 2.900a2 2 0 0 1 2.800 2.800l-8.700 8.700-3.700.900.900-3.700z"],
  copies: ["M10.500 8h9A2.500 2.500 0 0 1 22 10.500v9a2.500 2.500 0 0 1-2.500 2.500h-9A2.500 2.500 0 0 1 8 19.500v-9A2.500 2.500 0 0 1 10.500 8z", "M4.500 16A2.500 2.500 0 0 1 2 13.500v-9A2.500 2.500 0 0 1 4.500 2h9A2.500 2.500 0 0 1 16 4.500"],
  timer: ["M10 2.500h4", "m12 14 3-3", "M4 14a8 8 0 1 0 16 0a8 8 0 1 0-16 0"],
  plus: ["M12 5v14M5 12h14"],
  dots: ["M5.500 12h.01M12 12h.01M18.500 12h.01"],
  close: ["M6.500 6.500l11 11M17.500 6.500l-11 11"],
  file: ["M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M14 3v5h5"],
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22, tone = "ink3", heavy }: { name: IconName; size?: number; tone?: keyof Colours; heavy?: boolean }) {
  const colour = useColours()[tone];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={colour} strokeWidth={name === "dots" ? 3 : heavy ? 2.2 : 1.75} strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name].map((d) => (
        <Path key={d} d={d} />
      ))}
    </Svg>
  );
}

/** The logo of Catervas (`LogoMark` in packages/web/src/ui.tsx). */
export function Logo({ size = 48 }: { size?: number }) {
  const colours = useColours();
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path d={TUFT_PATH} fill={colours.ink} />
      <Path d="M54 64Q54 54 64 54L90 54Q100 54 100 64L100 90Q100 100 90 100L64 100Q54 100 54 90Z" fill={YELLOW} />
    </Svg>
  );
}

/** The body takes the colour of the agent's program, as `.cato` in packages/web/src/styles.css. */
const BODY = { claude: "#D97757", codex: "#FFFFFF", other: "#C9C3B8", brand: YELLOW } as const;

/** Cato, an agent's mark (`Cato` in packages/web/src/ui.tsx). `asleep` closes its eyes, for a computer that is away. */
export function Cato({ program, tuft, size = 28, asleep }: { program?: string; tuft?: string; size?: number; asleep?: boolean }) {
  const colours = useColours();
  const edge = Math.max(3, 130 / size);
  const body = asleep ? BODY.other : program === undefined ? BODY.brand : BODY[programOf(program)];
  return (
    <Svg width={size} height={size} viewBox="-54 -66 108 108">
      <G stroke="#7A7262" strokeLinejoin="round">
        <Path d={TUFT_PATH} transform="translate(-40 -66) scale(0.36)" fill={tuft ?? colours.ink} strokeWidth={edge / 0.36} />
        <Rect x={-40} y={-40} width={80} height={80} rx={22} fill={body} strokeWidth={edge} />
      </G>
      {asleep ? (
        <Path d="M-17 1q6 5 12 0M5 1q6 5 12 0" fill="none" stroke="#14161A" strokeWidth={4} strokeLinecap="round" />
      ) : (
        <>
          <Rect x={-15} y={-8} width={9} height={16} rx={4.5} fill="#14161A" />
          <Rect x={6} y={-8} width={9} height={16} rx={4.5} fill="#14161A" />
        </>
      )}
    </Svg>
  );
}

function Drawing({ top = 0, height, children }: { top?: number; height: number; children: ReactNode }) {
  return (
    <Svg width={290} height={height} viewBox={`0 ${top} 290 ${height}`} fill="none" stroke={useColours().ink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </Svg>
  );
}

/** Cato on the computer, and its question on the phone. */
export function ComputerAndPhone() {
  const { raised, ink, canvas, lineStrong } = useColours();
  return (
    <Drawing height={210}>
      <Rect x={16} y={30} width={190} height={124} rx={12} fill={raised} />
      <Path d="M4 172h214" strokeWidth={7} />
      <G transform="translate(111 104)">
        <Path d={TUFT_PATH} transform="translate(-34 -56) scale(0.31)" fill={ink} stroke="none" />
        <Rect x={-34} y={-34} width={68} height={68} rx={19} fill={YELLOW} stroke="#9A6600" strokeWidth={2} />
        <Path d="M-9 -3v7M9 -3v7" stroke="#14161A" strokeWidth={7} />
      </G>
      <Rect x={196} y={66} width={76} height={132} rx={15} fill={raised} />
      <Path d="M226 77h16" />
      <Path d="M210 102h48M210 116h32" stroke={lineStrong} strokeWidth={5} />
      <Rect x={209} y={138} width={50} height={22} rx={7} fill={ink} stroke="none" />
      <Path d="m228 149 4 4 8-8" stroke={canvas} />
      <Rect x={209} y={166} width={50} height={18} rx={7} stroke={lineStrong} strokeWidth={2} />
    </Drawing>
  );
}

/** The place of a computer that did not show yet. */
export function NoComputer() {
  const { lineStrong } = useColours();
  return (
    <Drawing top={14} height={172}>
      <Rect x={50} y={30} width={190} height={124} rx={12} stroke={lineStrong} strokeDasharray="7 8" />
      <Path d="M38 172h214" stroke={lineStrong} strokeWidth={7} />
    </Drawing>
  );
}
