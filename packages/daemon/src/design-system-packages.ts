import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { CatervasError } from "./errors.js";

/*
 * The packages that code in a design system can import (25 December 2026), because real components are written with
 * them. packages/web/src/designLibraries.tsx has a small stand-in for each of them, and the drawings of lucide-react
 * come from the package itself, built with the dashboard (packages/web/vite.tools.config.ts).
 */

/** Each package with the names it gives. Null for one whose names nobody has to check. */
export const PACKAGE_NAMES: Record<string, string[] | null> = {
  react: null,
  "react-dom": null,
  clsx: ["clsx", "cn", "cx", "default"],
  "tailwind-merge": ["twMerge", "twJoin"],
  "class-variance-authority": ["cva", "cx"],
  "@radix-ui/react-slot": ["Slot", "Root"],
  "@radix-ui/react-label": ["Label", "Root"],
  "@radix-ui/react-separator": ["Separator", "Root"],
  "radix-ui": ["Slot", "Label", "Separator"],
  "next/link": ["default"],
  "next/image": ["default"],
  "next/navigation": ["useRouter", "usePathname", "useSearchParams", "useParams"],
  "react-router": ["Link", "NavLink", "useNavigate", "useLocation", "useParams"],
  "react-router-dom": ["Link", "NavLink", "useNavigate", "useLocation", "useParams"],
};

/** The words for what can be imported, for an answer to an agent. */
export const PACKAGE_WORDS = `lucide-react, ${Object.keys(PACKAGE_NAMES).join(", ")}`;

export interface IconDrawing {
  name: string;
  size: number;
  node: unknown[];
}

const ICONS = fileURLToPath(new URL("../../web/dist/design-frame/icons.json", import.meta.url));
let icons: { names: Record<string, number>; drawings: IconDrawing[] } | null = null;
function read(): NonNullable<typeof icons> {
  try {
    return (icons ??= JSON.parse(fs.readFileSync(ICONS, "utf8")) as NonNullable<typeof icons>);
  } catch {
    throw new CatervasError(500, "The part of Catervas that holds the icons is missing. Build Catervas again.");
  }
}

/** The drawing of an icon of lucide-react, by any of its names, or null. */
export function iconOf(name: string): IconDrawing | null {
  const { names, drawings } = read();
  return Object.hasOwn(names, name) ? drawings[names[name]!]! : null;
}

/** Names that lucide-react gives and that are types, which nothing needs when the code runs. */
export const ICON_TYPES = new Set(["LucideIcon", "LucideProps", "LucideIconNode", "LucideIconData", "IconNode", "SVGAttributes"]);

/** How many letters to change, add or leave out to make one word of the other. */
function apart(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, at) => at);
  for (let i = 1; i <= one.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= other.length; j += 1) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (one[i - 1] === other[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[other.length]!;
}

/** The icons whose names are most like one that is not there, the nearest first. */
export function iconsLike(name: string): string[] {
  const wanted = name.replace(/^Lucide|Icon$/g, "").toLowerCase();
  return Object.keys(read().names)
    .filter((each) => !/^Lucide|Icon$/.test(each))
    .map((each) => ({ each, far: each.toLowerCase().includes(wanted) ? 1 : apart(wanted, each.toLowerCase()) }))
    .filter(({ far }) => far <= Math.max(2, Math.floor(wanted.length / 4)))
    .sort((a, b) => a.far - b.far || a.each.length - b.each.length)
    .slice(0, 6)
    .map(({ each }) => each);
}
