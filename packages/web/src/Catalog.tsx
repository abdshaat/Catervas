import { useId, useRef, useState, type ReactNode } from "react";
import { COLOURED_LOGOS, LOGOS } from "./logos";
import { pageOf } from "./paging";
import { FIELD, Pager } from "./ui";

/** How many cards one page of the list holds: six rows of two on a wide screen. */
const CARDS_ON_A_PAGE = 12;

/**
 * The mark of a service, in the interface's own ink colour on a small tile. A
 * service Catervas has no mark for is shown with the first letter of its name.
 */
export function ServiceLogo({ name, size = 36, src }: { name: string; size?: number; /** The logo's address, where it is known already. */ src?: string | null }) {
  const outline = src === undefined ? LOGOS[name] : undefined;
  const coloured = src === undefined ? COLOURED_LOGOS[name] : src;
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-sunken text-ink"
      style={{ width: size, height: size }}
    >
      {coloured ? (
        <img src={coloured} alt="" width={size * 0.5} height={size * 0.5} />
      ) : outline ? (
        <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor">
          <path d={outline} />
        </svg>
      ) : (
        <span className="font-medium text-ink-2" style={{ fontSize: size * 0.42 }}>
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}

/** What a card needs to know about the skill it offers. */
export interface PickerEntry {
  name: string;
  title: string;
  category: string;
  description: string;
  /** Its author's words to the agent, which a search finds too. */
  toAgent?: string;
  /** What the person has to have or to enter, when the card should say so. */
  note?: string;
  /** The licence of something that is copied or fetched, when there is one to state. */
  license?: string | null;
  /** Where it is published. */
  source?: string;
}

/**
 * Skills as cards under their categories, each with an action such as a switch. One category can be picked, and the
 * cards can be searched. A long list is shown a page at a time, so that what comes after it on the screen is not
 * pushed far down.
 */
export function CatalogPicker<T extends PickerEntry>({
  entries,
  renderAction,
  filter,
  onOpen,
}: {
  /** Opens a card to be read, when its name is pressed. */
  onOpen: (entry: T) => void;
  entries: T[];
  /** What a card shows at its end, such as a switch. */
  renderAction: (entry: T) => ReactNode;
  /** A choice shown before the categories that narrows the cards, such as "Switched on". */
  filter: { label: string; test: (entry: T) => boolean };
}) {
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [filtered, setFiltered] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const top = useRef<HTMLInputElement>(null);
  const id = useId();
  if (entries.length === 0) return null;

  // Categories appear in the order the list itself uses.
  const all = [...new Set(entries.map((entry) => entry.category))];
  // A picked category that has no skill left is no longer picked.
  const category = picked !== null && all.includes(picked) ? picked : null;
  const wanted = query.trim().toLowerCase();
  const shown = entries.filter(
    (entry) =>
      (category === null || entry.category === category) &&
      (!filtered || filter.test(entry)) &&
      (wanted === "" ||
        [entry.title, entry.name, entry.category, entry.description, entry.toAgent ?? ""].some((text) =>
          text.toLowerCase().includes(wanted),
        )),
  );
  // The cards in the order they are shown, a category at a time, cut into pages.
  const page = pageOf(
    all.flatMap((each) => shown.filter((entry) => entry.category === each)),
    pageNumber,
    CARDS_ON_A_PAGE,
  );
  const chip = (active: boolean) =>
    `inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12px] ${
      active ? "border-line-strong bg-active text-ink" : "border-line text-ink-2 transition-colors hover:bg-hover hover:text-ink"
    }`;

  return (
    <div className="space-y-3">
      <label htmlFor={`${id}-search`} className="sr-only">
        Search the list of skills
      </label>
      <input
        id={`${id}-search`}
        ref={top}
        type="search"
        value={query}
        autoComplete="off"
        spellCheck={false}
        placeholder={`Search ${entries.length} skills…`}
        onChange={(event) => {
          setQuery(event.target.value);
          setPageNumber(1);
        }}
        className={`${FIELD} w-full`}
      />
      <div role="group" aria-label="Categories" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={category === null} className={chip(category === null)} onClick={() => {
            setPicked(null);
            setPageNumber(1);
          }}>
          All
          <span className="text-ink-3">{entries.length}</span>
        </button>
        <button
          type="button"
          aria-pressed={filtered}
          className={chip(filtered)}
          onClick={() => {
            setFiltered(!filtered);
            setPageNumber(1);
          }}
        >
          {filter.label}
          <span className="text-ink-3">{entries.filter(filter.test).length}</span>
        </button>
        {all.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={category === each}
            className={chip(category === each)}
            onClick={() => {
              setPicked(category === each ? null : each);
              setPageNumber(1);
            }}
          >
            {each}
            <span className="text-ink-3">{entries.filter((entry) => entry.category === each).length}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <p className="text-[13px] text-ink-3">
          {wanted === "" ? "Nothing here yet." : `Nothing here matches “${query.trim()}”.`}
        </p>
      )}
      {all
        .filter((each) => page.items.some((entry) => entry.category === each))
        .map((each) => (
          <section key={each} aria-label={each}>
            <h4 className="pb-1.5 text-[12px] font-medium text-ink-3">{each}</h4>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {page.items
                .filter((entry) => entry.category === each)
                .map((entry) => (
                  <li
                    key={entry.name}
                    className="rounded-md border border-line bg-surface p-3 transition-colors hover:border-line-mid"
                  >
                    <div className="flex items-start gap-3">
                    <span className="min-w-0 flex-1">
                      <button type="button" aria-haspopup="dialog" onClick={() => onOpen(entry)} className="block text-left text-[13px] font-medium hover:underline">
                        {entry.title}
                      </button>
                      <span className="block text-[12px] text-ink-3">{entry.description}</span>
                      {(entry.note || entry.license || entry.source) && (
                        <span className="mt-1 block text-[12px] text-ink-3">
                          {entry.note}
                          {entry.license && ` Licence: ${entry.license}.`}
                          {entry.source && (
                            <>
                              {" "}
                              <a
                                href={entry.source}
                                target="_blank"
                                rel="noreferrer"
                                className="underline"
                              >
                                Where it comes from
                              </a>
                            </>
                          )}
                        </span>
                      )}
                    </span>
                    {renderAction(entry)}
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      <Pager
        page={page}
        label="the list of skills"
        onPage={(next) => {
          setPageNumber(next);
          // The next page starts at its top, not where the last one ended.
          top.current?.scrollIntoView({ block: "nearest" });
        }}
      />
    </div>
  );
}
