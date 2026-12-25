import { defineConfig } from "vite";

// What runs React inside a design system's closed frame (src/designFrame.tsx), in one file that the daemon writes into
// the frame. It is built after the dashboard and beside it, so it keeps the dashboard's files.
export default defineConfig({
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: "dist/design-frame",
    emptyOutDir: true,
    lib: { entry: "src/designFrame.tsx", formats: ["iife"], name: "dsReact", fileName: () => "react.js" },
  },
});
