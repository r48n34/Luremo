import type {
  GitChangedFile,
  GitDiffHunk,
  GitDiffLine,
  GitFileStatus,
  GitRepoOverview,
  GitRepoSummary,
} from "../types";

export interface SplitDiffRow {
  left: GitDiffLine | null;
  leftIndex: number | null;
  right: GitDiffLine | null;
  rightIndex: number | null;
}

export function splitRelPath(relPath: string): { fileName: string; dirPath: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return { fileName: normalized, dirPath: "" };
  return {
    fileName: normalized.slice(idx + 1),
    dirPath: normalized.slice(0, idx),
  };
}

// Git represents an indexed rename as a deletion and an addition. Reset
// both paths together, but never unstage the source of a copy.
export function gitStagePaths(files: GitChangedFile[], stage: boolean): string[] {
  const paths = new Set<string>();
  for (const file of files) {
    paths.add(file.path);
    if (!stage && file.indexCode === "R" && file.oldPath) paths.add(file.oldPath);
  }
  return [...paths];
}

export function gitStatusBadge(status: GitFileStatus): { glyph: string; label: string } {
  switch (status) {
    case "added":
      return { glyph: "+", label: "Added" };
    case "deleted":
      return { glyph: "−", label: "Deleted" };
    case "renamed":
      return { glyph: "R", label: "Renamed" };
    case "untracked":
      return { glyph: "?", label: "Untracked" };
    case "conflicted":
      return { glyph: "!", label: "Conflict" };
    default:
      return { glyph: "M", label: "Modified" };
  }
}

export type RemoteActionKind = "publish" | "pull" | "push" | "fetch" | "none";

export function resolveRemoteAction(overview: GitRepoOverview | null): {
  kind: RemoteActionKind;
  label: string;
  count: number;
} {
  if (!overview || !overview.isGitRepo) {
    return { kind: "none", label: "Fetch origin", count: 0 };
  }
  if (!overview.hasOrigin) {
    return { kind: "none", label: "No remote", count: 0 };
  }
  if (overview.detachedHead) {
    return { kind: "fetch", label: "Fetch origin", count: 0 };
  }
  if (!overview.upstream && !overview.unbornHead) {
    return { kind: "publish", label: "Publish branch", count: 0 };
  }
  if (overview.behind > 0) {
    return { kind: "pull", label: "Pull origin", count: overview.behind };
  }
  if (overview.ahead > 0) {
    return { kind: "push", label: "Push origin", count: overview.ahead };
  }
  return { kind: "fetch", label: "Fetch origin", count: 0 };
}

