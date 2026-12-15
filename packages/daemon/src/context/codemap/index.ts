// The code map of each connected repository (task kcard_ba01fb968f). The installed version loads the parser
// (tree-sitter.ts) with a dynamic import. The cloud (packages/cloud/src/codemap.ts, card kcard_4822908a4a) uses the
// builder and reads in a container with box-main.ts, so tree-sitter never reaches the Worker's bundle.
export { CodemapBuilder, STRUCTURE_MAX, type CodemapBuild, type CodemapBuiltArea, type CodemapHost, type CodemapRepository } from "./builder.js";
export { githubSource, MAX_FILES, MAX_TARBALL_BYTES, MAX_UNPACKED_BYTES, type CodemapSource, type GitHubGet } from "./github-source.js";
export { buildCodemap, codemapPaths, isSource, missingPaths, needsText, SOURCE_LANGUAGES, type CodeParser, type CodemapInput, type CodemapNote, type CodemapResult, type ParsedFile } from "./map.js";
export { parseFiles, readFromWire, slimRead, type RepositoryRead, type RepositoryReadWire } from "./read.js";
export { registerCodemapRoutes, type CodemapRoutesHost } from "./routes.js";
export { untarGz, writablePath, MAX_PATH_LENGTH, type RepoFile } from "./tar.js";
export { CHECK_EVERY_MS, CODEMAP_CHECK_JOB, CodemapCheck, changedPaths, compareLists, githubTree, ownerOf, owners, whyOld, type Comparison, type CodemapCheckHost, type CodemapCheckResult, type CodemapTreeSource, type NoteBefore, type OldReason, type RepoTree } from "./check.js";
