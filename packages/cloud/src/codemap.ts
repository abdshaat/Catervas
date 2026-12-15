import { CodemapBuilder } from "../../daemon/src/context/codemap/builder.js";
import { githubSource, MAX_TARBALL_BYTES, type GitHubGet } from "../../daemon/src/context/codemap/github-source.js";
import { readFromWire } from "../../daemon/src/context/codemap/read.js";
import { registerCodemapRoutes } from "../../daemon/src/context/codemap/routes.js";
import type { ContextCenter } from "../../daemon/src/context/context-center.js";
import { CatervasError } from "../../daemon/src/errors.js";
import type { RouteTable } from "../../daemon/src/routes.js";
import type { Answer } from "./agent-object.js";
import type { Workspace } from "./workspace.js";

/*
 * "Build the code map" in the cloud (card kcard_4822908a4a): the same builder, routes, rights and "connected" check as
 * the installed version (daemon context/codemap/), with the workspace's own GitHub sign-in.
 *
 * Where each part runs. The workspace's object finds the commit, checks the repository, works out the room for the
 * index and the notes, builds the map with the pure builder and saves it, notes first and index last. Only the read
 * runs in a container: unpacking GitHub's tarball and parsing each code file with tree-sitter. A Worker cannot do it,
 * because it may not compile WebAssembly from bytes, which tree-sitter does for each grammar, and because it has
 * 128 MB of memory, less than a large repository takes unpacked. The object passes the tarball through to the box
 * program's POST /codemap in the container of one of the workspace's agents, as it comes from GitHub, so that neither
 * the object nor the container holds a GitHub sign-in it does not need. The container sends back the list of files,
 * the manifests' text and the names it parsed (daemon context/codemap/read.ts); the map's text is made here.
 *
 * No model is called: the builder is a program, and the agent's wake starts its program without a message.
 */

/** What the code map needs from the workspace's object. */
export interface CloudCodemapHost {
  workspace: Workspace;
  context: ContextCenter;
  /** Whether the workspace is signed in to GitHub, and the repositories it chose (stored in small letters). */
  gitHub(): { signedIn: boolean; repositories: string[] };
  /** The workspace's GitHub sign-in, renewed when GitHub is about to end it. */
  gitHubToken(): Promise<string | undefined>;
  /** GitHub's API address, which the tests change. */
  gitHubApiUrl(): Promise<string>;
  /** How a call leaves for GitHub. The tests give a stand-in. */
  send(input: string, init?: RequestInit): Promise<Response>;
  /** The agents whose container may read: the workspace's agents, the best first. */
  readers(groupId: string): string[];
  /** Read the tarball in one agent's container. */
  readIn(agentId: string, tarball: ReadableStream<Uint8Array>): Promise<Answer<unknown>>;
}

/** The workspace's GitHub sign-in, as the code map's source and read ask GitHub's API with it. */
function gitHubGet(host: CloudCodemapHost): GitHubGet {
  return async (route, accept) => {
    const token = await host.gitHubToken();
    if (!token) throw new CatervasError(409, "Connect a GitHub account to this workspace first, then choose its repositories.");
    return host.send(`${await host.gitHubApiUrl()}${route}`, { headers: { authorization: `Bearer ${token}`, accept, "user-agent": "Catervas" } });
  };
}

function repoRoute(repository: string): string {
  return repository.split("/").map(encodeURIComponent).join("/");
}

/** The workspace's code map builder in the cloud, with the read in a container. */
export function cloudCodemap(host: CloudCodemapHost): CodemapBuilder {
  const get = gitHubGet(host);
  return new CodemapBuilder({
    context: host.context,
    connection: (groupId) => {
      if (host.workspace.specOrNull()?.id !== groupId) return null;
      const { signedIn, repositories } = host.gitHub();
      if (!signedIn) return null;
      // In the cloud no repository listed lets the agents use every one the account reaches. The code map needs a
      // known list, as on the installed version, so it waits for the person to choose.
      return { accountId: "workspace", repositories: repositories.length > 0 ? repositories : null };
    },
    source: () => githubSource(get),
    read: async (_accountId, repository, commit) => {
      const readers = host.readers(host.workspace.spec().id);
      if (readers.length === 0) throw new CatervasError(409, "This workspace has no agent, and Catervas reads the repository in an agent's container. Add an agent, then build again.");
      const response = await get(`/repos/${repoRoute(repository)}/tarball/${commit}`, "application/vnd.github+json");
      const said = Number(response.headers.get("content-length"));
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => undefined);
        throw new CatervasError(502, `GitHub did not send the files of ${repository} at ${commit.slice(0, 7)}.`);
      }
      if (Number.isFinite(said) && said > MAX_TARBALL_BYTES) {
        await response.body.cancel().catch(() => undefined);
        throw new CatervasError(413, `This repository is too large to map: GitHub's copy of its files is more than ${Math.round(MAX_TARBALL_BYTES / 1_000_000)} MB.`);
      }
      const answer = await host.readIn(readers[0]!, response.body);
      if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
      try {
        return readFromWire(answer.value);
      } catch (error) {
        throw new CatervasError(502, (error as Error).message);
      }
    },
  });
}

/** Serve the code map's routes from a workspace's object. Their rights are in ROUTE_ACCESS, checked by the Worker. */
export function registerCloudCodemap(routes: RouteTable, host: CloudCodemapHost): CodemapBuilder {
  const builder = cloudCodemap(host);
  registerCodemapRoutes(routes, {
    codemap: (groupId) => {
      host.workspace.mustBe(groupId);
      return builder;
    },
  });
  return builder;
}
