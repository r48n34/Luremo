import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, HelpCircle, Pencil, Trash2 } from "lucide-react";
import {
  getActiveDialog,
  resolveActiveDialog,
  subscribeDialogs,
  type ActiveDialogRequest,
} from "../../lib/dialogs";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

function DialogModal({ request }: { request: ActiveDialogRequest }) {
  const titleId = useId();
  const messageId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [promptValue, setPromptValue] = useState(
    request.kind === "prompt" ? (request.options.defaultValue ?? "") : "",
  );

  const dismiss = () => {
    resolveActiveDialog(request.kind === "confirm" ? false : null);
  };

  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (request.kind === "prompt") {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (request.options.tone === "default") {
      confirmRef.current?.focus();
    } else {
      cancelRef.current?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismissRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.getClientRects().length > 0,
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
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [request]);

  if (request.kind === "prompt") {
    const { title, message, label, placeholder, confirmLabel = "Save", cancelLabel = "Cancel" } =
      request.options;
    return createPortal(
      <div
        className="modal-backdrop term-confirm-backdrop dialog-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="modal-card exit-modal-card term-confirm-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={message ? messageId : undefined}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              resolveActiveDialog(promptValue);
            }}
          >
            <div className="exit-modal-header">
              <div className="exit-modal-icon dialog-icon-default" aria-hidden="true">
                <Pencil size={17} />
              </div>
              <div className="term-confirm-heading">
                <h2 id={titleId} className="exit-modal-title">
                  {title}
                </h2>
                {message && (
                  <p id={messageId} className="exit-modal-subtitle dialog-message">
                    {message}
                  </p>
                )}
              </div>
            </div>

            <div className="dialog-prompt-field">
              {label && (
                <label htmlFor={inputId} className="dialog-prompt-label">
                  {label}
                </label>
              )}
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                className="aui-input dialog-prompt-input"
                placeholder={placeholder}
                value={promptValue}
                onChange={(e) => setPromptValue(e.target.value)}
              />
            </div>

            <div className="exit-modal-actions">
              <button ref={cancelRef} type="button" className="aui-btn" onClick={dismiss}>
                {cancelLabel}
              </button>
              <button ref={confirmRef} type="submit" className="aui-btn aui-btn-primary">
                {confirmLabel}
              </button>
            </div>
          </form>
        </div>
      </div>,
      document.body,
    );
  }

  const {
    title,
    message,
    confirmLabel = "Confirm",
    cancelLabel = "Cancel",
    tone = "default",
  } = request.options;

  return createPortal(
    <div
      className="modal-backdrop term-confirm-backdrop dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card exit-modal-card term-confirm-modal"
        role={tone === "danger" || tone === "warning" ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
      >
        <div className="exit-modal-header">
          <div
            className={`exit-modal-icon ${
              tone === "danger"
                ? "term-confirm-icon"
                : tone === "warning"
                  ? "dialog-icon-warning"
                  : "dialog-icon-default"
            }`}
            aria-hidden="true"
          >
            {tone === "danger" || tone === "warning" ? (
              <AlertTriangle size={18} />
            ) : (
              <HelpCircle size={18} />
            )}
          </div>
          <div className="term-confirm-heading">
            <h2 id={titleId} className="exit-modal-title">
              {title}
            </h2>
            <p id={messageId} className="exit-modal-subtitle dialog-message">
              {message}
            </p>
          </div>
        </div>

        <div className="exit-modal-actions">
          <button ref={cancelRef} type="button" className="aui-btn" onClick={dismiss}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`aui-btn ${
              tone === "danger"
                ? "aui-btn-danger term-confirm-danger-btn"
                : "aui-btn-primary"
            }`}
            onClick={() => resolveActiveDialog(true)}
          >
            {tone === "danger" && <Trash2 size={14} aria-hidden="true" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function DialogHost() {
  const [active, setActive] = useState<ActiveDialogRequest | null>(() => getActiveDialog());

  useEffect(() => {
    setActive(getActiveDialog());
    return subscribeDialogs(() => {
      setActive(getActiveDialog());
    });
  }, []);

  if (!active) return null;
  return <DialogModal key={active.id} request={active} />;
}
