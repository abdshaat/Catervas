import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The account service serves this entry only after a verified browser sign-in.
// This build has no proxy and never opens a local dashboard address.
export default defineConfig({
  base: "/desk/",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist-dashboard",
    cssCodeSplit: false,
    rollupOptions: {
      input: "src/dashboard/index.tsx",
      output: {
        entryFileNames: "dashboard.js",
        // One program file: the account service takes only this one, the style and the fonts.
        codeSplitting: false,
        assetFileNames: (asset) => (asset.names.some((name) => name.endsWith(".css")) ? "dashboard.css" : "assets/[name]-[hash][extname]"),
      },
    },
  },
});
