import { CatervasError } from "../../errors.js";
import { needsText } from "./map.js";
import { untarGz, type RepoFile } from "./tar.js";

/*
 * Where the code map reads a repository: GitHub, with the workspace's own GitHub account. It finds the commit at the
 * tip of the base branch, then reads every file at exactly that commit from GitHub's tarball, so that the map
 * describes one commit and nothing that came after it.
 */

/** A repository's code as the code map reads it. A test gives its own. */
export interface CodemapSource {
  /** The commit at the tip of `branch`. */
  commitOf(repository: string, branch: string): Promise<string>;
  /** Every file of the repository at `commit`, with the text of the ones the map needs. */
  files(repository: string, commit: string): Promise<RepoFile[]>;
}

/** A GET of GitHub's API with the workspace's account, as GitHub.download gives. */
export type GitHubGet = (route: string, accept: string) => Promise<Response>;

/** The most bytes of the tarball read from GitHub, and the most the files may take unpacked. */
export const MAX_TARBALL_BYTES = 100_000_000;
export const MAX_UNPACKED_BYTES = 400_000_000;
/** The most files a repository may hold to be mapped. */
export const MAX_FILES = 50_000;

const COMMIT = /^[0-9a-f]{40}$/;

async function bodyWithin(response: Response, limit: number): Promise<Uint8Array> {
  const said = Number(response.headers.get("content-length"));
  const tooBig = () => new CatervasError(413, `This repository is too large to map: GitHub's copy of its files is more than ${Math.round(limit / 1_000_000)} MB.`);
  if (Number.isFinite(said) && said > limit) throw tooBig();
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) throw tooBig();
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

function repoRoute(repository: string): string {
  return repository.split("/").map(encodeURIComponent).join("/");
}

export function githubSource(get: GitHubGet): CodemapSource {
  return {
    async commitOf(repository, branch) {
      const response = await get(`/repos/${repoRoute(repository)}/commits/${encodeURIComponent(branch)}`, "application/vnd.github.sha");
      const text = (await response.text()).trim();
      if (response.status === 404 || response.status === 422) {
        throw new CatervasError(409, `GitHub has no branch "${branch}" in ${repository}. Name the base branch in the project description, as "Base branch: main".`);
      }
      if (!response.ok || !COMMIT.test(text)) throw new CatervasError(502, `GitHub did not say which commit "${branch}" of ${repository} is at.`);
      return text;
    },
    async files(repository, commit) {
      const response = await get(`/repos/${repoRoute(repository)}/tarball/${commit}`, "application/vnd.github+json");
      if (!response.ok) throw new CatervasError(502, `GitHub did not send the files of ${repository} at ${commit.slice(0, 7)}.`);
      const bytes = await bodyWithin(response, MAX_TARBALL_BYTES);
      return await untarGz(bytes, { maxUnpacked: MAX_UNPACKED_BYTES, maxFiles: MAX_FILES, readText: needsText });
    },
  };
}
