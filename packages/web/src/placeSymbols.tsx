import { useId, type ReactNode } from "react";

/**
 * The coloured symbols of the places on the dark rail, the owner's choice of 2026-11-27 (the creative "Colourful rail
 * symbols"). Each place has a colour of its own, drawn as a solid shape whose details, such as the door of the house
 * or the hands of the clock, are cut out so the surface beneath shows through. Solid shapes still read at the rail's
 * 20 pixels, where thin drawings inside coloured squares blur, and the cut-outs keep them right on the dark rail, on
 * a white menu and on the phone's light list alike. Board, Calendar, Email and Schedule, the places kept behind
 * Apps at first, were coloured the same way on 2026-11-28 at the owner's wish.
 */

export const COLOURS = {
  yellow: "#ffc23d",
  amber: "#ff9f1c",
  pink: "#ff5c8a",
  pinkLight: "#ffa8c1",
  blue: "#4d9bff",
  blueLight: "#b8d6ff",
  green: "#2ecf9a",
  greenLight: "#a3f0d2",
  violet: "#a78bfa",
  violetLight: "#d2c4ff",
  violetDeep: "#8a63ff",
  orange: "#ff8a3d",
  orangeLight: "#ffc7a0",
  cyan: "#2ec4e6",
  red: "#ff5a4e",
  redLight: "#ffc2bc",
  indigo: "#7c86ff",
  indigoLight: "#c4c9ff",
  lime: "#8fd14f",
  limeLight: "#d2f0ad",
  magenta: "#d65cf5",
  magentaLight: "#f0c4fb",
  teal: "#1fb8a8",
  tealLight: "#a8ece4",
} as const;

export interface SymbolProps {
  size?: number;
  className?: string;
}

/**
 * One symbol on the 24 grid. What `cut` draws in black is cut out of what `body` draws, through a mask. Every symbol on
 * screen gets a mask of its own: two symbols sharing one would both follow the first, and a symbol in a hidden part of
 * the page, such as the phone's list on a wide screen, would then blank out the one that shows.
 */
export function CutSymbol({ size = 20, className, keep, cut, body }: SymbolProps & { keep: ReactNode; cut: ReactNode; body: ReactNode }) {
  const mask = `place-symbol-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <defs>
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <g fill="#fff">{keep}</g>
          <g stroke="#000" fill="none" strokeLinecap="round" strokeLinejoin="round">
            {cut}
          </g>
        </mask>
      </defs>
      <g mask={`url(#${mask})`}>{body}</g>
    </svg>
  );
}

const HOUSE = "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const PAGE = "M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z";

/** Home: a yellow house with an amber roof and the door cut out. */
export function HomeSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<path d={HOUSE} />}
      cut={<rect x="9.6" y="13.2" width="4.8" height="8.8" rx="1.2" fill="#000" stroke="none" />}
      body={
        <>
          <path d={HOUSE} fill={COLOURS.yellow} />
          <path d="M1 11.2 12 1.5 23 11.2z" fill={COLOURS.amber} />
        </>
      }
    />
  );
}

/** Waiting on you: a pink clock, with its hands cut out. */
export function WaitingSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<circle cx="12" cy="12" r="10" />}
      cut={<path d="M12 6.8v5.4l3.6 2.1" strokeWidth="2.2" />}
      body={
        <>
          <circle cx="12" cy="12" r="10" fill={COLOURS.pink} />
          <circle cx="12" cy="12" r="7.2" fill={COLOURS.pinkLight} />
        </>
      }
    />
  );
}

/** Pages: a blue page with a pale folded corner and two lines of writing cut out. */
export function PagesSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<path d={PAGE} />}
      cut={
        <>
          <path d="M14 2v4.2a1.8 1.8 0 0 0 1.8 1.8H20" strokeWidth="1.4" />
          <path d="M8 13h8M8 17h5" strokeWidth="2" />
        </>
      }
      body={
        <>
          <path d={PAGE} fill={COLOURS.blue} />
          <path d="M14 2v4.2a1.8 1.8 0 0 0 1.8 1.8H20z" fill={COLOURS.blueLight} />
        </>
      }
    />
  );
}

