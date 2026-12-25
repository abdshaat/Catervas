import * as React from "react";

/*
 * The small packages that components of real projects are often written with, for the closed frame of a design system
 * (designFrame.tsx), which loads nothing. Each does what a preview needs of the package, and no more: a link goes
 * nowhere, and a picture is not made smaller. Which name comes from which package is in design-system-packages.ts of
 * the daemon.
 */

type Names = string | number | boolean | null | undefined | Names[] | Record<string, unknown>;

/** Class names joined as clsx joins them. */
export function clsx(...given: Names[]): string {
  const names: string[] = [];
  for (const each of given) {
    if (!each || each === true) continue;
    if (Array.isArray(each)) names.push(clsx(...each));
    else if (typeof each === "object") names.push(...Object.entries(each).flatMap(([name, on]) => (on ? [name] : [])));
    else names.push(String(each));
  }
  return names.filter(Boolean).join(" ");
}

const SIZE = String.raw`(?:\d+(?:\.\d+)?|\d+\/\d+|px|auto|full|screen|min|max|fit|none|\[.+\]|\(.+\))`;
const COLOUR = String.raw`(?:(?!\[\d)[\w-]*(?:\[.+\]|\(.+\))?(?:\/\S+)?)`;
/** What a Tailwind class is about, for the ones that components change most. The first that fits counts. */
const ABOUT: [string, RegExp][] = [
  ...["p", "px", "py", "pt", "pr", "pb", "pl", "ps", "pe", "m", "mx", "my", "mt", "mr", "mb", "ml", "ms", "me", "gap", "gap-x", "gap-y", "w", "h", "size", "min-w", "min-h", "inset", "top", "right", "bottom", "left", "z", "opacity"].map(
    (name): [string, RegExp] => [name, new RegExp(`^-?${name}-${SIZE}$`)],
  ),
  ["max-w", /^max-w-\S+$/],
  ["max-h", /^max-h-\S+$/],
  ["display", /^(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|contents|hidden|table)$/],
  ["position", /^(?:static|relative|absolute|fixed|sticky)$/],
  ["direction", /^flex-(?:row|col)(?:-reverse)?$/],
  ["items", /^items-\S+$/],
  ["justify", /^justify-(?!items|self)\S+$/],
  ["rounded", /^rounded(?:-(?!(?:t|r|b|l|s|e|tl|tr|bl|br|ss|se|es|ee)(?:-|$))\S+)?$/],
  ["shadow", /^shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|none|\[.+\]))?$/],
  ["align", /^text-(?:left|center|right|justify|start|end)$/],
  ["wrap", /^text-(?:wrap|nowrap|balance|pretty|ellipsis|clip)$/],
  ["text", /^text-(?:xs|sm|base|lg|xl|[2-9]xl|\[(?:length:|[\d.]).*\])(?:\/\S+)?$/],
  ["colour", new RegExp(`^text-${COLOUR}$`)],
  ["weight", /^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/],
  ["background", new RegExp(`^bg-(?!clip|origin|blend|gradient|linear|radial|conic|no-repeat|repeat|cover|contain|center|fixed|local)${COLOUR}$`)],
  ["border", /^border(?:-(?:0|2|4|8|\[\d.*\]))?$/],
];
/** The things that a class for a wider thing sets too: after p-3, an earlier px-4 says nothing. */
const COVERS: Record<string, string[]> = {
  p: ["px", "py", "pt", "pr", "pb", "pl", "ps", "pe"],
  px: ["pr", "pl", "ps", "pe"],
  py: ["pt", "pb"],
  m: ["mx", "my", "mt", "mr", "mb", "ml", "ms", "me"],
  mx: ["mr", "ml", "ms", "me"],
  my: ["mt", "mb"],
  gap: ["gap-x", "gap-y"],
  size: ["w", "h"],
  inset: ["top", "right", "bottom", "left"],
};

/** Class names joined as tailwind-merge joins them: of two classes for the same thing, the last one stays. */
export function merge(...given: Names[]): string {
  const taken = new Set<string>();
  const kept: string[] = [];
  for (const name of clsx(...given).split(/\s+/).filter(Boolean).reverse()) {
    // What comes before the last colon outside brackets says when the class counts, such as hover: and md:.
    const when = /^(?:(?:[^:[\]()]|\[[^\]]*\]|\([^)]*\))+:)*/.exec(name)?.[0] ?? "";
    const about = ABOUT.find(([, shape]) => shape.test(name.slice(when.length).replace(/^!|!$/g, "")))?.[0];
    if (about !== undefined) {
      if (taken.has(when + about)) continue;
      for (const each of [about, ...(COVERS[about] ?? [])]) taken.add(when + each);
    }
    kept.push(name);
  }
  return kept.reverse().join(" ");
}

type Choice = string | number | boolean | null | undefined;
interface Variants {
  variants?: Record<string, Record<string, Names>>;
  defaultVariants?: Record<string, Choice>;
  compoundVariants?: Record<string, unknown>[];
}

