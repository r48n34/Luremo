import { useEffect, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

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

export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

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

    sync();
    void win
      .onResized(sync)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const win = () => getCurrentWindow();

  return (
    <div className="win-controls" role="group" aria-label="Window controls">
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

      <button
        type="button"
        className="win-btn win-btn-close"
        aria-label="Close window"
        title="Close"
        onClick={() => void win().close()}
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
