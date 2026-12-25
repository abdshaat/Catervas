import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type VoiceStatus } from "../src/index.js";
import { fileName } from "../src/voice.js";
import { Client, tempHome } from "./helpers.js";

/**
 * A stand-in for a speech-to-text service. It answers the two requests Catervas
 * makes the way OpenAI documents them: a list of models, which needs a valid
 * key, and "create transcription", a multipart form with the recording in it.
 */
class FakeSpeech {
  readonly key = "sk-test-speech-key";
  /** What arrived with each transcription, for the tests to look at. */
  readonly received: { fileName: string; type: string; bytes: number; fields: Record<string, string> }[] = [];
  /** What the next transcription answers with. */
  answer: { status: number; body: unknown } = { status: 200, body: { text: "  Fix the login page, please.  " } };
  url = "";
  private server!: http.Server;

  async start(): Promise<void> {
    this.server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.headers.authorization !== `Bearer ${this.key}`) {
        return send(401, { error: { message: "Incorrect API key provided." } });
      }
      if (request.method === "GET" && request.url === "/v1/models") return send(200, { data: [] });
      if (request.method === "POST" && request.url === "/v1/audio/transcriptions") {
        const form = await new Request("http://speech/", {
          method: "POST",
          headers: { "content-type": request.headers["content-type"]! },
          body: Buffer.concat(chunks),
        }).formData();
        const file = form.get("file") as File;
        const fields: Record<string, string> = {};
        for (const [name, value] of form.entries()) if (typeof value === "string") fields[name] = value;
        this.received.push({ fileName: file.name, type: file.type, bytes: file.size, fields });
        return send(this.answer.status, this.answer.body);
      }
      send(404, { error: { message: "No such route." } });
    });
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

let home: string;
let client: Client;
let speech: FakeSpeech;

/** Send a recording the way the dashboard does: raw bytes with the browser's own type. */
async function transcribe(
  bytes: Uint8Array,
  type = "audio/webm;codecs=opus",
  signedIn = true,
): Promise<{ status: number; data: { text?: string; error?: string } }> {
  const response = await fetch(`${client.daemon.url}/api/voice/transcribe`, {
    method: "POST",
    headers: { "content-type": type, ...(signedIn && { authorization: `Bearer ${client.daemon.token}` }) },
    body: bytes,
  });
  return { status: response.status, data: await response.json() };
}

const configure = (body: Record<string, unknown>) => client.call<VoiceStatus>("PUT", "/api/voice", body);

beforeAll(async () => {
  speech = new FakeSpeech();
  await speech.start();
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
});

