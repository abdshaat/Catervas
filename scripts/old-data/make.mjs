// Makes a sample of the data that an earlier release leaves behind, for packages/daemon/test/old-data.
//
//   npm install --prefix <folder> https://github.com/abdshaat/Catervas/releases/download/v0.1.12/catervas-0.1.12.tgz
//   node scripts/old-data/make.mjs <folder>
//
// It starts that release in a new folder with the stand-in agent, does the work of a made-up person in it (work.mjs)
// and writes its database as text. A sample is never changed afterwards: it is what a person of that release has.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { caller, fill, stopAgents } from "./work.mjs";

const at = path.join(path.resolve(process.argv[2]), "node_modules", "catervas");
const { version } = JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8"));
const port = process.env.CATERVAS_PORT ?? "28320";
// Always the same place, so that no name of this computer is in the sample.
const home = `/tmp/catervas-old-data-${version}`;
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(home, { recursive: true });
const env = { PATH: process.env.PATH, HOME: home, CATERVAS_HOME: home, CATERVAS_PORT: port, CATERVAS_PORT_BASE: String(Number(port) + 100) };
for (const off of ["KEYCHAIN", "UPDATE_CHECK", "SIGN_IN_RELAY", "ACCOUNTS", "PHONE_RELAY"]) env[`CATERVAS_${off}`] = "off";
const catervas = (...args) => execFileSync(process.execPath, [path.join(at, "bin", "catervas.mjs"), ...args], { env, stdio: "inherit" });

catervas("start", "--no-open");
const call = caller({ port, token: JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8")).token });
let passed;
try {
  passed = await fill(call);
} finally {
  await stopAgents(call);
  catervas("stop");
}

const Database = createRequire(path.join(at, "lib", "node_modules", "@catervas", "daemon", "package.json"))("better-sqlite3");
const db = new Database(path.join(home, "catervas.db"), { readonly: true });
const lines = [`-- The data of Catervas ${version}, made by scripts/old-data/make.mjs. Never change it.`, `PRAGMA user_version = ${db.pragma("user_version", { simple: true })};`];
const objects = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
const name = (text) => `"${text.replaceAll('"', '""')}"`;
for (const { sql } of objects.filter(({ type }) => type === "table")) lines.push(`${sql};`);
for (const { name: table } of objects.filter(({ type }) => type === "table")) {
  const columns = db.pragma(`table_info(${name(table)})`).map((column) => name(column.name));
  const row = columns.map((column) => `quote(${column})`).join(" || ', ' || ");
  for (const { line } of db.prepare(`SELECT ${row} AS line FROM ${name(table)}`).all()) lines.push(`INSERT INTO ${name(table)} (${columns.join(", ")}) VALUES (${line});`);
}
for (const { sql } of objects.filter(({ type }) => type !== "table")) lines.push(`${sql};`);
db.close();
const out = path.join(path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url)))), "packages", "daemon", "test", "old-data", `${version}.sql.gz`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
fs.rmSync(home, { recursive: true, force: true });
console.log(`${out}: ${lines.length} lines, ${fs.statSync(out).size} bytes${passed.length ? `, without ${passed.join(", ")}` : ""}`);
