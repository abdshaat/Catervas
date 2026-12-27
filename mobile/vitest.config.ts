import path from "node:path";
import { defineConfig } from "vitest/config";

const root = path.resolve(import.meta.dirname, "..");

export default defineConfig({
  resolve: {
    alias: {
      "@catervas/remote": path.join(root, "packages/remote/dist/index.js"),
      // Before the plain name, because an alias also takes what comes after its own name.
      "@catervas/core/agent-files": path.join(root, "packages/core/dist/agent-files.js"),
      "@catervas/core/event-journal": path.join(root, "packages/core/dist/event-journal.js"),
      "@catervas/core/paths": path.join(root, "packages/core/dist/paths.js"),
      "@catervas/core": path.join(root, "packages/core/dist/index.js"),
    },
  },
  test: {
    // The walk starts a daemon of its own, as the daemon's tests do, and nothing of it may reach the internet.
    env: { CATERVAS_UPDATE_CHECK: "off", CATERVAS_KEYCHAIN: "off", CATERVAS_SIGN_IN_RELAY: "off", CATERVAS_CALL_LIMITS: "off" },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
