// Copies the ready-made skills listed in scripts/skill-sources.json into
// packages/daemon/assets/skill-catalog, each with its licence file, and writes
// the list the dashboard shows.
//
//   node scripts/vendor-skills.mjs <folder holding the downloaded sources>
//
// The folder must hold one git checkout per source, named after it with the
// slash turned into an underscore (anthropics/skills -> anthropics_skills).
// Skills Catervas wrote itself are the exception: they are kept in this
// repository under packages/daemon/own-skills, and their source is marked "own".
// Nothing is fetched here. Files that are not text, such as icons, are left out.
// The only change to a file's text is scripts/skill-fixes.patch: the safety
// corrections of Catervas that a skill's makers do not have yet. When a new
// version of a skill no longer takes a part of it, this script stops there.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skillDescription, skillTitle } from "./skill-words.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const checkouts = process.argv[2];
if (!checkouts) throw new Error("Give the folder that holds the downloaded sources.");
const { sources, skills } = JSON.parse(
  fs.readFileSync(path.join(root, "scripts", "skill-sources.json"), "utf8"),
);
const out = path.join(root, "packages", "daemon", "assets", "skill-catalog");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "skills"), { recursive: true });

/** The name and description from the top of a SKILL.md file. */
function heading(text) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const lines = block.split(/\r?\n/);
  const read = (key) => {
    const at = lines.findIndex((line) => line.startsWith(`${key}:`));
    if (at < 0) return "";
    let value = lines[at].slice(key.length + 1).trim();
    if (/^[>|][+-]?$/.test(value) || value === "") {
      const rest = [];
      for (const line of lines.slice(at + 1)) {
        if (/^\S/.test(line)) break;
        rest.push(line.trim());
      }
      value = rest.join(" ");
    }
    const quoted = /^(["'])([\s\S]*)\1$/.exec(value);
    if (quoted) value = quoted[1] === '"' ? quoted[2].replace(/\\"/g, '"') : quoted[2].replace(/''/g, "'");
    return value.replace(/\s+/g, " ").trim();
  };
  return { name: read("name"), description: read("description"), license: read("license") };
}

/** The standard MIT text, for a source that names MIT but has no licence file. */
function mitText(holder, repo) {
  return `MIT License

Copyright (c) ${holder}

This skill comes from https://github.com/${repo}. That
repository states its licence as MIT in its README and in each skill's own
heading, but has no licence file of its own, so the standard MIT text is given
here.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

function files(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

const catalog = [];
for (const skill of skills) {
  const source = sources[skill.source];
  const checkout = source.own ? root : path.join(checkouts, skill.source.replace("/", "_"));
  const from = path.join(checkout, skill.path);
  const text = fs.readFileSync(path.join(from, "SKILL.md"), "utf8");
  const { name, description, license } = heading(text);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error(`${skill.path}: unusable name "${name}"`);
  if (!description) throw new Error(`${name}: no description`);
  if (catalog.some((entry) => entry.name === name)) throw new Error(`${name} is listed twice`);
  for (const file of files(from)) {
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error(`${file} is a link`);
  }

  const to = path.join(out, "skills", name);
  // Pictures and other files that are not text are left out: a saved agent
  // carries its skills as text, and the icons are only for one harness's menus.
  fs.cpSync(from, to, {
    recursive: true,
    filter: (file) => {
      // A skill that lists "include" takes only those top-level files and
      // folders, with its licence, such as a skill at the root of a repository
      // whose tests and documents are not part of it.
      const top = path.relative(from, file).split(path.sep)[0];
      if (skill.include && top && !skill.include.includes(top) && !/^licen[cs]e/i.test(top)) return false;
      return fs.statSync(file).isDirectory() || !fs.readFileSync(file).includes(0);
    },
  });
  // A checkout's own git folder (a skill at the root of its repository) is not part of the skill.
  fs.rmSync(path.join(to, ".git"), { recursive: true, force: true });
  // The licence travels with the skill, so every copy an agent is given carries it.
  // A skill whose folder has a licence file of its own for part of it, such as
  // material taken from elsewhere, also carries its source's licence beside it.
  const own = fs.readdirSync(to).find((file) => /^licen[cs]e/i.test(file));
  if (!own || skill.extraLicenseFile) {
    const target = path.join(to, own ? skill.extraLicenseFile : "LICENSE.txt");
    if (source.licenseFile) {
      fs.copyFileSync(path.join(checkout, source.licenseFile), target);
    } else if (license === source.license && source.license === "MIT" && source.holder) {
      // MIT asks for its notice in every copy. A source that names MIT without a
      // licence file of its own gets the standard text, with its holder.
      fs.writeFileSync(target, mitText(source.holder, skill.source));
    } else if (!own) {
      throw new Error(`${name}: no licence file and no licence named in the skill itself`);
    }
  }
  // A skill of Catervas's own is pointed at on the main branch, because the
  // commit that adds it does not exist yet when this script runs.
  const commit = source.own
    ? "main"
    : execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  catalog.push({
    name,
    title: skillTitle(name),
    description: skillDescription(description),
    category: skill.category,
    license: skill.license ?? source.license,
    source: `https://github.com/${skill.source}/tree/${commit}/${skill.path}`.replace(/\.$/, ""),
  });
}

execFileSync("git", ["apply", path.join(root, "scripts", "skill-fixes.patch")], { cwd: root, stdio: "inherit" });
fs.writeFileSync(path.join(out, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`Copied ${catalog.length} skills.`);
