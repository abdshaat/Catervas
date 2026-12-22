// Lays out the libraries of the ready-made Catervas in ordinary folders.
//
// pnpm keeps each library once in a store and links to it. Links do not survive every way of unpacking an archive,
// so the archive holds plain folders, placed as npm places them: a library stands at the top, and a second version
// of it stands inside the package that needs it. The versions are the ones pnpm installed, and so the ones that
// pnpm-lock.yaml names. Nothing is fetched here.
import fs from "node:fs";
import path from "node:path";

const readManifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));

/** The folder that Node finds for `name` when a file in `from` asks for it, or null. */
function installed(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (path.basename(dir) !== "node_modules") {
      const at = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(at, "package.json"))) return fs.realpathSync(at);
    }
    if (path.dirname(dir) === dir) return null;
  }
}

/** The places a package at `place` looks for a library, nearest first. */
function* above(place) {
  const parts = place.split("/node_modules/");
  for (let count = parts.length; count > 0; count--) yield `${parts.slice(0, count).join("/node_modules/")}/node_modules/`;
  yield "";
}

/**
 * Where each package goes: its place under the top node_modules folder, and the folder it is copied from.
 * `roots` are the packages to start from. They always stand at the top.
 */
export function planModules(roots) {
  const plan = new Map(roots.map(({ name, source }) => [name, fs.realpathSync(source)]));
  const waiting = [...plan.keys()];
  while (waiting.length > 0) {
    const place = waiting.shift();
    const source = plan.get(place);
    const manifest = readManifest(source);
    // A peer is a library that the package uses but leaves to others to install, so it counts when it is there.
    const optional = { ...manifest.optionalDependencies, ...manifest.peerDependencies };
    for (const name of Object.keys({ ...manifest.dependencies, ...optional }).sort()) {
      const wanted = installed(name, source);
      if (wanted === null) {
        if (name in optional && !(name in (manifest.dependencies ?? {}))) continue;
        throw new Error(`${manifest.name} needs ${name}, which is not installed. Run "pnpm install" first.`);
      }
      let seen = null;
      for (const prefix of above(place)) {
        seen = plan.get(prefix + name) ?? null;
        if (seen !== null) break;
      }
      // One of Catervas's own packages is the built copy given in `roots`, not the folder pnpm links to.
      if (seen === wanted || (seen !== null && name.startsWith("@catervas/"))) continue;
      const at = seen === null ? name : `${place}/node_modules/${name}`;
      plan.set(at, wanted);
      waiting.push(at);
    }
  }
  return plan;
}

/** What is taken of Catervas's own packages: what runs, and the files that travel with it. */
const OWN = /^(package\.json|dist|assets)(\/|$)/;

/** Files that a running program never reads: type descriptions, maps, C sources and what compiling left behind. */
const LEFT_OUT = [
  /\.(d\.[cm]?ts|map|tsbuildinfo|markdown|flow)$/i,
  /(^|\/)(test|tests|__tests__|example|examples|\.github|node_modules|third_party)(\/|$)/,
  /(^|\/)(deps|src)\/.*\.(c|cc|cpp|h|hpp|gyp|gypi|sh|tar\.gz)$/i,
  /(^|\/)build\/(?!Release\/[^/]+\.node$|Release\/spawn-helper$|Release$|$)/,
  /(^|\/)binding\.gyp$/,
];

/** Whether a file of a library goes into the archive for `target`, such as "linux-x64". */
function kept(within, target) {
  const built = /^prebuilds\/([^/]+?)(?:\.node)?(?:\/|$)/.exec(within);
  if (built) return built[1] === target;
  return !LEFT_OUT.some((rule) => rule.test(within));
}

/** Copy the planned packages into `out`, as plain files, with only the native parts for `target`. */
export function writeModules(plan, out, target) {
  for (const [place, source] of plan) {
    const own = place.startsWith("@catervas/");
    fs.cpSync(source, path.join(out, place), {
      recursive: true,
      dereference: true,
      filter: (file) => {
        const within = path.relative(source, file).split(path.sep).join("/");
        if (within === "") return true;
        return own ? OWN.test(within) && !/^dist\/.*\.(d\.ts|map|tsbuildinfo)$/.test(within) : kept(within, target);
      },
    });
  }
}
