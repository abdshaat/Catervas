import type { ReactNode } from "react";
import { Download, FileArchive, FileCode, FileSpreadsheet, FileText, FileType, Film, Image, LoaderCircle, Presentation, X } from "lucide-react";
import { attachmentKind, attachmentSize, type AttachmentGroup } from "@catervas/core";
import type { Attached } from "./attach";
import { buttonClass } from "./ui";

/** The icon for each group of files, so that a workbook and a picture are told apart at a glance. */
const ICONS = { document: FileText, table: FileSpreadsheet, slides: Presentation, text: FileType, code: FileCode, archive: FileArchive, picture: Image, video: Film } as const;

/**
 * One attached file, as a small chip: an icon for its group, its name and its size. It is shown while the
 * message is written, where `after` holds the button that removes it, and under the message once it is sent.
 * While the file is still on its way to Catervas, the icon turns and the size says so.
 */
export function FileChip({
  name,
  size,
  group,
  sending = false,
  after,
}: {
  name: string;
  size: string;
  group: AttachmentGroup | null;
  sending?: boolean;
  after?: ReactNode;
}) {
  const Icon = sending ? LoaderCircle : group === null ? FileText : ICONS[group];
  return (
    <li className="panel flex max-w-full items-center gap-1.5 px-2.5 py-1 text-[13px] text-ink-2">
      <Icon size={14} aria-hidden className={`shrink-0 text-ink-3 ${sending ? "animate-spin" : ""}`} />
      <span className="min-w-0 truncate" title={name}>
        {name}
      </span>
      <span className="shrink-0 text-[12px] text-ink-3">{sending ? "Sending…" : size}</span>
      {after}
    </li>
  );
}

/** The files attached to a message that is not sent yet, each with a button that removes it. */
export function AttachedFiles({ files, disabled = false, onRemove }: { files: Attached[]; disabled?: boolean; onRemove: (file: Attached) => void }) {
  return (
    <ul aria-label="Attached files" className="mb-2 flex flex-wrap gap-1.5">
      {files.map((file) => (
        <FileChip
          key={file.key}
          name={file.name}
          size={attachmentSize(file.bytes)}
          group={file.group}
          sending={file.id === null}
          after={
            <button
              type="button"
              className="shrink-0 rounded-md p-0.5 text-ink-3 hover:text-ink"
              aria-label={`Remove ${file.name}`}
              title="Remove it, so it is not sent"
              disabled={disabled}
              onClick={() => onRemove(file)}
            >
              <X size={13} aria-hidden />
            </button>
          }
        />
      ))}
    </ul>
  );
}

/**
 * A file the agent gave the person, as a card under the agent's reply: its icon, name and size, the agent's note
 * about it, and a button that downloads it. The address always answers with a download, never a page. A picture
 * is also shown above that line, at most as wide as the card and 20rem high, and opens at full size in a new tab
 * when clicked; `picture` is the address that shows it rather than downloading it.
 */
export function GivenFileCard({
  name,
  bytes,
  note,
  href,
  picture = null,
}: {
  name: string;
  bytes: number;
  note: string | null;
  href: string;
  picture?: string | null;
}) {
  const group = attachmentKind(name)?.group ?? null;
  const Icon = group === null ? FileText : ICONS[group];
  return (
    <div className="panel flex max-w-full flex-col overflow-hidden sm:max-w-[28rem]" role="group" aria-label={`File from the agent: ${name}`}>
      {picture !== null && (
        <a href={picture} target="_blank" rel="noopener noreferrer" title={`Open ${name} at full size`} className="block border-b border-line bg-sunken">
          <img src={picture} alt={note ?? name} loading="lazy" className="mx-auto block max-h-80 max-w-full object-contain" />
        </a>
      )}
      <div className="flex items-center gap-3 px-3 py-2.5">
        <Icon size={22} aria-hidden className="shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium text-ink" title={name}>
            {name}
          </p>
          <p className="text-[12px] text-ink-3">{attachmentSize(bytes)}</p>
          {note !== null && <p className="mt-0.5 text-[13px] text-ink-2 [overflow-wrap:anywhere]">{note}</p>}
        </div>
        <a href={href} download={name} className={`${buttonClass({ variant: "plain", dense: true })} shrink-0`}>
          <Download size={14} aria-hidden />
          Download
        </a>
      </div>
    </div>
  );
}
