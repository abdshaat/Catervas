import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, filterSuggestionItems, type PartialBlock } from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import { createReactInlineContentSpec, getDefaultReactSlashMenuItems, SuggestionMenuController, type DefaultReactSuggestionItem } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import { FilePlus, Sigma } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { PageContent } from "@catervas/daemon";
import { editorSafe } from "./editorSafe";
import { useViewportForEditor } from "./editorViewport";
import { typedFormula } from "./formula";
import { FormulaView } from "./FormulaView";
import { newPage, newPageShown, UNNAMED } from "./newPage";
import { PageMark } from "./PageMark";
import { pageContent } from "./pageContent";
import { siblingsOf } from "./pageTree";
import { store, useCatervas } from "./store";
import { useThemeMode } from "./themeMode";
import { artifactsOf } from "./workspaceItems";

/**
 * The pages inside this one, as a short list at the foot of the page, in their order in the sidebar; each opens its
 * page. Since 18 December 2026 every page stands alone (owner), so that it exports on its own: the pages inside are
 * an order kept beside the page, and its text never shows them. Nothing is shown when there are none.
 */
function PagesInside({ groupId, pageId }: { groupId: string; pageId: string }) {
  const group = useCatervas().groups.find((each) => each.id === groupId);
  const inside = group ? siblingsOf(artifactsOf(group), pageId) : [];
  if (inside.length === 0) return null;
  return (
    <nav aria-label="Artifacts inside" className="catervas-pages-inside mt-10 border-t border-line pt-3">
      <h2 className="px-1 pb-1 text-[12px] font-medium text-ink-3">Artifacts inside</h2>
      <ul>
        {inside.map((page) => (
          <li key={page.id}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left font-medium hover:bg-active"
              onClick={() => store.showItem(groupId, page.id)}
            >
              <span className="flex size-5 shrink-0 items-center justify-center">
                <PageMark page={page} size={16} />
              </span>
              <span className="min-w-0 truncate">{page.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A formula inside a sentence, kept as its LaTeX (inline formulas, 22 November 2026). In an agent's Markdown it is
 * the LaTeX between single dollar signs; copied out of Catervas it reads the same way.
 */
const formula = createReactInlineContentSpec(
  { type: "formula", propSchema: { latex: { default: "" } }, content: "none" },
  {
    render: ({ inlineContent, updateInlineContent, editor }) => (
      <FormulaView
        latex={inlineContent.props.latex}
        editable={editor.isEditable}
        onChange={(latex) => updateInlineContent({ type: "formula", props: { latex } })}
      />
    ),
    toExternalHTML: ({ inlineContent }) => <span>{`$${inlineContent.props.latex}$`}</span>,
  },
);

// Pictures, video, sound and files need somewhere to keep the files, which
// Catervas does not have yet, so those blocks are left out of the "/" menu. Links between pages and the lines of the
// pages inside left with them on 18 December 2026; `editorSafe` turns any kept from before into plain text.
const { image: _image, video: _video, audio: _audio, file: _file, ...blockSpecs } = defaultBlockSpecs;
const schema = BlockNoteSchema.create({ blockSpecs, inlineContentSpecs: { ...defaultInlineContentSpecs, formula } });

/**
 * The editor's English words, with the check list renamed "Checklist" (2 December 2026). BlockNote calls it "Check
 * List" and finds it only by "check" or "list", so typing "/todo" or "/task" found nothing. In an agent's Markdown a
 * checklist item is "- [ ] words", and "- [x] words" when it is ticked.
 */
const dictionary = {
  ...en,
  slash_menu: {
    ...en.slash_menu,
    check_list: {
      ...en.slash_menu.check_list,
      title: "Checklist",
      subtext: "A list of items to tick as done",
      aliases: [...en.slash_menu.check_list.aliases, "todo", "to-do", "to do", "task", "tasks"],
    },
  },
};

/**
 * The rule that draws a blue line beside each changed block, found by the id the editor gives its block. The line is
 * the block's own left border, with the block moved left by as much, so its text stays where it was and nothing
 * around it can cut the line off.
 */
function changedLines(ids: string[]): string {
  const selector = ids.map((id) => `.catervas-doc .bn-block[data-id="${CSS.escape(id)}"] > .bn-block-content`).join(",\n");
  return `${selector} { margin-left: -14px; padding-left: 11px; border-left: 3px solid var(--color-changed); }`;
}

/**
 * A page, shown the way Notion shows one: blocks with a handle to drag them, a "/" menu to add one, and a
 * formatting bar over selected text. The pages inside it are listed at its foot, apart from its text.
 *
 * The page is built from the editor's own blocks when the owner saved it last,
 * and from its Markdown when an agent did. A save sends the blocks (`pageContent`).
 */
export default function PageEditor({
  content,
  onChange,
  label,
  groupId,
  pageId,
  editable = true,
  marked = [],
  compact = false,
  toStart,
}: {
  content: unknown;
  /** `read` gives what the editor holds at that moment, and with `forSaving` only what a save needs. */
  onChange: (read: (forSaving?: boolean) => PageContent) => void;
  /** The page's name, which a screen reader gives the editing area. */
  label?: string;
  groupId: string;
  pageId: string;
  /** False for a page that cannot be changed here: an earlier version, or a page in the Deleted list. */
  editable?: boolean;
  /**
   * The blocks changed since the owner last looked, by id, which get a blue line beside them. It was
   * built last in stage 4 so that it is easy to leave out.
   */
  marked?: string[];
  /**
   * For text that is not a page, such as a board card's description: no pages can be made inside it, and it takes
   * only the room its text needs. `pageId` is then the id of what the text belongs to.
   */
  compact?: boolean;
  /** Filled with a way to put the cursor at the start of the text, for Enter in the title. */
  toStart?: MutableRefObject<(() => void) | null>;
}) {
  useViewportForEditor();
  const doc = content as PageContent;
  const savedBlocks = Array.isArray(doc.blocks) && doc.blocks.length > 0;
  // The editor refuses a whole page whose saved blocks it cannot hold, such as code inside bold text. Such blocks are
  // first made safe; should the editor still refuse them, the page is built from its Markdown instead, so that it is
  // shown rather than "This page could not be shown". Nothing is saved until the owner changes something.
  const { editor, fromBlocks } = useMemo(() => {
    if (savedBlocks) {
      try {
        const initialContent = editorSafe(doc.blocks as PartialBlock<typeof schema.blockSchema>[]);
        return { editor: BlockNoteEditor.create({ schema, initialContent, dictionary }), fromBlocks: true };
      } catch (error) {
        console.warn("The page's saved blocks could not be shown, so it is built from its Markdown.", error);
      }
    }
    return { editor: BlockNoteEditor.create({ schema, dictionary }), fromBlocks: false };
    // Built once, from what the page was opened with, as useCreateBlockNote does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const theme = useThemeMode();
  // Building the page from Markdown is not a change the owner made, so it is not saved.
  const building = useRef(false);

  useEffect(() => {
    if (fromBlocks || doc.markdown.trim() === "") return;
    building.current = true;
    try {
      editor.replaceBlocks(editor.document, editor.tryParseMarkdownToBlocks(doc.markdown));
    } catch {
      // Markdown the editor cannot read is shown as it is, one paragraph per line.
      editor.replaceBlocks(
        editor.document,
        doc.markdown.split("\n").map((line: string) => ({ type: "paragraph" as const, content: line })),
      );
    } finally {
      building.current = false;
    }
    // Built once, from what the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useLayoutEffect(() => {
    if (!toStart || !editable) return;
    toStart.current = () => {
      editor.setTextCursorPosition(editor.document[0]!, "start");
      editor.focus();
    };
    return () => {
      toStart.current = null;
    };
  }, [editor, editable, toStart]);

  // The person just made this page: take over the text they typed while it was made, and the cursor if it was there.
  useLayoutEffect(() => {
    const start = editable ? newPage(pageId) : undefined;
    if (!start) return;
    newPageShown(pageId);
    if (start.body !== "") {
      building.current = true;
      editor.replaceBlocks(editor.document, start.body.split("\n").map((line) => ({ type: "paragraph" as const, content: line })));
      building.current = false;
      // The editor does not report changes yet, so this one is reported here to be saved.
      onChange((forSaving) => pageContent(editor, forSaving));
    }
    if (start.at === "body") {
      editor.setTextCursorPosition(editor.document.at(-1)!, "end");
      editor.focus();
    }
    // Once, when the page first shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** "Page inside": make a new page inside this one, and open it. It shows in the list at this page's foot. */
  const addPageInside = async () => {
    await store.createItem(groupId, "page", UNNAMED, pageId);
  };

  /** "Formula" in the "/" menu: an empty formula where the cursor is, with its LaTeX box open. */
  const insertFormula = () => {
    editor.insertInlineContent([{ type: "formula", props: { latex: "" } }, " "]);
  };

  /**
   * A formula typed as text, "$x^2$" followed by a space, becomes a formula, as the daemon reads one from an agent's
   * Markdown. Only just before the cursor and only in text the person is typing, so nothing else on the page changes.
   */
  const formulaTyped = () => {
    const view = editor.prosemirrorView;
    if (!view) return;
    const { $from, empty } = view.state.selection;
    if (!empty || $from.parent.type.spec.code) return;
    const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 500), $from.parentOffset, undefined, "\ufffc");
    const typed = typedFormula(before);
    const node = typed && view.state.schema.nodes.formula?.create({ latex: typed.latex });
    if (!typed || !node) return;
    const end = $from.pos - 1;
    view.dispatch(view.state.tr.replaceWith(end - (typed.length - 1), end, node));
  };

  const slashItems = async (query: string): Promise<DefaultReactSuggestionItem[]> => {
    const formulaItem: DefaultReactSuggestionItem = {
      title: "Formula",
      subtext: "A formula inside the sentence, written in LaTeX",
      aliases: ["formula", "math", "maths", "latex", "equation", "$"],
      // A group of its own at the end: the menu shows each group's entries together.
      group: "Formulas",
      icon: <Sigma size={18} />,
      onItemClick: insertFormula,
    };
    const pageInside: DefaultReactSuggestionItem = {
      title: "Page inside",
      subtext: "A new page inside this one, listed at its foot",
      aliases: ["page", "subpage", "inner", "inside", "new page"],
      group: "Pages",
      icon: <FilePlus size={18} />,
      onItemClick: () => void addPageInside(),
    };
    return filterSuggestionItems([...(compact ? [] : [pageInside]), ...getDefaultReactSlashMenuItems(editor), formulaItem], query);
  };

  // The editing area is named for screen readers, which otherwise announce an unnamed text box.
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = sheet.current?.querySelector('[contenteditable="true"]');
    if (area && !area.getAttribute("aria-label")) area.setAttribute("aria-label", label ?? "Page");
  });

  return (
    <div ref={sheet} className={compact ? "catervas-doc w-full" : "catervas-doc catervas-doc-page mx-auto w-full flex-1 px-2 pt-3 pb-[30vh] md:px-6"}>
      {marked.length > 0 && <style>{changedLines(marked)}</style>}
      {/* The text sits on the page's own surface with no frame around it, as in Notion. Until 2026-11-19 it sat on a
          bordered sheet; the room left under the text lets its last lines be read in the middle of the screen. */}
      <div className={compact ? "catervas-doc-sheet min-h-16" : "catervas-doc-sheet min-h-[40vh]"}>
        <BlockNoteView
          editor={editor}
          theme={theme}
          slashMenu={false}
          editable={editable}
          onChange={() => {
            if (building.current || !editable) return;
            formulaTyped();
            onChange((forSaving) => pageContent(editor, forSaving));
          }}
        >
          <SuggestionMenuController triggerCharacter="/" getItems={slashItems} />
        </BlockNoteView>
      </div>
      {!compact && <PagesInside groupId={groupId} pageId={pageId} />}
    </div>
  );
}
