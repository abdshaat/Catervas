import { useEffect, useMemo, useRef, useState } from "react";
import type { PhonePage, PhoneSheet, PhoneWhiteboard } from "@catervas/remote";
import { pageText } from "../markdownLogic";
import { aroundArtifact, artifactRows, changedWords, coverOf, kindsIn, kindSymbol, kindWord, madeWords, MANY_ARTIFACTS, recentArtifacts, type ArtifactRow } from "../phoneArtifacts";
import { phoneConnections } from "../phonePlaces";
import { ago } from "../phoneWords";
import { useAway, useDeskOf, useShared, useSpaces } from "./context";
import { useDesk } from "./desk";
import { Away, Bar, Connection, Older, PlaceOf, Problem } from "./frame";
import { Calm, Heading, Icon, Spinner } from "./parts";
import { push, usePlace } from "./route";
import { Search } from "./rows";
import { Text } from "./text";

/** The artifacts of a workspace: their list, each one to read, and the card of one in a thread. */

/** The sign of an artifact: its emoji, or the symbol of its kind. */
const Sign = ({ kind, emoji, size }: { kind: string; emoji: string | null; size: number }) => (emoji ? <span style={{ fontSize: size }}>{emoji}</span> : <Icon name={kindSymbol(kind)} size={size} />);

/** A small sheet of paper with the sign on it, so that an artifact looks like something to open. */
export const Cover = ({ kind, emoji }: { kind: string; emoji: string | null }) => (
  <span aria-hidden className="d-cover" data-kind={kind}>
    <span>
      <Sign kind={kind} emoji={emoji} size={20} />
      <svg width="52" height="40" viewBox="0 0 52 40" fill="none" stroke="currentColor" strokeWidth={kind === "page" ? 4 : 2} strokeLinecap="round" strokeLinejoin="round">
        <path d={coverOf(kind)} />
      </svg>
    </span>
  </span>
);

/** One artifact in a list. What sits inside it opens under it, with a button of its own. */
function ArtifactLine({ row: { artifact, depth, inside, within }, group, opened, onOpened }: { row: ArtifactRow; group: string; opened?: boolean; onOpened?: () => void }) {
  return (
    <div className="d-artifact" style={{ paddingLeft: 16 + Math.min(depth, 3) * 24 }}>
      <button type="button" className="d-artifact-open" onClick={() => push({ at: "artifact", id: artifact.id, group })}>
        <span aria-hidden className="d-artifact-mark">
          <Sign kind={artifact.kind} emoji={artifact.emoji} size={20} />
        </span>
        <span className="d-artifact-words">
          <span className="d-artifact-name">{artifact.name}</span>
          <small>{[kindWord(artifact.kind), within === null ? changedWords(artifact.updatedAt) : `in ${within}`].join(" · ")}</small>
        </span>
      </button>
      {onOpened && inside > 0 && (
        <button type="button" className="d-artifact-inside" aria-expanded={opened} aria-label={`${opened ? "Hide" : "Show"} the ${inside} inside ${artifact.name}`} onClick={onOpened}>
          <span>
            {inside}
            <Icon name="down" size={16} />
          </span>
        </button>
      )}
    </div>
  );
}

/** What the person searched and opened in the list. Back from an artifact leads to the same list again. */
let kept = { group: "", words: "", kind: null as string | null, opened: new Set<string>() as ReadonlySet<string> };

