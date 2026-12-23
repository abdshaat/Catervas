// Proves that the button "Install" of the dashboard works on this computer: Catervas installs Claude Code and Codex with
// their makers' own installers, and finds them. GitHub's checks run it after scripts/start.sh on a computer that has
// Node.js from the steps of the guide, where a normal person cannot write into the folder of Node.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = process.env.CATERVAS_HOME ?? path.join(os.homedir(), ".catervas");
const { port } = JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8"));
const { token } = JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8"));

async function install(id) {
  const response = await fetch(`http://127.0.0.1:${port}/api/harnesses/${id}/install`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  return { ok: response.ok, body: await response.json() };
}

const found = await (await fetch(`http://127.0.0.1:${port}/api/harnesses`, { headers: { authorization: `Bearer ${token}` } })).json();

for (const id of ["claude-code", "codex"]) {
  // A computer that has the program already proves nothing about its installation.
  if (found.find((each) => each.id === id).installed) throw new Error(`${id} was on this computer before the check.`);
  let answer = await install(id);
  if (!answer.ok) {
    // The makers' download pages are on the internet, so one failure is not a fault of Catervas yet.
    console.log(`First try: ${answer.body.error}\n${answer.body.output ?? ""}`);
    answer = await install(id);
  }
  if (!answer.ok || answer.body.installed !== true || !answer.body.version) throw new Error(`${id} is not installed: ${JSON.stringify(answer.body)}`);
  console.log(`Catervas installed ${answer.body.name} ${answer.body.version}.`);
}
