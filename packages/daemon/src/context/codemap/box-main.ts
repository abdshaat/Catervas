import { CatervasError } from "../../errors.js";
import { MAX_FILES, MAX_TARBALL_BYTES, MAX_UNPACKED_BYTES } from "./github-source.js";
import { needsText } from "./map.js";
import { parseFiles, slimRead } from "./read.js";
import { untarGz } from "./tar.js";
import { treeSitterParser } from "./tree-sitter.js";

/*
 * The code map's read in a container of Catervas Cloud (card kcard_4822908a4a). The workspace's object sends GitHub's
 * tarball of one commit to the box program's POST /codemap, which starts this program with the tarball on its standard
 * input. It unpacks and parses with the same modules and limits as the installed version, and prints the slim read
 * (read.ts) as one line of JSON. It has no GitHub sign-in, calls no model and saves nothing: the workspace's object
 * builds the map from the read with the same builder as the installed version.
 *
 * `pnpm --filter @catervas/runner bundle` makes it one file, dist/codemap.mjs, with @vscode/tree-sitter-wasm left
 * outside, and container/prepare.mjs puts both into the image under /opt/catervas/codemap/.
 *
 * On a failure it prints {"error":{"status","message"}} and ends with code 1.
 */

async function standardInput(limit: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new CatervasError(413, `This repository is too large to map: GitHub's copy of its files is more than ${Math.round(limit / 1_000_000)} MB.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function main(): Promise<void> {
  const bytes = await standardInput(MAX_TARBALL_BYTES);
  const files = await untarGz(bytes, { maxUnpacked: MAX_UNPACKED_BYTES, maxFiles: MAX_FILES, readText: needsText });
  const parsed = await parseFiles(files, await treeSitterParser());
  process.stdout.write(`${JSON.stringify(slimRead({ files, parsed }))}\n`);
}

main().catch((error: unknown) => {
  const status = error instanceof CatervasError ? error.status : 500;
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(`${JSON.stringify({ error: { status, message } })}\n`, () => process.exit(1));
});
