// The steps of a release (.github/workflows/release.yml). They speak to GitHub through its own program, `gh`.
//
//   plan      say whether this version still needs a release, and under which tag
//   draft     make it as a draft, which only maintainers can see
//   publish   add the files of the desktop app, look that everything is whole, and make it public
//   clean     delete the draft of a rehearsal
//
// A rehearsal does all of it but the last word: it publishes nothing.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, TAG: tag = "", DESKTOP_RELEASE: desktop } = process.env;
const rehearsal = process.env.REHEARSAL === "yes" || process.env.REHEARSAL === "true";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
/** Every release, with the drafts, which GitHub gives only to a call that may write. */
const releases = () => JSON.parse(gh("api", "--paginate", "--slurp", `repos/${repository}/releases?per_page=100`)).flat();
const change = (id, ...fields) => gh("api", "-X", "PATCH", `repos/${repository}/releases/${id}`, ...fields);
const remove = (id) => gh("api", "-X", "DELETE", `repos/${repository}/releases/${id}`);
const refuse = (why) => {
  console.error(`::error::${why}`);
  process.exit(1);
};
const numbers = (version) => version.split(".").map(Number);
const newer = (a, b) => numbers(a).reduce((order, each, at) => order || each - (numbers(b)[at] ?? 0), 0) > 0;

const steps = {
  plan() {
    const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const name = rehearsal ? `rehearsal-${process.env.GITHUB_RUN_ID}` : `v${version}`;
    const published = releases().some((each) => each.tag_name === name && !each.draft);
    console.log(published ? `Release ${name} is public already, so nothing is made.` : `Release ${name} is made now, as a draft at first.`);
    const set = { needed: published ? "no" : "yes", version, tag: name, rehearsal: rehearsal ? "yes" : "no" };
    fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(set).map(([key, value]) => `${key}=${value}\n`).join(""));
  },

  draft() {
    const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
    // One that an earlier try left behind can hold another commit.
    for (const each of releases()) if (each.tag_name === tag && each.draft) remove(each.id);
    const note = `docs/release-notes/${version}.md`;
    const written = fs.existsSync(note);
    if (!written) console.log(`::warning::${note} is missing, so the release lists the merged pull requests instead of a written note.`);
    gh("release", "create", tag, `./release/catervas-${version}.tgz`, "--repo", repository, "--target", commit, "--title", `Catervas ${version}`, "--draft", ...(written ? ["--notes-file", note] : ["--generate-notes"]));
  },

  publish() {
    const version = process.env.VERSION;
    const draft = () => releases().find((each) => each.tag_name === tag && each.draft) ?? refuse(`There is no draft ${tag}.`);
    if (draft().target_commitish !== commit) refuse(`The draft ${tag} is of another commit than the one that was tested.`);
    const wanted = [`catervas-${version}.tgz`];
    const files = fs.existsSync("files") ? fs.readdirSync("files").sort() : [];
    if ((desktop === "yes" || desktop === "windows") && files.length === 0) refuse("The desktop app is switched on, and its files are not here.");
    if (files.length > 0) {
      const sums = files.map((file) => `${createHash("sha256").update(fs.readFileSync(path.join("files", file))).digest("hex")}  ${file}\n`).join("");
      fs.writeFileSync("files/SHA256SUMS.txt", sums);
      console.log(sums);
      const all = [...files, "SHA256SUMS.txt"];
      // --clobber, because a second try finds the files of the first.
      gh("release", "upload", tag, ...all.map((file) => `files/${file}`), "--repo", repository, "--clobber");
      wanted.push(...all);
    }
    const { id, assets } = draft();
    for (const name of wanted) if (assets.find((each) => each.name === name)?.state !== "uploaded") refuse(`${name} is not whole in the draft, so the release stays hidden.`);
    if (rehearsal) return console.log("Everything is ready. This is a rehearsal, so nothing is published.");
    const later = releases().some((each) => !each.draft && !each.prerelease && /^v\d+\.\d+\.\d+$/.test(each.tag_name) && newer(each.tag_name.slice(1), version));
    change(id, "-F", "draft=false", "-f", `make_latest=${!later}`);
    console.log(`Catervas ${version} is public${later ? ", and a later version stays the newest" : ""}.`);
  },

  clean() {
    if (!rehearsal || !tag.startsWith("rehearsal-")) refuse(`${tag} is not a rehearsal, so it stays.`);
    for (const each of releases()) if (each.tag_name === tag && each.draft) remove(each.id);
    console.log(`Nothing is left of ${tag}.`);
  },
};
steps[process.argv[2]]();
