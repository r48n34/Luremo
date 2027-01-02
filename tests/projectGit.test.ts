import { expect, test } from "bun:test";
import {
  buildHunkPatch,
  buildSplitRows,
  computeDiffStatPips,
  formatRelativeCommitTime,
  groupRepositories,
  gitStagePaths,
  partitionChangedFiles,
  recordRecentRepo,
  resolveRemoteAction,
  splitRelPath,
} from "../src/lib/projectGit";
import type { GitChangedFile, GitDiffHunk, GitRepoOverview, GitRepoSummary } from "../src/types";

test("unstaging a rename resets both paths and leaves copy sources alone", () => {
  const rename: GitChangedFile = {
    path: "new.md",
    oldPath: "old.md",
    status: "renamed",
    staged: "all",
    indexCode: "R",
    worktreeCode: ".",
    isBinaryHint: false,
  };
  expect(gitStagePaths([rename, rename], false)).toEqual(["new.md", "old.md"]);
  expect(gitStagePaths([rename], true)).toEqual(["new.md"]);
  expect(gitStagePaths([{ ...rename, indexCode: "C" }], false)).toEqual(["new.md"]);
});

const sampleHunk: GitDiffHunk = {
  header: "@@ -10,4 +10,5 @@",
  oldStart: 10,
  oldLines: 4,
  newStart: 10,
  newLines: 5,
  staged: "none",
  lines: [
    { kind: "context", oldLine: 10, newLine: 10, content: "const a = 1;", staged: false },
    { kind: "del", oldLine: 11, newLine: null, content: "const b = 2;", staged: false },
    { kind: "add", oldLine: null, newLine: 11, content: "const b = 20;", staged: false },
    { kind: "add", oldLine: null, newLine: 12, content: "const c = 30;", staged: false },
    { kind: "context", oldLine: 12, newLine: 13, content: "return a + b;", staged: false },
  ],
};

test("buildHunkPatch builds full hunk patch and accurate partial-line patches", () => {
  const full = buildHunkPatch("src/math.ts", sampleHunk);
  expect(full).toContain("--- a/src/math.ts\n+++ b/src/math.ts\n@@ -10,3 +10,4 @@\n");
  expect(full).toContain(
    " const a = 1;\n-const b = 2;\n+const b = 20;\n+const c = 30;\n return a + b;",
  );

  // Only select the first '+' line (index 2); unselected '-' (index 1) stays context,
  // unselected '+' (index 3) is omitted completely.
  const partial = buildHunkPatch("src/math.ts", sampleHunk, new Set([2]));
  expect(partial).toContain("@@ -10,3 +10,4 @@\n");
  expect(partial).toContain(" const b = 2;\n");
  expect(partial).toContain("+const b = 20;\n");
  expect(partial).not.toContain("const c = 30;");

  // Only select the '-' line (index 1); both '+' lines are omitted.
  const delOnly = buildHunkPatch("src/math.ts", sampleHunk, new Set([1]));
  expect(delOnly).toContain("@@ -10,3 +10,2 @@\n");
  expect(delOnly).toContain("-const b = 2;\n");
  expect(delOnly).not.toContain("+const b = 20;");
});

test("buildSplitRows pairs deletions and additions side by side", () => {
  const rows = buildSplitRows(sampleHunk);
  expect(rows.length).toBe(4);
  expect(rows[0].left?.content).toBe("const a = 1;");
  expect(rows[0].right?.content).toBe("const a = 1;");
  expect(rows[1].left?.content).toBe("const b = 2;");
  expect(rows[1].right?.content).toBe("const b = 20;");
  expect(rows[2].left).toBeNull();
  expect(rows[2].right?.content).toBe("const c = 30;");
  expect(rows[3].left?.content).toBe("return a + b;");
});

test("resolveRemoteAction picks GitHub Desktop button states accurately", () => {
  const base: GitRepoOverview = {
    isGitRepo: true,
    gitAvailable: true,
    repoRoot: "D:/repo",
    branch: "main",
    detachedHead: false,
    unbornHead: false,
    upstream: "origin/main",
    ahead: 0,
    behind: 0,
    hasOrigin: true,
    mergeState: "none",
    stashCount: 0,
    lastCommit: null,
  };

  expect(resolveRemoteAction({ ...base, hasOrigin: false }).kind).toBe("none");
  expect(resolveRemoteAction({ ...base, detachedHead: true, upstream: null }).kind).toBe("fetch");
  expect(resolveRemoteAction({ ...base, unbornHead: true, upstream: null }).kind).toBe("fetch");
  expect(resolveRemoteAction({ ...base, upstream: null }).kind).toBe("publish");
  expect(resolveRemoteAction({ ...base, behind: 3 })).toEqual({
    kind: "pull",
    label: "Pull origin",
    count: 3,
  });
  expect(resolveRemoteAction({ ...base, ahead: 2 })).toEqual({
    kind: "push",
    label: "Push origin",
    count: 2,
  });
  expect(resolveRemoteAction(base)).toEqual({
    kind: "fetch",
    label: "Fetch origin",
    count: 0,
  });
});