afterAll(async () => {
  await client.daemon.close();
  await speech.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("voice typing", () => {
  it("starts on the browser's own speech recognition, ready, and takes no recordings", async () => {
    const status = await client.call<VoiceStatus>("GET", "/api/voice");
    expect(status).toMatchObject({ service: "browser", ready: true, hasKey: false });
    expect(status.services.map((service) => service.id)).toEqual(["browser", "openai", "groq", "local"]);
    const result = await transcribe(new Uint8Array([1, 2, 3]));
    expect(result.status).toBe(409);
    expect(result.data.error).toMatch(/browser's own speech recognition/);
  });

  it("refuses a key the service refuses, and saves nothing", async () => {
    await expect(configure({ service: "openai", url: speech.url, key: "sk-wrong" })).rejects.toThrow(
      /refused that key: Incorrect API key/,
    );
    expect((await client.call<VoiceStatus>("GET", "/api/voice")).service).toBe("browser");
  });

  it("keeps a good key in the vault and never shows it", async () => {
    const status = await configure({
      service: "openai",
      url: `${speech.url}/`,
      key: speech.key,
      language: "en",
      vocabulary: "Catervas, Kubernetes, Ada",
    });
    expect(status).toMatchObject({ service: "openai", url: speech.url, model: "gpt-4o-transcribe", hasKey: true, ready: true, reachable: true });
    expect(JSON.stringify(status)).not.toContain(speech.key);
    expect(JSON.stringify(await client.call("GET", "/api/voice"))).not.toContain(speech.key);
    // The key is kept in the encrypted vault, not in plain sight on disk.
    for (const file of fs.readdirSync(home)) {
      const full = `${home}/${file}`;
      if (fs.statSync(full).isFile()) expect(fs.readFileSync(full, "utf8")).not.toContain(speech.key);
    }
  });

  it("turns a recording into text, sending the file, model, language and words", async () => {
    const result = await transcribe(new Uint8Array(4000).fill(7));
    expect(result).toEqual({ status: 200, data: { text: "Fix the login page, please." } });
    expect(speech.received.at(-1)).toEqual({
      fileName: "speech.webm",
      type: "audio/webm",
      bytes: 4000,
      fields: { model: "gpt-4o-transcribe", response_format: "json", language: "en", prompt: "Catervas, Kubernetes, Ada" },
    });
  });

  it("names the file after the kind of recording, as Safari records mp4", async () => {
    await transcribe(new Uint8Array(10), "audio/mp4");
    expect(speech.received.at(-1)?.fileName).toBe("speech.mp4");
    expect(fileName("audio/ogg;codecs=opus")).toBe("speech.ogg");
    expect(() => fileName("video/quicktime")).toThrow(/cannot be turned into text/);
  });

  it("keeps the saved key when the settings change without a new one", async () => {
    const status = await configure({ service: "openai", url: speech.url, model: "whisper-1" });
    expect(status).toMatchObject({ hasKey: true, model: "whisper-1", language: "", vocabulary: "" });
    await transcribe(new Uint8Array(10));
    expect(speech.received.at(-1)?.fields).toEqual({ model: "whisper-1", response_format: "json" });
  });

  it("passes on what the service says when it cannot do it", async () => {
    speech.answer = { status: 400, body: { error: { message: "Audio file might be corrupted or unsupported" } } };
    const result = await transcribe(new Uint8Array(10));
    expect(result.status).toBe(502);
    expect(result.data.error).toContain("Audio file might be corrupted or unsupported");
    speech.answer = { status: 200, body: { text: "ok" } };
  });

  it("forgets the key when moved to another service without a new one", async () => {
    const status = await configure({ service: "local", url: "http://127.0.0.1:9/v1" });
    // Saved all the same, but the answer says that nothing is listening there yet.
    expect(status).toMatchObject({ service: "local", hasKey: false, ready: true, reachable: false });
  });

  it("says plainly when the service cannot be reached", async () => {
    const result = await transcribe(new Uint8Array(10));
    expect(result.status).toBe(502);
    expect(result.data.error).toMatch(/could not reach the speech service at http:\/\/127\.0\.0\.1:9\/v1/);
  });

  it("refuses an address of another computer that is not encrypted, and takes this computer's own", async () => {
    for (const url of ["http://192.168.1.20:8000/v1", "http://speech.example.com/v1", "http://localhost.example.com/v1", "http://127.0.0.1.example.com/v1", "http://localhost@example.com/v1"]) {
      await expect(configure({ service: "local", url })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("https://") });
    }
    for (const url of ["http://localhost:9/v1", "http://[::1]:9/v1"]) expect(await configure({ service: "local", url })).toMatchObject({ url });
  });

  it("refuses an empty recording, one that is not audio, and one that is too large", async () => {
    await configure({ service: "openai", url: speech.url, key: speech.key });
    expect((await transcribe(new Uint8Array(0))).status).toBe(400);
    const notAudio = await fetch(`${client.daemon.url}/api/voice/transcribe`, {
      method: "POST",
      headers: { "content-type": "text/plain", authorization: `Bearer ${client.daemon.token}` },
      body: "hello",
    });
    expect(notAudio.status).toBe(415);
    const before = speech.received.length;
    expect((await transcribe(new Uint8Array(25 * 1024 * 1024 + 1))).status).toBe(413);
    expect(speech.received.length).toBe(before);
  });

  it("does not take recordings from anyone who is not signed in to Catervas", async () => {
    const before = speech.received.length;
    expect((await transcribe(new Uint8Array(10), "audio/webm", false)).status).toBe(401);
    expect(speech.received.length).toBe(before);
  });

  it("going back to the browser keeps the language and forgets the key", async () => {
    await configure({ service: "openai", url: speech.url, key: speech.key });
    const status = await configure({ service: "browser", language: "en" });
    expect(status).toMatchObject({ service: "browser", language: "en", hasKey: false, ready: true });
    expect((await transcribe(new Uint8Array(10))).status).toBe(409);
  });

  it("forgets the service and its key, going back to the browser", async () => {
    await configure({ service: "openai", url: speech.url, key: speech.key });
    const status = await client.call<VoiceStatus>("DELETE", "/api/voice");
    expect(status).toMatchObject({ service: "browser", hasKey: false, ready: true });
  });
});
