import { createHash, createHmac } from "node:crypto";
import { CatervasError } from "./errors.js";

/*
 * Storage that speaks Amazon's S3 language: Amazon S3 itself, Cloudflare R2, Backblaze B2 and Wasabi all take the same
 * calls, signed the same way (AWS Signature Version 4). The workspace export writes into it. Only the four calls the
 * export needs are here, written without a library: put an object, list objects under a prefix, read an object and
 * delete one. Buckets are addressed by path (https://endpoint/bucket/key), which every one of the four accepts.
 */

/** Where an export goes: the storage's address, its region, the bucket and the access keys. */
export interface S3Place {
  /** Such as "https://s3.eu-west-1.amazonaws.com" or "https://<account>.r2.cloudflarestorage.com". */
  endpoint: string;
  /** Such as "eu-west-1"; Cloudflare R2 takes "auto". */
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** An object found by a listing. */
export interface S3Object {
  key: string;
  size: number;
}

const SERVICE = "s3";
const EMPTY_HASH = createHash("sha256").update("").digest("hex");

const sha256Hex = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Uint8Array | string, data: string) => createHmac("sha256", key).update(data).digest();

/** The key Signature Version 4 signs with, made from the secret, the day, the region and the service. */
export function signingKey(secret: string, day: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), "aws4_request");
}

/** A path's parts encoded as S3 wants them: everything but unreserved characters, and "/" kept between parts. */
function encodePath(path: string): string {
  return path
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
}

function encodeQuery(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(query[name]!).replace(/[!'()*]/g, (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`)}`)
    .join("&");
}

/** Exports hold whole workspaces, so they travel without encryption only to this computer or a storage in the same home or office. */
function safeEndpoint(endpoint: string): boolean {
  if (!/^https?:\/\//.test(endpoint) || !URL.canParse(endpoint)) return false;
  const { protocol, hostname } = new URL(endpoint);
  if (protocol === "https:") return true;
  if (hostname.startsWith("[")) return hostname === "[::1]";
  return !hostname.includes(".") || hostname.endsWith(".local") || (/^[\d.]+$/.test(hostname) && /^(127|10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(hostname));
}

export class S3Bucket {
  constructor(
    private readonly place: S3Place,
    private readonly now: () => Date = () => new Date(),
    private readonly fetcher: typeof fetch = fetch,
  ) {
    if (!safeEndpoint(place.endpoint)) throw new CatervasError(400, "The storage's address starts with https://, such as https://s3.eu-west-1.amazonaws.com.");
  }

  /** Write an object, whole. */
  async put(key: string, body: Uint8Array, type = "application/octet-stream"): Promise<void> {
    await this.call("PUT", key, {}, body, { "content-type": type });
  }

  /** Read an object, or null when there is none. */
  async get(key: string): Promise<Uint8Array | null> {
    const response = await this.call("GET", key, {}, undefined, {}, [404]);
    if (response.status === 404) return null;
    return new Uint8Array(await response.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    await this.call("DELETE", key, {}, undefined, {}, [404]);
  }

  /** Every object whose key starts with the prefix, however many pages the storage answers in. */
  async list(prefix: string): Promise<S3Object[]> {
    const out: S3Object[] = [];
    let token: string | null = null;
    for (let page = 0; page < 1000; page++) {
      const query: Record<string, string> = { "list-type": "2", prefix, "max-keys": "1000" };
      if (token) query["continuation-token"] = token;
      const text = await (await this.call("GET", "", query)).text();
      for (const match of text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = /<Key>([\s\S]*?)<\/Key>/.exec(match[1]!)?.[1];
        const size = /<Size>(\d+)<\/Size>/.exec(match[1]!)?.[1];
        if (key !== undefined) out.push({ key: xmlDecode(key), size: Number(size ?? 0) });
      }
      token = /<IsTruncated>true<\/IsTruncated>/.test(text) ? (/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(text)?.[1] ?? null) : null;
      if (!token) break;
      token = xmlDecode(token);
    }
    return out;
  }

  /** A call to the bucket, signed. A refusal is said in a sentence, with the storage's own words when it gave some. */
  private async call(method: string, key: string, query: Record<string, string>, body?: Uint8Array, headers: Record<string, string> = {}, allowed: number[] = []): Promise<Response> {
    const base = new URL(this.place.endpoint);
    const path = `${base.pathname.replace(/\/$/, "")}/${encodePath(this.place.bucket)}${key ? `/${encodePath(key)}` : ""}`;
    const at = this.now();
    const stamp = at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const day = stamp.slice(0, 8);
    const payloadHash = body ? sha256Hex(body) : EMPTY_HASH;
    const all: Record<string, string> = { ...headers, host: base.host, "x-amz-content-sha256": payloadHash, "x-amz-date": stamp };
    const names = Object.keys(all)
      .map((name) => name.toLowerCase())
      .sort();
    const lower = Object.fromEntries(Object.entries(all).map(([name, value]) => [name.toLowerCase(), value.trim()]));
    const canonical = [method, path, encodeQuery(query), names.map((name) => `${name}:${lower[name]}\n`).join(""), names.join(";"), payloadHash].join("\n");
    const scope = `${day}/${this.place.region}/${SERVICE}/aws4_request`;
    const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256Hex(canonical)].join("\n");
    const signature = createHmac("sha256", signingKey(this.place.secretAccessKey, day, this.place.region, SERVICE)).update(toSign).digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${this.place.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
    const search = encodeQuery(query);
    const url = `${base.protocol}//${base.host}${path}${search ? `?${search}` : ""}`;
    let response: Response;
    try {
      const sent: Record<string, string> = { ...Object.fromEntries(Object.entries(all).filter(([name]) => name !== "host")), authorization };
      response = await this.fetcher(url, { method, headers: sent, ...(body && { body: body as unknown as BodyInit }) });
    } catch (error) {
      throw new CatervasError(502, `The storage at ${base.host} could not be reached: ${(error as Error).message}`);
    }
    if (!response.ok && !allowed.includes(response.status)) {
      const text = await response.text().catch(() => "");
      const code = /<Code>([\s\S]*?)<\/Code>/.exec(text)?.[1];
      const words = /<Message>([\s\S]*?)<\/Message>/.exec(text)?.[1];
      const why =
        response.status === 403
          ? "it refused the access keys"
          : response.status === 404 && code === "NoSuchBucket"
            ? `it has no bucket called "${this.place.bucket}"`
            : `it answered ${response.status}${code ? ` (${code})` : ""}`;
      throw new CatervasError(502, `The storage at ${base.host} did not take the export: ${why}.${words ? ` It said: ${xmlDecode(words)}` : ""}`);
    }
    return response;
  }
}

function xmlDecode(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
