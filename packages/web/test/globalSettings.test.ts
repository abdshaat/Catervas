import { describe, expect, it } from "vitest";
import type { AgentView, Finding, GroupView } from "@catervas/daemon";
import {
  backupEndWords,
  chosenOld,
  cleanedWords,
  deleteOldQuestion,
  oldThingsWords,
  backupProgressWords,
  backupSizeWords,
  findingSummary,
  forgetQuestion,
  gitHubAccountUsers,
  namesInWords,
  restoreCommand,
  sizeWords,
  sortFindings,
  usedByWords,
  whenWords,
} from "../src/globalSettingsLogic.js";

const octo = { id: "gh1", login: "octo", name: "Octo", email: "octo@example.com" };

function agent(name: string, overrides: Record<string, unknown> = {}): AgentView {
  return {
    id: name.toLowerCase(),
    name,
    github: null,
    githubInherited: false,
    account: { saved: null },
    ...overrides,
  } as unknown as AgentView;
}

function group(name: string, github: typeof octo | null): GroupView {
  return { id: `grp_${name}`, name, github, members: [] } as unknown as GroupView;
}

describe("namesInWords", () => {
  it("joins one, two, three and more names the way a person would say them", () => {
    expect(namesInWords([])).toBe("");
    expect(namesInWords(["Ada"])).toBe("Ada");
    expect(namesInWords(["Ada", "Bo"])).toBe("Ada and Bo");
    expect(namesInWords(["Ada", "Bo", "Cy"])).toBe("Ada, Bo and Cy");
    expect(namesInWords(["Ada", "Bo", "Cy", "Di", "Ed"])).toBe("Ada, Bo and 3 more");
  });
});

describe("who uses an account", () => {
  it("counts an agent that only has the GitHub account from its workspace through the workspace", () => {
    const members = [
      agent("Ada", { github: octo, githubInherited: true }),
      agent("Bo", { github: octo, githubInherited: false }),
      agent("Cy", { github: null }),
    ];
    const groups = [group("Billing", octo), group("Website", null)];
    expect(gitHubAccountUsers("gh1", members, groups)).toEqual({ workspaces: ["Billing"], agents: ["Bo"] });
  });

  it("says who uses it in one line, or that nothing does", () => {
    expect(usedByWords({ agents: [] })).toBe("Not used by any agent yet.");
    expect(usedByWords({ agents: ["Ada"] })).toBe("Used by Ada.");
    expect(usedByWords({ workspaces: ["Billing"], agents: [] })).toBe("Used by the workspace Billing.");
    expect(usedByWords({ workspaces: ["Billing", "Website"], agents: ["Bo"] })).toBe(
      "Used by the workspaces Billing and Website and by Bo.",
    );
  });

  it("says before forgetting how many holders will lose the account", () => {
    expect(forgetQuestion({ agents: [] }, "model")).toBe("Nothing uses it, so nothing else changes.");
    expect(forgetQuestion({ agents: ["Ada"] }, "model")).toBe(
      "Ada will have no saved sign-in until you choose one.",
    );
    expect(forgetQuestion({ workspaces: ["Billing"], agents: ["Bo"] }, "github")).toBe(
      "The workspace Billing and Bo will stop acting as this account until you connect one.",
    );
    expect(forgetQuestion({ agents: ["Ada", "Bo", "Cy", "Di", "Ed"] }, "model")).toBe(
      "Ada, Bo and 3 others will have no saved sign-in until you choose one.",
    );
  });
});

describe("backups", () => {
  it("writes sizes in units a person reads", () => {
    expect(sizeWords(1)).toBe("1 byte");
    expect(sizeWords(999)).toBe("999 bytes");
    expect(sizeWords(820_000)).toBe("820 KB");
    expect(sizeWords(3_400_000)).toBe("3.4 MB");
    expect(sizeWords(1_234_000_000)).toBe("1.2 GB");
  });

  it("names today and yesterday, and gives the date for anything older", () => {
    const now = new Date(2026, 10, 14, 15, 0);
    expect(whenWords(new Date(2026, 10, 14, 14, 2).getTime(), now, "en-GB")).toBe("Today at 14:02");
    expect(whenWords(new Date(2026, 10, 13, 9, 15).getTime(), now, "en-GB")).toBe("Yesterday at 9:15");
    expect(whenWords(new Date(2026, 10, 1, 9, 15).getTime(), now, "en-GB")).toBe("1 Nov 2026 at 9:15");
    // The first of the month still knows the last day of the month before was yesterday.
    expect(whenWords(new Date(2026, 9, 31, 23, 0).getTime(), new Date(2026, 10, 1, 8, 0), "en-GB")).toBe(
      "Yesterday at 23:00",
    );
  });

  it("gives the command that puts a backup back", () => {
    expect(restoreCommand("20261114-1402")).toBe("catervas restore 20261114-1402");
    // A copy of the repository has no `catervas` command. The update command of that copy says where it is.
    expect(restoreCommand("20261114-1402", "cd '/home/sam/my code' && scripts/update.sh")).toBe("cd '/home/sam/my code' && scripts/catervas.sh restore 20261114-1402");
    expect(restoreCommand("20261114-1402", "catervas update")).toBe("catervas restore 20261114-1402");
  });
});