test("splitRelPath and formatRelativeCommitTime format cleanly", () => {
  expect(splitRelPath("src/components/App.tsx")).toEqual({
    fileName: "App.tsx",
    dirPath: "src/components",
  });
  expect(splitRelPath("README.md")).toEqual({ fileName: "README.md", dirPath: "" });

  expect(formatRelativeCommitTime(1000, 1020)).toBe("just now");
  expect(formatRelativeCommitTime(1000, 1300)).toBe("5m ago");
  expect(formatRelativeCommitTime(1000, 8200)).toBe("2h ago");
  expect(formatRelativeCommitTime(1000, 1000 + 3 * 86400)).toBe("3d ago");
});

test("groupRepositories builds Recent, alphabetical owner groups, Local last, and filters cleanly", () => {
  const repos: GitRepoSummary[] = [
    {
      path: "D:/r/Luremo",
      name: "Luremo",
      isGitRepo: true,
      owner: "r48n34",
      hasRemote: true,
      hasChanges: true,
    },
    {
      path: "D:/r/big",
      name: "big-null.github.io",
      isGitRepo: true,
      owner: "Big-null",
      hasRemote: true,
      hasChanges: false,
    },
    {
      path: "D:/r/local-app",
      name: "local-app",
      isGitRepo: true,
      owner: null,
      hasRemote: false,
      hasChanges: false,
    },
    {
      path: "D:/r/alpha",
      name: "alpha",
      isGitRepo: true,
      owner: "r48n34",
      hasRemote: true,
      hasChanges: false,
    },
  ];

  const grouped = groupRepositories(repos, ["D:/r/local-app", "d:\\r\\luremo"], "");
  expect(grouped.map((g) => g.label)).toEqual(["Recent", "Big-null", "r48n34", "Local"]);
  expect(grouped[0].items.map((i) => i.name)).toEqual(["local-app", "Luremo"]);
  expect(grouped[2].items.map((i) => i.name)).toEqual(["alpha", "Luremo"]);

  const filtered = groupRepositories(repos, ["D:/r/Luremo"], "lure");
  expect(filtered.map((g) => g.label)).toEqual(["r48n34"]);
  expect(filtered[0].items.map((i) => i.name)).toEqual(["Luremo"]);

  expect(recordRecentRepo(["D:/r/alpha", "D:/r/Luremo"], "d:\\r\\luremo\\", 3)).toEqual([
    "d:\\r\\luremo\\",
    "D:/r/alpha",
  ]);
});

test("partitionChangedFiles splits staged/partial from unstaged preserving order", () => {
  expect(partitionChangedFiles([])).toEqual({ staged: [], unstaged: [] });

  const mk = (path: string, staged: GitChangedFile["staged"]): GitChangedFile => ({
    path,
    oldPath: null,
    status: "modified",
    staged,
    indexCode: staged === "none" ? " " : "M",
    worktreeCode: staged === "all" ? " " : "M",
    isBinaryHint: false,
  });

  const files = [
    mk("a.ts", "none"),
    mk("b.ts", "all"),
    mk("c.ts", "partial"),
    mk("d.ts", "none"),
    mk("e.ts", "all"),
  ];

  const { staged, unstaged } = partitionChangedFiles(files);
  expect(staged.map((f) => f.path)).toEqual(["b.ts", "c.ts", "e.ts"]);
  expect(unstaged.map((f) => f.path)).toEqual(["a.ts", "d.ts"]);
});

test("computeDiffStatPips computes balanced, skewed, and tiny stat pips", () => {
  expect(computeDiffStatPips(0, 0)).toEqual({ addPips: 0, delPips: 0, neutralPips: 5 });
  expect(computeDiffStatPips(10, 0)).toEqual({ addPips: 5, delPips: 0, neutralPips: 0 });
  expect(computeDiffStatPips(0, 4)).toEqual({ addPips: 0, delPips: 4, neutralPips: 1 });
  expect(computeDiffStatPips(1, 0)).toEqual({ addPips: 1, delPips: 0, neutralPips: 4 });
  expect(computeDiffStatPips(1, 1)).toEqual({ addPips: 1, delPips: 1, neutralPips: 3 });
  expect(computeDiffStatPips(10, 10)).toEqual({ addPips: 3, delPips: 2, neutralPips: 0 });
  // Heavily skewed still guarantees at least 1 pip for the non-zero minority side.
  expect(computeDiffStatPips(100, 1)).toEqual({ addPips: 4, delPips: 1, neutralPips: 0 });
  expect(computeDiffStatPips(1, 100)).toEqual({ addPips: 1, delPips: 4, neutralPips: 0 });
  // Single-pip budget picks the larger side.
  expect(computeDiffStatPips(5, 2, 1)).toEqual({ addPips: 1, delPips: 0, neutralPips: 0 });
  expect(computeDiffStatPips(1, 4, 1)).toEqual({ addPips: 0, delPips: 1, neutralPips: 0 });
});
