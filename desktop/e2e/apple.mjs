// Looks at every program inside the Mac app as Apple's check does before people can open it (notarization), so that
// nothing surprises on the day of the first release:
//
//   node desktop/e2e/apple.mjs <Catervas.app>
//
// Apple also opens the archives in an app. So the ready-made Catervas that the app carries is unpacked, and its programs
// must be in order too. Apple's rules: https://developer.apple.com/documentation/security/resolving-common-notarization-issues
//
// With APPLE_FINAL=yes, for an app that goes to people, each program must also have a Developer ID signature with
// Apple's time stamp. Without an Apple account that part cannot be there, and the check says so.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const app = path.resolve(process.argv[2]);
const final = process.env.APPLE_FINAL === "yes";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-apple-"));
const run = (program, ...args) => {
  const { status, stdout, stderr } = spawnSync(program, args, { encoding: "utf8" });
  return { status, text: `${stdout}${stderr}` };
};

const MACH = new Set(["cffaedfe", "cefaedfe", "feedfacf", "feedface", "cafebabe", "cafebabf"]);
function* files(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else if (entry.isFile()) yield file;
  }
}
const isProgram = (file) => {
  const start = Buffer.alloc(4);
  const open = fs.openSync(file, "r");
  try {
    return fs.readSync(open, start, 0, 4, 0) === 4 && MACH.has(start.toString("hex"));
  } finally {
    fs.closeSync(open);
  }
};

// ---- everything in the app, with what its archives hold --------------------------------------
const places = [[path.basename(app), app]];
for (const file of files(app)) {
  if (!/\.(tar\.gz|tgz|zip)$/.test(file)) continue;
  const inside = path.join(scratch, String(places.length));
  fs.mkdirSync(inside);
  execFileSync(file.endsWith(".zip") ? "ditto" : "tar", file.endsWith(".zip") ? ["-xk", file, inside] : ["-xzf", file, "-C", inside]);
  places.push([path.basename(file), inside]);
}

const problems = [];
let count = 0;
for (const [name, folder] of places) {
  for (const file of files(folder)) {
    const shown = `${name}/${path.relative(folder, file)}`;
    if ((fs.statSync(file).mode & 0o002) !== 0) problems.push(`${shown}: everybody can change this file`);
    if (!isProgram(file)) continue;
    count += 1;
    const wrong = [];
    const whole = run("codesign", "--verify", "--strict", file);
    if (whole.status !== 0) wrong.push(`no whole signature (${whole.text.trim().split("\n")[0].replace(`${file}: `, "")})`);
    const about = run("codesign", "-d", "--verbose=4", file).text;
    const flags = /flags=0x[0-9a-f]+\(([^)]*)\)/.exec(about)?.[1] ?? "";
    // A library runs under the rules of the program that loads it, so Apple asks for this of programs only. Without
    // "m", otool takes a name that ends in "(GPU)" for a part of an archive.
    const starts = /\bexecute\b|EXECUTE/.test(run("otool", "-hvm", file).text);
    if (starts && !flags.includes("runtime")) wrong.push("no hardened runtime");
    const rights = run("codesign", "-d", "--entitlements", "-", "--xml", file).text;
    if (rights.includes("get-task-allow")) wrong.push("other programs may look into it (get-task-allow)");
    const sdk = [...run("vtool", "-show-build", file).text.matchAll(/\bsdk (\d+)\.(\d+)/g)].map(([, major, minor]) => Number(major) * 100 + Number(minor));
    if (sdk.some((each) => each < 1009)) wrong.push("built with tools for a macOS before 10.9");
    const maker = /^Authority=(Developer ID Application: .+)$/m.exec(about)?.[1] ?? null;
    const stamp = /^Timestamp=/m.test(about);
    if (final && maker === null) wrong.push("no Developer ID");
    if (final && !stamp) wrong.push("no time stamp of Apple");
    console.log(`${wrong.length === 0 ? "  ok" : "FAIL"}  ${shown}  [${maker ?? "signed without a name"}${starts ? ", program" : ", library"}]${wrong.length ? `: ${wrong.join(", ")}` : ""}`);
    if (wrong.length > 0) problems.push(`${shown}: ${wrong.join(", ")}`);
  }
}

// ---- what the app itself may do ---------------------------------------------------------------
const rights = run("codesign", "-d", "--entitlements", "-", "--xml", app).text;
const asked = [...rights.matchAll(/<key>([^<]+)<\/key>/g)].map(([, key]) => key).sort();
console.log(`\nThe app asks macOS for: ${asked.join(", ")}`);
const info = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path.join(app, "Contents", "Info.plist")], { encoding: "utf8" }));
if (info.NSMicrophoneUsageDescription && !asked.includes("com.apple.security.device.audio-input")) {
  problems.push("The app says why it uses the microphone, and does not ask macOS for it: dictation would stay silent");
}
const known = ["com.apple.security.cs.allow-jit", "com.apple.security.device.audio-input"];
// A test build has no maker, and then macOS loads the app's own libraries only with this one.
if (!final) known.push("com.apple.security.cs.disable-library-validation");
for (const key of asked) if (!known.includes(key)) problems.push(`The app asks for ${key}, which it does not need`);

// ---- Apple's own words -----------------------------------------------------------------------
// Apple's program for this also objects to an app only because nobody known signed it. So an empty app with the same
// kind of signature is asked about first, and what it is told says nothing about ours. On 23 December 2026 that was
// "Internal Xprotect Error", which sounds like a harmful file: the empty app holds only the `echo` of macOS.
const objections = (text) =>
  text
    .split(/^-{20,}$/m)
    .flatMap((part) => part.trim().split(/\n\s*\n/))
    .filter((part) => /Severity: Fatal/.test(part))
    .map((part) => part.trim().replace(/\s+/g, " "));
const empty = path.join(scratch, "Empty.app");
fs.mkdirSync(path.join(empty, "Contents", "MacOS"), { recursive: true });
fs.copyFileSync("/bin/echo", path.join(empty, "Contents", "MacOS", "Empty"));
fs.writeFileSync(
  path.join(empty, "Contents", "Info.plist"),
  '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Empty</string><key>CFBundleIdentifier</key><string>com.catervas.empty</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
);
run("codesign", "--force", "--sign", "-", "--options", "runtime", empty);
const usual = final ? [] : objections(run("syspolicy_check", "notary-submission", empty).text);
const apple = run("syspolicy_check", "notary-submission", app);
console.log(`\n---- Apple's syspolicy_check\n${apple.text.trim()}\n\nAn empty app without a Developer ID is told: ${usual.join(" / ") || "nothing"}`);
if (final && apple.status !== 0) problems.push("Apple's syspolicy_check refuses the app");
for (const each of objections(apple.text)) if (!usual.includes(each)) problems.push(`Apple's syspolicy_check: ${each}`);

fs.rmSync(scratch, { recursive: true, force: true });
if (problems.length > 0) {
  console.log(`\n${problems.length} of the ${count} programs and points are not in order:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`\nAll ${count} programs are in order${final ? "" : ", but for the Developer ID and its time stamp, which need an Apple account"}.`);
