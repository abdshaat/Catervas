import fs from "node:fs";
import path from "node:path";
import { DiskFileBytes } from "../src/files.js";
import { openSqliteFile } from "../src/sql.js";
import { LoggedUsage, OwnerToken, noLimits, sessionValueFor } from "../src/sockets.js";
import { Vault } from "../src/vault.js";
import { tempHome } from "./helpers.js";
import { describeHost } from "./hosts/host.js";

/** The Node host: a Catervas on one machine, which keeps everything in files under its folder. */
describeHost({
  name: "The Node host",
  place: () => {
    const home = tempHome();
    return {
      open: () => openSqliteFile(path.join(home, "catervas.db")),
      dispose: () => fs.rmSync(home, { recursive: true, force: true }),
    };
  },
  fileBytes: () => new DiskFileBytes(path.join(tempHome(), "files")),
  secrets: () => {
    const home = tempHome();
    const open = () => new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    return { secrets: open(), reopen: open };
  },
  sockets: () => {
    const secret = "c".repeat(64);
    return {
      identity: {
        identity: new OwnerToken(secret, ["catervas_session"], (call) => call.headers["x-catervas-page"] === "proof"),
        signedIn: { headers: { "x-catervas-page": "proof" }, cookies: { catervas_session: sessionValueFor(secret) } },
        strangers: [{ headers: { authorization: `Bearer ${"d".repeat(64)}` }, cookies: { catervas_session: "short" } }],
      },
      limits: noLimits,
      usage: new LoggedUsage(tempHome()),
    };
  },
});
