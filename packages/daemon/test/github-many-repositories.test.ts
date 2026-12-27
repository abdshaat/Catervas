import { describe, expect, it } from "vitest";
import { GitHub } from "../src/github.js";

/**
 * The list of repositories of a person who works for many clients: each client's organisation gave Catervas's app its
 * own repositories, and GitHub hands every list out a hundred at a time. One answer of GitHub takes about a second, so
 * what counts is how many answers are waited for one after another.
 */

const APP = "Iv23li8L4ohtrjzwxLzk";
type Repo = { full_name: string; private: boolean; archived: boolean; permissions?: { push: boolean } };
const repo = (full_name: string, more: Partial<Repo> = {}): Repo => ({ full_name, private: true, archived: false, permissions: { push: true }, ...more });
const some = (owner: string, count: number) => Array.from({ length: count }, (_, at) => repo(`${owner}/project-${at}`));

/** A GitHub that answers what is asked together in one round, and counts the rounds. */
function standIn(reachable: Repo[], installations: Repo[][], options: { link?: boolean; last?: number; silent?: string; fail?: (path: string, page: number) => number | null; ended?: string } = {}) {
  const seen = { rounds: 0, together: 0, most: 0, paths: [] as string[] };
  let waiting: (() => void)[] = [];
  const answer = (address: string): Response => {
    const url = new URL(address);
    const page = Number(url.searchParams.get("page") ?? 1);
    const failed = options.fail?.(url.pathname, page);
    if (failed) return Response.json({ message: "Server Error" }, { status: failed });
    const part = <T>(all: T[]) => all.slice((page - 1) * 100, page * 100);
    if (url.pathname === "/user/repos") {
      const last = options.last ?? Math.ceil(reachable.length / 100);
      const link = page < last ? { link: `<https://api.test/user/repos?per_page=100&sort=pushed&page=${page + 1}>; rel="next", <https://api.test/user/repos?per_page=100&sort=pushed&page=${last}>; rel="last"` } : undefined;
      return Response.json(part(reachable), { headers: options.link === false ? undefined : link });
    }
    if (url.pathname === "/user/installations") return Response.json({ total_count: installations.length, installations: part(installations.map((_, at) => ({ id: at + 1, app_slug: "catervas" }))) });
    const one = /^\/user\/installations\/(\d+)\/repositories$/.exec(url.pathname);
    if (one) {
      const all = installations[Number(one[1]) - 1]!;
      return Response.json({ total_count: all.length, repositories: part(all) });
    }
    const single = [...installations.flat(), ...reachable].find((each) => url.pathname === `/repos/${each.full_name}`);
    return single ? Response.json({ ...single, permissions: { push: false } }) : Response.json({ message: "Not Found" }, { status: 404 });
  };
  const fetch = (async (address: string, init: { headers: Record<string, string> }) => {
    seen.paths.push(address.replace("https://api.test", ""));
    seen.together += 1;
    seen.most = Math.max(seen.most, seen.together);
    if (address.includes("/repositories") && init.headers.authorization === `Bearer ${options.silent}`) await new Promise(() => {});
    await new Promise<void>((go) => {
      if (waiting.push(go) > 1) return;
      setTimeout(() => {
        seen.rounds += 1;
        for (const each of waiting.splice(0)) each();
      }, 5);
    });
    seen.together -= 1;
    if (init.headers.authorization === `Bearer ${options.ended}`) return Response.json({ message: "Bad credentials" }, { status: 401 });
    return answer(address);
  }) as unknown as typeof globalThis.fetch;
  const secrets = new Map([["account/acc_1/token", "ghu_made-up"], ["account/acc_1/app", APP], ["account/acc_2/token", "ghu_silent"], ["account/acc_2/app", APP]]);
  const accounts = ["acc_1", "acc_2"].map((id) => ({ id, login: `maya-${id}`, name: "Maya", email: "maya@example.com" }));
  const github = new GitHub(
    { clientId: APP, webUrl: "https://web.test", apiUrl: "https://api.test", fetch },
    { listAccounts: () => accounts, getAccount: (id: string) => accounts.find((each) => each.id === id) } as never,
    { get: (key: string) => secrets.get(key) } as never,
  );
  return { github, seen, remove: () => accounts.splice(0), signInAgain: () => secrets.set("account/acc_1/token", "ghu_new") };
}

