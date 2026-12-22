// Starts an unpacked ready-made Catervas with nothing of this computer but the system's own programs, has the
// stand-in agent answer one message, and stops it. The build does it once so that Node.js prepares the code of
// Catervas (NODE_COMPILE_CACHE), and check.mjs does it to prove the finished archive.
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

export async function tryIt(place, home) {
  const { Tunnel } = await import(pathToFileURL(path.join(root, "packages", "core", "dist", "tunnel.js")).href);
  const began = Date.now();
  const child = spawn(path.join(place, "bin", "catervas"), ["desktop"], {
    env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", CATERVAS_KEYCHAIN: "off", CATERVAS_UPDATE_CHECK: "off", CATERVAS_SIGN_IN_RELAY: "off", CATERVAS_PORT: "28310" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const tunnel = new Tunnel((bytes) => void child.stdin.write(bytes));
  child.stdout.on("data", (bytes) => tunnel.take(bytes));
  const hello = await new Promise((resolve, reject) => {
    tunnel.once("message", resolve);
    child.once("exit", (code) => reject(new Error(`It ended with ${code}.`)));
    setTimeout(() => reject(new Error("It did not start in 60 seconds.")), 60_000).unref();
  });
  if (hello.type !== "ready") throw new Error(JSON.stringify(hello));
  console.log(`It answers after ${Date.now() - began} ms: Catervas ${hello.version}, ${hello.kind}, started ${hello.started}`);
  const call = async (method, route, body) => {
    const answer = await fetch(`http://127.0.0.1:${hello.port}${route}`, { method, headers: { authorization: `Bearer ${hello.token}`, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${method} ${route} answered ${answer.status}: ${text}`);
    return text === "" ? undefined : JSON.parse(text);
  };
  try {
    if (!(await (await fetch(`http://127.0.0.1:${hello.port}/`)).text()).includes('<div id="root">')) throw new Error("It serves no dashboard.");
    const agent = await call("POST", "/api/agents", { harness: { id: "fake" }, name: "check", start: true });
    const thread = await call("POST", `/api/agents/${agent.id}/sessions`);
    await call("POST", `/api/agents/${agent.id}/sessions/${thread.id}/prompt`, { text: "hello" });
    let reply = "";
    for (let tries = 0; tries < 200 && !reply.includes("echo: hello"); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      reply = (await call("GET", `/api/agents/${agent.id}/events?after=0&limit=100`)).filter(({ event }) => event.type === "message.delta" && event.role === "assistant").map(({ event }) => event.text).join("");
    }
    if (!reply.includes("echo: hello")) throw new Error(`The agent said: ${reply}`);
    console.log("An agent answers.");
    // A program in a terminal of its own, as the sign-in to Claude needs, with the library of the archive.
    const said = execFileSync(path.join(place, "node", "bin", "node"), ["-e", `const p = require("node:module").createRequire(${JSON.stringify(path.join(place, "app/node_modules/@catervas/runtimes/dist/index.js"))})("node-pty").spawn("/bin/echo", ["from a terminal"], {}); p.onData((d) => process.stdout.write(d)); p.onExit(() => process.exit(0))`], { encoding: "utf8" });
    if (!said.includes("from a terminal")) throw new Error(`A terminal said: ${said}`);
    await call("POST", `/api/agents/${agent.id}/stop`);
  } finally {
    const stopped = new Promise((resolve) => tunnel.once("message", resolve));
    tunnel.send({ type: "stop" });
    console.log("Stopped:", JSON.stringify(await stopped));
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.stdin.end();
    await ended;
  }
  return hello;
}