describe("the setup check", () => {
  const findings: Finding[] = [
    { level: "ok", text: "Node.js is new enough." },
    { level: "note", text: "Codex is not installed." },
    { level: "problem", text: "git was not found." },
    { level: "ok", text: "The dashboard is built." },
    { level: "problem", text: "Ada stopped with a problem." },
  ];

  it("puts problems first, then notes, then what is fine, keeping the check's order within each", () => {
    expect(sortFindings(findings).map((finding) => finding.text)).toEqual([
      "git was not found.",
      "Ada stopped with a problem.",
      "Codex is not installed.",
      "Node.js is new enough.",
      "The dashboard is built.",
    ]);
  });

  it("sums the findings up in one sentence", () => {
    expect(findingSummary(findings)).toBe(
      "2 things need your attention. 1 thing is worth knowing and 2 things are fine.",
    );
    expect(findingSummary(findings.filter((finding) => finding.level === "ok"))).toBe(
      "Nothing needs your attention. 2 things are fine.",
    );
    expect(findingSummary([{ level: "problem", text: "x" }])).toBe("1 thing needs your attention.");
    expect(findingSummary([])).toBe("The check found nothing to report.");
  });

  it("tells a thing that is left to do from a fault", () => {
    const todo = { level: "todo" as const, text: "Scout has no model yet." };
    expect(findingSummary([todo])).toBe("Nothing is wrong. 1 thing is left to do.");
    expect(findingSummary([...findings, todo, todo])).toBe("2 things need your attention. 2 things are left to do, 1 thing is worth knowing and 2 things are fine.");
    expect(sortFindings([...findings, todo]).map((finding) => finding.level)).toEqual(["problem", "problem", "todo", "note", "ok", "ok"]);
  });
});

describe("a backup on its way", () => {
  const running = { phase: "running" as const, startedAt: 0, files: 1200, totalFiles: 4000, bytes: 1_500_000_000, totalBytes: 6_000_000_000 };

  it("says how much is copied, and rounds down so that it never says 100% before the end", () => {
    expect(backupProgressWords({ ...running, stage: "copying", done: 0.2567 })).toEqual({ percent: 25, words: "1.5 GB of 6.0 GB copied" });
    expect(backupProgressWords({ ...running, stage: "copying", done: 0.9999 }).percent).toBe(99);
  });

  it("gives no percentage while it still counts the files", () => {
    expect(backupProgressWords({ ...running, stage: "counting", done: 0 })).toEqual({ percent: null, words: "Counting your files: 1,200 so far" });
  });

  it("says how it ended, with the files that it could not read", () => {
    const backup = { name: "20261222-140000", createdAt: 0, bytes: 6_000_000_000, unread: 0 };
    expect(backupEndWords({ phase: "done", backup })).toBe("Backup made, 6.0 GB.");
    expect(backupEndWords({ phase: "done", backup: { ...backup, unread: 2 } })).toBe("Backup made, 6.0 GB. Catervas could not read 2 files, so the backup does not hold them.");
    expect(backupEndWords({ phase: "failed", error: "The disk is full." })).toBe("The backup was not made. The disk is full.");
    expect(backupEndWords({ phase: "stopped" })).toBe("You stopped the backup. Catervas removed its unfinished copy.");
    expect(backupEndWords({ phase: "idle" })).toBe("");
  });

  it("says so when an earlier version did not write down a backup's size", () => {
    expect(backupSizeWords(null)).toBe("Size not known");
    expect(backupSizeWords(1_500_000)).toBe("1.5 MB");
  });
});

describe("old data", () => {
  const things = [
    { kind: "copies" as const, count: 1, bytes: 2_000_000_000, kept: 0 },
    { kind: "backups" as const, count: 2, bytes: 1_000_000_000, kept: 1 },
    { kind: "downloads" as const, count: 0, bytes: 0, kept: 0 },
    { kind: "conversations" as const, count: 14, bytes: 500_000_000, kept: 3 },
  ];

  it("says how much there is of each kind, and what stays although it is old", () => {
    expect(things.map(oldThingsWords)).toEqual([
      "1 copy.",
      "2 backups. The newest backup stays.",
      "Nothing this old.",
      "14 conversations. 3 conversations stay, because they wait for you or hold open work.",
    ]);
    expect(oldThingsWords({ kind: "conversations", count: 0, kept: 1 })).toBe("Nothing this old. 1 conversation stays, because it waits for you or holds open work.");
  });

  it("adds up only what the person ticked, and names all of it in the question", () => {
    const chosen = new Set(["copies", "backups", "downloads"] as const);
    expect(chosenOld(things, chosen)).toEqual({ count: 3, bytes: 3_000_000_000, kinds: ["copies", "backups"] });
    expect(deleteOldQuestion(things, chosen)).toBe("Delete 1 copy and 2 backups for good? You cannot get them back.");
    expect(deleteOldQuestion(things, new Set(["copies", "backups", "conversations"] as const))).toBe("Delete 1 copy, 2 backups and 14 conversations for good? You cannot get them back.");
  });

  it("says what went, and what does not leave the disk at once", () => {
    const cleaned = { days: 30 as const, bytes: 3_500_000_000, things: [{ kind: "conversations" as const, count: 14, bytes: 3_500_000_000 }], failed: 0, later: 0, reused: 0 };
    expect(cleanedWords(cleaned)).toBe("Catervas deleted 3.5 GB.");
    expect(cleanedWords({ ...cleaned, later: 500_000_000 })).toBe("Catervas deleted 3.5 GB. 500 MB of it is free again after the next start of Catervas.");
    expect(cleanedWords({ ...cleaned, reused: 20_000_000 })).toBe("Catervas deleted 3.5 GB. The database keeps 20 MB of it for new conversations.");
    expect(cleanedWords({ ...cleaned, failed: 1 })).toContain("1 thing stays, because Catervas could not delete it");
    expect(cleanedWords({ ...cleaned, bytes: 0, things: [] })).toBe("There was nothing to delete.");
  });
});
