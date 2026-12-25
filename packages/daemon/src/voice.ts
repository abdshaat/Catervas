import { CatervasError } from "./errors.js";
import type { Secrets } from "./vault.js";

/**
 * Voice typing. By default the browser's own speech recognition writes the
 * owner's words straight into the message box, with no key and nothing for
 * Catervas to do. The owner may instead choose a speech-to-text service: then the
 * dashboard records the owner speaking, and Catervas sends the
 * recording to a speech-to-text service of the owner's choosing and hands the
 * text back to the message box. Every service here answers the same request,
 * the one OpenAI documents as "create transcription", so one piece of code
 * covers a hosted service and a Whisper server on this computer alike.
 *
 * Voice belongs to the owner, not to an agent, so there is one setting for the
 * whole installation and it works in every agent's chat, whatever its harness.
 * Only the recording and the owner's own list of words leave this machine;
 * nothing an agent has said is sent with it.
 */

/** The largest recording the services accept in one request: 25 MB. */
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;

const SETTINGS_KEY = "voice:settings";
const KEY_KEY = "voice:key";

export interface VoiceService {
  id: "browser" | "openai" | "groq" | "local";
  name: string;
  /** Where the service answers; the request goes to this address plus /audio/transcriptions. */
  url: string;
  model: string;
  /** Whether the service needs a key, and where the owner gets one. */
  keyUrl: string | null;
  /** One line on what the service is and where the recording goes. */
  about: string;
}

/** The services offered on the Voice page, with the model each one is best at. */
export const VOICE_SERVICES: VoiceService[] = [
  {
    id: "browser",
    name: "The browser's own speech recognition",
    url: "",
    model: "",
    keyUrl: null,
    about:
      "Free and instant, with no key: the words appear while you speak. The least accurate choice. Works in Chrome, Edge and Safari but not Firefox, and the browser sends your voice to its maker (Google, Microsoft or Apple) to be recognised.",
  },
  {
    id: "openai",
    name: "OpenAI",
    url: "https://api.openai.com/v1",
    model: "gpt-4o-transcribe",
    keyUrl: "https://platform.openai.com/api-keys",
    about: "The most accurate. Your recording is sent to OpenAI.",
  },
  {
    id: "groq",
    name: "Groq",
    url: "https://api.groq.com/openai/v1",
    model: "whisper-large-v3-turbo",
    keyUrl: "https://console.groq.com/keys",
    about: "The fastest, using the open Whisper model. Your recording is sent to Groq.",
  },
  {
    id: "local",
    name: "A Whisper server on this computer",
    url: "http://127.0.0.1:8000/v1",
    model: "whisper-1",
    keyUrl: null,
    about:
      "Nothing leaves this computer. Needs a speech server you run yourself that answers OpenAI's transcription request, such as Speaches, or whisper.cpp's server started with --inference-path /v1/audio/transcriptions --convert. Set the address and the model under \"Address and model\" to match your server.",
  },
];

interface VoiceSettings {
  service: VoiceService["id"];
  url: string;
  model: string;
  /** A language code such as "en", or empty to let the service tell. */
  language: string;
  /** Names and words the owner wants spelled their way, handed to the service as a hint. */
  vocabulary: string;
}

/** What the dashboard is told. The key itself is never sent. */
export interface VoiceStatus {
  /** The browser's own recognition until the owner chooses a service. */
  service: VoiceService["id"];
  url: string;
  model: string;
  language: string;
  vocabulary: string;
  hasKey: boolean;
  /** Whether a recording can be turned into text now. */
  ready: boolean;
  services: VoiceService[];
  /**
   * Given only in the answer to a save: whether anything answered at the
   * service's address, so the page does not call the microphone ready when
   * nothing is listening there.
   */
  reachable?: boolean;
}

export interface VoiceSettingsInput {
  service: VoiceService["id"];
  url?: string;
  model?: string;
  language?: string;
  vocabulary?: string;
  /** A new key, null to forget the saved one, or left out to keep it. */
  key?: string | null;
}

/** The file ending a service expects for each kind of recording a browser makes. */
export function fileName(contentType: string): string {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  const ending: Record<string, string> = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "mp4",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/flac": "flac",
  };
  const found = ending[type];
  if (!found) {
    throw new CatervasError(400, "That kind of recording cannot be turned into text. Try another browser.");
  }
  return `speech.${found}`;
}

/** Whether a service answers on this computer itself, where nothing travels over a network. */
function onThisComputer(url: string): boolean {
  const host = URL.parse(url)?.hostname ?? "";
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/** The message a service put in its refusal, if it said one. */
async function reason(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const message = typeof data.error === "string" ? data.error : (data.error?.message ?? data.message);
    if (message) return message;
  } catch {
    // Not JSON; the text itself is the best there is.
  }
  return text.trim().slice(0, 300) || `it answered ${response.status}`;
}

export class Voice {
  constructor(
    private readonly vault: Secrets,
    /** How long a transcription may take before Catervas gives up, in milliseconds. */
    private readonly timeoutMs = 60_000,
  ) {}

  private settings(): VoiceSettings | null {
    const saved = this.vault.get(SETTINGS_KEY);
    return saved ? (JSON.parse(saved) as VoiceSettings) : null;
  }

  private needsKey(settings: VoiceSettings | null): boolean {
    if (!settings) return false;
    return VOICE_SERVICES.find((service) => service.id === settings.service)?.keyUrl != null;
  }

