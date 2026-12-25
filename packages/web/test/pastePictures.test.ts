import { describe, expect, it } from "vitest";
import { chooseFiles, type Attached } from "../src/attach";
import { onPastedFiles, pastedFiles } from "../src/pastedFiles";

const file = (name: string, text = "picture") => new File([text], name, { type: "image/png" });
const attached = (name: string): Attached => ({ key: name, name, bytes: 7, group: "picture", id: "u1" });
/** What a browser says the clipboard holds. */
const clipboard = (files: File[], texts: Record<string, string> = {}) => ({ files, getData: (type: string) => texts[type] ?? "" });
const names = (files: File[]) => files.map((each) => each.name);

describe("what a paste holds", () => {
  it("takes a copied screenshot, under a name that says where it came from", () => {
    expect(names(pastedFiles(clipboard([file("image.png")]), []))).toEqual(["Pasted picture.png"]);
  });

  it("keeps the bytes and the type of the picture it names", async () => {
    const [picture] = pastedFiles(clipboard([file("image.png", "the bytes")]), []);
    expect(await picture!.text()).toBe("the bytes");
    expect(picture!.type).toBe("image/png");
  });

  it("gives each screenshot its own name, so that a second one of the same size is not taken for the first", () => {
    const already = [attached("Pasted picture.png"), attached("Pasted picture 2.png")];
    const next = pastedFiles(clipboard([file("image.png")]), already);
    expect(names(next)).toEqual(["Pasted picture 3.png"]);
    expect(chooseFiles(next, already).chosen).toHaveLength(1);
    expect(names(pastedFiles(clipboard([file("image.png"), file("image.png")]), []))).toEqual(["Pasted picture.png", "Pasted picture 2.png"]);
  });

  it("keeps the name of a file copied in a file manager", () => {
    expect(names(pastedFiles(clipboard([file("contract.pdf")]), []))).toEqual(["contract.pdf"]);
  });

  it("leaves copied text alone, also when a program such as Excel puts a picture of it beside it", () => {
    expect(pastedFiles(clipboard([], { "text/plain": "hello" }), [])).toEqual([]);
    expect(pastedFiles(clipboard([file("image.png")], { "text/plain": "Rent\t1200", "text/html": "<table></table>" }), [])).toEqual([]);
    expect(pastedFiles(null, [])).toEqual([]);
  });

  it("takes files whose names or places the file manager also gives as text", () => {
    const two = [file("a one.png"), file("b.png")];
    expect(names(pastedFiles(clipboard(two, { "text/plain": "a one.png\nb.png" }), []))).toEqual(["a one.png", "b.png"]);
    expect(names(pastedFiles(clipboard(two, { "text/plain": "file:///home/maya/a%20one.png\r\n/home/maya/b.png\r\n" }), []))).toEqual(["a one.png", "b.png"]);
    expect(names(pastedFiles(clipboard([file("b.png")], { "text/plain": "C:\\Users\\maya\\b.png" }), []))).toEqual(["b.png"]);
    // A stray per cent sign is no address, and must not stop the paste with an error.
    expect(names(pastedFiles(clipboard([file("50%.png")], { "text/plain": "file:///home/maya/50%.png" }), []))).toEqual(["50%.png"]);
  });

  it("takes a picture copied from a web page, where the browser also gives its address", () => {
    const html = '<img src="https://example.com/cat.png">';
    expect(names(pastedFiles(clipboard([file("image.png")], { "text/html": html }), []))).toEqual(["Pasted picture.png"]);
    expect(names(pastedFiles(clipboard([file("image.png")], { "text/plain": "https://example.com/cat.png", "text/html": html }), []))).toEqual(["Pasted picture.png"]);
    // A cell of a table that holds an address stays text.
    expect(pastedFiles(clipboard([file("image.png")], { "text/plain": "https://example.com", "text/html": "<table></table>" }), [])).toEqual([]);
  });
});

describe("where a paste goes", () => {
  /** A page whose message box is `box`, that notes which files were taken. */
  function page({ dialog = false } = {}) {
    const taken: string[][] = [];
    const focused: string[] = [];
    const window = Object.assign(new EventTarget(), { document: { querySelector: () => (dialog ? {} : null) } });
    const box = { focus: () => focused.push("box"), closest: () => box };
    const stop = onPastedFiles(window as unknown as Window, () => box as unknown as HTMLElement, (data) => pastedFiles(data, []), (files) => taken.push(names(files)));
    /** Paste with the cursor in `target`; says whether Catervas kept the paste from the browser. */
    const paste = (target: unknown, data = clipboard([file("image.png")]), prevented = false) => {
      const event = new Event("paste", { cancelable: true });
      Object.defineProperty(event, "target", { value: target });
      Object.defineProperty(event, "clipboardData", { value: data });
      if (prevented) event.preventDefault();
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return { taken, focused, box, paste, stop };
  }
  const elsewhere = { closest: () => null };

  it("takes a picture pasted in the message box", () => {
    const { taken, box, paste } = page();
    expect(paste(box)).toBe(true);
    expect(taken).toEqual([["Pasted picture.png"]]);
  });

  it("takes one pasted with the cursor nowhere, and puts the cursor in the box", () => {
    const { taken, focused, paste } = page();
    expect(paste(elsewhere)).toBe(true);
    expect(taken).toHaveLength(1);
    expect(focused).toEqual(["box"]);
  });

  it("leaves a paste in another field, one under an open dialog, and one that another part of the page took", () => {
    const { taken, paste } = page();
    expect(paste({ closest: () => ({}) })).toBe(false);
    paste(elsewhere, clipboard([file("image.png")]), true);
    const under = page({ dialog: true });
    expect(under.paste(elsewhere)).toBe(false);
    expect([...taken, ...under.taken]).toEqual([]);
  });

  it("lets the browser paste text, and stops listening when told", () => {
    const { taken, box, paste, stop } = page();
    expect(paste(box, clipboard([], { "text/plain": "hello" }))).toBe(false);
    stop();
    expect(paste(box)).toBe(false);
    expect(taken).toEqual([]);
  });
});
