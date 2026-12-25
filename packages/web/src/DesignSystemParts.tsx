import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Braces, Check, Copy, Download, FileCode2, Search, TriangleAlert, X } from "lucide-react";
import { Chooser } from "./Chooser";
import { anchorBelow, FloatingMenu, MenuItem } from "./Menu";
import { Button } from "./ui";
import { store } from "./store";
import { designTokens } from "./designTokens";
import { MOCKUP_STATES, mockupState, type DesignEntry, type DesignSystemView, type MockupState } from "./designSystemApi";

/*
 * Small parts of the Design System's screen that several of its places share (25 December 2026): the button that copies
 * a name, the search box, the downloads, the state of a mockup and the notices of what is missing.
 */

/** A name or a value that a press copies. `label` is what a person sees, when it is shorter than what is copied. */
export function Copyable({ value, label = value }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="inline-flex max-w-full items-center gap-1 rounded px-1 text-left font-mono text-[11px] leading-5 text-ink-2 hover:bg-hover hover:text-ink"
      title={copied ? "Copied" : `Copy ${value}`}
      aria-label={copied ? `Copied ${value}` : `Copy ${value}`}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      <span className="min-w-0 truncate">{label}</span>
      {copied ? <Check size={11} aria-hidden className="shrink-0 text-run-ink" /> : <Copy size={11} aria-hidden className="shrink-0 opacity-50" />}
    </button>
  );
}

/** Finds an item by its name, its words or its value. Escape empties it. */
export function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
      <input
        type="search"
        aria-label="Find an item"
        placeholder="Find an item"
        className="field h-8 !pr-8 !pl-8 pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || value === "") return;
          event.preventDefault();
          onChange("");
        }}
      />
      {value !== "" && (
        <button type="button" aria-label="Empty the search" title="Empty the search" className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded text-ink-3 hover:bg-hover hover:text-ink" onClick={() => onChange("")}>
          <X size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Something about the design system that is not as it was meant, with what the person can do about it. */
export function Notice({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div role="note" className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border border-line px-3 py-2.5">
      <TriangleAlert size={15} aria-hidden className="mt-0.5 shrink-0 text-wait-ink" />
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-medium">{title}</p>
        {children && <div className="mt-0.5 text-ink-2">{children}</div>}
      </div>
      {action && <span className="flex shrink-0 flex-wrap gap-1.5">{action}</span>}
    </div>
  );
}

const STATE_LOOK: Record<MockupState, string> = {
  proposal: "bg-work-soft text-work-ink",
  approved: "bg-run-soft text-run-ink",
  built: "bg-idle-soft text-idle-ink",
  old: "border border-line text-ink-3",
};

export function StateChip({ state }: { state: MockupState | null }) {
  if (!state) return null;
  const words = MOCKUP_STATES.find((each) => each.id === state)!;
  return (
    <span className={`shrink-0 rounded-[5px] px-1.5 text-[11px] leading-5 ${STATE_LOOK[state]}`} title={words.about}>
      {words.label}
    </span>
  );
}

/** The state of a mockup as a choice, with what each one means. */
export function StateChooser({ entry, onState }: { entry: DesignEntry; onState: (state: MockupState | null) => void }) {
  return (
    <Chooser
      look="chip"
      label="State"
      title="What this screen is to the project"
      value={mockupState(entry) ?? ""}
      choices={[{ value: "", name: "No state", description: "Nobody said what this screen is." }, ...MOCKUP_STATES.map((state) => ({ value: state.id, name: state.label, description: state.about }))]}
      onChange={(value) => onState(value === "" ? null : (value as MockupState))}
    />
  );
}

/** Save text as a file on the person's computer. */
export function saveText(name: string, type: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.click();
  // The browser needs the address until the file is saved.
  setTimeout(() => URL.revokeObjectURL(address), 10_000);
}

const fileName = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "design-system";

/** The design system's values as files, for a designer's program or another project. */
export function DownloadButton({ view }: { view: DesignSystemView }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const name = fileName(view.system.name);
  return (
    <>
      <Button
        ref={opener}
        variant="plain"
        iconOnly
        icon={<Download size={14} aria-hidden />}
        aria-label="Download"
        title="Download"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 288)))}
      />
      {at && (
        <FloatingMenu at={at} width={288} label="Download" onClose={close} opener={opener}>
          <MenuItem
            icon={<FileCode2 size={14} />}
            about="Every value as a variable, for a website or an app"
            onSelect={() => {
              close(true);
              saveText(`${name}.css`, "text/css", `/* ${view.system.name.replace(/\*\//g, "")}, from Catervas */\n${view.css}\n`);
            }}
          >
            CSS
          </MenuItem>
          <MenuItem
            icon={<Braces size={14} />}
            about="The Design Tokens format, for design programs"
            onSelect={() => {
              close(true);
              const { file, left } = designTokens(view);
              saveText(`${name}.tokens.json`, "application/json", `${JSON.stringify(file, null, 2)}\n`);
              if (left.length > 0) store.tell(`The file leaves out ${left.length === 1 ? "one value" : `${left.length} values`} that its format cannot hold: ${left.slice(0, 5).join(", ")}${left.length > 5 ? " and others" : ""}. The CSS file has them.`);
            }}
          >
            Design tokens
          </MenuItem>
        </FloatingMenu>
      )}
    </>
  );
}

/** Opens the thread that a request went to. */
export function ThreadLink({ agentId, threadId, children = "Open the thread" }: { agentId: string | null; threadId: string; children?: ReactNode }) {
  if (!agentId) return null;
  return (
    <button type="button" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:no-underline" onClick={() => store.openConversation(agentId, threadId)}>
      {children}
      <ArrowUpRight size={12} aria-hidden />
    </button>
  );
}
