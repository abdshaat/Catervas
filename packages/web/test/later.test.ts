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
  vi.stubGlobal("document", document);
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