/** Sheets and slides: a green sheet with its grid cut out, in front of a pale green slide. */
export function SheetsAndSlidesSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="7.5" y="2.5" width="14" height="11" rx="2" />
          <rect x="2.5" y="9" width="14" height="12.5" rx="2" stroke="#000" strokeWidth="1.6" />
        </>
      }
      cut={<path d="M2.5 14.2h14M8.2 14.2v7.3" strokeWidth="1.6" />}
      body={
        <>
          <rect x="7.5" y="2.5" width="14" height="11" rx="2" fill={COLOURS.greenLight} />
          <rect x="2" y="8.5" width="15" height="13.5" rx="2.4" fill={COLOURS.green} />
        </>
      }
    />
  );
}

/** Library: three violet books, the last one leaning, with a band cut across the first two spines. */
export function LibrarySymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="2.5" y="3.5" width="4.6" height="17.5" rx="1.2" />
          <rect x="8.4" y="6.5" width="4.6" height="14.5" rx="1.2" />
          <rect x="15" y="4.6" width="4.6" height="16.6" rx="1.2" transform="rotate(-14 17.3 21.2)" />
        </>
      }
      cut={<path d="M3.6 7h2.4M9.5 10h2.4" strokeWidth="1.5" />}
      body={
        <>
          <rect x="2.5" y="3.5" width="4.6" height="17.5" fill={COLOURS.violet} />
          <rect x="8.4" y="6.5" width="4.6" height="14.5" fill={COLOURS.violetLight} />
          <rect x="13" y="2" width="11" height="22" fill={COLOURS.violetDeep} />
        </>
      }
    />
  );
}

/** Whiteboards: an orange board on two pale legs, with a drawn wave cut out. */
export function WhiteboardsSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="2" y="2.5" width="20" height="13.5" rx="2.2" />
          <path d="M8.2 17.6 6.4 21.8M15.8 17.6l1.8 4.2" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
        </>
      }
      cut={<path d="M5.8 11.2c1.3-3.2 2.8-3.2 3.8 0s2.6 3.1 3.8 0 2.4-3 3.8-.6" strokeWidth="1.9" />}
      body={
        <>
          <rect x="2" y="2.5" width="20" height="13.5" fill={COLOURS.orange} />
          <rect x="2" y="16.5" width="20" height="7" fill={COLOURS.orangeLight} />
        </>
      }
    />
  );
}

/** Board: a cyan square with three cards of different lengths cut out, like the columns of the board. */
export function BoardSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<rect x="2.5" y="2.5" width="19" height="19" rx="3" />}
      cut={<path d="M8 7v9M12 7v5M16 7v7" strokeWidth="2.4" />}
      body={<rect x="2.5" y="2.5" width="19" height="19" fill={COLOURS.cyan} />}
    />
  );
}

/** Calendar: a calendar page with a red top and its two rings, and the days cut out of its pale body. */
export function CalendarSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="3" y="4.5" width="18" height="17" rx="2.6" />
          <path d="M8 2.2v4M16 2.2v4" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
        </>
      }
      cut={
        <>
          <path d="M3 10h18" strokeWidth="1.2" />
          <path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17.5h.01M12 17.5h.01" strokeWidth="2.4" />
        </>
      }
      body={
        <>
          <rect x="2" y="1" width="20" height="9.5" fill={COLOURS.red} />
          <rect x="2" y="10" width="20" height="13" fill={COLOURS.redLight} />
        </>
      }
    />
  );
}

/** Email: an indigo envelope with a pale flap, the fold of the flap cut out. */
export function EmailSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<rect x="2" y="4.5" width="20" height="15" rx="2.6" />}
      cut={<path d="m2.8 6.6 9.2 6.4 9.2-6.4" strokeWidth="1.8" />}
      body={
        <>
          <rect x="2" y="4.5" width="20" height="15" fill={COLOURS.indigo} />
          <path d="M2 4.5h20L12 12z" fill={COLOURS.indigoLight} />
        </>
      }
    />
  );
}

/** Schedule: a lime stopwatch with its button on top, a pale slice of time gone by and the hand cut out. */
export function ScheduleSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <circle cx="12" cy="13.5" r="8.5" />
          <rect x="9.5" y="1.5" width="5" height="2.6" rx="1.1" />
        </>
      }
      cut={<path d="M12 13.5V8" strokeWidth="2.2" />}
      body={
        <>
          <rect x="2" y="1" width="20" height="22" fill={COLOURS.lime} />
          <path d="M12 13.5V5a8.5 8.5 0 0 1 7.36 12.75z" fill={COLOURS.limeLight} />
        </>
      }
    />
  );
}

