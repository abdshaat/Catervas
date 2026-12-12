import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { cloudHeadersFile } from "../daemon/src/security-headers";

/**
 * Catervas Cloud serves the dashboard as static files, which Cloudflare sends without any of the
 * protective headers that the installed Catervas adds to every answer. Cloudflare reads a file
 * named `_headers` beside the files and adds what it lists, so the build writes the same headers
 * there, worked out from the finished index.html so that the page's own small script keeps its
 * fingerprint. The installed Catervas sends its headers itself and does not read the file, which
 * holds nothing secret.
 */
function cloudHeaders(): Plugin {
  let outDir = "dist";
  return {
    name: "catervas-cloud-headers",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexHtml = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      fs.writeFileSync(path.join(outDir, "_headers"), cloudHeadersFile(indexHtml));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudHeaders()],
  server: {
    // During development the dashboard is served by Vite and talks to a daemon
    // started separately on its usual port.
    proxy: { "/api": { target: "http://127.0.0.1:4777", ws: true } },
  },
});
