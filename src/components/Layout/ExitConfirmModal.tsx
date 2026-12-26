import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CloudUpload, FileText, Save, Settings } from "lucide-react";
import type { ExitPendingSummary } from "../../lib/exitGuard";

interface ExitConfirmModalProps {
  pending: ExitPendingSummary;
  saving: boolean;
  error: string | null;
  onSaveAndExit: (alsoSync: boolean) => void;
  onExitWithoutSaving: () => void;
  onCancel: () => void;
}

export function ExitConfirmModal({
  pending,
  saving,
  error,
  onSaveAndExit,
  onExitWithoutSaving,
  onCancel,
}: ExitConfirmModalProps) {
  const [alsoSync, setAlsoSync] = useState(pending.unsyncedChanges > 0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setAlsoSync(pending.unsyncedChanges > 0);
  }, [pending.unsyncedChanges]);

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape" && !saving) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [onCancel, saving]);

  const previewNotes = pending.unsavedNotes.slice(0, 5);
  const extraNotes = Math.max(0, pending.unsavedNotes.length - previewNotes.length);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exit-confirm-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onCancel();
      }}
    >
      <div ref={dialogRef} tabIndex={-1} className="modal-card exit-modal-card">
        <div className="exit-modal-header">
          <div className="exit-modal-icon" aria-hidden="true">
            <AlertTriangle size={18} />
          </div>
          <div>
            <h2 id="exit-confirm-title" className="exit-modal-title">
              Unsaved changes before exit
            </h2>
            <p className="exit-modal-subtitle">
              Some notes or settings have updates that are not saved yet. Save all changes before
              leaving Luremo?
            </p>
          </div>
        </div>

        {pending.syncNotice && <p role="status">{pending.syncNotice}</p>}
        <ul className="exit-pending-list">
          {pending.unsavedNotes.length > 0 && (
            <li className="exit-pending-item">
              <FileText size={14} className="exit-pending-icon" />
              <div className="exit-pending-body">
                <strong>
                  {pending.unsavedNotes.length}{" "}
                  {pending.unsavedNotes.length === 1 ? "unsaved note" : "unsaved notes"}
                </strong>
                <div className="exit-pending-detail">
                  {previewNotes
                    .map((n) => (n.failed ? `${n.name} (save failed)` : n.name))
                    .join(", ")}
                  {extraNotes > 0 ? ` +${extraNotes} more` : ""}
                </div>
              </div>
            </li>
          )}

          {pending.settingsPending && (
            <li className="exit-pending-item">
              <Settings size={14} className="exit-pending-icon" />
              <div className="exit-pending-body">
                <strong>
                  {pending.settingsFailed ? "Settings failed to save" : "Settings still saving"}
                </strong>
                <div className="exit-pending-detail">
                  {pending.settingsFailed
                    ? "Retry saving your latest settings before closing."
                    : "Wait for pending settings writes to finish."}
                </div>
              </div>
            </li>
          )}

          {pending.unsyncedChanges > 0 && (
            <li className="exit-pending-item">
              <CloudUpload size={14} className="exit-pending-icon" />
              <div className="exit-pending-body">
                <strong>
                  {pending.unsyncedChanges}{" "}
                  {pending.unsyncedChanges === 1 ? "local change" : "local changes"} not yet synced
                  to GitHub
                </strong>
                <div className="exit-pending-detail">
                  Notes or settings updated since your last cloud sync.
                </div>
              </div>
            </li>
          )}
        </ul>

        {pending.unsyncedChanges > 0 && (
          <label className="exit-sync-toggle">
            <input
              type="checkbox"
              checked={alsoSync}
              disabled={saving}
              onChange={(e) => setAlsoSync(e.target.checked)}
            />
            <span>Also sync local changes to GitHub before closing</span>
          </label>
        )}

        {error && (
          <div className="exit-modal-error" role="alert">
            {error}
          </div>
        )}

        <div className="exit-modal-actions">
          <button type="button" className="aui-btn" disabled={saving} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="aui-btn exit-discard-btn"
            disabled={saving}
            onClick={onExitWithoutSaving}
          >
            Exit without saving
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-primary"
            disabled={saving}
            onClick={() => onSaveAndExit(alsoSync)}
          >
            <Save size={14} />
            {saving ? "Saving..." : "Save all & exit"}
          </button>
        </div>
      </div>
    </div>
  );
}
