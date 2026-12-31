import type { GitDiffHunk, GitDiffLine, GitFileStatus, GitRepoOverview } from "../types";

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

export function formatRelativeCommitTime(unixSecs: number, nowSecs = Math.floor(Date.now() / 1000)): string {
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

  return [
    `--- a/${clean}`,
    `+++ b/${clean}`,
    header,
    ...outLines,
    "",
  ].join("\n");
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
