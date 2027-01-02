import { useEffect, useMemo, useState } from "react";
import {
  Columns2,
  ExternalLink,
  FileText,
  Loader2,
  RotateCcw,
  Rows2,
} from "lucide-react";
import {
  buildHunkPatch,
  buildSplitRows,
  computeDiffStatPips,
  gitStatusBadge,
  splitRelPath,
} from "../../lib/projectGit";
import type { GitDiffHunk, GitFileDiff, GitImageDiff } from "../../types";

interface ProjectGitDiffViewProps {
  diff: GitFileDiff | null;
  imageDiff: GitImageDiff | null;
  loading: boolean;
  error: string;
  mode: "working" | "history";
  ignoreWhitespace: boolean;
  onToggleIgnoreWhitespace: () => void;
  onApplyPatch?: (patch: string, cached: boolean, reverse: boolean) => Promise<void>;
  onDiscardFile?: (path: string) => Promise<void>;
  onOpenFile?: (path: string) => void;
}

export function ProjectGitDiffView({
  diff,
  imageDiff,
  loading,
  error,
  mode,
  ignoreWhitespace,
  onToggleIgnoreWhitespace,
  onApplyPatch,
  onDiscardFile,
  onOpenFile,
}: ProjectGitDiffViewProps) {
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  const [imageMode, setImageMode] = useState<"two-up" | "swipe">("two-up");
  const [swipePct, setSwipePct] = useState(50);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmDiscardHunk, setConfirmDiscardHunk] = useState<number | null>(null);
  const [busyHunk, setBusyHunk] = useState<number | null>(null);
  const [discardingFile, setDiscardingFile] = useState(false);

  useEffect(() => {
    setConfirmDiscard(false);
    setConfirmDiscardHunk(null);
  }, [diff?.path, mode]);

  const splitRowsByHunk = useMemo(
    () => (diff && layout === "split" ? diff.hunks.map((h) => buildSplitRows(h)) : []),
    [diff, layout],
  );

  if (loading && !diff) {
    return (
      <div className="git-empty-state">
        <Loader2 size={20} className="spin" aria-hidden="true" />
        <span>Loading diff…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="git-empty-state">
        <h2>Could not load diff</h2>
        <p>{error}</p>
      </div>
    );
  }

  if (!diff) {
    return (
      <div className="git-empty-state">
        <FileText size={28} strokeWidth={1.5} aria-hidden="true" />
        <h2>Select a file to inspect changes</h2>
        <p>
          {mode === "working"
            ? "Choose a modified file from the navigator to review hunks, toggle individual lines, or discard changes."
            : "Pick a commit from the timeline and select a file to inspect what changed."}
        </p>
      </div>
    );
  }

  const badge = gitStatusBadge(diff.status);
  const isUntracked = diff.status === "untracked";
  const canPartialStage =
    mode === "working" && !isUntracked && !ignoreWhitespace && Boolean(onApplyPatch);
  const { fileName, dirPath } = splitRelPath(diff.path);
  const pips = computeDiffStatPips(diff.additions, diff.deletions, 5);

  const handleToggleHunk = async (hunk: GitDiffHunk, hunkIndex: number) => {
    if (!onApplyPatch) return;
    setBusyHunk(hunkIndex);
    try {
      const isStaged = hunk.staged === "all";
      const patch = buildHunkPatch(diff.path, hunk);
      await onApplyPatch(patch, true, isStaged);
    } finally {
      setBusyHunk(null);
    }
  };

  const handleDiscardHunk = async (hunk: GitDiffHunk, hunkIndex: number) => {
    if (!onApplyPatch) return;
    setBusyHunk(hunkIndex);
    try {
      const patch = buildHunkPatch(diff.path, hunk);
      await onApplyPatch(patch, hunk.staged === "all", true);
    } finally {
      setBusyHunk(null);
    }
  };

  const handleToggleLine = async (hunk: GitDiffHunk, hunkIndex: number, lineIndex: number) => {
    if (!onApplyPatch) return;
    setBusyHunk(hunkIndex);
    try {
      const selected = new Set([lineIndex]);
      const isStaged = hunk.staged === "all";
      const patch = buildHunkPatch(diff.path, hunk, selected);
      await onApplyPatch(patch, true, isStaged);
    } finally {
      setBusyHunk(null);
    }
  };

  return (
    <div className="git-diff-stage">
      <div className="git-diff-head">
        <div className="git-diff-path-group">
          <span className={`git-status-glyph is-${diff.status}`} title={badge.label}>
            {badge.glyph}
          </span>
          <span className="git-diff-path" title={diff.path}>
            {diff.oldPath ? (
              <>
                <span className="git-diff-path-dir">{diff.oldPath} → </span>
                <strong className="git-diff-path-name">{diff.path}</strong>
              </>
            ) : (
              <>
                {dirPath && <span className="git-diff-path-dir">{dirPath} / </span>}
                <strong className="git-diff-path-name">{fileName}</strong>
              </>
            )}
          </span>
          {!diff.isBinary && !diff.isTooLarge && (
            <span className="git-diff-stats" aria-label={`+${diff.additions} -${diff.deletions}`}>
              {diff.additions > 0 && <span className="is-add">+{diff.additions}</span>}
              {diff.deletions > 0 && <span className="is-del">−{diff.deletions}</span>}
              <span className="git-stat-pips" aria-hidden="true">
                {Array.from({ length: pips.addPips }).map((_, idx) => (
                  <span key={`a-${idx}`} className="git-stat-pip is-add" />
                ))}
                {Array.from({ length: pips.delPips }).map((_, idx) => (
                  <span key={`d-${idx}`} className="git-stat-pip is-del" />
                ))}
                {Array.from({ length: pips.neutralPips }).map((_, idx) => (
                  <span key={`n-${idx}`} className="git-stat-pip is-neutral" />
                ))}
              </span>
            </span>
          )}
          {loading && <Loader2 size={12} className="spin" aria-hidden="true" />}
        </div>

        <div className="git-diff-tools">
          {!diff.isImage && !diff.isBinary && (
            <>
              <div className="segmented" role="group" aria-label="Diff layout">
                <button
                  type="button"
                  className={`segmented-btn ${layout === "unified" ? "is-active" : ""}`}
                  aria-pressed={layout === "unified"}
                  title="Unified diff"
                  onClick={() => setLayout("unified")}
                >
                  <Rows2 size={12} aria-hidden="true" /> Unified
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${layout === "split" ? "is-active" : ""}`}
                  aria-pressed={layout === "split"}
                  title="Split side-by-side diff"
                  onClick={() => setLayout("split")}
                >
                  <Columns2 size={12} aria-hidden="true" /> Split
                </button>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={ignoreWhitespace}
                className={`monitor-toggle-chip ${ignoreWhitespace ? "is-on" : ""}`}
                onClick={onToggleIgnoreWhitespace}
                title="Ignore whitespace changes"
              >
                Ignore WS
              </button>
            </>
          )}
          {onOpenFile && diff.status !== "deleted" && (
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              title="Open file preview"
              onClick={() => onOpenFile(diff.path)}
            >
              <ExternalLink size={12} aria-hidden="true" /> Open
            </button>
          )}
          {mode === "working" && onDiscardFile && !confirmDiscard && (
            <button
              type="button"
              className="aui-btn aui-btn-sm aui-btn-danger"
              disabled={discardingFile}
              onClick={() => setConfirmDiscard(true)}
            >
              {discardingFile ? (
                <>
                  <Loader2 size={12} className="spin" aria-hidden="true" /> Discarding…
                </>
              ) : (
                <>
                  <RotateCcw size={12} aria-hidden="true" /> Discard
                </>
              )}
            </button>
          )}
          {mode === "working" && onDiscardFile && confirmDiscard && (
            <>
              <button
                type="button"
                className="aui-btn aui-btn-sm aui-btn-danger"
                disabled={discardingFile}
                onClick={() => {
                  setConfirmDiscard(false);
                  setDiscardingFile(true);
                  void onDiscardFile(diff.path).finally(() => setDiscardingFile(false));
                }}
              >
                {discardingFile ? (
                  <>
                    <Loader2 size={12} className="spin" aria-hidden="true" /> Discarding…
                  </>
                ) : (
                  "Confirm discard"
                )}
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                onClick={() => setConfirmDiscard(false)}
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </div>

      {diff.isTooLarge ? (
        <div className="git-empty-state">
          <h2>Diff is too large to display</h2>
          <p>This change exceeds the 512 KiB / 5,000-line safety limit.</p>
        </div>
      ) : diff.isImage ? (
        <div className="git-diff-scroll">
          <div className="git-image-diff">
            {imageDiff?.beforeBase64 && imageDiff?.afterBase64 && (
              <div className="segmented" role="group" aria-label="Image diff mode">
                <button
                  type="button"
                  className={`segmented-btn ${imageMode === "two-up" ? "is-active" : ""}`}
                  onClick={() => setImageMode("two-up")}
                >
                  2-Up
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${imageMode === "swipe" ? "is-active" : ""}`}
                  onClick={() => setImageMode("swipe")}
                >
                  Swipe
                </button>
              </div>
            )}

            {imageMode === "swipe" && imageDiff?.beforeBase64 && imageDiff?.afterBase64 ? (
              <>
                <div className="git-image-swipe">
                  <img
                    src={`data:${imageDiff.mimeType};base64,${imageDiff.beforeBase64}`}
                    alt="Before"
                  />
                  <div
                    className="git-image-swipe-overlay"
                    style={{ clipPath: `inset(0 ${100 - swipePct}% 0 0)` }}
                  >
                    <img
                      src={`data:${imageDiff.mimeType};base64,${imageDiff.afterBase64}`}
                      alt="After"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={swipePct}
                  aria-label="Compare before and after"
                  style={{ width: 260 }}
                  onChange={(e) => setSwipePct(Number(e.target.value))}
                />
              </>
            ) : (
              <div className="git-image-two-up">
                <div className="git-image-card">
                  <small>Before</small>
                  {imageDiff?.beforeBase64 ? (
                    <img
                      src={`data:${imageDiff.mimeType};base64,${imageDiff.beforeBase64}`}
                      alt="Before"
                    />
                  ) : (
                    <span>No previous image</span>
                  )}
                </div>
                <div className="git-image-card">
                  <small>After</small>
                  {imageDiff?.afterBase64 ? (
                    <img
                      src={`data:${imageDiff.mimeType};base64,${imageDiff.afterBase64}`}
                      alt="After"
                    />
                  ) : (
                    <span>Image deleted</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : diff.isBinary ? (
        <div className="git-empty-state">
          <h2>Binary file changed</h2>
          <p>Inline text diff is not available for binary files.</p>
        </div>
      ) : diff.hunks.length === 0 ? (
        <div className="git-empty-state">
          <h2>No textual differences</h2>
          <p>Only metadata, permissions, or whitespace may have changed.</p>
        </div>
      ) : (
        <div className="git-diff-scroll">
          <div className="git-hunk-stack">
            {diff.hunks.map((hunk, hunkIdx) => {
              const isStaged = hunk.staged === "all";
              const busy = busyHunk === hunkIdx;
              const splitRows = layout === "split" ? (splitRowsByHunk[hunkIdx] ?? []) : [];
              return (
                <div className="git-hunk" key={`${hunkIdx}-${hunk.header}`}>
                  <div className="git-hunk-head">
                    <span className="git-hunk-range">
                      <span className="git-hunk-header-text">{hunk.header}</span>
                      {mode === "working" && !isUntracked && (
                        <span className={`git-hunk-state ${isStaged ? "is-staged" : ""}`}>
                          {isStaged ? "Staged" : "Unstaged"}
                        </span>
                      )}
                    </span>
                    {canPartialStage ? (
                      <div className="git-hunk-actions">
                        <button
                          type="button"
                          className="git-hunk-btn"
                          disabled={busy}
                          onClick={() => void handleToggleHunk(hunk, hunkIdx)}
                        >
                          {busy && <Loader2 size={11} className="spin" aria-hidden="true" />}
                          {isStaged ? "Unstage hunk" : "Stage hunk"}
                        </button>
                        {!isStaged &&
                          (confirmDiscardHunk === hunkIdx ? (
                            <>
                              <button
                                type="button"
                                className="git-hunk-btn is-danger"
                                disabled={busy}
                                onClick={() => {
                                  setConfirmDiscardHunk(null);
                                  void handleDiscardHunk(hunk, hunkIdx);
                                }}
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                className="git-hunk-btn"
                                disabled={busy}
                                onClick={() => setConfirmDiscardHunk(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="git-hunk-btn is-danger"
                              disabled={busy}
                              onClick={() => setConfirmDiscardHunk(hunkIdx)}
                            >
                              Discard hunk
                            </button>
                          ))}
                      </div>
                    ) : (
                      mode === "working" &&
                      !isUntracked &&
                      ignoreWhitespace && (
                        <span className="git-hunk-hint">
                          Disable Ignore WS to stage or discard hunks/lines
                        </span>
                      )
                    )}
                  </div>

                  <div className="git-hunk-table-wrap">
                    {layout === "unified" ? (
                      <table className="git-diff-table">
                        <tbody>
                          {hunk.lines.map((line, lineIdx) => {
                            const rowCls =
                              line.kind === "add"
                                ? "is-add"
                                : line.kind === "del"
                                  ? "is-del"
                                  : "";
                            const sign =
                              line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
                            return (
                              <tr className={`git-diff-line ${rowCls}`} key={lineIdx}>
                                <td
                                  className={`col-gutter ${
                                    canPartialStage && line.kind !== "context" && !busy
                                      ? "is-clickable"
                                      : ""
                                  }`}
                                  onClick={() => {
                                    if (canPartialStage && line.kind !== "context" && !busy) {
                                      void handleToggleLine(hunk, hunkIdx, lineIdx);
                                    }
                                  }}
                                >
                                  {canPartialStage && line.kind !== "context" && (
                                    <input
                                      type="checkbox"
                                      className="git-line-check"
                                      checked={line.staged}
                                      disabled={busy}
                                      aria-label={
                                        line.staged ? "Unstage this line" : "Stage this line"
                                      }
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() =>
                                        void handleToggleLine(hunk, hunkIdx, lineIdx)
                                      }
                                    />
                                  )}
                                </td>
                                <td className="col-ln">{line.oldLine ?? ""}</td>
                                <td className="col-ln">{line.newLine ?? ""}</td>
                                <td className="col-code">
                                  <span className="git-diff-sign">{sign}</span>
                                  {line.content}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <table className="git-split-table">
                        <tbody>
                          {splitRows.map((row, rowIdx) => {
                            const leftCanToggle =
                              canPartialStage &&
                              row.left?.kind === "del" &&
                              row.leftIndex !== null;
                            const rightCanToggle =
                              canPartialStage &&
                              row.right?.kind === "add" &&
                              row.rightIndex !== null;
                            return (
                              <tr key={rowIdx}>
                                {canPartialStage && (
                                  <td
                                    className={`git-split-gutter git-split-cell ${
                                      row.left?.kind === "del"
                                        ? "is-del"
                                        : row.left
                                          ? ""
                                          : "is-empty"
                                    } ${leftCanToggle && !busy ? "is-clickable" : ""}`}
                                    onClick={() => {
                                      if (leftCanToggle && !busy && row.leftIndex !== null) {
                                        void handleToggleLine(hunk, hunkIdx, row.leftIndex);
                                      }
                                    }}
                                  >
                                    {leftCanToggle && (
                                      <input
                                        type="checkbox"
                                        className="git-line-check"
                                        checked={row.left!.staged}
                                        disabled={busy}
                                        aria-label={
                                          row.left!.staged
                                            ? "Unstage this line"
                                            : "Stage this line"
                                        }
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={() =>
                                          void handleToggleLine(hunk, hunkIdx, row.leftIndex!)
                                        }
                                      />
                                    )}
                                  </td>
                                )}
                                <td
                                  className={`git-split-ln git-split-cell ${
                                    row.left?.kind === "del"
                                      ? "is-del"
                                      : row.left
                                        ? ""
                                        : "is-empty"
                                  }`}
                                >
                                  {row.left?.oldLine ?? ""}
                                </td>
                                <td
                                  className={`git-split-code git-split-cell ${
                                    row.left?.kind === "del"
                                      ? "is-del"
                                      : row.left
                                        ? ""
                                        : "is-empty"
                                  }`}
                                >
                                  {row.left ? (
                                    <>
                                      <span className="git-diff-sign">
                                        {row.left.kind === "del" ? "−" : " "}
                                      </span>
                                      {row.left.content}
                                    </>
                                  ) : null}
                                </td>
                                {canPartialStage && (
                                  <td
                                    className={`git-split-gutter git-split-cell ${
                                      row.right?.kind === "add"
                                        ? "is-add"
                                        : row.right
                                          ? ""
                                          : "is-empty"
                                    } ${rightCanToggle && !busy ? "is-clickable" : ""}`}
                                    onClick={() => {
                                      if (rightCanToggle && !busy && row.rightIndex !== null) {
                                        void handleToggleLine(hunk, hunkIdx, row.rightIndex);
                                      }
                                    }}
                                  >
                                    {rightCanToggle && (
                                      <input
                                        type="checkbox"
                                        className="git-line-check"
                                        checked={row.right!.staged}
                                        disabled={busy}
                                        aria-label={
                                          row.right!.staged
                                            ? "Unstage this line"
                                            : "Stage this line"
                                        }
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={() =>
                                          void handleToggleLine(hunk, hunkIdx, row.rightIndex!)
                                        }
                                      />
                                    )}
                                  </td>
                                )}
                                <td
                                  className={`git-split-ln git-split-cell ${
                                    row.right?.kind === "add"
                                      ? "is-add"
                                      : row.right
                                        ? ""
                                        : "is-empty"
                                  }`}
                                >
                                  {row.right?.newLine ?? ""}
                                </td>
                                <td
                                  className={`git-split-code git-split-cell ${
                                    row.right?.kind === "add"
                                      ? "is-add"
                                      : row.right
                                        ? ""
                                        : "is-empty"
                                  }`}
                                >
                                  {row.right ? (
                                    <>
                                      <span className="git-diff-sign">
                                        {row.right.kind === "add" ? "+" : " "}
                                      </span>
                                      {row.right.content}
                                    </>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