/** Design System: a violet tile with three swatches fanned like a colour card, for a project's look and voice. */
export function DesignSystemSymbol({ size = 20, className }: SymbolProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill={COLOURS.violetDeep} />
      <rect x="5" y="5" width="5" height="14" rx="1.5" fill="#ffffff" />
      <rect x="10.5" y="5" width="5" height="14" rx="1.5" fill={COLOURS.yellow} transform="rotate(14 13 12)" />
      <rect x="15" y="6" width="4.5" height="12" rx="1.5" fill={COLOURS.violetLight} transform="rotate(28 17 12)" />
      <circle cx="7.5" cy="16" r="1.2" fill={COLOURS.violetDeep} />
    </svg>
  );
}

/** Apps: four shapes in the colours of the places it holds, yellow, pink, blue and green. It needs no cut-outs. */
export function AppsSymbol({ size = 20, className }: SymbolProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <rect x="2.5" y="2.5" width="8.5" height="8.5" rx="2.2" fill={COLOURS.yellow} />
      <rect x="13" y="2.5" width="8.5" height="8.5" rx="4.25" fill={COLOURS.pink} />
      <rect x="2.5" y="13" width="8.5" height="8.5" rx="2.2" fill={COLOURS.blue} />
      <rect x="13" y="13" width="8.5" height="8.5" rx="2.2" fill={COLOURS.green} />
    </svg>
  );
}

/**
 * Connectors: a magenta plug with pale prongs and a cord, a slot cut across its body (owner, 7 December 2026: symbols
 * for connectors and skills in the style of the places).
 */
export function ConnectorsSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="7.6" y="1.5" width="2.8" height="6.5" rx="1.2" />
          <rect x="13.6" y="1.5" width="2.8" height="6.5" rx="1.2" />
          <path d="M4.5 7.5h15v4.2a7.5 7.5 0 0 1-15 0z" />
          <rect x="10.4" y="17" width="3.2" height="5.5" rx="1.2" />
        </>
      }
      cut={<path d="M9 11.6h6" strokeWidth="2.2" />}
      body={
        <>
          <rect x="7.6" y="1.5" width="2.8" height="6.5" rx="1.2" fill={COLOURS.magentaLight} />
          <rect x="13.6" y="1.5" width="2.8" height="6.5" rx="1.2" fill={COLOURS.magentaLight} />
          <path d="M4.5 7.5h15v4.2a7.5 7.5 0 0 1-15 0z" fill={COLOURS.magenta} />
          <rect x="10.4" y="17" width="3.2" height="5.5" rx="1.2" fill={COLOURS.magenta} />
        </>
      }
    />
  );
}

/** Skills: a teal open book, its right page pale, with lines of writing cut out of both pages. */
export function SkillsSymbol(props: SymbolProps) {
  const left = "M1.5 5.2c3.4-1.6 7-1.4 9.7.6v15.4c-2.7-1.8-6.3-2-9.7-.6z";
  const right = "M22.5 5.2c-3.4-1.6-7-1.4-9.7.6v15.4c2.7-1.8 6.3-2 9.7-.6z";
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <path d={left} />
          <path d={right} />
        </>
      }
      cut={<path d="M4.6 9.6c1.4-.4 2.9-.3 4 .3M4.6 13.6c1.4-.4 2.9-.3 4 .3M19.4 9.6c-1.4-.4-2.9-.3-4 .3M19.4 13.6c-1.4-.4-2.9-.3-4 .3" strokeWidth="1.6" />}
      body={
        <>
          <path d={left} fill={COLOURS.teal} />
          <path d={right} fill={COLOURS.tealLight} />
        </>
      }
    />
  );
}

/*
 * The sections of an agent's settings (owner, 7 December 2026: "only Access is coloured, the rest are grey"). Each
 * section has a symbol in the style of the places, in a colour of its own, and no two sections next to each other
 * share a hue. Access keeps the magenta plug of the connectors.
 */

/** Details: a blue circle with the letter i cut out. */
export function DetailsSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<circle cx="12" cy="12" r="10" />}
      cut={
        <>
          <path d="M12 11.2v5.6" strokeWidth="2.4" />
          <circle cx="12" cy="7.5" r="1.5" fill="#000" stroke="none" />
        </>
      }
      body={
        <>
          <circle cx="12" cy="12" r="10" fill={COLOURS.blue} />
        </>
      }
    />
  );
}

