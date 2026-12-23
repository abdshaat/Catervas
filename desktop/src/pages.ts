import { app, type Session } from "electron";
import fs from "node:fs";
import path from "node:path";

export const here = (file: string) => path.join(app.getAppPath(), "dist", file);

/** The app's own pages and what they are made of, and nothing else. */
const FILES: Record<string, string> = {
  "index.html": "text/html; charset=utf-8",
  "ask.html": "text/html; charset=utf-8",
  "setup.css": "text/css; charset=utf-8",
  "setup.js": "text/javascript; charset=utf-8",
  "ask.js": "text/javascript; charset=utf-8",
  "geist.woff2": "font/woff2",
  "schibsted.woff2": "font/woff2",
};
const RULES = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";

export function servePages(of: Session, dark: () => boolean): void {
  of.protocol.handle("catervas-app", async (request) => {
    const file = new URL(request.url).pathname.slice(1);
    const type = Object.hasOwn(FILES, file) ? FILES[file]! : null;
    if (type === null) return new Response(null, { status: 404 });
    const bytes = fs.readFileSync(here(path.join("setup", file)));
    const page = file.endsWith(".html") && dark() ? bytes.toString("utf8").replace('<html lang="en">', '<html lang="en" data-dark>') : bytes;
    return new Response(page as BodyInit, { headers: { "content-type": type, "content-security-policy": RULES } });
  });
}

export const SAFE = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, webSecurity: true, navigateOnDragDrop: false } as const;
export const canvas = (dark: boolean) => (dark ? "#121316" : "#ffffff");
