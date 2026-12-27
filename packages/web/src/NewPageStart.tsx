import { useLayoutEffect, useRef, type FocusEvent } from "react";
import { cursorToEnd, newPage } from "./newPage";

/**
 * A page the person just made, until it shows: an empty title and room for its text, both ready to type in. It looks
 * like the top of a page, so the change to the page itself moves as little as possible.
 */
export function NewPageStart({ id }: { id: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const start = newPage(id);
    if (!start || !title.current || !body.current) return;
    title.current.textContent = start.title;
    title.current.toggleAttribute("data-empty", start.title === "");
    body.current.value = start.body;
    if (start.at === "title") cursorToEnd(title.current);
    if (start.at === "body") {
      body.current.focus();
      body.current.setSelectionRange(start.body.length, start.body.length);
    }
  }, [id]);

  const entered = (at: "title" | "body") => () => {
    const start = newPage(id);
    if (start) start.at = at;
  };
  // Another window taking the focus leaves it here; a press elsewhere on the dashboard does not.
  const left = (event: FocusEvent) => {
    const start = newPage(id);
    if (start && document.activeElement !== event.target) start.at = null;
  };

  return (
    <div className="catervas-doc-page mx-auto w-full px-2 md:px-6">
      <div className="catervas-page-hero">
        <div className="min-h-7" />
        <h1
          ref={title}
          role="textbox"
          aria-label="The page's name"
          contentEditable="plaintext-only"
          suppressContentEditableWarning
          spellCheck={false}
          className="catervas-page-title mt-2 rounded-sm break-words outline-none"
          onFocus={entered("title")}
          onBlur={left}
          onInput={() => {
            const start = newPage(id);
            const element = title.current;
            if (!start || !element) return;
            start.title = element.textContent ?? "";
            element.toggleAttribute("data-empty", start.title === "");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            body.current?.focus();
          }}
        />
        <textarea
          ref={body}
          aria-label="The page's text"
          rows={8}
          className="catervas-new-page-text mt-3 block w-full resize-none bg-transparent text-ink outline-none"
          onFocus={entered("body")}
          onBlur={left}
          onChange={(event) => {
            const start = newPage(id);
            if (start) start.body = event.target.value;
          }}
        />
      </div>
    </div>
  );
}
