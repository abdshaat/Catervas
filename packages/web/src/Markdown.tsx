import { Fragment, memo, type ReactNode } from "react";
import { listNumbers, parseBlocks, type Block, type FindFile, type Inline } from "./markdownLogic";
import { store } from "./store";

/** Opens a file of the skill whose card shows the text. */
type OpenFile = (path: string) => void;

function inline(nodes: Inline[], onFile?: OpenFile): ReactNode {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "code":
        return (
          <code key={index} className="rounded-[5px] bg-sunken px-1 py-0.5 font-mono text-[0.88em]">
            {node.text}
          </code>
        );
      case "bold":
        return (
          <strong key={index} className="font-semibold">
            {inline(node.children, onFile)}
          </strong>
        );
      case "italic":
        return <em key={index}>{inline(node.children, onFile)}</em>;
      case "link":
        if (node.file) {
          return (
            <button
              key={index}
              type="button"
              onClick={() => onFile?.(node.href)}
              className="text-left font-medium text-[var(--color-focus)] underline decoration-line-strong underline-offset-2 hover:decoration-ink"
            >
              {inline(node.children, onFile)}
            </button>
          );
        }
        // A link to a place in the dashboard opens it here, in place of a new tab.
        if (node.inside) {
          return (
            <a
              key={index}
              href={node.href}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                if (store.openAddress(node.href)) event.preventDefault();
              }}
              className="font-medium text-[var(--color-focus)] underline decoration-line-strong underline-offset-2 hover:decoration-ink"
            >
              {inline(node.children, onFile)}
            </a>
          );
        }
        return (
          <a
            key={index}
            href={node.href}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-line-strong underline-offset-2 hover:decoration-ink"
          >
            {inline(node.children, onFile)}
          </a>
        );
    }
  });
}

const HEADING = ["text-[19px]", "text-[17px]", "text-[15.5px]", "text-[14.5px]"];
/** The headings of `small`, for text inside a panel that has a title of its own. */
const SMALL_HEADING = ["text-[16px]", "text-[15px]", "text-[14px]", "text-[13.5px]"];

function block(node: Block, key: number, small: boolean, onFile?: OpenFile): ReactNode {
  switch (node.kind) {
    case "heading": {
      const sizes = small ? SMALL_HEADING : HEADING;
      const size = sizes[Math.min(node.level, sizes.length) - 1];
      return (
        <p key={key} role="heading" aria-level={node.level} className={`${size} ${small ? "pt-2 first:pt-0" : "mt-1"} font-semibold tracking-tight`}>
          {inline(node.content, onFile)}
        </p>
      );
    }
    case "paragraph":
      return (
        <p key={key} className="whitespace-pre-wrap">
          {inline(node.content, onFile)}
        </p>
      );
    case "code":
      return (
        <pre key={key} className="overflow-x-auto rounded-md border border-line bg-sunken px-3 py-2.5 font-mono text-[12.5px] leading-relaxed">
          <code>{node.text}</code>
        </pre>
      );
    case "list": {
      const numbers = listNumbers(node.items);
      return (
        <ul key={key} className="space-y-1">
          {node.items.map((item, index) => {
            return (
              <li key={index} className="flex gap-2" style={{ marginLeft: item.depth * 20 }}>
                <span className="w-5 shrink-0 text-right text-ink-3 tabular-nums">
                  {item.ordered ? `${numbers[index]}.` : "•"}
                </span>
                <span className="min-w-0 flex-1">{inline(item.content, onFile)}</span>
              </li>
            );
          })}
        </ul>
      );
    }
    case "quote":
      return (
        <blockquote key={key} className="border-l-2 border-line-strong pl-3 text-ink-2">
          {inline(node.content, onFile)}
        </blockquote>
      );
    case "table":
      return (
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {node.header.map((cell, index) => (
                  <th key={index} className="border-b border-line-strong px-2 py-1.5 text-left font-semibold" style={{ textAlign: node.align[index] ?? undefined }}>
                    {inline(cell, onFile)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {node.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} className="whitespace-pre-line border-b border-line px-2 py-1.5 align-top" style={{ textAlign: node.align[index] ?? undefined }}>
                      {inline(cell, onFile)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr key={key} className="border-line" />;
  }
}

/**
 * An agent's reply, with its headings, lists, code and links shown as such. `small` is the size of a panel's text. On a
 * skill's card, `files` finds the file that a link in the text means, and `onFile` opens it.
 */
export const Markdown = memo(function Markdown({
  text,
  small = false,
  files,
  onFile,
}: {
  text: string;
  small?: boolean;
  files?: FindFile;
  onFile?: OpenFile;
}) {
  // A long word, link or path breaks where it must, as the person's own messages do, instead of pushing the chat sideways.
  return (
    <div className={`min-w-0 leading-relaxed [overflow-wrap:anywhere] ${small ? "space-y-2.5 text-[13.5px]" : "space-y-3 text-[14.5px]"}`}>
      {parseBlocks(text, files).map((node, index) => block(node, index, small, onFile))}
    </div>
  );
});