describe("the repositories of a person with many clients", () => {
  const clients = Array.from({ length: 12 }, (_, at) => some(`client-${at}`, at === 3 ? 230 : 40));
  const reachable = [...clients.flat()].reverse();

  it("waits for a few answers of GitHub, and not for one after another", async () => {
    const { github, seen } = standIn(reachable, clients);
    const listed = await github.repositories("acc_1");
    // The most recently changed first, as GitHub gives them.
    expect(listed.map((each) => each.fullName)).toEqual(reachable.map((each) => each.full_name));
    // 7 pages of what the person reaches, the list of 12 installations, and 14 pages of these.
    expect(seen.paths).toHaveLength(22);
    expect(new Set(seen.paths).size).toBe(22);
    expect(seen.rounds).toBeLessThanOrEqual(5);
    // GitHub allows an account 100 questions at the same moment, and prefers few.
    expect(seen.most).toBeLessThanOrEqual(20);
  });

  it("gives what a workspace may use in the order of the installations", async () => {
    const { github, seen } = standIn(reachable, clients);
    const granted = await github.grantedRepositories("acc_1");
    expect(granted!.map((each) => each.fullName)).toEqual(clients.flat().map((each) => each.full_name));
    expect(seen.rounds).toBeLessThanOrEqual(5);
  });

  it("asks GitHub once for what several ask at the same moment, and again for the next one", async () => {
    const { github, seen } = standIn(reachable, clients);
    // The dashboard asks for both when the person comes back to its window, here three times.
    await Promise.all([1, 2, 3].flatMap(() => [github.repositories("acc_1"), github.grantedRepositories("acc_1")]));
    expect(new Set(seen.paths).size).toBe(seen.paths.length);
    await github.grantedRepositories("acc_1");
    expect(seen.paths.filter((each) => each.startsWith("/user/installations?"))).toHaveLength(2);
  });

  it("does not give the refusal of an ended sign-in to a person who signed in again", async () => {
    const { github, signInAgain } = standIn(reachable, clients, { ended: "ghu_made-up" });
    const before = Promise.allSettled([github.repositories("acc_1"), github.grantedRepositories("acc_1")]);
    await new Promise((done) => setTimeout(done, 1));
    signInAgain();
    const [listed, granted] = await Promise.all([github.repositories("acc_1"), github.grantedRepositories("acc_1")]);
    expect([listed.length, granted!.length]).toEqual([reachable.length, reachable.length]);
    expect((await before).map((each) => each.status)).toEqual(["rejected", "rejected"]);
  });

  it("does not let one account wait for the lists of another that never come", async () => {
    const { github, seen } = standIn(reachable, clients.concat(clients), { silent: "ghu_silent" });
    void github.grantedRepositories("acc_2").catch(() => {});
    await new Promise((done) => setTimeout(done, 40));
    expect(await github.grantedRepositories("acc_1")).toHaveLength(2 * reachable.length);
    expect(seen.together).toBe(10);
  });

  it("reads on when the last page that GitHub names is full", async () => {
    const { github } = standIn(reachable, clients, { last: 3 });
    expect((await github.repositories("acc_1")).map((each) => each.fullName)).toEqual(reachable.map((each) => each.full_name));
  });

  it("gives no list of an account that the person removed meanwhile", async () => {
    const { github, remove } = standIn(reachable, clients);
    const asked = github.repositories("acc_1");
    remove();
    await expect(asked).rejects.toThrow();
  });

  it("reads on page by page when GitHub does not say how many there are", async () => {
    const { github } = standIn(reachable, clients, { link: false });
    expect((await github.repositories("acc_1")).map((each) => each.fullName)).toEqual(reachable.map((each) => each.full_name));
  });

  it("reads at most ten pages of what the person reaches, and all of what the app was given", async () => {
    const huge = some("huge", 1_250);
    const { github, seen } = standIn(huge, [huge]);
    expect((await github.repositories("acc_1")).map((each) => each.fullName)).toEqual(huge.map((each) => each.full_name));
    expect(seen.paths.filter((each) => each.startsWith("/user/repos"))).toHaveLength(10);
    expect(seen.most).toBeLessThanOrEqual(20);
  });

  it("puts the ones that only the app sees at the end, and says why one cannot be used", async () => {
    const mine = [repo("a/one"), repo("b/read", { permissions: { push: false } }), repo("c/not-given")];
    const { github } = standIn(mine, [[repo("a/one"), repo("a/hidden")], [repo("b/read", { permissions: { push: false } }), repo("b/old", { archived: true }), repo("b/unsaid", { permissions: undefined })]]);
    const listed = await github.repositories("acc_1");
    expect(listed.map((each) => each.fullName)).toEqual(["a/one", "b/read", "a/hidden", "b/old", "b/unsaid"]);
    expect(listed.map((each) => each.reason !== undefined)).toEqual([false, true, false, true, true]);
  });

  it.each<[string, (path: string, page: number) => number | null, string]>([
    ["a later page of what the person reaches fails", (path, page) => (path === "/user/repos" && page === 4 ? 500 : null), "GitHub did not list the repositories."],
    ["one installation fails", (path) => (path === "/user/installations/7/repositories" ? 503 : null), "GitHub did not list the repositories for Catervas."],
    ["a later page of an installation fails", (path, page) => (path === "/user/installations/4/repositories" && page === 3 ? 503 : null), "GitHub did not list the repositories for Catervas."],
    ["the sign-in ends in the middle", (path, page) => (path === "/user/repos" && page === 5 ? 401 : null), "no longer accepts"],
    ["both fail, and the first list says why", (path) => (path === "/user/repos" || path === "/user/installations" ? 401 : null), "no longer accepts"],
  ])("says so when %s, and never gives a part as if it were all", async (_, fail, words) => {
    const { github } = standIn(reachable, clients, { fail });
    await expect(github.repositories("acc_1")).rejects.toThrow(words);
    // What is still on its way after the first failure ends without anybody left to hear it.
    await new Promise((done) => setTimeout(done, 60));
  });

  it("asks nothing more after a failure, so that the next try does not wait behind the first", async () => {
    let broken = true;
    const { github, seen } = standIn(reachable, clients, { fail: () => (broken ? 503 : null) });
    await expect(github.grantedRepositories("acc_1")).rejects.toThrow();
    const many = standIn(reachable, clients.concat(clients, clients), { fail: (path) => (broken && path.endsWith("/repositories") ? 503 : null) });
    await expect(many.github.repositories("acc_1")).rejects.toThrow("for Catervas");
    await new Promise((done) => setTimeout(done, 60));
    // The list of what the person reaches, the installations, and the ones asked at the moment of the failure.
    expect(many.seen.paths.length).toBeLessThanOrEqual(7 + 1 + 10);
    broken = false;
    expect(await many.github.grantedRepositories("acc_1")).toHaveLength(3 * reachable.length);
    expect(seen.together).toBe(0);
  });
});
