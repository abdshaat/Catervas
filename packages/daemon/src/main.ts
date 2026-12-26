#!/usr/bin/env node
import { setting } from "@catervas/core";
import { DEFAULT_PORT, openDaemon } from "./index.js";

const port = setting("PORT") ? Number(setting("PORT")) : DEFAULT_PORT;

const daemon = await openDaemon({ port });
console.log(`Catervas daemon listening on ${daemon.url}`);

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await daemon.close();
  process.exit(0);
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
// A failure in the rest of the start ends Catervas, as one before it answers does.
await daemon.ready;
