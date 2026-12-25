import * as React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import { createLucideIcon } from "lucide-react";
import { PACKAGES } from "./designLibraries.js";

/*
 * What runs an item written in React inside a design system's closed frame. It is built apart from the dashboard
 * (vite.frame.config.ts) into one file, which the daemon writes into the frame, because the frame loads nothing. The
 * daemon turns the item's code into plain functions first (react-code.ts and design-system-react.ts).
 */

type Target = { item: string } | { library: string } | { missing: string } | { icons: true } | { styles: true } | { picture: string } | { names: Record<string, string> };
interface Plan {
  modules: { id: string }[];
  links: Record<string, Record<string, Target>>;
  show: { name: string; id: string; export: string }[];
  named: boolean;
  pictures: Record<string, string>;
  icons: Record<string, Parameters<typeof createLucideIcon>[0]>;
}
// Code of a project asks where it runs. In a design system it runs as it does while somebody works on it.
(globalThis as { process?: unknown }).process ??= { env: { NODE_ENV: "development" } };

type Exports = Record<string, unknown>;
type Module = (exports: Exports, need: (from: string) => unknown, h: typeof React.createElement, fragment: typeof React.Fragment) => void;

const LIBRARIES: Record<string, Exports> = {
  react: { ...React, default: React },
  "react-dom": { createPortal: ReactDOM.createPortal, flushSync: ReactDOM.flushSync, default: ReactDOM },
  ...PACKAGES,
};

/** A package that is not here. Its names can be imported, and what uses one says that it is not here. */
function hole(name: string): Exports {
  const fail = () => {
    throw new Error(`The package ${name} is not in the preview.`);
  };
  const quiet = new Set<string | symbol>(["$$typeof", "defaultProps", "contextType", "displayName", "name", "prototype", "then"]);
  const each = new Proxy(fail, { get: (_, key) => (typeof key === "symbol" || quiet.has(key) ? undefined : fail()), construct: fail });
  return new Proxy({}, { get: () => each, has: () => true });
}

function tell(error: unknown): string {
  const words = error instanceof Error ? error.message : String(error);
  try {
    // "empty": the words of the failure stand where the item was to show.
    parent.postMessage({ dsFrame: "error", value: words.slice(0, 300), empty: true }, "*");
  } catch {
    // The preview is open in a tab of its own.
  }
  return words;
}

/** One example that fails says so in its place, and the others still show. */
class Guard extends React.Component<{ children: React.ReactNode }, { words: string | null }> {
  override state = { words: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { words: error instanceof Error ? error.message : String(error) };
  }
  override componentDidCatch(error: unknown) {
    tell(error);
  }
  override render() {
    return this.state.words === null ? this.props.children : <p className="ds-failed">This did not run: {this.state.words}</p>;
  }
}

export function run(plan: Plan, code: Record<string, Module>): void {
  const made = new Map<string, Exports>();
  // A picture named as asset:NAME shows the design system's own.
  const h = ((type: string, props: Record<string, unknown> | null, ...children: React.ReactNode[]) => {
    const src = props?.src;
    if (typeof src === "string" && src.startsWith("asset:")) return React.createElement(type, { ...props, src: plan.pictures[src.slice(6)] }, ...children);
    return React.createElement(type, props, ...children);
  }) as typeof React.createElement;
  // The icons of lucide-react that the items use, by the names that they import.
  const icons = Object.fromEntries(Object.entries(plan.icons).map(([name, icon]) => [name, createLucideIcon(icon as never)]));
  const load = (id: string): Exports => {
    const known = made.get(id);
    if (known) return known;
    const exports: Exports = {};
    made.set(id, exports);
    code[id]!(exports, (from) => find(id, from), h, React.Fragment);
    return exports;
  };
  const find = (id: string, from: string): unknown => {
    const target = plan.links[id]?.[from];
    if (!target) throw new Error(`"${from}" is not in this design system.`);
    if ("missing" in target) return hole(target.missing);
    if ("library" in target) return LIBRARIES[target.library];
    if ("icons" in target) return icons;
    if ("item" in target) return load(target.item);
    if ("picture" in target) return { default: plan.pictures[target.picture] };
    if ("names" in target) return Object.fromEntries(Object.entries(target.names).map(([name, holder]) => [name, load(holder)[name]]));
    // The names of a style sheet's classes are kept as they are written.
    const names = new Proxy({}, { get: (_, name) => String(name) });
    return { default: names };
  };
  const draw = (each: Plan["show"][number]) => {
    try {
      const Shown = load(each.id)[each.export] as React.ComponentType;
      return <Shown />;
    } catch (error) {
      return <p className="ds-failed">This did not run: {tell(error)}</p>;
    }
  };
  const stage = document.getElementById("ds-stage")!;
  const root = createRoot(stage);
  // At once, so that a picture held still has something on it before its timers stop.
  ReactDOM.flushSync(() =>
    root.render(
      plan.show.map((each) =>
        plan.named ? (
          <figure key={each.id} className="ds-example">
            <Guard>{draw(each)}</Guard>
            <figcaption>{each.name}</figcaption>
          </figure>
        ) : (
          <Guard key={each.id}>{draw(each)}</Guard>
        ),
      ),
    ),
  );
  // A bar or a card that stands alone fills the width that its item is seen at, as it fills a page. A button keeps its size.
  const alone = !plan.named && stage.hasAttribute("data-wide") && stage.childElementCount === 1 ? stage.firstElementChild! : null;
  if (alone) {
    // Inside a flex box every child counts as a block, so its own kind shows only without one.
    stage.style.display = "block";
    if (/^(inline|none|contents)/.test(getComputedStyle(alone).display)) stage.style.display = "";
  }
}
