export interface FuzzyResult<T> {
  item: T;
  score: number;
}

const BOUNDARY_RE = /[\s/\\_-]/;

/**
 * Lightweight, allocation-minimal fuzzy matcher prioritizing prefix matches,
 * word boundary hits, and contiguous character runs.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();

  // A long consecutive run in a near match can score above any fixed bonus.
  if (t === q) return Number.MAX_SAFE_INTEGER;
  if (t.startsWith(q)) return Math.max(1, 600 - (t.length - q.length));

  const subIdx = t.indexOf(q);
  if (subIdx !== -1) {
    const boundaryBonus = subIdx === 0 || BOUNDARY_RE.test(t[subIdx - 1]) ? 120 : 0;
    return Math.max(1, 350 + boundaryBonus - subIdx * 2);
  }

  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive++;
      const boundary = ti === 0 || BOUNDARY_RE.test(t[ti - 1]) ? 18 : 0;
      score += 10 + consecutive * 7 + boundary;
      qi++;
    } else {
      consecutive = 0;
    }
  }

  return qi === q.length ? Math.max(1, score - t.length * 0.25) : 0;
}

export function fuzzyFilter<T>(items: T[], query: string, getText: (item: T) => string): T[] {
  const trimmed = query.trim();
  if (!trimmed) return items;

  const scored: FuzzyResult<T>[] = [];
  for (const item of items) {
    const score = fuzzyScore(trimmed, getText(item));
    if (score > 0) {
      scored.push({ item, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((r) => r.item);
}