/** The classes of a component by its variants, as class-variance-authority makes them. */
export function cva(base?: Names, config: Variants = {}) {
  return (props: Record<string, unknown> = {}): string => {
    const chosen = (name: string) => (props[name] === undefined ? config.defaultVariants?.[name] : (props[name] as Choice));
    const own = Object.entries(config.variants ?? {}).map(([name, choices]) => {
      const value = chosen(name);
      return value === null || value === undefined ? null : choices[String(value)];
    });
    const compound = (config.compoundVariants ?? []).map(({ class: one, className: two, ...when }) =>
      Object.entries(when).every(([name, value]) => (Array.isArray(value) ? value.includes(chosen(name)) : value === chosen(name))) ? [one as Names, two as Names] : null,
    );
    return clsx(base, own, compound, props.class as Names, props.className as Names);
  };
}

type Props = Record<string, unknown>;

/** Radix's Slot: it draws its one child with its own props on it. */
export function Slot({ children, ...props }: Props & { children?: React.ReactNode }) {
  const child = React.Children.toArray(children).find((each) => React.isValidElement(each)) as React.ReactElement<Props> | undefined;
  if (!child) return null;
  const mixed: Props = { ...props, ...child.props };
  for (const [name, own] of Object.entries(props)) {
    const theirs = child.props[name];
    if (/^on[A-Z]/.test(name) && typeof own === "function" && typeof theirs === "function") mixed[name] = (...given: unknown[]) => ((theirs as (...given: unknown[]) => void)(...given), (own as (...given: unknown[]) => void)(...given));
    else if (name === "style") mixed.style = { ...(own as object), ...(theirs as object) };
    else if (name === "className") mixed.className = clsx(own as Names, theirs as Names);
  }
  return React.cloneElement(child, mixed);
}

const address = (to: unknown): string => (typeof to === "string" ? to : ((to as { pathname?: string } | null)?.pathname ?? "#"));

/** The link of Next.js or React Router. A click goes nowhere, because the frame is one page. */
export function Link({ href, to, className, style, children, onClick, prefetch: _prefetch, replace: _replace, scroll: _scroll, shallow: _shallow, end: _end, state: _state, ...props }: Props) {
  // React Router asks a function what the link of the page that is open looks like. No page is open here.
  const asked = (value: unknown) => (typeof value === "function" ? (value as (now: object) => unknown)({ isActive: false, isPending: false }) : value);
  return (
    <a
      className={asked(className) as string | undefined}
      style={asked(style) as React.CSSProperties | undefined}
      {...props}
      href={address(href ?? to)}
      onClick={(event) => {
        event.preventDefault();
        (onClick as ((event: React.MouseEvent) => void) | undefined)?.(event);
      }}
    >
      {asked(children) as React.ReactNode}
    </a>
  );
}

/** The picture of Next.js, as it is, with no smaller copies made of it. */
export function Picture({ src, alt, fill, style, priority: _priority, quality: _quality, placeholder: _placeholder, blurDataURL: _blur, unoptimized: _unoptimized, loader: _loader, ...props }: Props) {
  const place = fill ? { position: "absolute", inset: 0, width: "100%", height: "100%" } : null;
  const all = place || style ? { ...place, ...(style as object) } : undefined;
  return <img src={typeof src === "string" ? src : (src as { src?: string } | null)?.src} alt={(alt as string | undefined) ?? ""} {...props} style={all as React.CSSProperties | undefined} />;
}

/** The label and the line of Radix. */
const Label = (props: Props) => <label {...props} />;
const Separator = ({ orientation = "horizontal", decorative: _decorative, ...props }: Props) => <div role="separator" data-orientation={orientation as string} {...props} />;

const nothing = () => undefined;
const router = { push: nothing, replace: nothing, refresh: nothing, back: nothing, forward: nothing, prefetch: nothing };

/** What each package gives, by the name that code imports. */
export const PACKAGES: Record<string, Record<string, unknown>> = {
  clsx: { clsx, cn: merge, cx: clsx, default: clsx },
  "tailwind-merge": { twMerge: merge, twJoin: clsx },
  "class-variance-authority": { cva, cx: clsx },
  "@radix-ui/react-slot": { Slot, Root: Slot },
  "@radix-ui/react-label": { Label, Root: Label },
  "@radix-ui/react-separator": { Separator, Root: Separator },
  "radix-ui": { Slot: { Slot, Root: Slot }, Label: { Label, Root: Label }, Separator: { Separator, Root: Separator } },
  "next/link": { default: Link },
  "next/image": { default: Picture },
  "next/navigation": { useRouter: () => router, usePathname: () => "/", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) },
  "react-router": { Link, NavLink: Link, useNavigate: () => nothing, useLocation: () => ({ pathname: "/", search: "", hash: "" }), useParams: () => ({}) },
};
PACKAGES["react-router-dom"] = PACKAGES["react-router"]!;
