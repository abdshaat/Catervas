import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planModules, writeModules } from "../../../scripts/runtime/layout.mjs";

/**
 * The ready-made Catervas holds its libraries in ordinary folders, at the versions that pnpm-lock.yaml names. These
 * tests make a small project the way pnpm lays one out, with links into a store, and check the copy.
 */
let root: string;

function pack(name: string, version: string, dependencies: Record<string, string> = {}, optional: Record<string, string> = {}) {
  const dir = path.join(root, "store", `${name.replace("/", "+")}@${version}`, "node_modules", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version, dependencies, optionalDependencies: optional }));
  fs.writeFileSync(path.join(dir, "index.js"), `module.exports = "${name}@${version}"`);
  return dir;
}

/** What pnpm does: a package's libraries stand beside it in the store, as links. */
function link(from: string, name: string, to: string, beside = true) {
  const modules = beside ? from.slice(0, from.lastIndexOf("node_modules") + "node_modules".length) : path.join(from, "node_modules");
  const at = path.join(modules, name);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(to, at);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-layout-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("the libraries of the ready-made Catervas", () => {
  it("puts each library in one ordinary folder, and a second version beside the package that needs it", () => {
    const zodNew = pack("zod", "4.0.0");
    const zodOld = pack("zod", "3.0.0");
    const web = pack("@fast/web", "1.0.0", { zod: "^3" });
    link(web, "zod", zodOld);
    const app = path.join(root, "app");
    fs.mkdirSync(app);
    fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "@catervas/app", dependencies: { zod: "^4", "@fast/web": "^1" } }));
    link(app, "zod", zodNew, false);
    link(app, "@fast/web", web, false);

    const plan = planModules([{ name: "@catervas/app", source: app }]);
    expect([...plan.keys()].sort()).toEqual(["@catervas/app", "@fast/web", "@fast/web/node_modules/zod", "zod"]);

    const out = path.join(root, "out");
    writeModules(plan, out, "linux-x64");
    expect(fs.readFileSync(path.join(out, "zod", "index.js"), "utf8")).toContain("zod@4.0.0");
    expect(fs.readFileSync(path.join(out, "@fast/web/node_modules/zod/index.js"), "utf8")).toContain("zod@3.0.0");
    expect(fs.lstatSync(path.join(out, "zod")).isSymbolicLink()).toBe(false);
  });

  it("leaves out an optional library that is not on this computer, and refuses a missing one that is needed", () => {
    const app = path.join(root, "app");
    fs.mkdirSync(app);
    const write = (manifest: object) => fs.writeFileSync(path.join(app, "package.json"), JSON.stringify(manifest));
    write({ name: "@catervas/app", optionalDependencies: { mac: "1" } });
    expect([...planModules([{ name: "@catervas/app", source: app }]).keys()]).toEqual(["@catervas/app"]);
    // A library that another one only uses when it is there is taken when it is there.
    const zod = pack("zod", "4.0.0");
    write({ name: "@catervas/app", peerDependencies: { zod: "4", gone: "1" } });
    link(app, "zod", zod, false);
    expect([...planModules([{ name: "@catervas/app", source: app }]).keys()]).toEqual(["@catervas/app", "zod"]);
    write({ name: "@catervas/app", dependencies: { lost: "1" } });
    expect(() => planModules([{ name: "@catervas/app", source: app }])).toThrow(/lost/);
  });

  it("copies no type descriptions, maps or C sources, and keeps licences", () => {
    const pty = pack("node-pty", "1.0.0");
    for (const file of ["lib/a.js", "lib/a.d.ts", "lib/a.js.map", "deps/winpty/x.cc", "build/Release/pty.node", "build/Release/obj/x.o", "LICENSE", "prebuilds/win32-x64/pty.node", "prebuilds/linux-x64/pty.node", "prebuilds/linux-x64.node", "prebuilds/darwin-arm64.node"]) {
      fs.mkdirSync(path.dirname(path.join(pty, file)), { recursive: true });
      fs.writeFileSync(path.join(pty, file), "x");
    }
    const out = path.join(root, "out");
    writeModules(planModules([{ name: "node-pty", source: pty }]), out, "linux-x64");
    const kept = fs.readdirSync(path.join(out, "node-pty"), { recursive: true }).map(String).filter((file) => fs.statSync(path.join(out, "node-pty", file)).isFile());
    expect(kept.sort()).toEqual(["LICENSE", "build/Release/pty.node", "index.js", "lib/a.js", "package.json", "prebuilds/linux-x64.node", "prebuilds/linux-x64/pty.node"]);
  });

  it("copies Catervas's own files whole, such as the scripts and examples of its ready-made skills", () => {
    const daemon = path.join(root, "daemon");
    for (const file of ["dist/index.js", "dist/index.d.ts", "assets/skills/a/examples/one.sh", "assets/skills/a/types.d.ts", "src/index.ts"]) {
      fs.mkdirSync(path.dirname(path.join(daemon, file)), { recursive: true });
      fs.writeFileSync(path.join(daemon, file), "x");
    }
    fs.writeFileSync(path.join(daemon, "package.json"), JSON.stringify({ name: "@catervas/daemon" }));
    const out = path.join(root, "out");
    writeModules(planModules([{ name: "@catervas/daemon", source: daemon }]), out, "linux-x64");
    const kept = fs.readdirSync(path.join(out, "@catervas/daemon"), { recursive: true }).map(String).filter((file) => fs.statSync(path.join(out, "@catervas/daemon", file)).isFile());
    expect(kept.sort()).toEqual(["assets/skills/a/examples/one.sh", "assets/skills/a/types.d.ts", "dist/index.js", "package.json"]);
  });
});