  status(): VoiceStatus {
    const settings = this.settings();
    const hasKey = this.vault.has(KEY_KEY);
    const fallback = VOICE_SERVICES.find((service) => service.id === "openai")!;
    return {
      service: settings?.service ?? "browser",
      url: settings?.url ?? fallback.url,
      model: settings?.model ?? fallback.model,
      language: settings?.language ?? "",
      vocabulary: settings?.vocabulary ?? "",
      hasKey,
      ready: hasKey || !this.needsKey(settings),
      services: VOICE_SERVICES,
    };
  }

  /**
   * Save the owner's choice. A new key is first shown to the service, so a
   * mistyped key is caught here and not at the first recording.
   */
  async configure(input: VoiceSettingsInput): Promise<VoiceStatus> {
    const service = VOICE_SERVICES.find((candidate) => candidate.id === input.service);
    if (!service) throw new CatervasError(400, "That speech service is not one Catervas knows.");
    if (service.id === "browser") {
      // The browser does the work, so there is no address, model or key; only the language matters.
      this.vault.set(
        SETTINGS_KEY,
        JSON.stringify({ service: "browser", url: "", model: "", language: input.language?.trim() ?? "", vocabulary: "" }),
      );
      this.vault.removePrefix(KEY_KEY);
      return this.status();
    }
    const url = (input.url?.trim() || service.url).replace(/(?<!\/)\/+$/, "");
    if (!/^https?:\/\//.test(url)) {
      throw new CatervasError(400, "The service's address must begin with http:// or https://.");
    }
    if (url.startsWith("http://") && !onThisComputer(url)) {
      throw new CatervasError(400, "A speech service on another computer needs an address that begins with https://. Otherwise your key and your voice travel in the open.");
    }
    const settings: VoiceSettings = {
      service: service.id,
      url,
      model: input.model?.trim() || service.model,
      language: input.language?.trim() ?? "",
      vocabulary: input.vocabulary?.trim() ?? "",
    };
    const key = input.key?.trim();
    const reachable = await this.probe(url, key);
    // A key belongs to the service it was given for. Moving to another
    // service or address without a new key forgets the old one, so that it is
    // never sent somewhere it was not meant to go.
    const before = this.settings();
    const moved = before !== null && (before.service !== settings.service || before.url !== settings.url);
    this.vault.set(SETTINGS_KEY, JSON.stringify(settings));
    if (key) this.vault.set(KEY_KEY, key);
    else if (input.key === null || moved) this.vault.removePrefix(KEY_KEY);
    return { ...this.status(), reachable };
  }

  /** Forget the service and its key, going back to the browser's own speech recognition. */
  forget(): VoiceStatus {
    this.vault.removePrefix(SETTINGS_KEY);
    this.vault.removePrefix(KEY_KEY);
    return this.status();
  }

  /**
   * Ask the service for its list of models, and say whether anything answered.
   * Only a plain refusal counts against a key given: a server that has no such
   * list, or cannot be reached just now, is given the benefit of the doubt.
   */
  private async probe(url: string, key: string | undefined): Promise<boolean> {
    let response: Response;
    try {
      response = await fetch(`${url}/models`, {
        headers: key ? { authorization: `Bearer ${key}` } : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Nothing answered. The setting is still saved, as a local service may be started later.
      return false;
    }
    if (key && (response.status === 401 || response.status === 403)) {
      throw new CatervasError(400, `The speech service refused that key: ${await reason(response)}`);
    }
    return true;
  }

  /** Turn one recording into text. */
  async transcribe(audio: Buffer, contentType: string): Promise<{ text: string }> {
    const settings = this.settings();
    if (!settings || settings.service === "browser") {
      throw new CatervasError(409, "Voice typing uses the browser's own speech recognition, which needs nothing from Catervas. Choose a speech service on the Voice page to send recordings here.");
    }
    const key = this.vault.get(KEY_KEY);
    if (!key && this.needsKey(settings)) {
      throw new CatervasError(409, "The speech service needs a key. Add one on the Voice page.");
    }
    if (audio.length === 0) throw new CatervasError(400, "The recording was empty.");
    if (audio.length > MAX_RECORDING_BYTES) {
      throw new CatervasError(413, "The recording is too long to turn into text in one go. Keep it under 25 MB.");
    }

    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(audio)], { type: contentType.split(";")[0] }), fileName(contentType));
    form.append("model", settings.model);
    form.append("response_format", "json");
    if (settings.language) form.append("language", settings.language);
    if (settings.vocabulary) form.append("prompt", settings.vocabulary);

    let response: Response;
    try {
      response = await fetch(`${settings.url}/audio/transcriptions`, {
        method: "POST",
        headers: key ? { authorization: `Bearer ${key}` } : undefined,
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const timedOut = (error as Error).name === "TimeoutError";
      throw new CatervasError(
        502,
        timedOut
          ? "The speech service took too long to answer. Try again."
          : `Catervas could not reach the speech service at ${settings.url}. Check that it is running and the address is right.`,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new CatervasError(502, `The speech service refused the key. Check it on the Voice page. It said: ${await reason(response)}`);
    }
    if (!response.ok) {
      throw new CatervasError(502, `The speech service could not turn that into text. It said: ${await reason(response)}`);
    }
    const data = (await response.json().catch(() => ({}))) as { text?: unknown };
    if (typeof data.text !== "string") {
      throw new CatervasError(502, "The speech service answered, but not with text Catervas could read.");
    }
    return { text: data.text.trim() };
  }
}
