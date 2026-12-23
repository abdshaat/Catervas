import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readable } from "../src/host.js";
import { chooseSystem, linuxName, makePerson, percentIn, readSystems } from "../src/wsl.js";

const ENGLISH = "  NAME                   STATE           VERSION\r\n* docker-desktop         Running         2\r\n  Ubuntu-24.04           Stopped         2\r\n  Old Debian             Running         1\r\n";
const GERMAN = "  NAME            STATUS          VERSION\r\n* Ubuntu          Wird ausgeführt 2\r\n";

describe("the Linux systems of Windows", () => {
  it("are read by their shape, in any language of Windows", () => {
    expect(readSystems(ENGLISH)).toEqual([
      { name: "docker-desktop", main: true, version: 2 },
      { name: "Ubuntu-24.04", main: false, version: 2 },
      { name: "Old Debian", main: false, version: 1 },
    ]);
    expect(readSystems(GERMAN)).toEqual([{ name: "Ubuntu", main: true, version: 2 }]);
    expect(readSystems("Windows Subsystem for Linux has no installed distributions.\r\nUse 'wsl.exe --install' to install.\r\n")).toEqual([]);
  });

  it("are read also when Windows writes two bytes for each letter", () => {
    expect(readSystems(readable(Buffer.from(ENGLISH, "utf16le")))).toHaveLength(3);
    expect(readSystems(readable(Buffer.from(ENGLISH)))).toHaveLength(3);
  });

  it("never give the one of Docker, and prefer WSL 2, the main one and the person's choice", () => {
    const systems = readSystems(ENGLISH);
    expect(chooseSystem(systems, null)?.name).toBe("Ubuntu-24.04");
    expect(chooseSystem(systems, "Old Debian")?.name).toBe("Old Debian");
    expect(chooseSystem(systems, "gone")?.name).toBe("Ubuntu-24.04");
    expect(chooseSystem([{ name: "A", main: false, version: 2 }, { name: "B", main: true, version: 2 }], null)?.name).toBe("B");
    expect(chooseSystem([{ name: "A", main: false, version: 2 }, { name: "B", main: true, version: 1 }], null)?.name).toBe("A");
    expect(chooseSystem([{ name: "docker-desktop", main: true, version: 2 }], null)).toBeNull();
  });
});

describe("the installation of Ubuntu without a terminal", () => {
  it("reads how far Windows is, in the way each language writes a number", () => {
    expect(percentIn("Downloading: Ubuntu 24.04 LTS\r[=====      42,0% ]")).toBe(0.42);
    expect(percentIn("[== 3.1% ]\r[==== 9.9% ]")).toBe(0.09);
    expect(percentIn("[==========================100.0%==========================]")).toBe(1);
    expect(percentIn("Installing: Ubuntu 24.04 LTS")).toBeNull();
  });

  it("makes a name that Linux takes from the name in Windows", () => {
    expect(linuxName("Ada Lovelace")).toBe("adalovelace");
    expect(linuxName("Zoë.O'Neil-99")).toBe("zoeoneil-99");
    expect(linuxName("42nd")).toBe("nd");
    // A name in other letters, and one that Linux keeps for itself.
    for (const each of ["李雷", "", "Admin", "root"]) expect(linuxName(each)).toBe("me");
  });

  it.skipIf(process.platform === "win32")("makes the person the usual one of the system, and keeps the settings that are there", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-wsl-"));
    const settings = path.join(folder, "wsl.conf");
    fs.writeFileSync(settings, "[boot]\nsystemd=true\n");
    const script = makePerson("ada").replaceAll("/etc/wsl.conf", settings).replace(/id ada[^;]*;/, ":;");
    execFileSync("/bin/sh", ["-c", script]);
    execFileSync("/bin/sh", ["-c", script]);
    expect(fs.readFileSync(settings, "utf8")).toBe("[boot]\nsystemd=true\n\n[user]\ndefault=ada\n");
    fs.rmSync(folder, { recursive: true });
  });
});
