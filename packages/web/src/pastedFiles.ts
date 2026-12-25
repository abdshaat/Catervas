import { useEffect, useRef, type RefObject } from "react";
import type { Attached } from "./attach";

/** What a paste gives, as far as this file reads it. */
export interface Pasted {
  files?: ArrayLike<File> | null;
  getData: (type: string) => string;
}

/** The name every browser gives a picture that was copied as a picture, such as a screenshot, and not as a file. */
const COPIED_PICTURE = /^image(\.(?:png|jpe?g|webp|gif))$/i;

/** The places where a paste belongs to what holds the cursor, and not to the message box. */
const TAKES_ITS_OWN_PASTE = "input, textarea, select, [contenteditable], [role='grid'], dialog, [role='dialog']";

/**
 * The files a paste holds, ready to attach, or none when the paste is text and the browser must paste it.
 *
 * Text wins over a picture beside it, because Excel and similar programs put a picture of the copied cells next to
 * their text. Two kinds of text only name what was copied, and do not win: the names or places of copied files, and
 * the address of a picture copied from a web page. A copied picture has no name of its own, so each gets one that
 * no other file in the box has.
 */
export function pastedFiles(clipboard: Pasted | null | undefined, already: readonly Attached[]): File[] {
  const files = Array.from(clipboard?.files ?? []);
  if (!clipboard || files.length === 0) return [];
  const text = clipboard.getData("text/plain").trim();
  if (text !== "" && !namesOnly(text, files) && !pictureAddress(text, clipboard.getData("text/html"))) return [];
  const taken = new Set(already.map((each) => each.name));
  return files.map((file) => {
    const ending = COPIED_PICTURE.exec(file.name)?.[1]?.toLowerCase();
    if (ending === undefined) return file;
    let name = `Pasted picture${ending}`;
    for (let number = 2; taken.has(name); number++) name = `Pasted picture ${number}${ending}`;
    taken.add(name);
    return new File([file], name, { type: file.type });
  });
}

/** Whether every line of the text is the name, the place or the `file:` address of one of the files. */
function namesOnly(text: string, files: readonly File[]): boolean {
  const names = new Set(files.map((file) => file.name));
  return text.split(/\r?\n/).every((line) => {
    const last = line.trim().split(/[\\/]/).pop() ?? "";
    return names.has(last) || (line.startsWith("file:") && names.has(decoded(last)));
  });
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // A per cent sign that starts no code: the name is as it stands.
    return part;
  }
}

/** Whether the text is only the address of a picture that the page copied from showed. */
function pictureAddress(text: string, html: string): boolean {
  return /^(?:https?|data|blob):\S+$/i.test(text) && /<img\b/i.test(html);
}

/**
 * Give the files of each paste on the page to the message box, also when the cursor is nowhere: after a screenshot
 * the person comes back to the window and presses Ctrl+V. A paste in another field, or while a dialog is open,
 * stays there. Returns what stops it.
 */
export function onPastedFiles(
  page: Window,
  box: () => HTMLElement | null,
  read: (clipboard: Pasted | null) => File[],
  take: (files: File[]) => void,
): () => void {
  const paste = (event: ClipboardEvent) => {
    if (event.defaultPrevented) return;
    const message = box();
    if (!message) return;
    if (event.target !== message) {
      const target = event.target as Partial<Element> | null;
      if (target?.closest?.(TAKES_ITS_OWN_PASTE) || page.document.querySelector("dialog[open], [aria-modal='true']")) return;
    }
    const files = read(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    take(files);
    message.focus();
  };
  page.addEventListener("paste", paste);
  return () => page.removeEventListener("paste", paste);
}

/** Attach what the person pastes, such as a copied screenshot, to the message in `box` while `on`. */
export function usePastedFiles(box: RefObject<HTMLTextAreaElement | null>, on: boolean, attached: readonly Attached[], take: (files: File[]) => void): void {
  // The listener is set up once, and reads the newest version of these.
  const latest = useRef({ attached, take });
  latest.current = { attached, take };
  useEffect(() => {
    if (!on) return;
    return onPastedFiles(
      window,
      () => box.current,
      (clipboard) => pastedFiles(clipboard, latest.current.attached),
      (files) => latest.current.take(files),
    );
  }, [on, box]);
}
