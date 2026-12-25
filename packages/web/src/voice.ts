/**
 * The parts of voice typing that need no browser: where the spoken words go
 * in the message box, which kind of recording to make, and what to say when
 * the microphone cannot be used. The recorder itself is in recorder.ts.
 */

/** Holding the button or the keys at least this long means "talk while held"; a shorter press toggles. */
export const HOLD_MS = 400;

/** A recording stops by itself after this long, well inside what the services accept. */
export const MAX_RECORDING_MS = 10 * 60 * 1000;

/** The keyboard shortcut, in words, for buttons and help text. */
export const SHORTCUT = "Ctrl+Shift+Space";

/** Whether a key press is the voice shortcut. */
export function isShortcut(event: Pick<KeyboardEvent, "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): boolean {
  return event.code === "Space" && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
}

/**
 * Put spoken words into the message at the cursor, or over the selected text,
 * leaving everything else as it was. A space is added on either side where the
 * words would otherwise run into what is already written.
 */
export function insertSpoken(
  text: string,
  start: number,
  end: number,
  spoken: string,
): { text: string; cursor: number } {
  const words = spoken.trim();
  if (words === "") return { text, cursor: end };
  const before = text.slice(0, start);
  const after = text.slice(end);
  const lead = before !== "" && !/\s$/.test(before) ? " " : "";
  const trail = after !== "" && !/^[\s.,;:!?)\]}]/.test(after) ? " " : "";
  const inserted = lead + words + trail;
  return { text: before + inserted + after, cursor: before.length + inserted.length };
}

/**
 * The kind of recording to make. Chrome and Firefox record Opus in WebM or Ogg;
 * Safari records MP4. Every speech service Catervas offers takes all three.
 */
export function recordingType(isSupported: (type: string) => boolean): string | undefined {
  return ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"].find(isSupported);
}

/** "0:07", "1:42". */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const TOLD_KEY = "catervas-voice-told";

/** Whether this browser already said, once, where the voice goes with the browser's own speech recognition. */
export function toldWhereVoiceGoes(): boolean {
  try {
    return localStorage.getItem(TOLD_KEY) !== null;
  } catch {
    return false;
  }
}

/** Keep that it was said, so that it is never said again in this browser. */
export function keepToldWhereVoiceGoes(): void {
  try {
    localStorage.setItem(TOLD_KEY, "1");
  } catch {
    // Without storage it is said once each time the page opens.
  }
}

/** Said beside the microphone before its first use, while the browser's own speech recognition is chosen. */
export const WHERE_VOICE_GOES =
  "Your browser turns your voice into text. To do that, it sends your voice to its maker, such as Google, Microsoft or Apple.";

/** What to tell the person when the browser would not give Catervas the microphone. */
export function microphoneProblem(name: string): string {
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "The browser was not allowed to use the microphone. Allow it for this page in the browser's site settings, then try again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone was found. Plug one in, or choose one in your computer's sound settings.";
    case "NotReadableError":
    case "AbortError":
      return "The microphone is in use by another program, or could not be started. Close the other program and try again.";
    case "insecure":
      return "The browser only lets a page use the microphone at this computer's own address. Open Catervas at http://localhost instead.";
    case "unsupported":
      return "This browser cannot record sound. Try a recent Chrome, Edge, Firefox or Safari.";
    default:
      return "The microphone could not be started.";
  }
}

/**
 * The browser's speech recognition reports what it has heard as a list of
 * pieces: settled ones, and at the end one it is still unsure of, which it
 * keeps rewriting. Joined, they are what to show in the message box now.
 */
export function joinResults(results: { transcript: string; isFinal: boolean }[]): {
  text: string;
  settled: boolean;
} {
  const text = results
    .map((result) => result.transcript.trim())
    .filter((piece) => piece !== "")
    .join(" ");
  return { text, settled: results.every((result) => result.isFinal) };
}

/** What to tell the person when the browser's own speech recognition stops with an error. */
export function speechProblem(code: string): string | null {
  switch (code) {
    case "no-speech":
      return "No words were heard. Check that the right microphone is chosen, and try again.";
    case "aborted":
      return null;
    case "not-allowed":
      return microphoneProblem("NotAllowedError");
    case "audio-capture":
      return microphoneProblem("NotFoundError");
    case "service-not-allowed":
      return "This browser does not allow its speech recognition here. Choose a speech service in Voice typing settings.";
    case "network":
      return "The browser could not reach its speech recognition service. Check the internet connection, or choose a speech service in Voice typing settings.";
    case "language-not-supported":
      return "The browser cannot recognise that language. Change it in Voice typing settings.";
    case "unsupported":
      return "This browser has no speech recognition of its own. Use Chrome, Edge or Safari, or choose a speech service in Voice typing settings.";
    case "did-not-start":
      // Seen in Chromium builds without Google's speech service: it ends at once, with no error.
      return "The browser's speech recognition did not start. Some browsers, such as Chromium, come without it. Use Chrome, Edge or Safari, or choose a speech service in Voice typing settings.";
    default:
      return "The browser's speech recognition stopped unexpectedly. Try again.";
  }
}
