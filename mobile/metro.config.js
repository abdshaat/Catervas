const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

/*
 * The app shares code with Catervas on the computer: the encrypted channel (@catervas/remote), the shapes of events
 * (@catervas/core) and the reading of a thread (packages/web/src/chatLogic.ts). They are taken from the built packages of
 * this repository, so run `pnpm build` at its top first.
 */
const root = path.resolve(__dirname, "..");
const config = getDefaultConfig(__dirname);
const shared = {
  "@catervas/remote": path.join(root, "packages/remote/dist/index.js"),
  "@catervas/core": path.join(root, "packages/core/dist/index.js"),
};
config.watchFolders = [...(config.watchFolders ?? []), path.join(root, "packages"), path.join(root, "node_modules")];
const before = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (shared[name]) return { type: "sourceFile", filePath: shared[name] };
  // @catervas/core also holds a few helpers for Node, which no screen of the app calls.
  if (name.startsWith("node:")) return { type: "empty" };
  return (before ?? context.resolveRequest)(context, name, platform);
};
module.exports = config;
