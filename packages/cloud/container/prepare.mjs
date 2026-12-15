// Put the runner's bundle and the ready-made skills beside the Dockerfile, so that the image can be built from this
// folder alone.
// Run `pnpm build` first. Usage: node packages/cloud/container/prepare.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const bundle = fileURLToPath(new URL("../../runner/dist/runner.bundle.cjs", import.meta.url));
if (!fs.existsSync(bundle)) {
  console.error("The runner's bundle is not built yet. Run pnpm build first.");
  process.exit(1);
}
fs.copyFileSync(bundle, `${here}/runner.cjs`);
console.log(`Copied the runner's bundle to ${here}runner.cjs`);
// The code map's reader (daemon context/codemap/box-main.ts, bundled by the runner's bundle step) and tree-sitter's
// WebAssembly files, which the bundle loads from node_modules beside it.
const codemapBundle = fileURLToPath(new URL("../../runner/dist/codemap.mjs", import.meta.url));
if (!fs.existsSync(codemapBundle)) {
  console.error("The code map's bundle is not built yet. Run pnpm build first.");
  process.exit(1);
}
const sitter = path.dirname(createRequire(fileURLToPath(new URL("../../daemon/package.json", import.meta.url))).resolve("@vscode/tree-sitter-wasm/package.json"));
const sitterTo = `${here}/codemap/node_modules/@vscode/tree-sitter-wasm`;
fs.rmSync(`${here}/codemap`, { recursive: true, force: true });
fs.mkdirSync(sitterTo, { recursive: true });
fs.copyFileSync(codemapBundle, `${here}/codemap/codemap.mjs`);
for (const each of ["package.json", "LICENSE", "wasm"]) fs.cpSync(path.join(sitter, each), path.join(sitterTo, each), { recursive: true });
console.log(`Copied the code map's reader and tree-sitter to ${here}codemap`);
// The program that stands between the agent program and a connector's program, as on a person's own computer.
fs.copyFileSync(fileURLToPath(new URL("../../daemon/assets/connector-gate.mjs", import.meta.url)), `${here}/connector-gate.mjs`);
console.log(`Copied the connector gate to ${here}connector-gate.mjs`);
// Every ready-made skill, so that an agent in the cloud can be given any of them, as an ecosystem does.
const skills = fileURLToPath(new URL("../../daemon/assets/skill-catalog/skills", import.meta.url));
fs.rmSync(`${here}/skills`, { recursive: true, force: true });
fs.cpSync(skills, `${here}/skills`, { recursive: true });
console.log(`Copied ${fs.readdirSync(skills).length} ready-made skills to ${here}skills`);
// The Catervas guide, which every Cato agent gets (Cato build 2 and 4). It is not in the library, so a person who
// switches it off does not get it back.
fs.cpSync(fileURLToPath(new URL("../../daemon/assets/skills/catervas-guide", import.meta.url)), `${here}/skills/catervas-guide`, { recursive: true });
console.log(`Copied the Catervas guide to ${here}skills/catervas-guide`);
