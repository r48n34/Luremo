import { useEffect } from "react";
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
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !resolving) {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss, resolving]);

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
      <div className="modal-card conflict-modal-card">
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
            <span className="conflict-batch-label">Apply to all {conflicts.length} files:</span>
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
                disabled={resolving}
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

              <div className="decision-diff-grid">
                <div>
                  <div className="form-label conflict-col-label">
                    <span>This Device (Local)</span>
                    <span className="conflict-col-meta">{countLines(item.localContent)} lines</span>
                  </div>
                  <div className="decision-diff-box">{item.localContent.slice(0, 600)}</div>
                </div>
                <div>
                  <div className="form-label conflict-col-label">
                    <span>GitHub (Cloud)</span>
                    <span className="conflict-col-meta">{countLines(item.remoteContent)} lines</span>
                  </div>
                  <div className="decision-diff-box">{item.remoteContent.slice(0, 600)}</div>
                </div>
              </div>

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
