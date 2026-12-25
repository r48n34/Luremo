import React, { Component, lazy, Suspense, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import "./styles/affect-tokens.css";
import "./styles/app.css";
import "./styles/tools.css";
import "./styles/pill.css";
import "./styles/code-editor.css";
import "./styles/screenshot.css";

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 24,
            fontFamily: "system-ui, sans-serif",
            color: "var(--aui-ink, #ededed)",
            background: "var(--aui-canvas, #101012)",
            minHeight: "100vh",
          }}
        >
          <h2 style={{ margin: "0 0 8px", fontSize: 16 }}>Something went wrong</h2>
          <p style={{ margin: "0 0 16px", fontSize: 13, opacity: 0.8 }}>
            {this.state.error.message}
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const App = lazy(() => import("./App").then((m) => ({ default: m.App })));
const DetachedNoteWindow = lazy(() =>
  import("./components/Notes/DetachedNoteWindow").then((m) => ({ default: m.DetachedNoteWindow })),
);
const DesktopPill = lazy(() =>
  import("./components/Pill/DesktopPill").then((m) => ({ default: m.DesktopPill })),
);
const ScratchpadWindow = lazy(() =>
  import("./components/Scratchpad/ScratchpadWindow").then((m) => ({
    default: m.ScratchpadWindow,
  })),
);
const CodeEditorWindow = lazy(() =>
  import("./components/CodeEditor/CodeEditorWindow").then((m) => ({
    default: m.CodeEditorWindow,
  })),
);
const PinnedScreenshotWindow = lazy(() =>
  import("./components/Screenshot/PinnedScreenshotWindow").then((m) => ({
    default: m.PinnedScreenshotWindow,
  })),
);
const ScreenshotToastWindow = lazy(() =>
  import("./components/Screenshot/ScreenshotToastWindow").then((m) => ({
    default: m.ScreenshotToastWindow,
  })),
);

const injectedWindow = (window as { __RBOX_WINDOW__?: string }).__RBOX_WINDOW__;
const queryParams = new URLSearchParams(window.location.search);
const queryWindow = queryParams.get("window");
const isPillWindow = injectedWindow === "pill" || queryWindow === "pill";
const isScratchpadWindow = injectedWindow === "scratchpad" || queryWindow === "scratchpad";
const isEditorWindow = injectedWindow === "editor" || queryWindow === "editor";
const isPinWindow = injectedWindow === "pin" || queryWindow === "pin";
const isScreenshotToastWindow =
  injectedWindow === "screenshot-toast" || queryWindow === "screenshot-toast";
const injectedEditorRoot = (window as { __RBOX_EDITOR_ROOT__?: string }).__RBOX_EDITOR_ROOT__;
const queryEditorRoot = queryParams.get("root");
const editorRoot = injectedEditorRoot || queryEditorRoot || "";
const injectedPinId = (window as { __RBOX_PIN_ID__?: string }).__RBOX_PIN_ID__;
const pinId = injectedPinId || queryParams.get("pinId") || "";

if (isPillWindow) {
  document.documentElement.classList.add("is-pill-window");
}
if (isPinWindow || isScreenshotToastWindow) {
  document.documentElement.classList.add("is-screenshot-aux-window");
}

const injectedNote = (window as { __RBOX_NOTE_PATH__?: string }).__RBOX_NOTE_PATH__;
const queryNote = queryParams.get("note");
const detachedNotePath = injectedNote || queryNote || null;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <Suspense fallback={null}>
        {isPillWindow ? (
          <DesktopPill />
        ) : isScratchpadWindow ? (
          <ScratchpadWindow />
        ) : isPinWindow ? (
          <PinnedScreenshotWindow pinId={pinId} />
        ) : isScreenshotToastWindow ? (
          <ScreenshotToastWindow />
        ) : isEditorWindow ? (
          <CodeEditorWindow root={editorRoot} />
        ) : detachedNotePath ? (
          <DetachedNoteWindow notePath={detachedNotePath} />
        ) : (
          <App />
        )}
      </Suspense>
    </AppErrorBoundary>
  </React.StrictMode>,
);