export function formatRelativeCommitTime(
  unixSecs: number,
  nowSecs = Math.floor(Date.now() / 1000),
): string {
  if (!Number.isFinite(unixSecs) || unixSecs <= 0) return "";
  const delta = Math.max(0, nowSecs - unixSecs);
  if (delta < 60) return "just now";
  const mins = Math.floor(delta / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

/**
 * Builds a valid unified diff patch for applying an entire hunk or a subset
 * of its `+`/`-` line indices via `git apply --unidiff-zero`.
 *
 * - For `stage` / `discard`: applies against the pre-image (oldStart -> newStart).
 *   Unselected `+` lines are omitted; unselected `-` lines become context (` `).
 * - For `unstage`: applies in reverse against the index (`--cached --reverse`).
 *   Using the same pre-image rule on the staged hunk and invoking with `reverse: true`
 *   cleanly removes only the selected lines from the index!
 */
export function buildHunkPatch(
  relPath: string,
  hunk: GitDiffHunk,
  selectedIndices?: ReadonlySet<number>,
): string {
  const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const outLines: string[] = [];
  let oldCount = 0;
  let newCount = 0;

  hunk.lines.forEach((line, idx) => {
    const selected = selectedIndices ? selectedIndices.has(idx) : true;
    if (line.kind === "context") {
      outLines.push(` ${line.content}`);
      oldCount += 1;
      newCount += 1;
    } else if (line.kind === "add") {
      if (selected) {
        outLines.push(`+${line.content}`);
        newCount += 1;
      }
      // Unselected '+' is omitted so it isn't part of the patch.
    } else {
      // line.kind === "del"
      if (selected) {
        outLines.push(`-${line.content}`);
        oldCount += 1;
      } else {
        outLines.push(` ${line.content}`);
        oldCount += 1;
        newCount += 1;
      }
    }
  });

  const oldStart = oldCount === 0 && hunk.oldStart === 0 ? 0 : hunk.oldStart;
  const newStart = newCount === 0 && hunk.newStart === 0 ? 0 : hunk.newStart;
  const header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;

  return [`--- a/${clean}`, `+++ b/${clean}`, header, ...outLines, ""].join("\n");
}

function normalizeRepoKey(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function recordRecentRepo(recent: readonly string[], path: string, limit = 5): string[] {
  const trimmed = path.trim();
  if (!trimmed) return [...recent].slice(0, limit);
  const key = normalizeRepoKey(trimmed);
  const filtered = recent.filter((p) => normalizeRepoKey(p) !== key);
  return [trimmed, ...filtered].slice(0, limit);
}

export interface GitRepoGroup {
  label: string;
  items: GitRepoSummary[];
}

export function groupRepositories(
  summaries: readonly GitRepoSummary[],
  recentPaths: readonly string[],
  query: string,
): GitRepoGroup[] {
  const q = query.trim().toLowerCase();
  const matches = q
    ? summaries.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.owner?.toLowerCase().includes(q) ?? false) ||
          s.path.toLowerCase().includes(q),
      )
    : summaries;

  const groups: GitRepoGroup[] = [];

  if (!q && recentPaths.length > 0) {
    const byKey = new Map<string, GitRepoSummary>();
    for (const s of summaries) byKey.set(normalizeRepoKey(s.path), s);
    const recentItems: GitRepoSummary[] = [];
    const seen = new Set<string>();
    for (const rp of recentPaths) {
      const k = normalizeRepoKey(rp);
      if (seen.has(k)) continue;
      const found = byKey.get(k);
      if (found) {
        seen.add(k);
        recentItems.push(found);
        if (recentItems.length >= 4) break;
      }
    }
    if (recentItems.length > 0) {
      groups.push({ label: "Recent", items: recentItems });
    }
  }

  const bucketMap = new Map<string, GitRepoSummary[]>();
  for (const s of matches) {
    const ownerLabel = s.owner?.trim() || "Local";
    const list = bucketMap.get(ownerLabel);
    if (list) list.push(s);
    else bucketMap.set(ownerLabel, [s]);
  }

  const ownerLabels = [...bucketMap.keys()].sort((a, b) => {
    if (a === "Local" && b !== "Local") return 1;
    if (b === "Local" && a !== "Local") return -1;
    return a.toLowerCase().localeCompare(b.toLowerCase());
  });

  for (const label of ownerLabels) {
    const items = bucketMap.get(label)!;
    items.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    groups.push({ label, items });
  }

  return groups;
}

/**
 * Converts a hunk into paired side-by-side rows for Split diff mode.
 */
export function buildSplitRows(hunk: GitDiffHunk): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;
  const lines = hunk.lines;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "context") {
      rows.push({ left: line, leftIndex: i, right: line, rightIndex: i });
      i += 1;
      continue;
    }
    const dels: { line: GitDiffLine; idx: number }[] = [];
    const adds: { line: GitDiffLine; idx: number }[] = [];
    while (i < lines.length && lines[i].kind === "del") {
      dels.push({ line: lines[i], idx: i });
      i += 1;
    }
    while (i < lines.length && lines[i].kind === "add") {
      adds.push({ line: lines[i], idx: i });
      i += 1;
    }
    const max = Math.max(dels.length, adds.length);
    for (let k = 0; k < max; k += 1) {
      rows.push({
        left: dels[k]?.line ?? null,
        leftIndex: dels[k]?.idx ?? null,
        right: adds[k]?.line ?? null,
        rightIndex: adds[k]?.idx ?? null,
      });
    }
  }
  return rows;
}

/**
 * Splits changed files into staged (including partially staged) and unstaged
 * buckets while preserving input order.
 */
export function partitionChangedFiles(files: readonly GitChangedFile[]): {
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
} {
  const staged: GitChangedFile[] = [];
  const unstaged: GitChangedFile[] = [];
  for (const file of files) {
    if (file.staged === "all" || file.staged === "partial") {
      staged.push(file);
    } else {
      unstaged.push(file);
    }
  }
  return { staged, unstaged };
}

/**
 * Computes compact visual diff stat pip counts (default 5 pips total).
 * Always sums to `maxPips`. Ensures at least 1 pip for any non-zero side
 * when there are at least 2 active pips.
 */
export function computeDiffStatPips(
  additions: number,
  deletions: number,
  maxPips = 5,
): { addPips: number; delPips: number; neutralPips: number } {
  const safeMax = Math.max(0, Math.floor(maxPips));
  const add = Math.max(0, additions);
  const del = Math.max(0, deletions);
  const total = add + del;
  if (safeMax === 0 || total <= 0) {
    return { addPips: 0, delPips: 0, neutralPips: safeMax };
  }

  const active = Math.min(safeMax, total);
  if (active === 1) {
    const addPips = add >= del ? 1 : 0;
    const delPips = add >= del ? 0 : 1;
    return { addPips, delPips, neutralPips: safeMax - 1 };
  }

  let addPips: number;
  let delPips: number;
  if (add === 0) {
    addPips = 0;
    delPips = active;
  } else if (del === 0) {
    addPips = active;
    delPips = 0;
  } else {
    addPips = Math.round((add / total) * active);
    addPips = Math.max(1, Math.min(active - 1, addPips));
    delPips = active - addPips;
  }

  return {
    addPips,
    delPips,
    neutralPips: safeMax - addPips - delPips,
  };
}
