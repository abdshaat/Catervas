/*
 * Which guides and lessons fit the words of a request, so that the note on a conversation's first message can put them
 * first. Plain words and counts, with no AI model: Catervas provides none, and a person's own key is never spent on it.
 *
 * It only orders what the note shows. Whatever it leaves out stays in list_guides, search_pages and the notes, because
 * words alone miss a guide that says the same thing in other words. In a replay of 211 recorded conversations, a list
 * ordered only by words held fewer of the guides that agents then opened (57 %) than one ordered by the last read
 * (84 %), and the last read with the three best matches in front held the most (87 %).
 */

/** Words that say nothing about the subject of a request. */
const COMMON = new Set(
  ("the a an and or of to in on for is are be it its this that these those with as i you we they he she my your our me us can do does did not no from by at so if " +
    "all any some more most please want need would should could will may like make made sure also have has had was were use used using when where what which who how why " +
    "guide guides page pages agent agents work working task tasks new now then there here just only about into out up get give let one two see").split(" "),
);

/** A word without its common English ending, so that "release", "releases" and "releasing" are one word. */
function stem(word: string): string {
  for (const ending of ["ations", "ation", "ings", "ing", "ies", "ers", "ed", "es", "er", "s"]) {
    if (word.endsWith(ending) && word.length - ending.length >= 4) return word.slice(0, -ending.length);
  }
  // "release" is one word with "releases", which lost its "es".
  return word.endsWith("e") && word.length >= 5 ? word.slice(0, -1) : word;
}

/** The words of a text that can say what it is about, in order, each without its ending. */
export function subjectWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}][\p{L}\p{N}]+/gu) ?? []).filter((word) => !COMMON.has(word)).map(stem);
}

/** Fewer words than this about a subject are a greeting or a title, so the next paragraph still belongs to the start. */
const START_WORDS = 4;

/**
 * What a request is about, and the rest of it. People say first what the work is, and then how to do it, which tests to
 * run or whom to ask; words of that second part led to files and guides of other subjects. A command to run and a block
 * of code say nothing about the subject.
 */
export function startOf(request: string): { start: string; rest: string } {
  const said = request.replace(/^[ \t]*(```|~~~)[^]*?^[ \t]*\1/gm, " ").replace(/`[^`\n]*\s-{1,2}\w[^`\n]*`/g, " ").trim();
  const paragraphs = said.split(/\n\s*\n/);
  let to = 1;
  while (to < paragraphs.length && new Set(subjectWords(paragraphs.slice(0, to).join(" "))).size < START_WORDS) to += 1;
  return { start: paragraphs.slice(0, to).join("\n\n"), rest: paragraphs.slice(to).join("\n\n") };
}

/** The most characters of a request that are read: its start says what it is about. */
const REQUEST_READ = 2_000;

/**
 * How well each text fits a request, in the order of the texts. A word counts more when fewer of the texts hold it,
 * and at most twice in one text. 0 means that the text shares no word with the request.
 */
export function fitScores(request: string, texts: readonly string[]): number[] {
  const wanted = new Set(subjectWords(request.slice(0, REQUEST_READ)));
  if (wanted.size === 0) return texts.map(() => 0);
  const counted = texts.map((text) => {
    const counts = new Map<string, number>();
    for (const word of subjectWords(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    return counts;
  });
  const holders = new Map<string, number>();
  for (const counts of counted) for (const word of counts.keys()) if (wanted.has(word)) holders.set(word, (holders.get(word) ?? 0) + 1);
  return counted.map((counts) => {
    let score = 0;
    for (const [word, held] of holders) score += Math.log(1 + texts.length / held) * Math.min(2, counts.get(word) ?? 0);
    return score;
  });
}

/** The places of the best texts for a request, the best first: at most `most`, and only those that reach `least`. */
export function bestFits(request: string, texts: readonly string[], most: number, least: number): number[] {
  return fitScores(request, texts)
    .map((score, at) => ({ score, at }))
    .filter((each) => each.score >= least)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, most)
    .map((each) => each.at);
}
