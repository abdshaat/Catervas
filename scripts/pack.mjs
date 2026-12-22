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

// The dashboard's libraries are built into its files, and building drops their
// licence notices, so the notices travel in a file of their own. The daemon's
// libraries need none: npm installs each one with its own licence file. The
// dashboard also builds in the libraries of Catervas's shared code (@catervas/core),
// such as dagre, which lays out drawings, so those are listed too.
const bundled = JSON.parse(
  execFileSync("pnpm", ["--filter", "@catervas/web", "--filter", "@catervas/core", "licenses", "list", "--prod", "--json"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }),
);
const notices = [
  "# Third-party notices",
  "",
  "The dashboard in lib/node_modules/@catervas/web includes the following libraries, each under its own licence.",
  "",
];
for (const entry of Object.values(bundled).flat().sort((a, b) => a.name.localeCompare(b.name))) {
  for (const [index, where] of entry.paths.entries()) {
    const licenceFile = fs
      .readdirSync(where)
      .find((file) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(file));
    notices.push(`## ${entry.name} ${entry.versions[index]} (${entry.license})`, "");
    if (entry.homepage) notices.push(entry.homepage, "");
    if (licenceFile) {
      notices.push("```", fs.readFileSync(path.join(where, licenceFile), "utf8").trim(), "```", "");
    } else {
      // A few packages name their licence without shipping its text; the standard text is given.
      const author = read(path.join(where, "package.json")).author;
      const holder = (typeof author === "string" ? author : author?.name) ?? `the authors of ${entry.name}`;
      notices.push("```", standardLicence(entry.license, holder), "```", "");
    }
  }
}

function standardLicence(spdx, holder) {
  if (spdx === "MIT") {
    return `Copyright (c) ${holder}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
  }
  if (spdx === "ISC") {
    return `Copyright (c) ${holder}\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`;
  }
  if (spdx === "Apache-2.0") {
    return `Copyright ${holder}\n\nLicensed under the Apache License, Version 2.0. The full text of that licence is in the LICENSE file beside this one, which is the same licence.`;
  }
  return `Licensed under ${spdx}. Copyright ${holder}.`;
}
fs.writeFileSync(path.join(stage, "THIRD_PARTY_NOTICES.md"), notices.join("\n"));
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
