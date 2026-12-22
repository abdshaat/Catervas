import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONTEXT_LIMITS, type ContextFile, type ContextProposal } from "@catervas/core";
import {
  CONTEXT_WORDS,
  ContextFileList,
  ContextSummary,
  FileEditorView,
  GuideView,
  ProposalCard,
  VersionList,
  LIST_FIRST,
  LIST_MORE,
  PROJECT_OUTLINE,
  afterSave,
  draftOf,
  draftToOpen,
  keptDraftsOf,
  listPage,
  matchesName,
  draftSizes,
  draftText,
  proposalBefore,
  proposalHeading,
  readingText,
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
  repository: "catervas/shop",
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
        repositories: [{ repository: "catervas/shop", index: null, notes: 1, oldNotes: 1 }],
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
    expect(page).toContain("catervas/shop");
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
        repositories: [{ repository: "catervas/shop", index: null, notes: 0, oldNotes: 0 }],
        chosen: { kind: "proposals" },
        building: null,
        buildMessages: { "catervas/shop": { error: true, text: "The workspace has no GitHub account." } },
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
    expect(sizes.limit).toBe(CONTEXT_LIMITS.files.memory);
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
    const next = afterSave({ file: project, draft: long }, { file: project, draft: long }, { error: refusal })!;
    expect(next.draft).toBe(long);
    expect(next.saved).toBe(false);
    const page = editor({ file: project, draft: next.draft, error: next.error });
    expect(page).toContain(refusal);
    expect(renderToStaticMarkup(createElement(FileEditorView, { file: project, draft: next.draft, list, error: next.error, onDraft: () => undefined, onSave: () => undefined, onUndo: () => undefined }))).toContain("x".repeat(4100));
  });

  it("takes the saved file after a save that passed", () => {
    const savedFile = { ...memory, version: 4 };
    const draft = draftOf(memory);
    const next = afterSave({ file: memory, draft }, { file: memory, draft }, { file: savedFile })!;
    expect(next.file).toBe(savedFile);
    expect(next.saved).toBe(true);
    expect(next.error).toBeNull();
  });

  it("keeps the words that the person typed while the save was on its way", () => {
    const sent: Draft = { text: "First line" };
    const typed: Draft = { text: "First line, and more" };
    const next = afterSave({ file: project, draft: sent }, { file: project, draft: typed }, { file: { ...project, version: 9, text: "First line" } })!;
    expect(next.draft).toBe(typed);
    expect(next.file?.version).toBe(9);
    expect(next.saved).toBe(false);
  });

  it("changes nothing on the screen when the person opened another file meanwhile", () => {
    const sent = { file: project, draft: { text: "x" } as Draft };
    const now = { file: memory, draft: draftOf(memory) };
    expect(afterSave(sent, now, { file: { ...project, version: 9 } })).toBeNull();
    expect(afterSave(sent, now, { error: "Too long." })).toBeNull();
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

describe("reading a file", () => {
  const html = (props: Partial<Parameters<typeof FileEditorView>[0]> & { file: ContextFile; draft: Draft }) =>
    plain(renderToStaticMarkup(createElement(FileEditorView, { list, onDraft: () => undefined, onSave: () => undefined, onUndo: () => undefined, ...props })));
  const rich = "# Shop\n\nSells **walking** shoes.\n\n| Part | Branch |\n| --- | --- |\n| `shop` | main |\n\n- One\n- Two";
  const described: ContextFile = { ...project, text: rich };

  it("opens the project description as formatted text, with Edit and with no Save", () => {
    const page = html({ file: described, draft: draftOf(described) });
    expect(page).toContain("<table");
    expect(page).toMatch(/<strong[^>]*>walking<\/strong>/);
    expect(page).not.toContain("**");
    expect(page).not.toContain("| --- |");
    expect(page).not.toContain("<textarea");
    expect(words(page)).toContain(CONTEXT_WORDS.edit);
    expect(words(page)).not.toContain(` ${CONTEXT_WORDS.save} `);
  });

  it("shows the Markdown as it is written once the person presses Edit", () => {
    const page = html({ file: described, draft: draftOf(described), mode: "edit" });
    expect(page).toContain("<textarea");
    expect(page).toContain("Sells **walking** shoes.");
    expect(words(page)).toContain(` ${CONTEXT_WORDS.save} `);
  });

  it("opens the editor by itself for text that is not saved, so that kept text is never out of sight", () => {
    expect(html({ file: described, draft: { text: `${rich}\n- Three` } })).toContain("<textarea");
    expect(html({ file: described, draft: draftOf(described), error: "Refused." })).toContain("<textarea");
  });

  it("shows unsaved text formatted when the person presses Read, and keeps Save beside it", () => {
    const page = html({ file: described, draft: { text: "Now **boots**." }, mode: "read" });
    expect(page).toMatch(/<strong[^>]*>boots<\/strong>/);
    expect(page).not.toContain("<textarea");
    expect(words(page)).toContain(` ${CONTEXT_WORDS.save} `);
  });

  it("formats the items of the memory and their evidence", () => {
    const items = [{ ...memory.items![0]!, text: "Run `pnpm test` **first**.", evidence: "Run 12 of `shop.test.ts`." }];
    const file: ContextFile = { ...memory, items };
    const page = html({ file, draft: draftOf(file) });
    expect(page).toMatch(/<code[^>]*>pnpm test<\/code>/);
    expect(page).toMatch(/<strong[^>]*>first<\/strong>/);
    expect(page).toMatch(/<code[^>]*>shop\.test\.ts<\/code>/);
    expect(page).not.toContain("<textarea");
    expect(html({ file, draft: draftOf(file), mode: "edit" })).toContain("<textarea");
  });

  it("formats the Structure of a note and the code map index", () => {
    const page = html({ file: note, draft: draftOf(note) });
    expect(page).toMatch(/<code[^>]*>packages\/web\/<\/code>/);
    expect(page).not.toContain("<pre");
    const index: ContextFile = { ...note, kind: "codemap-index", name: "index", structure: null, items: null, old: false, text: "- web: folder `packages/web/`" };
    const indexPage = html({ file: index, draft: draftOf(index) });
    expect(indexPage).toMatch(/<code[^>]*>packages\/web\/<\/code>/);
    expect(indexPage).not.toContain("<pre");
    expect(words(indexPage)).not.toContain(` ${CONTEXT_WORDS.edit} `);
  });

  it("leaves out a first heading that only repeats the file's title", () => {
    expect(readingText("# Fix a bug\n\n1. Reproduce it.", "Fix a bug")).toBe("1. Reproduce it.");
    expect(readingText("Use when: a test fails.\n\n# Runbooks\n\nText.", "Runbooks")).toBe("Use when: a test fails.\n\nText.");
    expect(readingText("# Shop\n\nText.", "Project description")).toBe("# Shop\n\nText.");
    expect(readingText("```\n# Fix a bug\n```", "Fix a bug")).toBe("```\n# Fix a bug\n```");
  });
});

describe("reading a guide", () => {
  const guide = { id: "page_1", kind: "page" as const, name: "Runbooks", emoji: null, path: "Runbooks", version: 4, updatedAt: Date.now(), createdAt: 0, updatedBy: null, appendOnly: true };
  const drawGuide = (text: string | null, error: string | null = null) =>
    plain(renderToStaticMarkup(createElement(GuideView, { guide: guide as never, text, error, onOpen: () => undefined })));

  it("shows the guide formatted in the Context center, with a way to the page editor", () => {
    const page = drawGuide("Use when: a test fails.\n\n# Runbooks\n\n**The rule is&#x20;**`one`. Read local/\\*.mjs.");
    expect(page).toMatch(/<strong[^>]*>The rule is <\/strong>/);
    expect(page).toContain("Read local/*.mjs.");
    expect(page).not.toContain("&#x20;");
    expect(words(page)).toContain(CONTEXT_WORDS.openEditor);
    expect(words(page)).toContain(CONTEXT_WORDS.appendOnly);
  });

  it("says when it cannot read the guide", () => {
    expect(words(drawGuide(null, "Not found."))).toContain("Not found.");
  });
});

describe("the history", () => {
  it("shows a version formatted, the items of a list as items", () => {
    const versions = [
      { fileId: project.id, version: 1, text: "Sells **shoes**.", structure: null, items: null, savedAt: Date.now(), savedBy: "Ana", proposalId: null },
      { fileId: memory.id, version: 2, text: memory.text, structure: null, items: [{ ...memory.items![0]!, text: "Use **plain** words." }], savedAt: Date.now(), savedBy: "Ana", proposalId: null },
    ];
    const at = (open: number) => plain(renderToStaticMarkup(createElement(VersionList, { versions, open, onOpen: () => undefined })));
    expect(at(1)).toMatch(/<strong[^>]*>shoes<\/strong>/);
    expect(at(2)).toMatch(/<strong[^>]*>plain<\/strong>/);
    expect(at(2)).not.toContain("ctx_aaaaaaaa");
    expect(at(1)).not.toContain("<pre");
  });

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

  it("shows the text now and the text after formatted, and says when the item is gone", () => {
    const card = (before: string | null | undefined) =>
      plain(renderToStaticMarkup(createElement(ProposalCard, { proposal: { ...proposal, text: "Answer in **three** sentences." }, file: summary(memory), before, onApprove: () => undefined, onRefuse: () => undefined })));
    expect(card("Answer in `plain` words.")).toMatch(/<code[^>]*>plain<\/code>/);
    expect(card("Answer in `plain` words.")).toMatch(/<strong[^>]*>three<\/strong>/);
    expect(card("Answer in `plain` words.")).not.toContain("<pre");
    expect(words(card(null))).toContain(CONTEXT_WORDS.gone);
    // Catervas refuses to approve such a proposal, so only Refuse can be pressed.
    expect(card(null).match(/<button[^>]*\sdisabled=""/g)).toHaveLength(2);
    expect(card("Answer in `plain` words.")).not.toMatch(/<button[^>]*\sdisabled=""/);
    // The file is not read yet: the card does not say that the item is gone.
    expect(words(card(undefined))).not.toContain(CONTEXT_WORDS.gone);
  });

  it("names what a proposal does, and finds a section of the project description by its heading", () => {
    expect(proposalHeading({ action: "add", item: null }, summary(project))).toBe("Add a section to Project description");
    expect(proposalHeading({ action: "remove", item: "ctx_aaaaaaaa" }, summary(memory))).toBe("Remove an item of Memory");
    expect(proposalBefore({ action: "change", item: "Base branch" }, project)).toBe("## Base branch\n\n`main`");
    expect(proposalBefore({ action: "add", item: null }, project)).toBeNull();
    expect(proposalBefore({ action: "change", item: "" }, { ...project, text: "Sells shoes.\n\n## Base branch\n\nmain" })).toBe("Sells shoes.");
  });
});

describe("long lists", () => {
  const guides = Array.from({ length: 30 }, (_, at) => ({
    id: `page_${at}`,
    kind: "page" as const,
    name: `Guide ${at + 1}`,
    path: `Guide ${at + 1}`,
    emoji: null,
    appendOnly: false,
  }));
  const notes = Array.from({ length: 27 }, (_, at) => ({
    ...summary(note),
    id: `ctxf_note_${at}`,
    name: `area-${String(at + 1).padStart(2, "0")}`,
    old: false,
  }));
  const longList: ContextListView = {
    ...list,
    files: [...list.files.filter((file) => file.kind !== "codemap-note"), ...notes],
  };
  const drawList = () =>
    draw(
      createElement(ContextFileList, {
        list: longList,
        repositories: [{ repository: "catervas/shop", index: null, notes: 27, oldNotes: 0 }],
        chosen: { kind: "file", id: memory.id },
        building: null,
        buildMessages: {},
        onChoose: () => undefined,
        onBuild: () => undefined,
        guides: guides as never,
      }),
    );

  it("shows the first rows of a long list, and a button for the next page of rows", () => {
    expect(listPage(guides, LIST_FIRST)).toEqual({
      rows: guides.slice(0, LIST_FIRST),
      left: 30 - LIST_FIRST,
    });
    expect(listPage(guides, LIST_FIRST + LIST_MORE)).toEqual({
      rows: guides.slice(0, 28),
      left: 2,
    });
    expect(listPage(guides.slice(0, 3), LIST_FIRST)).toEqual({
      rows: guides.slice(0, 3),
      left: 0,
    });
    const page = drawList();
    expect(page).toContain(`Guide ${LIST_FIRST}`);
    expect(page).not.toContain(`Guide ${LIST_FIRST + 1} `);
    expect(page).toContain(`area-${String(LIST_FIRST).padStart(2, "0")}`);
    expect(page).not.toContain(`area-${String(LIST_FIRST + 1).padStart(2, "0")}`);
    expect(page).toContain(CONTEXT_WORDS.showMore(LIST_MORE, 30 - LIST_FIRST));
    expect(page).toContain(CONTEXT_WORDS.showMore(LIST_MORE, 27 - LIST_FIRST));
  });

  it("offers a field that finds a file by its name, when the list is long", () => {
    expect(drawList()).toContain(CONTEXT_WORDS.find);
    expect(matchesName("Build, test and ship", "test")).toBe(true);
    expect(matchesName("Build, test and ship", "  TEST ")).toBe(true);
    expect(matchesName("Glossary", "test")).toBe(false);
    expect(matchesName("Glossary", "")).toBe(true);
  });
});

describe("an empty project description", () => {
  it("says what to write and offers an outline", () => {
    const empty: ContextFile = { ...project, text: "" };
    const page = editor({ file: empty, draft: draftOf(empty) });
    expect(page).toContain(CONTEXT_WORDS.projectEmpty);
    expect(page).toContain(CONTEXT_WORDS.outline);
    for (const heading of ["What the product does", "Who uses it", "Repositories", "Main rules", "Base branch", "Verify command"])
      expect(PROJECT_OUTLINE).toContain(`## ${heading}`);
    expect(editor({ file: project, draft: draftOf(project) })).not.toContain(CONTEXT_WORDS.projectEmpty);
  });
});

describe("the memory items", () => {
  it("show the full text, the kind, the date, the source and the whole evidence", () => {
    const evidence = "The deploy on 19 December failed with code 10182, and the owner said the cloud is being deprecated, so the check cannot run again.";
    const long: ContextFile = {
      ...memory,
      items: [
        {
          ...memory.items![0],
          kind: "trap",
          source: "thread ses_123",
          evidence,
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(FileEditorView, {
        file: long,
        draft: draftOf(long),
        list,
        onDraft: () => undefined,
        onSave: () => undefined,
        onUndo: () => undefined,
      }),
    );
    const page = words(html);
    expect(page).toContain("2026-12-14");
    expect(page).toContain("From thread ses_123");
    expect(page).toContain(`Evidence: ${evidence}`);
    // The evidence wraps instead of being cut at one line.
    expect(html).not.toMatch(/class="[^"]*truncate[^"]*">Evidence/);
  });
});

describe("a file opened again", () => {
  it("keeps the text the person typed and did not save, while the file has the same version", () => {
    const typed: Draft = { text: "# Shop\n\nSells shoes and socks." };
    expect(
      draftToOpen(project, {
        [project.id]: { version: project.version, draft: typed },
      }),
    ).toBe(typed);
    expect(draftToOpen({ ...project, version: 2 }, { [project.id]: { version: project.version, draft: typed } })).toEqual(draftOf({ ...project, version: 2 }));
    expect(draftToOpen(project, {})).toEqual(draftOf(project));
  });

  it("keeps the text of each workspace outside the page, so it stays after a guide opens and the page comes back", () => {
    const first = keptDraftsOf("grp_kept_1");
    first[project.id] = { version: project.version, draft: { text: "typed" } };
    expect(keptDraftsOf("grp_kept_1")).toBe(first);
    expect(draftToOpen(project, keptDraftsOf("grp_kept_1"))).toEqual({ text: "typed" });
    expect(keptDraftsOf("grp_kept_2")).not.toBe(first);
  });
});

describe("the words", () => {
  it("no longer name cards, which left the product", () => {
    expect(CONTEXT_WORDS.noWaiting).not.toMatch(/card/i);
  });
});
