import { createHash } from "node:crypto";

/**
 * The protective headers sent with every answer from Catervas. They are a
 * second line of defence, which tells the browser what the dashboard never
 * does, so that a mistake or a hostile page cannot make it do so:
 *
 * - It is never shown inside another site's frame, so another site cannot lay
 *   its own buttons over it to trick a click (`frame-ancestors`, X-Frame-Options).
 * - Scripts come only from Catervas itself, plus the one small script in the
 *   page that sets the theme before the first paint, allowed by its fingerprint.
 *   Text that an agent writes can therefore never run as a script, even if a
 *   fault let it into the page.
 * - Connections go only back to Catervas, pictures only from Catervas or from
 *   the page itself, and nothing is sent elsewhere when a link is followed.
 * - The browser does not guess a file's type, and the camera and location are
 *   switched off. The microphone stays available to the dashboard itself, for
 *   voice typing.
 *
 * Added on 2026-11-17, as finding F2 of the dashboard test of 2026-11-15.
 */
export function securityHeaders(indexHtml: string | null): Record<string, string> {
  const scripts = inlineScriptHashes(indexHtml ?? "");
  const policy = [
    "default-src 'self'",
    `script-src 'self'${scripts.map((hash) => ` '${hash}'`).join("")}`,
    // React and the editors set styles on elements, which needs inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return {
    "content-security-policy": policy,
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), geolocation=(), microphone=(self)",
  };
}

/**
 * The same headers as a `_headers` file, which Cloudflare reads beside the dashboard's files in
 * Catervas Cloud and adds to every file it sends from them. Answers that the cloud's Worker makes
 * itself, under /api, do not get them. Without it, the cloud sent the dashboard with no protective policy,
 * so a Design System mockup's script could take its frame to another site (card kcard_4285dfcd33).
 */
export function cloudHeadersFile(indexHtml: string): string {
  const lines = Object.entries(securityHeaders(indexHtml)).map(([name, value]) => `  ${name}: ${value}`);
  return ["/*", ...lines, ""].join("\n");
}

/** The fingerprint of each script written inside the page, as the browser computes it. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    hashes.push(`sha256-${createHash("sha256").update(match[1] ?? "", "utf8").digest("base64")}`);
  }
  return hashes;
}