const GEAR_TEETH = [0, 45, 90, 135, 180, 225, 270, 315].map((turn) => (
  <rect key={turn} x="10.1" y="1.4" width="3.8" height="5" rx="1.1" transform={`rotate(${turn} 12 12)`} />
));

/** General: a lime gear with a pale hub and its axle hole cut out. */
export function GeneralSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <circle cx="12" cy="12" r="7.4" />
          {GEAR_TEETH}
        </>
      }
      cut={<circle cx="12" cy="12" r="2.3" fill="#000" stroke="none" />}
      body={
        <>
          <g fill={COLOURS.lime}>
            <circle cx="12" cy="12" r="7.4" />
            {GEAR_TEETH}
          </g>
          <circle cx="12" cy="12" r="4.5" fill={COLOURS.limeLight} />
        </>
      }
    />
  );
}

/** Instructions: a violet clipboard with a pale clip and three lines of writing cut out. */
export function InstructionsSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="3.8" y="3.6" width="16.4" height="18.9" rx="2.6" />
          <rect x="7.8" y="1.5" width="8.4" height="4.6" rx="1.5" />
        </>
      }
      cut={<path d="M8 11.2h8M8 14.8h8M8 18.4h4.6" strokeWidth="1.9" />}
      body={
        <>
          <rect x="3.8" y="3.6" width="16.4" height="18.9" rx="2.6" fill={COLOURS.violet} />
          <rect x="7.8" y="1.5" width="8.4" height="4.6" rx="1.5" fill={COLOURS.violetLight} />
        </>
      }
    />
  );
}

/** Agent program: three pale orange sliders with solid orange knobs, a hole cut through each knob. */
export function AgentProgramSymbol(props: SymbolProps) {
  const tracks = [5, 12, 19];
  const knobs: [number, number][] = [
    [8, 5],
    [16, 12],
    [10, 19],
  ];
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          {tracks.map((y) => (
            <rect key={y} x="2" y={y - 1.4} width="20" height="2.8" rx="1.4" />
          ))}
          {knobs.map(([x, y]) => (
            <circle key={y} cx={x} cy={y} r="3.3" />
          ))}
        </>
      }
      cut={knobs.map(([x, y]) => (
        <circle key={y} cx={x} cy={y} r="1.1" fill="#000" stroke="none" />
      ))}
      body={
        <>
          {tracks.map((y) => (
            <rect key={y} x="2" y={y - 1.4} width="20" height="2.8" rx="1.4" fill={COLOURS.orangeLight} />
          ))}
          {knobs.map(([x, y]) => (
            <circle key={y} cx={x} cy={y} r="3.3" fill={COLOURS.orange} />
          ))}
        </>
      }
    />
  );
}

const SHIELD = "M12 1.6 20.6 4.9v6.3c0 5.4-3.6 9.7-8.6 11.2-5-1.5-8.6-5.8-8.6-11.2V4.9z";

/** Safety: a green shield, its right half pale, with a tick cut out. */
export function SafetySymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={<path d={SHIELD} />}
      cut={<path d="M8 12.1l2.8 2.8 5.4-5.6" strokeWidth="2.3" />}
      body={
        <>
          <path d={SHIELD} fill={COLOURS.green} />
          <path d="M12 1.6 20.6 4.9v6.3c0 5.4-3.6 9.7-8.6 11.2z" fill={COLOURS.greenLight} />
        </>
      }
    />
  );
}

/** Manage: two indigo cards, one copied from the other, with a gap cut around the front card. */
export function ManageSymbol(props: SymbolProps) {
  return (
    <CutSymbol
      {...props}
      keep={
        <>
          <rect x="2" y="2" width="13.4" height="13.4" rx="2.6" />
          <rect x="8.6" y="8.6" width="13.4" height="13.4" rx="2.6" />
        </>
      }
      cut={<rect x="8.6" y="8.6" width="13.4" height="13.4" rx="2.6" strokeWidth="2.4" />}
      body={
        <>
          <rect x="2" y="2" width="13.4" height="13.4" rx="2.6" fill={COLOURS.indigoLight} />
          <rect x="8.6" y="8.6" width="13.4" height="13.4" rx="2.6" fill={COLOURS.indigo} />
        </>
      }
    />
  );
}
