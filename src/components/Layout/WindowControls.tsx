import { useEffect, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { localWindowControlsSide, type WindowControlsSide } from "../../lib/platform";

const INTERACTIVE_SELECTOR =
  "button, a, input, select, textarea, [role='button'], [role='switch'], [role='tab'], [role='menuitem']";

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR));
}

export function handleTitleBarMouseDown(e: ReactMouseEvent<HTMLElement>) {
  if (e.button !== 0 || e.detail !== 1) return;
  if (isInteractiveTarget(e.target)) return;
  void getCurrentWindow()
    .startDragging()
    .catch(() => undefined);
}

export function handleTitleBarDoubleClick(e: ReactMouseEvent<HTMLElement>) {
  if (e.button !== 0) return;
  if (isInteractiveTarget(e.target)) return;
  void getCurrentWindow()
    .toggleMaximize()
    .catch(() => undefined);
}

export interface WindowControlsProps {
  side?: WindowControlsSide;
  showMinimize?: boolean;
  showMaximize?: boolean;
  onClose?: () => void;
  closeLabel?: string;
  closeTitle?: string;
}

export function WindowControls({
  side = localWindowControlsSide,
  showMinimize = true,
  showMaximize = true,
  onClose,
  closeLabel = "Close window",
  closeTitle = "Close",
}: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false);
  const [focused, setFocused] = useState(() =>
    typeof document === "undefined" ? true : document.hasFocus(),
  );

  useEffect(() => {
    const win = getCurrentWindow();
    let active = true;
    let unlisten: (() => void) | undefined;

    const sync = () => {
      void win
        .isMaximized()
        .then((val) => {
          if (active) setMaximized(val);
        })
        .catch(() => undefined);
    };

    if (showMaximize) {
      sync();
      void win
        .onResized(sync)
        .then((fn) => {
          if (active) unlisten = fn;
          else fn();
        })
        .catch(() => undefined);
    }

    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);

    return () => {
      active = false;
      unlisten?.();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [showMaximize]);

  const win = () => getCurrentWindow();
  const handleClose = () => {
    if (onClose) onClose();
    else void win().close();
  };

  if (side === "left") {
    return (
      <div
        className="win-controls"
        data-side="left"
        data-focused={focused ? "true" : "false"}
        role="group"
        aria-label="Window controls"
      >
        <button
          type="button"
          className="win-btn-mac win-btn-mac-close"
          aria-label={closeLabel}
          title={closeTitle}
          onClick={handleClose}
        >
          <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
            <path
              d="M1.8 1.8l4.4 4.4M6.2 1.8L1.8 6.2"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        </button>

        {showMinimize && (
          <button
            type="button"
            className="win-btn-mac win-btn-mac-min"
            aria-label="Minimize window"
            title="Minimize"
            onClick={() => void win().minimize()}
          >
            <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
              <path
                d="M1.4 4h5.2"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        {showMaximize && (
          <button
            type="button"
            className="win-btn-mac win-btn-mac-max"
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={maximized ? "Restore" : "Maximize"}
            onClick={() => void win().toggleMaximize()}
          >
            {maximized ? (
              <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                <path d="M4.4 3.6V1.2L6.8 3.6Z" />
                <path d="M3.6 4.4v2.4L1.2 4.4Z" />
              </svg>
            ) : (
              <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                <path d="M4.2 1.2h2.6v2.6Z" />
                <path d="M3.8 6.8H1.2V4.2Z" />
              </svg>
            )}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="win-controls"
      data-side="right"
      role="group"
      aria-label="Window controls"
    >
      {showMinimize && (
        <button
          type="button"
          className="win-btn"
          aria-label="Minimize window"
          title="Minimize"
          onClick={() => void win().minimize()}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1 5h8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
        </button>
      )}

      {showMaximize && (
        <button
          type="button"
          className="win-btn"
          aria-label={maximized ? "Restore window" : "Maximize window"}
          title={maximized ? "Restore" : "Maximize"}
          onClick={() => void win().toggleMaximize()}
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <rect
                x="1.2"
                y="2.8"
                width="6"
                height="6"
                rx="0.6"
                stroke="currentColor"
                strokeWidth="1.05"
              />
              <path
                d="M3.2 2.8V1.8c0-.33.27-.6.6-.6h4.4c.33 0 .6.27.6.6v4.4c0 .33-.27.6-.6.6H7.2"
                stroke="currentColor"
                strokeWidth="1.05"
              />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <rect
                x="1.2"
                y="1.2"
                width="7.6"
                height="7.6"
                rx="0.7"
                stroke="currentColor"
                strokeWidth="1.05"
              />
            </svg>
          )}
        </button>
      )}

      <button
        type="button"
        className="win-btn win-btn-close"
        aria-label={closeLabel}
        title={closeTitle}
        onClick={handleClose}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M1.5 1.5l7 7M8.5 1.5l-7 7"
            stroke="currentColor"
            strokeWidth="1.15"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
