import { Component, createElement as h, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { later, loadWhenQuiet, WhenLoaded } from "../src/later";
import { TinyDocument, TinyNode } from "./tinyPage";

/**
 * The parts of the dashboard that load later, such as the page editor. With React's own `lazy`, the first document
 * after each start of the dashboard was ready after 80 ms and showed after 330 ms, because React holds back a part
 * that comes after a "Loading" for 300 ms. These tests run with React's real clock, without `act`, which hides that.
 */
let box: TinyNode;
let root: { render: (node: ReactNode) => void; unmount: () => void };
const words = () => (box.childNodes as TinyNode[]).map(textOf).join("");
const textOf = (node: TinyNode): string => (node.nodeType === 3 ? (node.nodeValue ?? "") : node.childNodes.length > 0 ? node.childNodes.map(textOf).join("") : ((node as { textContent?: string }).textContent ?? ""));
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(said: string) {
  for (let at = 0; at < 200 && words() !== said; at++) await sleep(5);
  expect(words()).toBe(said);
}

beforeEach(async () => {
  const document = new TinyDocument();
  vi.stubGlobal("document", Object.assign(document, { head: document.body }));
  vi.stubGlobal("window", { document, HTMLIFrameElement: class {}, addEventListener: () => {}, removeEventListener: () => {} });
  box = document.createElement("div");
  root = (await import("react-dom/client")).createRoot(box as unknown as Element) as typeof root;
});
afterEach(async () => {
  root.unmount();
  await sleep(5);
  vi.unstubAllGlobals();
});

const Editor = ({ name }: { name: string }) => h("p", null, `The editor of ${name}`);
const shown = (part: ReturnType<typeof later<typeof Editor>>, name = "Plan") =>
  h(WhenLoaded<typeof Editor>, { part, meanwhile: h("p", null, "Loading"), children: (Part) => h(Part, { name }) });

describe("a part that loads later", () => {
  it("shows as soon as it is there, and not 300 ms after the word Loading", async () => {
    const part = later(() => sleep(20).then(() => Editor));
    root.render(shown(part));
    await until("Loading");
    const began = performance.now();
    await until("The editor of Plan");
    expect(performance.now() - began).toBeLessThan(200);
  });

  it("shows at once when it was loaded before", async () => {
    const get = vi.fn(async () => Editor);
    const part = later(get);
    await part.load();
    const seen: string[] = [];
    const Loading = () => (seen.push("Loading"), null);
    root.render(h(WhenLoaded<typeof Editor>, { part, meanwhile: h(Loading), children: (Part) => h(Part, { name: "Plan" }) }));
    await until("The editor of Plan");
    expect(seen).toEqual([]);
    await part.load();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("says that it failed, and loads again when it is asked for again", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const get = vi.fn(async () => Editor).mockRejectedValueOnce(new Error("no network"));
    const part = later(get);
    class Failure extends Component<{ children: ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError = () => ({ failed: true });
      render = () => (this.state.failed ? h("p", null, "Not shown") : this.props.children);
    }
    root.render(h(Failure, { key: 1 }, shown(part)));
    await until("Not shown");
    root.render(h(Failure, { key: 2 }, shown(part)));
    await until("The editor of Plan");
    expect(get).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });

  it("does not trouble a place that the person left meanwhile", async () => {
    const part = later(() => sleep(20).then(() => Editor));
    root.render(shown(part));
    await until("Loading");
    root.render(h("p", null, "Home"));
    await until("Home");
    await sleep(40);
    expect(words()).toBe("Home");
  });
});

/**
 * The styles of a part are a file of their own. Vite asks for that file one time and never again, also when it could
 * not load, so a second try showed a document without its bullets, table lines and heading sizes.
 */
describe("the styles of a part that loads later", () => {
  class Styles extends TinyNode {
    rel = "stylesheet";
    constructor(readonly href: string) {
      super(document as unknown as TinyDocument, 1, "LINK");
    }
    cloneNode = () => new Styles(this.href);
    get isConnected() {
      return this.parentNode !== null;
    }
    replaceWith(other: TinyNode) {
      this.parentNode?.insertBefore(other, this);
      this.parentNode?.removeChild(this);
    }
    /** The browser tells the element, and first everything that listens on the page for what happens inside it. */
    ends(how: "load" | "error") {
      (document as unknown as TinyDocument).tell(how, { target: this });
      this.tell(how);
    }
  }
  const links = () => (document as unknown as TinyDocument).body.all((node) => node instanceof Styles) as Styles[];
  /** What Vite does: it puts the styles in the page the first time only, and waits for them. */
  function vite() {
    let seen = false;
    return vi.fn(async () => {
      if (!seen) {
        seen = true;
        const link = new Styles("/editor.css");
        (document as unknown as TinyDocument).body.appendChild(link);
        await new Promise<void>((done, fail) => {
          link.addEventListener("load", () => done());
          link.addEventListener("error", () => fail(new Error("Unable to preload CSS")));
        });
      }
      return Editor;
    });
  }

  it("load again after they failed, before the part shows", async () => {
    const part = later(vite());
    const first = part.load();
    await sleep(0);
    const broken = links()[0]!;
    broken.ends("error");
    await expect(first).rejects.toThrow("Unable to preload CSS");
    const second = part.load();
    await sleep(0);
    expect(links()).toHaveLength(1);
    expect(links()[0]).not.toBe(broken);
    expect(part.loaded).toBeNull();
    links()[0]!.ends("load");
    expect(await second).toBe(Editor);
  });

  it("keep the part away as long as they cannot load, and are asked for at each try", async () => {
    const part = later(vite());
    const first = part.load();
    await sleep(0);
    links()[0]!.ends("error");
    await expect(first).rejects.toThrow();
    const second = part.load();
    await sleep(0);
    links()[0]!.ends("error");
    await expect(second).rejects.toThrow();
    expect(part.loaded).toBeNull();
    const third = part.load();
    await sleep(0);
    links()[0]!.ends("load");
    expect(await third).toBe(Editor);
    expect(links()).toHaveLength(1);
  });

  it("stay as they are when they load the first time, also beside a part that failed", async () => {
    const good = later(vite());
    const bad = later(vite());
    const one = good.load();
    const other = bad.load();
    await sleep(0);
    const [here, broken] = links();
    broken!.ends("error");
    await expect(other).rejects.toThrow();
    const again = bad.load();
    await sleep(0);
    expect(links()[0]).toBe(here);
    here!.ends("load");
    links()[1]!.ends("load");
    expect(await one).toBe(Editor);
    expect(await again).toBe(Editor);
  });

  it("load again also when something took their element out of the page", async () => {
    const part = later(vite());
    const first = part.load();
    await sleep(0);
    const broken = links()[0]!;
    broken.ends("error");
    await expect(first).rejects.toThrow();
    broken.parentNode!.removeChild(broken);
    const second = part.load();
    await sleep(0);
    expect(links()).toHaveLength(1);
    links()[0]!.ends("load");
    expect(await second).toBe(Editor);
  });

  it("never keep another part away, whether they fail each time or do not answer", async () => {
    const bad = later(vite());
    const first = bad.load();
    await sleep(0);
    links()[0]!.ends("error");
    await expect(first).rejects.toThrow();
    const good = later(vite());
    const one = good.load();
    await sleep(0);
    const [broken, own] = links();
    expect(broken!.href).toBe("/editor.css");
    own!.ends("load");
    expect(await one).toBe(Editor);
    // The second try of the first part gets no answer. A third part does not wait for it.
    void bad.load();
    const third = later(vite());
    const other = third.load();
    await sleep(0);
    links().at(-1)!.ends("load");
    expect(await other).toBe(Editor);
    expect(bad.loaded).toBeNull();
  });

  it("are asked for one time when two places open the part at the same moment", async () => {
    const part = later(vite());
    const first = part.load();
    await sleep(0);
    links()[0]!.ends("error");
    await expect(first).rejects.toThrow();
    const both = [part.load(), part.load()];
    await sleep(0);
    expect(part.loaded).toBeNull();
    expect(links()).toHaveLength(1);
    links()[0]!.ends("load");
    expect(await Promise.all(both)).toEqual([Editor, Editor]);
  });
});

describe("the parts that a person will open soon", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("load one after another in quiet moments after the start", async () => {
    const quiet: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (call: () => void) => quiet.push(call));
    const order: string[] = [];
    loadWhenQuiet([later(async () => void order.push("page")), later(async () => void order.push("sheet"))]);
    expect(quiet).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(order).toEqual([]);
    quiet.shift()!();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(order).toEqual(["page"]);
    quiet.shift()!();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(order).toEqual(["page", "sheet"]);
  });

  it("load too in a browser that does not tell its quiet moments, and go on after one that fails", async () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    const order: string[] = [];
    loadWhenQuiet([later(() => Promise.reject(new Error("no network"))), later(async () => void order.push("sheet"))]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(order).toEqual(["sheet"]);
  });

  it("wait for the person when the browser must save data", async () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    const get = vi.fn(async () => Editor);
    loadWhenQuiet([later(get)]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(get).not.toHaveBeenCalled();
  });
});
