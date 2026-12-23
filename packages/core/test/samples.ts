/**
 * Small but real files of each accepted kind, made in the test, so that the repository needs to keep none. The
 * Office kinds are true zip archives with the parts Office itself writes first.
 */

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const value of bytes) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip archive holding these entries, stored without compression. */
export function zipOf(entries: Record<string, string | Uint8Array>, comment = ""): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const data = typeof content === "string" ? encoder.encode(content) : content;
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const commentBytes = encoder.encode(comment);
  const centralSize = centrals.reduce((sum, each) => sum + each.length, 0);
  const end = new Uint8Array(22 + commentBytes.length);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, commentBytes.length, true);
  end.set(commentBytes, 22);
  return join(...locals, ...centrals, end);
}

export function join(...parts: Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((sum, each) => sum + each.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

const TYPES = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>';

export const samples = {
  pdf: () => encoder.encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
  docx: (extra: Record<string, string> = {}) =>
    zipOf({ "[Content_Types].xml": TYPES, "_rels/.rels": "<Relationships/>", "word/document.xml": "<w:document/>", ...extra }),
  xlsx: (extra: Record<string, string> = {}) =>
    zipOf({ "[Content_Types].xml": TYPES, "_rels/.rels": "<Relationships/>", "xl/workbook.xml": "<workbook/>", ...extra }),
  pptx: (extra: Record<string, string> = {}) =>
    zipOf({ "[Content_Types].xml": TYPES, "_rels/.rels": "<Relationships/>", "ppt/presentation.xml": "<p:presentation/>", ...extra }),
  olderOffice: () => join(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), new Uint8Array(504)),
  png: () => join(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), new Uint8Array(24)),
  jpeg: () => join(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(16)),
  gif: () => encoder.encode("GIF89a\u0001\u0000\u0001\u0000"),
  webp: () => join(encoder.encode("RIFF"), new Uint8Array([4, 0, 0, 0]), encoder.encode("WEBPVP8 ")),
  /** The openings of real clips that ffmpeg made, one for each way a video file is built. */
  mp4: () => join(new Uint8Array([0, 0, 0, 0x20]), encoder.encode("ftypisom"), new Uint8Array([0, 0, 2, 0]), encoder.encode("isomiso2avc1mp41"), new Uint8Array([0, 0, 0, 8]), encoder.encode("free")),
  quicktime: () => join(new Uint8Array([0, 0, 0, 0x14]), encoder.encode("ftypqt  "), new Uint8Array([0, 0, 2, 0]), encoder.encode("qt  "), new Uint8Array([0, 0, 0, 8]), encoder.encode("wide")),
  /** A QuickTime film from before files opened with their type. */
  olderQuicktime: () => join(new Uint8Array([0, 0, 0, 8]), encoder.encode("wide"), new Uint8Array([0, 0, 7, 0x84]), encoder.encode("mdat")),
  webm: () => join(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81, 1, 0x42, 0xf2, 0x81, 4, 0x42, 0xf3, 0x81, 8, 0x42, 0x82, 0x84]), encoder.encode("webm")),
  matroska: () => join(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81, 1, 0x42, 0xf2, 0x81, 4, 0x42, 0xf3, 0x81, 8, 0x42, 0x82, 0x88]), encoder.encode("matroska")),
  avi: () => join(encoder.encode("RIFF"), new Uint8Array([0x0e, 0x28, 0, 0]), encoder.encode("AVI LIST")),
  wmv: () => join(new Uint8Array([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0, 0xaa, 0, 0x62, 0xce, 0x6c]), new Uint8Array(16)),
  mpeg: () => join(new Uint8Array([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1]), new Uint8Array(16)),
  /** The opening of a Windows program, which someone might rename to `.pdf`. */
  program: () => join(encoder.encode("MZ"), new Uint8Array([0x90, 0, 3, 0, 0, 0, 4, 0]), new Uint8Array(54)),
  text: (text: string) => encoder.encode(text),
};
