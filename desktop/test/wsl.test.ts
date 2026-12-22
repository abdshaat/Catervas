import { describe, expect, it } from "vitest";
import { readable } from "../src/host.js";
import { chooseSystem, readSystems } from "../src/wsl.js";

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
