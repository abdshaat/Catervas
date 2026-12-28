import { memo, type ReactNode } from "react";
import { listNumbers, pageMarkdown, parseBlocks, type Block, type Inline } from "../markdownLogic";
import { Copy, Icon } from "./parts";

/** What an agent wrote, in the sizes of the phone app (mobile/src/MarkdownText.tsx). It makes no HTML from the text. */

function parts(content: Inline[]): ReactNode {
  return content.map((part, index) => {
    switch (part.kind) {
      case "text":
        return part.text;
      case "bold":
        return <strong key={index}>{parts(part.children)}</strong>;
      case "italic":
        return <em key={index}>{parts(part.children)}</em>;
      case "code":
        return <code key={index}>{part.text}</code>;
      case "link":
        // A link to a place of the dashboard on the computer leads nowhere here, so it stays as words.
        return part.inside || part.file ? (
          <span key={index}>{parts(part.children)}</span>
        ) : (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">
            {parts(part.children)}
          </a>
        );
    }
  });
}

function Part({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading":
      return (
        <p role="heading" aria-level={Math.min(block.level + 1, 6)} className="d-md-heading" data-level={Math.min(block.level, 4)}>
          {parts(block.content)}
        </p>
      );
    case "paragraph":
      return <p>{parts(block.content)}</p>;
    case "quote":
      return <blockquote>{parts(block.content)}</blockquote>;
    case "list": {
      const numbers = listNumbers(block.items);
      return (
        <ul>
          {block.items.map((item, index) => {
            const start = item.content[0];
            const box = start?.kind === "text" ? /^\[([ xX])\]\s+/.exec(start.text) : null;
            const content = box && start?.kind === "text" ? [{ ...start, text: start.text.slice(box[0].length) }, ...item.content.slice(1)] : item.content;
            const done = box !== null && box[1] !== " ";
            return (
              <li key={index} style={{ paddingLeft: item.depth * 18 }}>
                {box ? (
                  <span role="img" aria-label={done ? "Done" : "Not done"} className="d-md-box" data-done={done || undefined}>
                    {done && <Icon name="tick" size={14} heavy />}
                  </span>
                ) : (
                  <span className="d-md-mark">{item.ordered ? `${numbers[index]}.` : "•"}</span>
                )}
                <span data-done={done || undefined}>{parts(content)}</span>
              </li>
            );
          })}
        </ul>
      );
    }
    case "code":
      return (
        <div className="d-code">
          <pre data-sideways tabIndex={0}>
            <code>{block.text}</code>
          </pre>
          <Copy text={block.text} label="Copy the code" size={17} />
        </div>
      );
    case "table":
      return (
        <div className="d-md-table" data-sideways tabIndex={0}>
          <table>
            <thead>
              <tr>
                {block.header.map((cell, at) => (
                  <th key={at}>{parts(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index}>
                  {block.header.map((_, at) => (
                    <td key={at}>{parts(row[at] ?? [])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr />;
  }
}

/** Read again only when its text changed, because a long thread holds many. */
export const Text = memo(function Text({ text }: { text: string }) {
  return (
    <div className="d-md">
      {parseBlocks(text).map((block, index) => (
        <Part key={index} block={block} />
      ))}
    </div>
  );
});

/** A page's text for the reader. Its pictures stay on the computer, so their captions stand in their place. */
export const pageText = (markdown: string): string => pageMarkdown(markdown.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, caption: string) => `*Picture${caption.trim() ? `: ${caption.trim()}` : ""}*`));
