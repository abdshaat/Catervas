import type { FileBytes } from "../../src/files.js";
import type { SqlDatabase } from "../../src/sql.js";
import type { Call, Identity } from "../../src/sockets.js";
import type { Secrets } from "../../src/vault.js";
import { describeFileBytes } from "./file-bytes.js";
import { describePages } from "./pages.js";
import { describeSecrets } from "./secrets.js";
import { describeIdentity } from "./sockets.js";
import { describeStore } from "./store.js";
import { describeNoticeEngine } from "./notices.js";

/**
 * A host Catervas runs on, as far as the tests every host must pass need it:
 * where it keeps a database, the bytes of pictures and secrets. The Node host
 * keeps them in files on this machine.
 */
export interface TestHost {
  name: string;
  /**
   * A new, empty place for a database. `open` gives the database kept there.
   * It may be called again once the last one given is closed, as when
   * Catervas restarts or an object is woken afresh, and gives the same rows.
   */
  place(): { open(): SqlDatabase; dispose(): void };
  /** A new, empty keeper of pictures' bytes. */
  fileBytes(): FileBytes | Promise<FileBytes>;
  /** A new, empty keeper of secrets, and, where it can be, the same keeper opened afresh. */
  secrets(): { secrets: Secrets; reopen?: () => Secrets };
  /** The piece that says who is calling, with a call it knows and calls it does not. */
  identity(): { identity: Identity; signedIn: Call; strangers: Call[] };
}

/** Every test a host must pass: the store, the notice engine, the pages, files, secrets and who is calling. */
export function describeHost(host: TestHost): void {
  describeStore(host);
  describeNoticeEngine(host);
  describePages(host);
  describeFileBytes(host.name, () => host.fileBytes());
  describeSecrets(host.name, () => host.secrets());
  describeIdentity(host.name, () => host.identity());
}
