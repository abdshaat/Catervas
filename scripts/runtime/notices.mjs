import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// The dashboard bundles its libraries and those of @catervas/core. Keep their notices beside the compiled files.
export function writeNotices(root, stage) {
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
        const author = JSON.parse(fs.readFileSync(path.join(where, "package.json"), "utf8")).author;
        const holder = (typeof author === "string" ? author : author?.name) ?? `the authors of ${entry.name}`;
        notices.push("```", standardLicence(entry.license, holder), "```", "");
      }
    }
  }
  fs.writeFileSync(path.join(stage, "THIRD_PARTY_NOTICES.md"), notices.join("\n"));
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

// The desktop jobs share the dashboard built on Linux, so both need that machine's list of libraries.
if (import.meta.main) writeNotices(path.resolve(import.meta.dirname, "../.."), process.cwd());
