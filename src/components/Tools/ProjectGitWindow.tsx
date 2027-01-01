import "../../styles/app.css";
import "../../styles/git.css";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLook } from "../../lib/appearance";
import { useAppOpacity } from "../../lib/opacity";
import { api } from "../../lib/tauri";
import { pathBaseName } from "../../lib/workbench";
import { resolveZoomAction, useAppZoom } from "../../lib/zoom";
import type { ThemeMode, ToastMessage } from "../../types";
import { ProjectGitView } from "./ProjectGitView";

interface ProjectGitWindowProps {
  initialRoot: string;
  initialRoots: string[];
}

function mergeRoots(current: string, incoming: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };
  push(current);
  for (const item of incoming) push(item);
  return out;
}

function readStoredExtraRoots(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem("rbox.gitExtraRoots") ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export function ProjectGitWindow({ initialRoot, initialRoots }: ProjectGitWindowProps) {
  const [root, setRoot] = useState(initialRoot);
  const [roots, setRoots] = useState<string[]>(() =>
    mergeRoots(initialRoot, [...initialRoots, ...readStoredExtraRoots()]),
  );
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useLook(theme);
  useAppOpacity();
  const { applyAction: applyZoomAction } = useAppZoom();

  const rootRef = useRef(root);
  rootRef.current = root;

  const toastTimersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
    toastTimersRef.current.add(timer);
  }, []);

  // Load and sync theme + roots once per window lifetime (never re-subscribe on repo switch).
  useEffect(() => {
    let active = true;
    let unlistenTheme: (() => void) | undefined;
    let unlistenRoots: (() => void) | undefined;

    void api
      .getSettings()
      .then((s) => {
        if (active) setTheme(s.theme);
      })
      .catch(() => undefined);

    void listen<ThemeMode>("rbox-theme-updated", (e) => {
      if (active) setTheme(e.payload);
    })
      .then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlistenTheme = fn;
      })
      .catch(() => undefined);

    void listen<string[]>("git-window-roots", (e) => {
      if (!active || !Array.isArray(e.payload)) return;
      setRoots((prev) => mergeRoots(rootRef.current, [...e.payload, ...prev]));
    })
      .then((fn) => {
        if (!active) {
          fn();
          return;
        }
        unlistenRoots = fn;
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unlistenTheme?.();
      unlistenRoots?.();
    };
  }, []);

  // Keep native window title synced to the active repository.
  const repoName = pathBaseName(root) || root || "Repository";
  useEffect(() => {
    const title = `${repoName} — Luremo Git`;
    document.title = title;
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => undefined);
  }, [repoName]);

  // Support Ctrl/Cmd +/-/0 zoom shortcuts like other standalone Luremo windows.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveZoomAction(e);
      if (!action) return;
      e.preventDefault();
      applyZoomAction(action);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyZoomAction]);

  const handleOpenFile = useCallback(
    (repoRoot: string, relPath: string) => {
      const sep = repoRoot.includes("\\") ? "\\" : "/";
      const full = `${repoRoot.replace(/[\\/]+$/, "")}${sep}${relPath.replace(/\//g, sep)}`;
      void api.openCodeEditorWindow(full).catch((err) => notify("error", String(err)));
    },
    [notify],
  );

  const handleOpenCodeEditor = useCallback(
    (path: string) => {
      void api.openCodeEditorWindow(path).catch((err) => notify("error", String(err)));
    },
    [notify],
  );

  const handleOpenTerminal = useCallback(
    (path: string) => {
      void api.openMainTerminalForRoot(path).catch((err) => notify("error", String(err)));
    },
    [notify],
  );

  const handleAddRoot = useCallback((nextPath: string) => {
    const trimmed = nextPath.trim();
    if (!trimmed) return;
    setRoots((prev) => mergeRoots(trimmed, prev));
    try {
      const updated = mergeRoots(trimmed, readStoredExtraRoots());
      localStorage.setItem("rbox.gitExtraRoots", JSON.stringify(updated));
    } catch {
      // Ignore storage errors
    }
    setRoot(trimmed);
  }, []);

  return (
    <div className="git-window-shell">
      <div className="git-window-body">
        <ProjectGitView
          key={root}
          root={root}
          roots={roots}
          standalone
          onSelectRoot={(next) => {
            setRoot(next);
            setRoots((prev) => mergeRoots(next, prev));
          }}
          onAddRoot={handleAddRoot}
          onOpenFile={handleOpenFile}
          onOpenCodeEditor={handleOpenCodeEditor}
          onOpenTerminal={handleOpenTerminal}
          onNotify={notify}
        />
      </div>

      {toasts.length > 0 && (
        <div className="toast-stack" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`} role="status">
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
