import React, { Component, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import "./styles/affect-tokens.css";
import "./styles/app.css";
import "./styles/tools.css";

// Suppress the WebView menu even while a window is loading. Component and
// document handlers get first refusal as the event bubbles up to window.
window.addEventListener("contextmenu", (event) => event.preventDefault());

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

const injectedWindow = (window as { __RBOX_WINDOW__?: string }).__RBOX_WINDOW__;
const queryParams = new URLSearchParams(window.location.search);
const queryWindow = queryParams.get("window");
const isPillPanel = injectedWindow === "pill-panel";
const isPillWindow = injectedWindow === "pill" || queryWindow === "pill";
const isScratchpadWindow = injectedWindow === "scratchpad" || queryWindow === "scratchpad";
const isEditorWindow = injectedWindow === "editor" || queryWindow === "editor";
const isGitWindow = injectedWindow === "git" || queryWindow === "git";
const isPinWindow = injectedWindow === "pin" || queryWindow === "pin";
const isScreenshotToastWindow =
  injectedWindow === "screenshot-toast" || queryWindow === "screenshot-toast";
const isScreenRecorderWindow =
  injectedWindow === "screen-recorder" || queryWindow === "screen-recorder";
const injectedEditorRoot = (window as { __RBOX_EDITOR_ROOT__?: string }).__RBOX_EDITOR_ROOT__;
const injectedEditorFiles = (window as { __RBOX_EDITOR_FILES__?: unknown }).__RBOX_EDITOR_FILES__;
const queryEditorRoot = queryParams.get("root");
const editorRoot = injectedEditorRoot || queryEditorRoot || "";
const editorInitialFiles = Array.isArray(injectedEditorFiles)
  ? injectedEditorFiles.filter((p): p is string => typeof p === "string" && p.length > 0)
  : [];
const injectedGitRoot = (window as { __RBOX_GIT_ROOT__?: string }).__RBOX_GIT_ROOT__;
const injectedGitRoots = (window as { __RBOX_GIT_ROOTS__?: unknown }).__RBOX_GIT_ROOTS__;
const gitRoot = injectedGitRoot || queryParams.get("root") || "";
const gitInitialRoots = Array.isArray(injectedGitRoots)
  ? injectedGitRoots.filter((p): p is string => typeof p === "string" && p.length > 0)
  : [];
const injectedPinId = (window as { __RBOX_PIN_ID__?: string }).__RBOX_PIN_ID__;
const pinId = injectedPinId || queryParams.get("pinId") || "";

if (isPillWindow || isPillPanel) {
  document.documentElement.classList.add("is-pill-window");
}
if (isPinWindow || isScreenshotToastWindow || isScreenRecorderWindow) {
  document.documentElement.classList.add("is-screenshot-aux-window");
}

const injectedNote = (window as { __RBOX_NOTE_PATH__?: string }).__RBOX_NOTE_PATH__;
const queryNote = queryParams.get("note");
const detachedNotePath = injectedNote || queryNote || null;

// Resolve only this window's module before the first React commit. Mounting an
// empty Suspense boundary here can delay the first useful frame.
async function loadWindow() {
  if (isPillPanel) {
    const { PillPanelWindow } = await import("./components/Pill/PillPanelWindow");
    return <PillPanelWindow />;
  }
  if (isPillWindow) {
    const { DesktopPill } = await import("./components/Pill/DesktopPill");
    return <DesktopPill />;
  }
  if (isScratchpadWindow) {
    const { ScratchpadWindow } = await import("./components/Scratchpad/ScratchpadWindow");
    return <ScratchpadWindow />;
  }
  if (isPinWindow) {
    const { PinnedScreenshotWindow } =
      await import("./components/Screenshot/PinnedScreenshotWindow");
    return <PinnedScreenshotWindow pinId={pinId} />;
  }
  if (isScreenshotToastWindow) {
    const { ScreenshotToastWindow } = await import("./components/Screenshot/ScreenshotToastWindow");
    return <ScreenshotToastWindow />;
  }
  if (isScreenRecorderWindow) {
    const { ScreenRecorderBarWindow } =
      await import("./components/Screenshot/ScreenRecorderBarWindow");
    return <ScreenRecorderBarWindow />;
  }
  if (isEditorWindow) {
    const { CodeEditorWindow } = await import("./components/CodeEditor/CodeEditorWindow");
    return <CodeEditorWindow root={editorRoot} initialFiles={editorInitialFiles} />;
  }
  if (isGitWindow) {
    const { ProjectGitWindow } = await import("./components/Tools/ProjectGitWindow");
    return <ProjectGitWindow initialRoot={gitRoot} initialRoots={gitInitialRoots} />;
  }
  if (detachedNotePath) {
    const { DetachedNoteWindow } = await import("./components/Notes/DetachedNoteWindow");
    return <DetachedNoteWindow notePath={detachedNotePath} />;
  }
  const { App } = await import("./App");
  return <App />;
}

const root = ReactDOM.createRoot(document.getElementById("root")!);
void loadWindow().then(
  (view) =>
    root.render(
      <React.StrictMode>
        <AppErrorBoundary>{view}</AppErrorBoundary>
      </React.StrictMode>,
    ),
  (error) =>
    root.render(
      <div role="alert">
        Could not load Luremo. {String(error)}{" "}
        <button onClick={() => window.location.reload()}>Reload</button>
      </div>,
    ),
);
