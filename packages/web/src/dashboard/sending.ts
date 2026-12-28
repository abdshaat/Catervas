import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, attachmentProblem, tooManySentence } from "@catervas/core";
import { RemoteError, toBase64url, type ComputerLink } from "@catervas/remote";
import { isPicture, preparePicture, type Prepared } from "./picture";

/** A file in a message box, on its way to the main computer. */
export interface BoxFile {
  key: string;
  name: string;
  bytes: number;
  /** A small picture of it, or null for a file that is no picture. */
  small: string | null;
  /** "ready" once the computer has all of it, so that a message can name it. */
  state: "reading" | "sending" | "ready" | "failed";
  /** How much of it is there, from 0 to 1. */
  done: number;
  /** Why it did not arrive. */
  problem: string | null;
}
interface Held extends BoxFile {
  agentId: string;
  source: File;
  ready: File | null;
  /** The id that this page gives the upload, so that a piece can be sent again. */
  upload: string;
  gone: boolean;
}
/** The files of a message that goes now. `back` puts them in the box again, and with `anew` they go to the computer again. */
export interface Taken {
  ids: string[];
  files: BoxFile[];
  back: (anew?: boolean) => void;
}
type Link = Pick<ComputerLink, "call">;

/** The bytes of one piece. As text it is a third larger, and one call to the computer holds at most a megabyte. */
export const PIECE = 256 * 1024;
/** What goes out in a minute. The relay closes a connection that sends 8 MB in one, and the rest is for messages. */
const MINUTE = 60_000;
const A_MINUTE_HOLDS = 6 * 1024 * 1024;
/** How often a piece is sent again without any news, and the pause before that. */
const TRIES = 6;
const PAUSE = 1_500;
/** Said of a file that can be sent again as it is. The computer's own sentence says why it refuses one. */
export const LOST = "This file did not arrive. Press it to try again.";
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((each) => each.toString(16).padStart(2, "0")).join("");
/** The bytes as base64, as the computer reads them. */
export function base64(bytes: Uint8Array): string {
  const text = toBase64url(bytes).replace(/-/g, "+").replace(/_/g, "/");
  return text + "=".repeat((4 - (text.length % 4)) % 4);
}

/**
 * The files of all message boxes. Each goes to the computer as soon as it is attached, in pieces, one file after the
 * other. A lost connection costs one piece: the computer says how much it has, and the file goes on from there.
 */
export class Sending {
  private readonly boxes = new Map<string, Held[]>();
  private line: Promise<void> = Promise.resolve();
  private sent: { at: number; bytes: number }[] = [];
  private count = 0;

  constructor(
    private readonly options: {
      /** The connection to the computer, when there is one again. It fails when the browser may not come any more. */
      connected: () => Promise<Link>;
      changed: (place: string, files: BoxFile[]) => void;
      tell: (problem: string) => void;
      prepare?: (file: File) => Promise<Prepared | null>;
    },
  ) {}

  private show(place: string): void {
    const files = this.boxes.get(place) ?? [];
    this.options.changed(place, files.map(({ key, name, bytes, small, state, done, problem }) => ({ key, name, bytes, small, state, done, problem })));
  }
  private change(held: Held, change: Partial<Held>): void {
    Object.assign(held, change);
    if (held.gone) return;
    for (const [place, files] of this.boxes) if (files.includes(held)) return this.show(place);
  }

  add(place: string, agentId: string, files: readonly File[]): void {
    const box = [...(this.boxes.get(place) ?? [])];
    const refused: string[] = [];
    for (const file of files) {
      if (box.some((each) => each.source.name === file.name && each.source.size === file.size && each.source.lastModified === file.lastModified)) continue;
      const problem = isPicture(file) ? null : attachmentProblem(file.name, file.size, MAX_ATTACHMENT_BYTES);
      if (problem) {
        refused.push(files.length > 1 ? `${file.name}: ${problem}` : problem);
        continue;
      }
      if (box.length >= MAX_ATTACHMENTS) {
        refused.push(tooManySentence());
        break;
      }
      // A phone gives each photo of its camera the same name.
      let name = file.name;
      for (let number = 2; box.some((each) => each.name === name); number++) name = file.name.replace(/(\.[^.]*)?$/, (ending) => ` ${number}${ending}`);
      box.push({ key: `file-${++this.count}`, name, bytes: file.size, small: null, state: "reading", done: 0, problem: null, agentId, source: file, ready: null, upload: newId(), gone: false });
    }
    const added = box.slice(this.boxes.get(place)?.length ?? 0);
    this.boxes.set(place, box);
    this.show(place);
    if (refused.length > 0) this.options.tell(refused.join(" "));
    for (const held of added) this.queue(held);
  }

