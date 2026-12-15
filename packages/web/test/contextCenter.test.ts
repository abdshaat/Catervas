import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONTEXT_LIMITS, type ContextFile, type ContextProposal } from "@catervas/core";
import {
  CONTEXT_WORDS,
  ContextFileList,
  ContextSummary,
  FileEditorView,
  ProposalCard,
  VersionList,
  afterSave,
  draftOf,
  draftSizes,
  draftText,
  proposalBefore,
  proposalHeading,
  saveBody,
  type ContextFileSummary,
  type ContextListView,
  type Draft,
} from "../src/ContextCenter";
import { ALL_TABS } from "../src/tabRow";
import { placeAt } from "../src/address";

// The Context center screen (task kcard_15ba525201): the files Cato reads, the editor with its size against the
// limit, the versions, the waiting proposals with approve and refuse, old code map notes and the repeat count.
const plain = (html: string) => html.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const words = (html: string) => plain(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const draw = (element: Parameters<typeof renderToStaticMarkup>[0]) => words(renderToStaticMarkup(element));

const memory: ContextFile = {
  id: "ctxf_memory",
  workspace: "grp_1",
  kind: "memory",
  name: "memory",
  repository: null,
  text: "- [ctx_aaaaaaaa · person-rule · 2026-12-14] Answer in plain words.",
  structure: null,
  items: [{ id: "ctx_aaaaaaaa", text: "Answer in plain words.", kind: "person-rule", date: "2026-12-14", source: "person", evidence: "" }],
  version: 3,
  describesCommit: null,
  old: false,
  updatedAt: Date.now(),
  updatedBy: "Ana",
};
const project: ContextFile = {
  ...memory,
  id: "ctxf_project",
  kind: "project",
  name: "project",
  text: "# Shop\n\nSells shoes.\n\n## Base branch\n\n`main`\n",
  items: null,
  version: 1,
};
const note: ContextFile = {
  ...memory,
  id: "ctxf_note",
  kind: "codemap-note",
  name: "packages-web",
  repository: "acme/shop",
  structure: "Folder `packages/web/`, 40 files.",
  items: [],
  text: "## Structure\n\nFolder `packages/web/`, 40 files.",
  old: true,
};
const summary = (file: ContextFile): ContextFileSummary => ({
  id: file.id,
  kind: file.kind,
  name: file.name,
  repository: file.repository,
  version: file.version,
  characters: file.text.length,
  limit: CONTEXT_LIMITS.files[file.kind],
  describesCommit: file.describesCommit,
  old: file.old,
  updatedAt: file.updatedAt,
  updatedBy: file.updatedBy,
});
const list: ContextListView = {
  files: [summary(project), summary(memory), summary(note), { ...summary(memory), id: "ctxf_wf", kind: "workflow", name: "fix-bug", characters: 400, limit: 6000 }],
  sizes: { alwaysLoaded: { characters: project.text.length + memory.text.length, limit: 12000 }, codemapIndexes: { characters: 0, limit: 4000 } },
  limits: CONTEXT_LIMITS,
  waitingProposals: 1,
  repeatedFaults: 2,
};
const proposal: ContextProposal = {
  id: "ctxp_1",
  workspace: "grp_1",
  fileId: memory.id,
  action: "change",
  item: "ctx_aaaaaaaa",
  text: "Answer in plain words, in at most three sentences.",
  reason: "The person asked for shorter answers twice.",
  evidence: "Card kcard_123: the person wrote \"shorter please\".",
  kind: "person-rule",
  conversation: "ses_1",
  source: "card kcard_123",
  state: "waiting",
  createdAt: Date.now(),
  decidedAt: null,
  decidedBy: null,
  appliedVersion: null,
};
const editor = (props: Partial<Parameters<typeof FileEditorView>[0]> & { file: ContextFile; draft: Draft }) =>
  draw(createElement(FileEditorView, { list, onDraft: () => undefined, onSave: () => undefined, onUndo: () => undefined, ...props }));

describe("the Context center tab", () => {
  it("is a workspace tab at /workspaces/:id/context", () => {
    expect(ALL_TABS).toContain("context");
    expect(placeAt("/workspaces/grp_1/context")).toEqual({ page: "groups", groupId: "grp_1", tab: "context" });
  });
});

describe("the list of files", () => {
  it("lists the project description, the memory, the workflows, the code map with old notes marked, and the repeat count", () => {
    const page = draw(
      createElement(ContextFileList, {
        list,
        repositories: [{ repository: "acme/shop", index: null, notes: 1, oldNotes: 1 }],
        chosen: { kind: "file", id: memory.id },
        building: null,
        buildMessages: {},
        onChoose: () => undefined,
        onBuild: () => undefined,
      }),
    );
    expect(page).toContain("Project description");
    expect(page).toContain("Memory");
    expect(page).toContain("Fix a bug");
    expect(page).toContain("acme/shop");
    expect(page).toContain(CONTEXT_WORDS.build);
    expect(page).toContain(`packages-web ${CONTEXT_WORDS.old}`);
    expect(page).toContain(`${CONTEXT_WORDS.waiting} 1`);
    const top = draw(createElement(ContextSummary, { list }));
    expect(top).toContain(`${CONTEXT_WORDS.repeats} 2`);
    expect(top).toContain(`${CONTEXT_WORDS.loadsAlways} ${list.sizes.alwaysLoaded.characters} of 12,000 characters`);
  });

  it("shows a refused build in the list, as the server words it", () => {
    const page = draw(
      createElement(ContextFileList, {
        list,
        repositories: [{ repository: "acme/shop", index: null, notes: 0, oldNotes: 0 }],
        chosen: { kind: "proposals" },
        building: null,
        buildMessages: { "acme/shop": { error: true, text: "The workspace has no GitHub account." } },
        onChoose: () => undefined,
        onBuild: () => undefined,
      }),
    );
    expect(page).toContain("The workspace has no GitHub account.");
  });
});

describe("the editor", () => {
  it("counts the memory as the server makes its text, with an unsaved item counted at its saved length", () => {
    const draft = draftOf(memory);
    expect(draftText(memory, draft)).toBe(memory.text);
    const added: Draft = { items: [...("items" in draft ? draft.items : []), { id: null, text: "Never push to main.", kind: "person-rule", date: "", source: "", evidence: "" }] };
    const sizes = draftSizes(memory, added, list);
    expect(sizes.characters).toBe(`${memory.text}\n- [ctx_12345678 · person-rule · 2026-12-15] Never push to main.`.length);
    expect(sizes.limit).toBe(4000);
    expect(sizes.total).toBe(list.sizes.alwaysLoaded.characters - memory.text.length + sizes.characters);
    expect(saveBody(memory, added)).toEqual({
      version: 3,
      items: [
        { id: "ctx_aaaaaaaa", text: "Answer in plain words.", kind: "person-rule" },
        { text: "Never push to main.", kind: "person-rule" },
      ],
    });
    expect(saveBody(project, { text: "# Shop" })).toEqual({ version: 1, text: "# Shop" });
  });

  it("shows the size against the limit, in red over it", () => {
    const long: Draft = { text: "x".repeat(4100) };
    const page = renderToStaticMarkup(createElement(FileEditorView, { file: project, draft: long, list, onDraft: () => undefined, onSave: () => undefined, onUndo: () => undefined }));
    expect(words(page)).toContain("This file 4,100 of 4,000 characters");
    expect(page).toContain("text-fail-ink");
  });

  it("keeps the person's text after a refused save and shows the server's sentence", () => {
    const long: Draft = { text: "x".repeat(4100) };
    const refusal = "The project description can hold at most 4,000 characters, and this text has 4,100. Make it shorter and save again.";
    const next = afterSave(long, { error: refusal });
    expect(next.draft).toBe(long);
    expect(next.saved).toBe(false);
    const page = editor({ file: project, draft: next.draft, error: next.error });
    expect(page).toContain(refusal);
    expect(renderToStaticMarkup(createElement(FileEditorView, { file: project, draft: next.draft, list, error: next.error, onDraft: () => undefined, onSave: () => undefined, onUndo: () => undefined }))).toContain("x".repeat(4100));
  });

  it("takes the saved file after a save that passed", () => {
    const savedFile = { ...memory, version: 4 };
    const next = afterSave(draftOf(memory), { file: savedFile });
    expect(next.file).toBe(savedFile);
    expect(next.saved).toBe(true);
    expect(next.error).toBeNull();
  });

  it("shows a note's Structure and the index as text Catervas writes, with no Save", () => {
    const page = editor({ file: note, draft: draftOf(note) });
    expect(page).toContain(CONTEXT_WORDS.structureAbout);
    expect(page).toContain(CONTEXT_WORDS.oldAbout);
    const index: ContextFile = { ...note, kind: "codemap-index", name: "index", structure: null, items: null, old: false, text: "- web: folder `packages/web/`" };
    const indexPage = editor({ file: index, draft: draftOf(index) });
    expect(indexPage).toContain(CONTEXT_WORDS.indexAbout);
    expect(indexPage).not.toContain(` ${CONTEXT_WORDS.save} `);
  });
});

describe("the history", () => {
  it("lists the versions newest first and shows the chosen one's text", () => {
    const versions = [
      { fileId: memory.id, version: 1, text: "", structure: null, items: [], savedAt: Date.now(), savedBy: "Catervas", proposalId: null },
      { fileId: memory.id, version: 2, text: "first rule", structure: null, items: [], savedAt: Date.now(), savedBy: "Ana", proposalId: "ctxp_1" },
    ];
    const page = draw(createElement(VersionList, { versions, open: 2, onOpen: () => undefined }));
    expect(page.indexOf("Version 2")).toBeLessThan(page.indexOf("Version 1"));
    expect(page).toContain(CONTEXT_WORDS.fromProposal);
    expect(page).toContain("first rule");
  });
});

describe("a waiting proposal", () => {
  it("shows its reason, its evidence and its change beside the text it replaces, with Approve and Refuse", () => {
    const page = draw(
      createElement(ProposalCard, {
        proposal,
        file: summary(memory),
        before: proposalBefore(proposal, memory),
        onApprove: () => undefined,
        onRefuse: () => undefined,
      }),
    );
    expect(page).toContain("Change an item of Memory");
    expect(page).toContain(proposal.reason);
    expect(page).toContain(proposal.evidence);
    expect(page).toContain("Answer in plain words.");
    expect(page).toContain(proposal.text);
    expect(page).toContain(CONTEXT_WORDS.approve);
    expect(page).toContain(CONTEXT_WORDS.refuse);
  });

  it("names what a proposal does, and finds a section of the project description by its heading", () => {
    expect(proposalHeading({ action: "add", item: null }, summary(project))).toBe("Add a section to Project description");
    expect(proposalHeading({ action: "remove", item: "ctx_aaaaaaaa" }, summary(memory))).toBe("Remove an item of Memory");
    expect(proposalBefore({ action: "change", item: "Base branch" }, project)).toBe("## Base branch\n\n`main`");
    expect(proposalBefore({ action: "add", item: null }, project)).toBeNull();
  });
});
