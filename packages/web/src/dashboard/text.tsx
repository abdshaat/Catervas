import { Fragment, memo, useMemo, type ReactNode } from "react";
import { listNumbers, parseBlocks, type Block, type Inline } from "../markdownLogic";
import { Copy, Icon } from "./parts";
import { codeParts, columnLetters, isCommands, languageName } from "../phoneText";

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

/** A command whose lines end only between its words, so that "--file" never stands in two pieces. It copies as it is. */
export function Command({ text, language = "sh" }: { text: string; language?: string }) {
  return text.split("\n").map((line, index) => (
    <Fragment key={index}>
      {index > 0 && "\n"}
      <span className="d-command-line">
        {codeParts(line, language).map((part, at) => (
          <Fragment key={at}>
            {part.text.split(/(\s+)/).map((word, place) =>
              word.trim() === "" ? (
                word
              ) : (
                <span key={place} className="d-command-word" data-kind={part.kind}>
                  {word}
                </span>
              ),
            )}
          </Fragment>
        ))}
      </span>
    </Fragment>
  ));
}

/** A block of code with its language and a button that copies it. Commands show whole, and other code moves sideways. */
function Code({ text, language }: { text: string; language: string }) {
  const commands = isCommands(language);
  const parts = useMemo(() => (commands ? [] : codeParts(text, language)), [text, language, commands]);
  return (
    <div className="d-code">
      <header>
        <span>{languageName(language)}</span>
        <Copy text={text} label="Copy the code" size={17} />
      </header>
      <pre data-sideways={commands ? undefined : true} data-commands={commands || undefined} tabIndex={0}>
        <code>
          {commands ? (
            <Command text={text} language={language} />
          ) : (
            parts.map((part, index) =>
              part.kind === "plain" ? (
                part.text
              ) : (
                <span key={index} data-kind={part.kind}>
                  {part.text}
                </span>
              ),
            )
          )}
        </code>
      </pre>
    </div>
  );
}

/** From how many letters on a first column moves away with the others, because it leaves them too little room. */
const MOST_STAYING = 16;

/** The first column, which names the rows, stays in sight while the others move. */
function Table({ block }: { block: Extract<Block, { kind: "table" }> }) {
  const letters = columnLetters(block);
  const names = (letters[0] ?? 0) <= MOST_STAYING;
  const room = (at: number) => `${letters[at]} * 0.56em + 24px`;
  // Beside a first column that stays, no other one is wider than the rest of a phone's screen. Its start stays in sight.
  const cell = (at: number) => ({ minWidth: names && at > 0 ? `min(${room(at)}, 100vw - 40px - (${room(0)}))` : `calc(${room(at)})`, ...(block.align[at] && { textAlign: block.align[at] }) });
  return (
    <div className="d-md-table" data-sideways data-names={names || undefined} tabIndex={0} onScroll={({ currentTarget }) => currentTarget.toggleAttribute("data-moved", currentTarget.scrollLeft > 2)}>
      <table>
        <thead>
          <tr>
            {block.header.map((words, at) => (
              <th key={at} style={cell(at)}>
                {parts(words)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            <tr key={index}>
              {block.header.map((_, at) => (
                <td key={at} style={cell(at)}>
                  {parts(row[at] ?? [])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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
      return <Code text={block.text} language={block.language} />;
    case "table":
      return <Table block={block} />;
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
