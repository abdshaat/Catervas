import type { FileBytes } from "../../src/files.js";
import type { SqlDatabase } from "../../src/sql.js";
import type { Call, Identity, Limits, Usage } from "../../src/sockets.js";
import type { Secrets } from "../../src/vault.js";
import { describeFileBytes } from "./file-bytes.js";
import { describePages } from "./pages.js";
import { describeSecrets } from "./secrets.js";
import { describeIdentity, describeLimits, describeUsage } from "./sockets.js";
import { describeStore } from "./store.js";
import { describeNoticeEngine } from "./notices.js";

/**
 * A host Catervas runs on, as far as the tests every host must pass need it:
 * where it keeps a database, the bytes of pictures and secrets. The Node host
 * keeps them in files on this machine; the cloud host of the hosting plan will
 * keep them in objects of its own and run the same tests.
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
  /** The pieces the host plugs into the three sockets, with a call its identity piece knows and calls it does not. */
  sockets(): {
    identity: { identity: Identity; signedIn: Call; strangers: Call[] };
    limits: Limits;
    usage: Usage;
  };
}

/** Every test a host must pass: the store, the notice engine, the pages, files, secrets and the three sockets. */
export function describeHost(host: TestHost): void {
  describeStore(host);
  describeNoticeEngine(host);
  describePages(host);
  describeFileBytes(host.name, () => host.fileBytes());
  describeSecrets(host.name, () => host.secrets());
  describeIdentity(host.name, () => host.sockets().identity);
  describeLimits(host.name, () => host.sockets().limits);
  describeUsage(host.name, () => host.sockets().usage);
}
