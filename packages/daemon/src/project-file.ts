import path from "node:path";
import { CatervasError } from "./errors.js";
import { MAX_FILE_BYTES } from "./files.js";
import type { ProjectFolder, ReadFile } from "./project-folder.js";
import { PICTURES, textOf } from "./skill-files.js";

/** A file of an agent's project as it is now, for the person who reads the thread that tells of it. */
export interface ProjectFileView {
  name: string;
  bytes: number;
  /** The words of a text, also of a web page, which is never shown as a page. Null for anything else or anything large. */
  text: string | null;
  /** A picture as a data address, which can draw and run nothing. */
  picture: string | null;
}

const MOST_TEXT = 1024 * 1024;

/** The words for the person in place of those for the agent, which reads its own folder with `ProjectFolder` too. */
const WORDS: Record<number, string> = {
  400: "This is not an ordinary file, so Catervas does not open it.",
  403: "This file is outside the agent's project folder, so Catervas does not open it.",
  404: "This file is no longer in the agent's project folder.",
  413: "This file is larger than 20 MB, so Catervas does not open it.",
};

/** Read a file of the project. `ProjectFolder` refuses every place outside it, also behind a link. */
export async function readProjectFile(folder: ProjectFolder, file: string): Promise<ReadFile> {
  try {
    return await folder.read(file, { most: MAX_FILE_BYTES, tooLarge: () => new CatervasError(413, WORDS[413]!), what: "a file to open" });
  } catch (error) {
    if (!(error instanceof CatervasError)) throw error;
    throw new CatervasError(error.status, WORDS[error.status] ?? error.message);
  }
}

/** Why a file that waits to be written has nothing to compare with: it is new, or it is outside the project. */
export interface MissingFile {
  missing: "new" | "outside";
}

/** The same for a file that an agent asks to write, where a file that is not there is an answer and no error. */
export async function readAskedFile(folder: ProjectFolder, file: string): Promise<ProjectFileView | MissingFile> {
  try {
    return viewOfFile(await readProjectFile(folder, file));
  } catch (error) {
    if (error instanceof CatervasError && error.status === 404) return { missing: "new" };
    if (error instanceof CatervasError && error.status === 403) return { missing: "outside" };
    throw error;
  }
}

export function viewOfFile({ name, bytes }: ReadFile): ProjectFileView {
  const ending = path.extname(name).slice(1).toLowerCase();
  const type = ending === "svg" ? "image/svg+xml" : PICTURES[ending];
  const content = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    name,
    bytes: bytes.byteLength,
    text: !type && bytes.byteLength <= MOST_TEXT ? textOf(content) : null,
    picture: type ? `data:${type};base64,${content.toString("base64")}` : null,
  };
}
