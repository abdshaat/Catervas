import { useEffect, useState, useSyncExternalStore } from "react";
import { type Whiteboard } from "@catervas/core";
import { call, HttpError } from "./store";
import { changesBetween } from "./whiteboardActions";

type Saved = { revision: number; content: Whiteboard; name: string };
export type Version = { number: number; madeBy: string | null; madeAt: number };
const sessions = new Map<string, DrawingSession>();
function warnOnLeave(event: BeforeUnloadEvent) {
  if ([...sessions.values()].some((s) => s.dirty || s.writing)) {
    event.preventDefault();
    event.returnValue = true;
  }
}
const same = (a: Whiteboard, b: Whiteboard) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Keep a failed or in-flight draft alive across navigation, without writing workspace data into browser storage. */
export class DrawingSession {
  private labels = 0;
  private failedRestore?: number;
  private listeners = new Set<() => void>();
  private counter = 0;
  private saved?: Saved;
  private undoStack: Whiteboard[] = [];
  private redoStack: Whiteboard[] = [];
  private loading = false;
  private requested = 0;
  readonly path: string;
  board?: Whiteboard;
  conflict?: Saved;
  error = "";
  writing = false;
  restoring = false;
  constructor(readonly id: string) {
    this.path = "/api/items/" + id + "/whiteboard";
  }
  get dirty() {
    return !!this.board && this.board !== this.saved?.content;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get revision() {
    return this.saved?.revision ?? 0;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    sessions.set(this.id, this);
    window.addEventListener("beforeunload", warnOnLeave);
    return () => {
      this.listeners.delete(fn);
      this.release();
    };
  };
  private release() {
    if (!this.listeners.size && !this.dirty && !this.writing && sessions.get(this.id) === this) sessions.delete(this.id);
    if (!sessions.size && typeof window !== "undefined") window.removeEventListener("beforeunload", warnOnLeave);
  }
  snapshot = () => this.counter;
  private emit() {
    this.counter++;
    for (const fn of this.listeners) fn();
    this.release();
  }
  private accept(s: Saved) {
    this.saved = s;
    this.board = s.content;
    this.error = "";
    this.conflict = undefined;
    this.undoStack = [];
    this.redoStack = [];
  }
  // Do not replace the base of a label that is still on screen. Its submission
  // must carry the same revision it opened on, just like a drag.
  beginLabel() {
    this.labels++;
    return () => {
      this.labels--;
      void this.load();
    };
  }
  async retry() {
    if (this.failedRestore != null) return this.save(this.failedRestore);
    if (this.dirty) return this.save();
    return this.load(0, true);
  }
  async load(version = 0, force = false) {
    this.requested = Math.max(this.requested, version);
    if (this.labels || this.loading || this.writing || (!force && this.saved && this.requested <= this.revision)) return;
    this.loading = true;
    const target = this.requested;
    try {
      const s = await call<Saved>("GET", this.path);
      if (this.writing || this.labels || s.revision < this.revision) return;
      if (s.revision === this.revision) {
        if (!this.dirty && this.failedRestore == null) this.error = "";
        return;
      }
      this.failedRestore = undefined;
      if (!this.dirty && (!this.board || !same(s.content, this.board))) this.accept(s);
      else if (same(s.content, this.board!)) {
        this.saved = { ...s, content: this.board! };
        this.error = "";
        this.conflict = undefined;
      } else if (this.saved && same(s.content, this.saved.content)) {
        // A title change advanced the revision without changing the drawing.
        this.saved = s;
        this.conflict = undefined;
        this.error = "";
        void this.save();
      } else this.conflict = s;
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.loading = false;
      this.emit();
      if (this.requested > target) void this.load();
    }
  }
  edit(next: Whiteboard, history: "edit" | "undo" | "redo" = "edit") {
    if (!this.board || this.restoring || same(next, this.board)) return;
    if (history === "edit") this.redoStack = [];
    this.failedRestore = undefined;
    const stack = history === "undo" ? this.redoStack : this.undoStack;
    stack.push(this.board);
    if (stack.length > 80) stack.shift();
    this.board = next;
    this.emit();
    if (!this.error && !this.conflict) void this.save();
  }
  undo() {
    const b = this.undoStack.pop();
    if (b) this.edit(b, "undo");
  }
  redo() {
    const b = this.redoStack.pop();
    if (b) this.edit(b, "redo");
  }
  async copyDraft(group: string) {
    if (!this.board || this.writing || !this.saved) return;
    const draft = this.board;
    const name = "Copy of " + this.saved.name.slice(0, 190);
    this.writing = true;
    this.emit();
    try {
      const saved = await call<{ id: string }>("POST", "/api/groups/" + group + "/whiteboards", { name, content: draft });
      if (this.board !== draft) return;
      this.useSaved();
      return saved.id;
    } finally {
      this.writing = false;
      this.emit();
    }
  }
  useSaved() {
    if (this.conflict) {
      this.accept(this.conflict);
      this.emit();
    }
  }
  async save(restore?: number) {
    if (!this.saved || !this.board || this.writing || this.conflict) return;
    this.error = "";
    this.writing = true;
    this.restoring = restore != null;
    this.failedRestore = undefined;
    this.emit();
    let stale = false;
    try {
      if (restore != null) this.accept(await call<Saved>("PUT", this.path, { revision: this.revision, restore }));
      while (this.dirty) {
        const pending: Whiteboard = this.board;
        if (same(pending, this.saved.content)) {
          this.board = this.saved.content;
          break;
        }
        const changes = changesBetween(this.saved.content, pending);
        const result = await call<Saved>("PUT", this.path, { revision: this.revision, changes });
        // The next gesture can already hold this draft. Preserve its identity when a save just acknowledges it.
        this.saved = same(pending, result.content) ? { ...result, content: pending } : result;
        if (this.board === pending) this.board = this.saved.content;
      }
    } catch (e) {
      stale = e instanceof HttpError && e.status === 409;
      if (!stale) this.failedRestore = restore;
      this.error = (e as Error).message;
    } finally {
      this.writing = false;
      this.restoring = false;
      this.emit();
      if (stale || this.requested > this.revision) void this.load(this.requested, true);
    }
  }
}
/** Permanent removal also ends local recovery for a board and its descendants. */
export function forgetWhiteboards(ids: string[]) {
  for (const id of ids) sessions.delete(id);
  if (!sessions.size && typeof window !== "undefined") window.removeEventListener("beforeunload", warnOnLeave);
}

export function useWhiteboard(id: string, version?: number) {
  const [session] = useState(() => sessions.get(id) ?? new DrawingSession(id));
  useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => {
    void session.load(version);
  }, [session, version]);
  return session;
}
