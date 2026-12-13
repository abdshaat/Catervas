/*
 * Reading a raw email (RFC 5322 and MIME) into what the Email section of Settings and the agents show: who sent it and to whom, the
 * subject, the date, its words as plain text, and the names and sizes of its attachments. Used for the mail of a
 * workspace's own domains, which arrives raw from the workspace's mailbox at the Catervas mail Worker (domain-mail.ts).
 *
 * It reads what mail programs send in practice: folded headers, encoded words in headers (RFC 2047), nested
 * multipart parts, base64 and quoted-printable bodies, and any character set the runtime knows. An HTML-only email
 * is turned into plain text. It never runs or loads anything from the email.
 */

export interface MailAddress {
  name: string | null;
  email: string;
}

export interface MailAttachment {
  name: string;
  type: string;
  size: number;
}

export interface ParsedMail {
  messageId: string | null;
  from: MailAddress | null;
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: MailAddress | null;
  subject: string;
  /** When the sender's program says it was sent, in milliseconds since 1970, or null when it does not say. */
  date: number | null;
  text: string;
  attachments: MailAttachment[];
}

/** The longest text kept of one email, so that a huge email does not fill the database. */
const MOST_TEXT = 200_000;

interface Part {
  headers: Map<string, string>;
  body: Uint8Array;
}

const latin1 = new TextDecoder("latin1");