/** Everything that people and agents made in the workspace. */
export function Artifacts() {
  const { space } = useSpaces();
  // Another workspace is another list.
  return <ArtifactsOf key={space?.id ?? ""} group={space?.id ?? ""} name={space?.name} />;
}
function ArtifactsOf({ group, name }: { group: string; name: string | undefined }) {
  const desk = useDeskOf();
  const away = useAway();
  const { came } = usePlace();
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const artifacts = useDesk(desk, (state) => state.artifacts[group]);
  const [shown, setShown] = useState(() => (came === "browser" && kept.group === group ? kept : { group, words: "", kind: null, opened: new Set<string>() as ReadonlySet<string> }));
  kept = shown;
  const { words, opened } = shown;
  useEffect(() => {
    if (group && online) void desk.readArtifacts(group);
  }, [desk, group, online]);
  const kinds = useMemo(() => kindsIn(artifacts ?? []), [artifacts]);
  // The last one of a kind can go while the list shows only that kind.
  const kind = kinds.some((each) => each.kind === shown.kind) ? shown.kind : null;
  const rows = useMemo(() => artifactRows(artifacts ?? [], { words, kind, opened }), [artifacts, words, kind, opened]);
  const recent = useMemo(() => recentArtifacts(artifacts ?? []), [artifacts]);
  const whole = words.trim() === "" && kind === null;
  const turn = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    setShown({ ...shown, opened: next });
  };
  return (
    <PlaceOf title="Artifacts" below={name}>
      {away ? <Away /> : older ? <Older /> : !artifacts && <Spinner />}
      {!away && artifacts && (
        <>
          {artifacts.length >= MANY_ARTIFACTS && <Search label="Search the artifacts" words={words} onWords={(next) => setShown({ ...shown, words: next })} />}
          {kinds.length > 0 && (
            <div className="d-kinds" data-sideways role="group" aria-label="Kinds of artifacts">
              {[{ kind: null, words: "All" }, ...kinds].map((each) => (
                <button key={each.words} type="button" aria-pressed={kind === each.kind} onClick={() => setShown({ ...shown, kind: each.kind })}>
                  {each.words}
                </button>
              ))}
            </div>
          )}
          {whole && recent.length > 0 && (
            <section>
              <Heading>Changed last</Heading>
              <div className="d-recent">
                {recent.map((artifact) => (
                  <button key={artifact.id} type="button" onClick={() => push({ at: "artifact", id: artifact.id, group })}>
                    <Cover kind={artifact.kind} emoji={artifact.emoji} />
                    <span className="d-artifact-name">{artifact.name}</span>
                    <small>{[kindWord(artifact.kind), ago(artifact.updatedAt, Date.now())].join(" · ")}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section>
            {whole && recent.length > 0 && <Heading>All artifacts</Heading>}
            {rows.map((row) => (
              <ArtifactLine key={row.artifact.id} row={row} group={group} opened={opened.has(row.artifact.id)} {...(whole && { onOpened: () => turn(row.artifact.id) })} />
            ))}
          </section>
          {artifacts.length === 0 && <Calm title="No artifacts yet" words="Ask an agent for a document, a plan or a sheet. It then shows here." />}
          {artifacts.length > 0 && rows.length === 0 && <p className="d-quiet">Nothing has this name.</p>}
        </>
      )}
    </PlaceOf>
  );
}

/** One artifact, to read. Agents and the computer change it. */
export function Artifact({ id, from }: { id: string; /** Its workspace, where the place that opened it knows it. */ from: string | undefined }) {
  // Another artifact is another page, such as one inside this one.
  return <ArtifactOf key={id} id={id} from={from} />;
}
function ArtifactOf({ id, from }: { id: string; from: string | undefined }) {
  const { desk, computer } = useShared();
  const away = useAway();
  const { space } = useSpaces();
  const lists = useDesk(desk, (state) => state.artifacts);
  const group = from ?? Object.keys(lists).find((each) => lists[each]!.some((one) => one.id === id)) ?? space?.id;
  const list = lists[group ?? ""];
  const known = list?.find((each) => each.id === id);
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const [page, setPage] = useState<PhonePage | null>(null);
  const [sheet, setSheet] = useState<PhoneSheet | null>(null);
  const [board, setBoard] = useState<PhoneWhiteboard | null>(null);
  const [missing, setMissing] = useState(false);
  // The list says what kind it is, when it changed and what sits inside it.
  const listed = list !== undefined;
  useEffect(() => {
    if (online && group && !listed) void desk.readArtifacts(group);
  }, [desk, online, group, listed]);
  const changed = known?.updatedAt;
  const design = known?.kind === "design_system";
  /** When the page on the screen changed, so that the list does not make it load a second time. */
  const has = useRef<number | null>(null);
  useEffect(() => {
    // With its workspace known, it opens without a wait for the list.
    if (!online || !group || (!listed && from === undefined) || design || (changed !== undefined && has.current === changed)) return;
    let here = true;
    void desk.artifact(group, id).then((got) => {
      if (!here || got === undefined) return;
      setMissing(got === null);
      if (got === null) return;
      if ("page" in got) {
        has.current = got.page.updatedAt;
        setPage(got.page);
      } else if ("whiteboard" in got) setBoard(got.whiteboard);
      else setSheet(got.sheet);
    });
    return () => void (here = false);
  }, [desk, id, group, listed, from, design, changed, online]);
  const text = useMemo(() => (page ? pageText(page.content) : ""), [page]);
  const { parent, inside } = useMemo(() => aroundArtifact(list ?? [], id), [list, id]);
  const name = page?.name ?? sheet?.name ?? board?.name ?? known?.name ?? "";
  const kind = page ? "page" : sheet ? "sheet" : board ? "whiteboard" : (known?.kind ?? "");
  const emoji = page?.emoji ?? known?.emoji ?? null;
  const at = page?.updatedAt ?? changed;
  const shows = page !== null || sheet !== null || board !== null;
  // The name stands large on the page. The bar says it after that one went out of sight.
  const [title, setTitle] = useState<HTMLElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (!title) return void setScrolled(false);
    const sight = new IntersectionObserver(([entry]) => setScrolled(!entry!.isIntersecting), { root: title.closest(".d-scroll") });
    sight.observe(title);
    return () => sight.disconnect();
  }, [title]);
  return (
    <>
      <Bar title={title && !scrolled ? kindWord(kind) : name || "Artifact"} below={online ? undefined : <Connection />} />
      <div className="d-scroll">
        <div className="d-column d-reading">
          <Problem />
          {away && !shows ? (
            <Away />
          ) : older ? (
            <Older />
          ) : design ? (
            <Calm drawing={<Icon name="palette" size={44} />} title={name} words={`A design system. Open it in Catervas on ${computer} to see its colours and screens.`} />
          ) : missing && !shows ? (
            <Calm title="This does not open here" words={`It is gone, or too large for this page. Look at it on ${computer}.`} />
          ) : (
            !shows && <Spinner />
          )}
          {shows && (
            <header className="d-article-head">
              {parent && (
                <button type="button" className="d-article-in" onClick={() => push({ at: "artifact", id: parent.id, ...(group && { group }) })}>
                  <span className="sr-only">In </span>
                  <Sign kind={parent.kind} emoji={parent.emoji} size={16} />
                  <span>{parent.name}</span>
                  <Icon name="next" size={16} />
                </button>
              )}
              {emoji && <span className="d-emoji">{emoji}</span>}
              <h2 ref={setTitle}>{name}</h2>
              {at !== undefined && <p>Changed {changedWords(at)}</p>}
            </header>
          )}
          {board && <Diagram board={board} />}
          {page && <article className="d-article">{text.trim() === "" ? <p className="d-quiet">This page is empty.</p> : <Text text={text} />}</article>}
          {sheet && <Grid sheet={sheet} />}
          {(shows || design) && inside.length > 0 && (
            <section className="d-inside">
              <Heading>Inside {kindWord(kind).toLowerCase() === "artifact" ? "it" : `this ${kindWord(kind).toLowerCase()}`}</Heading>
              {inside.map((artifact) => (
                <ArtifactLine key={artifact.id} row={{ artifact, depth: 0, inside: 0, within: null }} group={group ?? ""} />
              ))}
            </section>
          )}
        </div>
      </div>
    </>
  );
}

/** The card of an artifact in a thread. All of it is one button that opens the artifact. */
export function ArtifactCard({ item }: { item: { groupId: string; itemId: string; name: string; itemKind: string; made: boolean; shown?: boolean } }) {
  const desk = useDeskOf();
  const older = useDesk(desk, (state) => state.older);
  const now = useDesk(desk, (state) => state.artifacts[item.groupId]?.find((each) => each.id === item.itemId));
  const inside = (
    <>
      <Cover kind={item.itemKind} emoji={now?.emoji ?? null} />
      <span className="d-work-words">
        <strong>{now?.name ?? item.name}</strong>
        <small>{madeWords(item)}</small>
      </span>
      {!older && (
        <span className="d-work-open">
          Open
          <Icon name="next" size={16} />
        </span>
      )}
    </>
  );
  // An older Catervas on the main computer cannot send an artifact.
  return older ? (
    <div className="d-work">{inside}</div>
  ) : (
    <button type="button" className="d-work" data-artifact={item.itemId} onClick={() => push({ at: "artifact", id: item.itemId, group: item.groupId })}>
      {inside}
    </button>
  );
}

function Diagram({ board }: { board: PhoneWhiteboard }) {
  const [at, setAt] = useState<string>();
  /** The whole drawing fits the screen, and a large one has words that are too small there. */
  const [large, setLarge] = useState(false);
  const { links, label } = phoneConnections(board, at);
  const picture = useMemo(() => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(board.picture), [board.picture]);
  if (!board.picture) return <p className="d-quiet">This whiteboard is empty.</p>;
  return (
    <article className="d-article d-whiteboard">
      <div className="d-board" data-large={large || undefined}>
        <div data-sideways={large || undefined} tabIndex={large ? 0 : undefined}>
          <img src={picture} alt={board.name} />
        </div>
        <button type="button" aria-pressed={large} onClick={() => setLarge(!large)}>
                    {large ? "Show whole drawing" : "Show larger"}
        </button>
      </div>
      {links.length > 0 && <h3>{label ?? "Connections"}</h3>}
      {label && <button onClick={() => setAt(undefined)}>All connections</button>}
      {links.map((link) => (
        <button key={link.id} onClick={() => setAt(link.next)}>
          {link.name}
        </button>
      ))}
      {!links.length && board.parts.map((n) => <p key={n.id}>{n.label}</p>)}
    </article>
  );
}

/** From this many letters on, a cell can be longer than the three lines that show of it. */
const LONG_CELL = 48;

/** One row of a sheet. A press on a long cell shows all of the row, and another one makes it small again. */
function GridRow({ row, columns }: { row: PhoneSheet["rows"][number]; columns: PhoneSheet["columns"] }) {
  const [whole, setWhole] = useState(false);
  return (
    <tr data-whole={whole || undefined}>
      {columns.map((column) => {
        const value = row.cells[column.id];
        const words = value === null || value === undefined ? "" : String(value);
        return (
          <td key={column.id} data-type={column.type}>
            {column.type === "checkbox" ? (
              value === true && (
                <span role="img" aria-label="Yes">
                  <Icon name="tick" size={18} />
                </span>
              )
            ) : words.length >= LONG_CELL || words.includes("\n") ? (
              <button type="button" aria-expanded={whole} onClick={() => setWhole(!whole)}>
                <span>{words}</span>
              </button>
            ) : (
              <span>{words}</span>
            )}
          </td>
        );
      })}
    </tr>
  );
}

function Grid({ sheet }: { sheet: PhoneSheet }) {
  if (sheet.columns.length === 0) return <p className="d-quiet">This sheet is empty.</p>;
  return (
    <>
      <div className="d-grid" data-sideways tabIndex={0}>
        <table>
          <thead>
            <tr>
              {sheet.columns.map((column) => (
                <th key={column.id} data-type={column.type}>
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row) => (
              <GridRow key={row.id} row={row} columns={sheet.columns} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="d-quiet">{sheet.rows.length < sheet.total ? `The first ${sheet.rows.length} of ${sheet.total} rows. The others are on your computer.` : `${sheet.total} ${sheet.total === 1 ? "row" : "rows"}`}</p>
    </>
  );
}