  remove(place: string, key: string): void {
    const box = this.boxes.get(place) ?? [];
    for (const held of box) if (held.key === key) held.gone = true;
    this.boxes.set(place, box.filter((each) => each.key !== key));
    this.show(place);
  }

  again(place: string, key: string): void {
    const held = this.boxes.get(place)?.find((each) => each.key === key);
    if (held?.state !== "failed") return;
    this.change(held, { state: "reading", done: 0, problem: null, upload: newId() });
    this.queue(held);
  }

  /** The files of a box for another agent. The computer keeps each file for the agent it came for, so they go again. */
  give(place: string, agentId: string): void {
    const box = this.boxes.get(place) ?? [];
    if (box.every((each) => each.agentId === agentId)) return;
    const next = box.map((each): Held => {
      if (each.agentId === agentId) return each;
      each.gone = true;
      return { ...each, key: `file-${++this.count}`, agentId, state: "reading", done: 0, problem: null, upload: newId(), gone: false };
    });
    this.boxes.set(place, next);
    this.show(place);
    for (const held of next) if (held.state === "reading") this.queue(held);
  }

  /**
   * Take the files out of a box for the message that goes now, with the function that puts them back. `anew` sends them
   * to the computer again, for when it does not have them any more.
   */
  take(place: string): Taken {
    const files = this.boxes.get(place) ?? [];
    this.boxes.delete(place);
    this.show(place);
    return {
      ids: files.map((each) => each.upload),
      files,
      back: (anew = false) => {
        if (anew) for (const held of files) Object.assign(held, { state: "reading", done: 0, problem: null, upload: newId() });
        this.boxes.set(place, [...files, ...(this.boxes.get(place) ?? [])]);
        this.show(place);
        if (anew) for (const held of files) this.queue(held);
      },
    };
  }

  clear(): void {
    for (const place of [...this.boxes.keys()]) {
      for (const held of this.boxes.get(place)!) held.gone = true;
      this.boxes.delete(place);
      this.show(place);
    }
  }

  private queue(held: Held): void {
    this.line = this.line.then(() => this.send(held)).catch(() => this.change(held, { state: "failed", problem: LOST }));
  }

  private async send(held: Held): Promise<void> {
    if (held.gone) return;
    if (!held.ready) {
      const made = isPicture(held.source) ? await (this.options.prepare ?? preparePicture)(held.source) : { file: held.source, small: null };
      if (!made) return this.change(held, { state: "failed", problem: "This browser cannot open this picture. Save it as a JPEG or PNG first." });
      const ending = /\.[^.]*$/.exec(made.file.name)?.[0] ?? "";
      const name = held.name.replace(/(\.[^.]*)?$/, ending);
      const problem = attachmentProblem(name, made.file.size, MAX_ATTACHMENT_BYTES);
      this.change(held, { ready: made.file, small: made.small, name, bytes: made.file.size, ...(problem && { state: "failed", problem }) });
      if (problem) return;
    }
    this.change(held, { state: "sending" });
    const file = held.ready!;
    let have = 0;
    let tries = 0;
    while (!held.gone) {
      const link = await this.options.connected();
      const piece = new Uint8Array(await file.slice(have, have + PIECE).arrayBuffer());
      const data = base64(piece);
      await this.pace(data.length);
      if (held.gone) return;
      try {
        const answer = await link.call<{ have: number } | { id: string }>("PUT", `/api/agents/${held.agentId}/uploads/${held.upload}`, { name: held.name, size: file.size, at: have, data });
        if ("id" in answer) return this.change(held, { state: "ready", done: 1 });
        if (answer.have > have) tries = 0;
        else if (++tries >= TRIES) break;
        have = answer.have;
        this.change(held, { done: have / file.size });
      } catch (error) {
        const refused = error instanceof RemoteError && error.status >= 400 && error.status < 500 && error.status !== 429;
        if (refused) return this.change(held, { state: "failed", problem: (error as RemoteError).message });
        if (++tries >= TRIES) break;
        await wait(PAUSE);
      }
    }
    this.change(held, { state: "failed", problem: LOST });
  }

  /** Wait until the last minute has room for this much. */
  private async pace(bytes: number): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((each) => now - each.at < MINUTE);
      if (this.sent.reduce((sum, each) => sum + each.bytes, 0) + bytes <= A_MINUTE_HOLDS) break;
      await wait(this.sent[0]!.at + MINUTE - now + 50);
    }
    this.sent.push({ at: Date.now(), bytes });
  }
}