export function parseMail(raw: Uint8Array): ParsedMail {
  const top = splitPart(raw);
  const texts: string[] = [];
  const htmls: string[] = [];
  const attachments: MailAttachment[] = [];
  walk(top, texts, htmls, attachments, 0);
  let text = texts.join("\n\n").trim();
  if (text === "" && htmls.length > 0) text = htmlToText(htmls.join("\n"));
  const header = (name: string) => decodeWords(top.headers.get(name) ?? "");
  const dateValue = Date.parse(top.headers.get("date") ?? "");
  return {
    messageId: (top.headers.get("message-id") ?? "").trim().replace(/^<|>$/g, "") || null,
    from: addresses(header("from"))[0] ?? null,
    to: addresses(header("to")),
    cc: addresses(header("cc")),
    replyTo: addresses(header("reply-to"))[0] ?? null,
    subject: header("subject").trim(),
    date: Number.isFinite(dateValue) ? dateValue : null,
    text: text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}\n\n[The rest of this email is too long to show.]` : text,
    attachments,
  };
}

/** Split one part into its headers and its body, at the first empty line. */
function splitPart(bytes: Uint8Array): Part {
  let end = -1;
  let skip = 0;
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 10 && bytes[i + 1] === 10) {
      end = i;
      skip = 2;
      break;
    }
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) {
      end = i;
      skip = 4;
      break;
    }
  }
  const headText = latin1.decode(end === -1 ? bytes : bytes.subarray(0, end));
  const body = end === -1 ? new Uint8Array(0) : bytes.subarray(end + skip);
  const headers = new Map<string, string>();
  // Folded lines go on from the line before them.
  for (const line of headText.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { headers, body };
}

/** The value of a header such as Content-Type, and its parameters, such as boundary and charset. */
function valueAndParams(value: string): { value: string; params: Map<string, string> } {
  const params = new Map<string, string>();
  const [first, ...rest] = value.split(";");
  for (const piece of rest) {
    const equals = piece.indexOf("=");
    if (equals <= 0) continue;
    let key = piece.slice(0, equals).trim().toLowerCase();
    let found = piece.slice(equals + 1).trim().replace(/^"(.*)"$/s, "$1");
    // RFC 2231: filename*=utf-8''name%20here
    if (key.endsWith("*")) {
      key = key.slice(0, -1).replace(/\*\d+$/, "");
      const quote = found.match(/^([^']*)'[^']*'(.*)$/);
      try {
        found = decodeURIComponent(quote ? quote[2]! : found);
      } catch {
        // Kept as it is.
      }
    }
    params.set(key, (params.get(key) ?? "") + found);
  }
  return { value: (first ?? "").trim().toLowerCase(), params };
}

function walk(part: Part, texts: string[], htmls: string[], attachments: MailAttachment[], depth: number): void {
  const type = valueAndParams(part.headers.get("content-type") ?? "text/plain");
  const disposition = valueAndParams(part.headers.get("content-disposition") ?? "");
  if (type.value.startsWith("multipart/") && depth < 10) {
    const boundary = type.params.get("boundary");
    if (!boundary) return;
    for (const child of splitMultipart(part.body, boundary)) walk(splitPart(child), texts, htmls, attachments, depth + 1);
    return;
  }
  const body = decodeBody(part.body, (part.headers.get("content-transfer-encoding") ?? "").trim().toLowerCase());
  const name = decodeWords(disposition.params.get("filename") ?? type.params.get("name") ?? "");
  const attached = disposition.value === "attachment" || (name !== "" && !type.value.startsWith("text/"));
  if (attached || !(type.value === "text/plain" || type.value === "text/html")) {
    if (type.value !== "message/delivery-status" || name !== "") {
      attachments.push({ name: name || "attachment", type: type.value || "application/octet-stream", size: body.byteLength });
    }
    return;
  }
  const words = decodeText(body, type.params.get("charset"));
  if (type.value === "text/html") htmls.push(words);
  else texts.push(words);
}

function splitMultipart(body: Uint8Array, boundary: string): Uint8Array[] {
  const text = latin1.decode(body);
  const marker = `--${boundary}`;
  const parts: Uint8Array[] = [];
  let index = text.indexOf(marker);
  while (index !== -1) {
    const start = text.indexOf("\n", index);
    if (start === -1) break;
    const next = text.indexOf(marker, start);
    if (next === -1) break;
    // The line break before the next marker belongs to the marker.
    let end = next;
    if (text[end - 1] === "\n") end--;
    if (text[end - 1] === "\r") end--;
    parts.push(body.subarray(start + 1, Math.max(start + 1, end)));
    if (text.startsWith("--", next + marker.length)) break;
    index = next;
  }
  return parts;
}

function decodeBody(body: Uint8Array, encoding: string): Uint8Array {
  if (encoding === "base64") return new Uint8Array(Buffer.from(latin1.decode(body).replace(/[^A-Za-z0-9+/=]/g, ""), "base64"));
  if (encoding === "quoted-printable") return quotedPrintable(latin1.decode(body), false);
  return body;
}

function quotedPrintable(text: string, header: boolean): Uint8Array {
  const source = header ? text.replace(/_/g, " ") : text.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === "=" && /^[0-9A-Fa-f]{2}$/.test(source.slice(i + 1, i + 3))) {
      out.push(parseInt(source.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(source.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function decodeText(bytes: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder((charset ?? "utf-8").trim().toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Encoded words in a header, such as =?UTF-8?B?...?= or =?iso-8859-1?Q?...?=. */
export function decodeWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_whole, charset: string, kind: string, data: string) => {
      const bytes = kind.toLowerCase() === "b" ? new Uint8Array(Buffer.from(data, "base64")) : quotedPrintable(data, true);
      return decodeText(bytes, charset.replace(/\*.*$/, ""));
    });
}

/** The addresses in a header such as To: "Dana Reyes" <dana@example.com>, sam@example.com. */
export function addresses(value: string): MailAddress[] {
  const found: MailAddress[] = [];
  // Commas inside quotes or angle brackets do not separate addresses.
  const pieces: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") angle++;
    else if (!quoted && char === ">") angle = Math.max(0, angle - 1);
    if (char === "," && !quoted && angle === 0) {
      pieces.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  pieces.push(current);
  for (const piece of pieces) {
    const trimmed = piece.trim();
    if (trimmed === "") continue;
    const angled = trimmed.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>\s*$/);
    if (angled) {
      const name = angled[1]!.trim().replace(/^"(.*)"$/s, "$1").trim();
      found.push({ name: name === "" ? null : name, email: angled[2]!.toLowerCase() });
      continue;
    }
    const bare = trimmed.match(/^([^\s<>@]+@[^\s<>@]+)(\s*\((.*)\))?$/);
    if (bare) found.push({ name: bare[3]?.trim() || null, email: bare[1]!.toLowerCase() });
  }
  return found;
}

/** Plain words from an HTML email: no tags, no styles or scripts, paragraphs as line breaks. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d{1,7});/g, (_whole, code: string) => (Number(code) > 0 && Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : ""))
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
