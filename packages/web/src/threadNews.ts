/**
 * The news of a changed thread carries the thread, and the dashboard joins it into the lists that it holds. A list takes
 * news only while it is whole: read since the live connection opened, from a Catervas that numbers its news. Otherwise a
 * change can be missing in it, and it is read whole again. Lists come over one connection and news over another, so a
 * list is told from news by number: a list holds everything up to its own number.
 */

/** Beside a list of threads: the number of the newest news that the list holds already. */
const HEADER = "catervas-news";

export function newsNumber(response: Response): number | null {
  const text = response.headers?.get(HEADER) ?? null;
  return text === null ? null : Number(text);
}

export interface News<Row> {
  id: string;
  at: number;
  /** The thread as it is now, or null for one that was deleted. */
  row: Row | null;
}

export class ListNews<Row> {
  /** Goes up when the live connection opens or closes: a list read before cannot be sure that it heard all news. */
  private connection = 0;
  private readonly whole = new Map<string, number>();
  private readonly reading = new Map<string, { reads: number; news: News<Row>[] }>();

  /** The live connection opened or closed. No list is whole until it is read again. */
  cut(): void {
    this.connection += 1;
    this.whole.clear();
    for (const each of this.reading.values()) each.news = [];
  }

  isWhole(list: string): boolean {
    return this.whole.has(list);
  }

  /**
   * News came. True when the caller joins it into the list, false when the list is to be read again, and null when there
   * is nothing to do. News is kept while a read of the list is on its way, because the answer can be older.
   */
  take(list: string, news: News<Row>): boolean | null {
    this.reading.get(list)?.news.push(news);
    const at = this.whole.get(list);
    if (at === undefined) return false;
    return news.at > at ? true : null;
  }

  /**
   * The mark of the list came, as Catervas has it at `at`. True when the list is to be read again: it says something else,
   * or it is not whole and nobody reads it now.
   */
  isStale(list: string, at: number, same: () => boolean): boolean {
    const own = this.whole.get(list);
    if (own === undefined) return !this.reading.has(list);
    if (own >= at || same()) return false;
    this.whole.delete(list);
    return true;
  }

  /**
   * A read of the whole list starts. The function it gives is called once with the answer's number, when the read ends.
   * It answers with the news that the list does not hold yet, and `again` when only another read can tell.
   */
  read(list: string): (kept: boolean, at: number | null) => { news: News<Row>[]; again: boolean } {
    const { connection } = this;
    const reading = this.reading.get(list) ?? { reads: 0, news: [] };
    this.reading.set(list, reading);
    reading.reads += 1;
    return (kept, at) => {
      reading.reads -= 1;
      if (reading.reads === 0) this.reading.delete(list);
      if (!kept) return { news: [], again: false };
      if (at === null || connection !== this.connection) {
        this.whole.delete(list);
        return { news: [], again: reading.news.length > 0 };
      }
      this.whole.set(list, at);
      return { news: reading.news.filter((news) => news.at > at), again: false };
    };
  }
}

/** The threads of a workspace with one changed, added or taken out, the newest change first, as Catervas gives them. */
export function joinThread<T extends { sessionId: string; lastActiveAt: number }>(threads: readonly T[], { id, row }: News<T>): T[] {
  const others = threads.filter((each) => each.sessionId !== id);
  if (!row) return others;
  const place = others.findIndex((each) => each.lastActiveAt <= row.lastActiveAt);
  others.splice(place < 0 ? others.length : place, 0, row);
  return others;
}

/** The threads of an agent with one changed, or null when one came or went. The list then decides which one is open. */
export function joinSession<T extends { id: string }>(sessions: readonly T[] | null, { id, row }: News<T>): T[] | null {
  if (!sessions) return null;
  const known = sessions.some((each) => each.id === id);
  if (known !== (row !== null)) return null;
  return sessions.map((each) => (each.id === id && row ? row : each));
}
