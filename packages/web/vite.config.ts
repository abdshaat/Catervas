import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // During development the dashboard is served by Vite and talks to a daemon
    // started separately on its usual port.
    proxy: { "/api": { target: "http://127.0.0.1:4777", ws: true } },
  },
});
