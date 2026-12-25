import * as React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";

/*
 * What runs an item written in React inside a design system's closed frame. It is built apart from the dashboard
 * (vite.frame.config.ts) into one file, which the daemon writes into the frame, because the frame loads nothing. The
 * daemon turns the item's code into plain functions first (react-code.ts and design-system-react.ts).
 */

type Target = { item: string } | { library: "react" | "react-dom" | "clsx" } | { styles: true } | { picture: string } | { names: Record<string, string> };
interface Plan {
  modules: { id: string }[];
  links: Record<string, Record<string, Target>>;
  show: { name: string; id: string; export: string }[];
  named: boolean;
  pictures: Record<string, string>;
}
type Exports = Record<string, unknown>;
type Module = (exports: Exports, need: (from: string) => unknown, h: typeof React.createElement, fragment: typeof React.Fragment) => void;

/** Class names joined as clsx and cn join them. */
function clsx(...given: unknown[]): string {
  const names: string[] = [];
  for (const each of given) {
    if (!each || each === true) continue;
    if (Array.isArray(each)) names.push(clsx(...(each as unknown[])));
    else if (typeof each === "object") names.push(...Object.entries(each).flatMap(([name, on]) => (on ? [name] : [])));
    else names.push(String(each as string | number));
  }
  return names.filter(Boolean).join(" ");
}

const LIBRARIES: Record<string, Exports> = {
  react: { ...React, default: React },
  "react-dom": { createPortal: ReactDOM.createPortal, flushSync: ReactDOM.flushSync, default: ReactDOM },
  clsx: { clsx, cn: clsx, cx: clsx, default: clsx },
};

function tell(error: unknown): string {
  const words = error instanceof Error ? error.message : String(error);
  try {
    parent.postMessage({ dsFrame: "error", value: words.slice(0, 300) }, "*");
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
    if ("library" in target) return LIBRARIES[target.library];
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
}
