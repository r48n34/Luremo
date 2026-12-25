import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Trash2 } from "lucide-react";

interface TerminalRemoveConfirmModalProps {
  title: string;
  description: string;
  targetName: string;
  targetDetail: string;
  targetIcon: ReactNode;
  confirmLabel: string;
  returnFocus?: HTMLElement | null;
  onCancel: () => void;
  onConfirm: () => void;
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function TerminalRemoveConfirmModal({
  title,
  description,
  targetName,
  targetDetail,
  targetIcon,
  confirmLabel,
  returnFocus,
  onCancel,
  onConfirm,
}: TerminalRemoveConfirmModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(returnFocus ?? null);
  const onCancelRef = useRef(onCancel);
  const onConfirmRef = useRef(onConfirm);
  onCancelRef.current = onCancel;
  onConfirmRef.current = onConfirm;

  useEffect(() => {
    const fallbackFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusOnClose = returnFocusRef.current ?? fallbackFocus;
    cancelRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => element.getClientRects().length > 0,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (focusOnClose?.isConnected) focusOnClose.focus();
    };
  }, []);

  return createPortal(
    <div
      className="modal-backdrop term-confirm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancelRef.current();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card exit-modal-card term-confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="exit-modal-header">
          <div className="exit-modal-icon term-confirm-icon" aria-hidden="true">
            <AlertTriangle size={18} />
          </div>
          <div className="term-confirm-heading">
            <h2 id={titleId} className="exit-modal-title">
              {title}
            </h2>
            <p id={descriptionId} className="exit-modal-subtitle">
              {description}
            </p>
          </div>
        </div>

        <div className="term-confirm-target">
          <span className="term-confirm-target-icon" aria-hidden="true">
            {targetIcon}
          </span>
          <span className="term-confirm-target-meta">
            <strong className="term-confirm-target-name">{targetName}</strong>
            <small className="term-confirm-target-detail" title={targetDetail}>
              {targetDetail}
            </small>
          </span>
        </div>

        <div className="exit-modal-actions">
          <button
            ref={cancelRef}
            type="button"
            className="aui-btn"
            onClick={() => onCancelRef.current()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-danger term-confirm-danger-btn"
            onClick={() => onConfirmRef.current()}
          >
            <Trash2 size={14} aria-hidden="true" />
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
