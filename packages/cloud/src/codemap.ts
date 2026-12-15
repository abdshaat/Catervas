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
 * 128 MB of memory, less than a large repository takes unpacked. The object first wakes the container of one of the
 * workspace's agents, then passes GitHub's tarball through to the box program's POST /codemap as it comes, so that the
 * container never holds a GitHub sign-in. The container sends back the list of files, the package lists' text and the
 * names it parsed (daemon context/codemap/read.ts). The agent has a shell in that container, so `readFromWire` checks
 * every path, name and text against the installed version's rules and refuses the whole read if one fails.
 *
 * The build calls no model: the builder is a program, and the wake starts the agent's program without a message. If
 * the agent waited for a place, what waited with it (notices, job runs) goes at that wake, as at any wake.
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
  /** Wake one agent's container for the read, before anything is asked of GitHub. */
  readyIn(agentId: string): Promise<Answer<true>>;
  /** Read the tarball in that agent's container. */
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
      const reader = readers[0]!;
      const ready = await host.readyIn(reader);
      if ("refused" in ready) throw new CatervasError(ready.refused.status, ready.refused.message);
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
      const answer = await host.readIn(reader, response.body);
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
