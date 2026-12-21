import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import type { ConflictItem, ConflictResolution } from "../../types";

interface ConflictResolverModalProps {
  conflicts: ConflictItem[];
  resolving: boolean;
  onResolveOne: (item: ConflictItem, resolution: ConflictResolution) => void;
  onResolveAll: (resolution: "keepLocal" | "keepRemote") => void;
  onOpenSyncPanel: () => void;
  onDismiss: () => void;
}

function countLines(text: string): number {
  return text ? text.split(/\r?\n/).length : 0;
}

export function ConflictResolverModal({
  conflicts,
  resolving,
  onResolveOne,
  onResolveAll,
  onOpenSyncPanel,
  onDismiss,
}: ConflictResolverModalProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (conflicts.length === 0) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape" && !resolving) {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [conflicts.length > 0, onDismiss, resolving]);

  if (conflicts.length === 0) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !resolving) onDismiss();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card conflict-modal-card"
      >
        <div className="exit-modal-header">
          <div className="exit-modal-icon" aria-hidden="true">
            <AlertTriangle size={18} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="conflict-modal-title" className="exit-modal-title">
              {conflicts.length} sync {conflicts.length === 1 ? "conflict" : "conflicts"} found
            </h2>
            <p className="exit-modal-subtitle">
              These files changed both on this device and on GitHub. Choose which version to keep for each file.
            </p>
          </div>
        </div>

        {conflicts.length > 1 && (
          <div className="conflict-batch-bar">
            <span className="conflict-batch-label">
              {conflicts.some((c) => c.repoPath === "settings/terminal-profiles.json")
                ? "Apply to all eligible files (Terminal Profiles require individual review):"
                : `Apply to all ${conflicts.length} files:`}
            </span>
            <div className="conflict-batch-actions">
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                disabled={resolving}
                onClick={() => onResolveAll("keepLocal")}
              >
                Use Local for All
              </button>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                disabled={
                  resolving ||
                  conflicts.every((c) => c.repoPath === "settings/terminal-profiles.json")
                }
                onClick={() => onResolveAll("keepRemote")}
              >
                Use Cloud for All
              </button>
            </div>
          </div>
        )}

        <div className="conflict-modal-list">
          {conflicts.map((item) => (
            <div key={item.repoPath} className="decision-card conflict-modal-item">
              <div className="conflict-item-header">
                <strong>{item.displayName}</strong>
                <span className="conflict-item-path">{item.repoPath}</span>
              </div>

              {item.repoPath === "settings/terminal-profiles.json" && (
                <div className="token-kind-hint is-warn" role="alert">
                  <AlertTriangle size={13} />
                  <span>
                    Review all commands, working directories, and environment variables before accepting. Newly added or changed profiles will require confirmation before running.
                  </span>
                </div>
              )}

              <div className="decision-diff-grid">
                <div>
                  <div className="form-label conflict-col-label">
                    <span>This Device (Local)</span>
                    <span className="conflict-col-meta">{countLines(item.localContent)} lines</span>
                  </div>
                  <div className="decision-diff-box">
                    {expanded.has(item.repoPath) || item.localContent.length <= 600
                      ? item.localContent
                      : `${item.localContent.slice(0, 600)}\n… (showing first 600 of ${item.localContent.length} chars)`}
                  </div>
                </div>
                <div>
                  <div className="form-label conflict-col-label">
                    <span>GitHub (Cloud)</span>
                    <span className="conflict-col-meta">{countLines(item.remoteContent)} lines</span>
                  </div>
                  <div className="decision-diff-box">
                    {item.repoPath === "settings/terminal-profiles.json" ||
                    expanded.has(item.repoPath) ||
                    item.remoteContent.length <= 600
                      ? item.remoteContent
                      : `${item.remoteContent.slice(0, 600)}\n… (showing first 600 of ${item.remoteContent.length} chars)`}
                  </div>
                </div>
              </div>
              {(item.localContent.length > 600 || item.remoteContent.length > 600) && (
                <div>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.repoPath)) next.delete(item.repoPath);
                        else next.add(item.repoPath);
                        return next;
                      })
                    }
                  >
                    {expanded.has(item.repoPath) ? "Show preview" : "Show full content"}
                  </button>
                </div>
              )}

              <div className="conflict-item-actions">
                <button
                  type="button"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={resolving}
                  onClick={() => onResolveOne(item, "keepLocal")}
                >
                  Keep Local
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={resolving}
                  onClick={() => onResolveOne(item, "keepRemote")}
                >
                  Use Cloud
                </button>
                {item.repoPath.startsWith("notes/") && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    disabled={resolving}
                    onClick={() => onResolveOne(item, "keepBoth")}
                  >
                    Keep Both
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="exit-modal-actions">
          <button
            type="button"
            className="aui-btn"
            disabled={resolving}
            onClick={onOpenSyncPanel}
          >
            <ExternalLink size={13} />
            Open GitHub Sync
          </button>
          <button
            type="button"
            className="aui-btn"
            disabled={resolving}
            onClick={onDismiss}
          >
            Decide later
          </button>
        </div>
      </div>
    </div>
  );
}
