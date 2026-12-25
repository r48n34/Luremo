export interface SearchMatch {
  start: number;
  length: number;
}

export function literalPattern(query: string, matchCase: boolean) {
  return new RegExp(query.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&"), matchCase ? "gu" : "giu");
}
export function findMatches(text: string, query: string, matchCase: boolean): SearchMatch[] {
  if (!query) return [];
  const pattern = literalPattern(query, matchCase);
  return Array.from(text.matchAll(pattern), (m) => ({
    start: m.index,
    length: m[0].length,
  }));
}

export function findRanges(text: string, query: string, matchCase: boolean) {
  return findMatches(text, query, matchCase).map((m) => m.start);
}

export function replaceMatches(text: string, matches: SearchMatch[], replacement: string) {
  let start = 0;
  const chunks: string[] = [];
  for (const match of matches) {
    if (match.start < start || match.length < 0) continue;
    chunks.push(text.slice(start, match.start), replacement);
    start = match.start + match.length;
  }
  chunks.push(text.slice(start));
  return chunks.join("");
}

export function replaceRanges(
  text: string,
  positions: number[],
  length: number,
  replacement: string,
) {
  return replaceMatches(
    text,
    positions.map((start) => ({ start, length })),
    replacement,
  );
}
