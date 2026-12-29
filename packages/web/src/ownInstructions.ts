/**
 * The instructions of an agent hold the person's own words and the text that Catervas put there when it made the agent.
 * The two are shown apart, so that the person writes in an empty box, and saved together in the one file.
 */

/** The person's own words in the file. `builtIn` is the text of Catervas, which stands in it unchanged. */
export function ownPart(content: string, builtIn: string): string {
  const at = content.indexOf(builtIn);
  if (at === -1) return content;
  return [content.slice(0, at), content.slice(at + builtIn.length)]
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n\n");
}

/** The whole file again: the person's own words first, then the text of Catervas. */
export const withOwnPart = (own: string, builtIn: string): string => (own.trim() === "" ? builtIn : `${own.trim()}\n\n${builtIn}`);

/** Whether unsaved writing changes the text of Catervas itself, so that it is the whole file and not the own words alone. */
export const changesBuiltIn = (draft: string | null, builtIn: string | undefined): boolean =>
  draft !== null && builtIn !== undefined && !draft.includes(builtIn) && draft.includes(builtIn.slice(0, builtIn.indexOf("\n")));

/** The text of Catervas as a person reads it: without its marks, and with each paragraph on one line. */
export const forReading = (builtIn: string): string => builtIn.replace(/<!--.*?-->\n?/g, "").replace(/(\S)\n {0,2}(?=[^\s#|>*-])/g, "$1 ");
