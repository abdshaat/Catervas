// Puts everything Catervas needs to run into one package that `npm install -g` can
// install. Run `pnpm build` first. The result is written to release/.
//
// The workspace's own packages travel inside the package, already built, in
// lib/node_modules. Node looks for a package in every node_modules folder
// between a file and the top of the disk, so from there they find each other,
// and they find the libraries they use one level up, where npm puts them. Those
// libraries are listed as ordinary dependencies, so npm fetches them and builds
// the two that have native parts for the machine being installed on.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeNotices } from "./runtime/notices.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const project = read(path.join(root, "package.json"));
const version = process.argv[2] ?? project.version ?? "0.0.0";

/** The workspace packages that run on the user's machine, and what to take from each. */
const PARTS = {
  core: ["dist"],
  // The encrypted channel between the phone app and this computer.
  remote: ["dist"],
  adapters: ["dist", "assets"],
  runner: ["dist"],
  runtimes: ["dist"],
  daemon: ["dist", "assets"],
  cli: ["dist"],
  // The dashboard is already built into plain files, so its own libraries are not needed.
  web: ["dist"],
};

const release = path.join(root, "release");
const stage = path.join(release, "stage");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "bin"), { recursive: true });

const dependencies = {};
for (const [name, folders] of Object.entries(PARTS)) {
  const source = path.join(root, "packages", name);
  const manifest = read(path.join(source, "package.json"));
  const target = path.join(stage, "lib", "node_modules", "@catervas", name);
  for (const folder of folders) {
    const from = path.join(source, folder);
    if (!fs.existsSync(from)) {
      throw new Error(`packages/${name}/${folder} is missing. Run "pnpm build" first.`);
    }
    fs.cpSync(from, path.join(target, folder), {
      recursive: true,
      // Type descriptions and build records are of no use to a running program.
      filter: (file) => !/\.(d\.ts|d\.ts\.map|js\.map|tsbuildinfo)$/.test(file),
    });
  }
  const own = {};
  if (name !== "web") {
    for (const [dependency, range] of Object.entries(manifest.dependencies ?? {})) {
      if (dependency.startsWith("@catervas/")) own[dependency] = version;
      else {
        if (dependencies[dependency] !== undefined && dependencies[dependency] !== range) {
          throw new Error(`${dependency} is asked for in two different versions.`);
        }
        dependencies[dependency] = range;
        own[dependency] = range;
      }
    }
  }
  fs.writeFileSync(
    path.join(target, "package.json"),
    JSON.stringify(
      { name: manifest.name, version, type: "module", exports: manifest.exports, dependencies: own },
      null,
      2,
    ),
  );
}

fs.writeFileSync(
  path.join(stage, "bin", "catervas.mjs"),
  '#!/usr/bin/env node\nimport "../lib/node_modules/@catervas/cli/dist/main.js";\n',
  { mode: 0o755 },
);
for (const file of ["README.md", "LICENSE", "NOTICE"]) {
  if (fs.existsSync(path.join(root, file))) fs.copyFileSync(path.join(root, file), path.join(stage, file));
}

writeNotices(root, stage);
fs.writeFileSync(
  path.join(stage, "package.json"),
  JSON.stringify(
    {
      name: "catervas",
      version,
      description:
        "Catervas gives every project you work on its own workspace, with its own AI agent. Nothing from one project reaches another.",
      license: "MIT",
      homepage: "https://docs.catervas.com",
      repository: project.repository,
      bugs: project.bugs,
      type: "module",
      bin: { catervas: "bin/catervas.mjs" },
      engines: { node: ">=22" },
      files: ["bin", "lib", "README.md", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"],
      dependencies: Object.fromEntries(Object.entries(dependencies).sort()),
    },
    null,
    2,
  ),
);

const output = execFileSync("npm", ["pack", "--pack-destination", release], {
  cwd: stage,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const tarball = path.join(release, output.trim().split("\n").pop());
fs.rmSync(stage, { recursive: true, force: true });
console.log(tarball);
