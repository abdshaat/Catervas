import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtinAdapters } from "@catervas/adapters";
import { installerSaid, runInstall, whyInstallFailed } from "../src/install.js";

describe("installing a harness from the dashboard", () => {
  it("reports success when the installer finishes well", async () => {
    const result = await runInstall("echo installing; echo done");
    expect(result).toEqual({ ok: true, output: "installing\ndone" });
  });

  it("reports failure with the end of what the installer said", async () => {
    const result = await runInstall("echo 'permission denied' >&2; exit 3");
    expect(result.ok).toBe(false);
    expect(result.output).toContain("permission denied");
  });

  it("gives an installer no way to stop and ask, so it fails instead of waiting", async () => {
    // `read` gets the end of its input at once, because the input is closed.
    const result = await runInstall("read answer || exit 7");
    expect(result.ok).toBe(false);
  });

  it("stops an installer that takes too long", async () => {
    const result = await runInstall("sleep 5", { timeoutMs: 200 });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("took too long");
  });

  it("stops the download too, and not only the shell that waits for it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-install-"));
    const late = path.join(dir, "late");
    const began = Date.now();
    const result = await runInstall(`(sleep 2; touch ${late}) | cat`, { timeoutMs: 200 });
    expect(result.ok).toBe(false);
    expect(Date.now() - began).toBeLessThan(1500);
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(fs.existsSync(late)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("counts a download that failed as a failure, also when it goes into a shell", async () => {
    const result = await runInstall("(echo 'curl: (6) Could not resolve host: claude.ai' >&2; exit 6) | bash");
    expect(result.ok).toBe(false);
    expect(whyInstallFailed(result.output)).toContain("could not reach the download page");
  });

  it("installs into the person's own folder, never into the folder of Node.js", () => {
    // Node.js from our own guide belongs to the system, so `npm install -g` failed there for every new customer.
    for (const adapter of builtinAdapters) expect(adapter.install!.command, adapter.id).not.toMatch(/npm |sudo /);
  });

  it("says in plain words why it failed", () => {
    const why = (output: string) => whyInstallFailed(output);
    expect(why("curl: (28) Connection timed out after 300000 ms")).toContain("Check your internet connection");
    expect(why("bash: line 1: curl: command not found")).toContain("Install curl");
    expect(why("curl: (23) Failure writing output to destination\nNo space left on device")).toContain("disk of this computer is full");
    expect(why("mkdir: cannot create directory '/home/sam/.local': Permission denied")).toContain("did not let Catervas write");
    expect(why("curl: (22) The requested URL returned error: 403")).toContain("refused the request");
    expect(why("something new")).toBe("The installer stopped before it was finished. Try again.");
    for (const output of ["", "x", "npm error EACCES"]) expect(why(output)).not.toMatch(/npm|EACCES|error/);
  });

  it("shows what the installer said without its colours and moving lines", () => {
    expect(installerSaid("\u001b[32mSetting up\u001b[0m\n\n  50%\r 100%\nDone\n")).toBe("Setting up\n  50% 100%\nDone");
    expect(installerSaid(Array.from({ length: 40 }, (_, at) => `line ${at}`).join("\n")).split("\n")).toHaveLength(12);
  });

  it("knows a fixed install command and its makers' page for every harness it offers", () => {
    for (const adapter of builtinAdapters) {
      expect(adapter.install, adapter.id).toBeDefined();
      expect(adapter.install!.docs.startsWith("https://"), adapter.id).toBe(true);
    }
  });
});
