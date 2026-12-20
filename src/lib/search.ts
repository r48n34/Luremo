export function findRanges(text: string, query: string, matchCase: boolean) {
  if (!query) return [];
  const pattern = new RegExp(
    query.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&"),
    matchCase ? "gu" : "giu",
  );
  return Array.from(text.matchAll(pattern), (m) => m.index);
}
export function replaceRanges(
  text: string,
  positions: number[],
  length: number,
  replacement: string,
) {
  let start = 0;
  const chunks: string[] = [];
  for (const index of positions) {
    chunks.push(text.slice(start, index), replacement);
    start = index + length;
  }
  chunks.push(text.slice(start));
  return chunks.join("");
}
