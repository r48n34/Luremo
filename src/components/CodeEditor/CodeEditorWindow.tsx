import "../../styles/app.css";
import "../../styles/tools.css";
import "../../styles/code-editor.css";
import { lazy, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CodeDocument, gotoLine, type FileTarget } from "../../lib/codeDocument";
import {
  editorPath,
  fileKey,
  snippetOffset,
  quickLocation,
  rememberFile,
  sameFile,
  scratchLanguage,
} from "../../lib/editorActions";
import { CodeSurface, formatSelection, type Tool } from "./CodeSurface";
import { useDocuments } from "./useDocuments";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  FolderOpen,
  Save,
  Braces,
  Replace,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Columns2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FileImage,
  FileText,
  FolderTree,
  GitCommitHorizontal,
  ListTree,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  Plus,
  RefreshCw,
  Rows2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  WrapText,
  X,
} from "lucide-react";
import {
  handleTitleBarDoubleClick,
  handleTitleBarMouseDown,
  WindowControls,
} from "../Layout/WindowControls";
import { ProjectFileTree } from "../Tools/ProjectFileTree";
import { AppContextMenu } from "../Layout/AppContextMenu";

import { useLook } from "../../lib/appearance";
import { useAppOpacity } from "../../lib/opacity";
import { localWindowControlsSide } from "../../lib/platform";
import { extractCodeOutline, type OutlineSymbol } from "../../lib/codeOutline";
import { cachedPreview, PreviewReads, retainEntries } from "../../lib/editorPreviews";
import { fuzzyScore } from "../../lib/fuzzy";
import { api, pendingProjectIndex } from "../../lib/tauri";
import { pathBaseName } from "../../lib/workbench";
import { resolveZoomAction, useAppZoom } from "../../lib/zoom";
import type {
  EnvComparison,
  ProjectFilePreview,
  ProjectGitBlameLine,
  ProjectGlobalSearchResult,
  ProjectMediaPreview,
  ProjectTextMatch,
  ThemeMode,
  ToastMessage,
} from "../../types";

const CodeEditorTerminal = lazy(() =>
  import("./CodeEditorTerminal").then((m) => ({ default: m.CodeEditorTerminal })),
);

type EditorFile = ProjectFilePreview & FileTarget & { reason: string | null };
interface CodeEditorWindowProps {
  root: string;
  initialFiles?: string[];
}

interface EditorTab {
  id: string;
  relPath: string;
  name: string;
  kind: "file" | "env";
  targetLine?: number;
  targetCol?: number;
  targetQuery?: string;
  jumpSeq: number;
  scratch?: boolean;
}

type SidebarMode = "files" | "search" | "outline";
type SearchScope = "all" | "files" | "content";
type PaneId = "primary" | "secondary";
type SplitDir = "right" | "down" | null;

interface EditorPaneState {
  id: PaneId;
  tabs: EditorTab[];
  activeTabId: string;
}

interface TabDragState {
  sourcePane: PaneId;
  tab: EditorTab;
  x: number;
  y: number;
}

interface TabDropTarget {
  paneId: PaneId;
  tabId: string | null;
  position: "before" | "after" | "append";
}

const TAB_DRAG_THRESHOLD_PX = 4;

function readStoredRatio(key: string, fallback: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw >= 0.2 && raw <= 0.8 ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredRatio(key: string, value: number) {
  try {
    localStorage.setItem(key, value.toFixed(4));
  } catch {
    // Ignore storage errors
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function initialsForFolder(name: string): string {
  const parts = name.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "PR";
}

function fileNameOf(relPath: string): string {
  const idx = Math.max(relPath.lastIndexOf("/"), relPath.lastIndexOf("\\"));
  return idx >= 0 ? relPath.slice(idx + 1) : relPath;
}

type MediaFileKind = "image" | "svg" | "pdf" | null;

function detectMediaFileKind(relPath: string): MediaFileKind {
  const name = fileNameOf(relPath);
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "svg") return "svg";
  if (
    ext === "png" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "webp" ||
    ext === "gif" ||
    ext === "bmp" ||
    ext === "ico" ||
    ext === "tif" ||
    ext === "tiff" ||
    ext === "avif"
  ) {
    return "image";
  }
  return null;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const ImageViewer = memo(function ImageViewer({
  media,
  zoom,
  onToggleFit,
  onDimensions,
}: {
  media: ProjectMediaPreview;
  zoom: number | "fit";
  onToggleFit: () => void;
  onDimensions: (dims: { width: number; height: number } | null) => void;
}) {
  const src = useMemo(
    () => `data:${media.mimeType};base64,${media.dataBase64}`,
    [media.dataBase64, media.mimeType],
  );
  const [dims, setDims] = useState<{ width: number; height: number } | null>(null);
  const onDimensionsRef = useRef(onDimensions);
  onDimensionsRef.current = onDimensions;
  const isFit = zoom === "fit";

  useEffect(() => {
    setDims(null);
    onDimensionsRef.current(null);
  }, [media.relPath]);

  const zoomedStyle =
    !isFit && dims
      ? {
          width: `${Math.max(16, Math.round(dims.width * zoom))}px`,
          height: `${Math.max(16, Math.round(dims.height * zoom))}px`,
          maxWidth: "none",
          maxHeight: "none",
        }
      : !isFit
        ? {
            maxWidth: "none",
            maxHeight: "none",
          }
        : undefined;

  return (
    <div className={`ce-image-stage ${isFit ? "is-fit" : "is-zoomed"}`}>
      <div className="ce-media-checker">
        <img
          src={src}
          alt={fileNameOf(media.relPath)}
          className="ce-image-el"
          style={zoomedStyle}
          onClick={onToggleFit}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              const next = { width: img.naturalWidth, height: img.naturalHeight };
              setDims(next);
              onDimensionsRef.current(next);
            }
          }}
          title={isFit ? "Click to view at actual size" : "Click to fit in window"}
        />
      </div>
    </div>
  );
});

const PdfViewer = memo(function PdfViewer({ media }: { media: ProjectMediaPreview }) {
  const [blobUrl, setBlobUrl] = useState<string>("");
  const [decodeError, setDecodeError] = useState<string>("");

  useEffect(() => {
    setDecodeError("");
    let url = "";
    try {
      const bytes = base64ToUint8Array(media.dataBase64);
      const blob = new Blob([bytes], { type: "application/pdf" });
      url = URL.createObjectURL(blob);
      setBlobUrl(url);
    } catch (err) {
      setBlobUrl("");
      setDecodeError(String(err));
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [media.dataBase64, media.relPath]);

  if (decodeError) {
    return <div className="pfv-state is-error">Could not open PDF: {decodeError}</div>;
  }
  if (!blobUrl) {
    return <div className="pfv-state">Preparing PDF preview…</div>;
  }
  return <iframe className="ce-pdf-frame" src={blobUrl} title={fileNameOf(media.relPath)} />;
});

function readStoredNumber(key: string, fallback: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw > 0 ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredNumber(key: string, value: number) {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Ignore storage errors
  }
}

function renderHighlightedSnippet(text: string, col?: number, matchLen?: number) {
  if (!col || !matchLen || col < 1 || matchLen < 1) return text;
  const start = snippetOffset(text, col);
  const end = snippetOffset(text, col + matchLen);
  if (start >= text.length) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark className="ce-match-mark">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export function CodeEditorWindow({ root, initialFiles }: CodeEditorWindowProps) {
  const folderName = pathBaseName(root) || "Code Editor";
  const openedInitialFilesRef = useRef(false);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [sidebarOpen, setSidebarOpen] = useState(Boolean(root));
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("files");
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredNumber("rbox.editor.sidebarWidth", 272),
  );
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;

  const [showIgnored, setShowIgnored] = useState(false);
  const [collapseSignal, setCollapseSignal] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [envRefreshSeq, setEnvRefreshSeq] = useState(0);

  const [primaryPane, setPrimaryPane] = useState<EditorPaneState>({
    id: "primary",
    tabs: [],
    activeTabId: "",
  });
  const [secondaryPane, setSecondaryPane] = useState<EditorPaneState>({
    id: "secondary",
    tabs: [],
    activeTabId: "",
  });
  const [splitDir, setSplitDir] = useState<SplitDir>(null);
  const [splitRatio, setSplitRatio] = useState(() =>
    readStoredRatio("rbox.editor.splitRatio", 0.5),
  );
  const [activePaneId, setActivePaneId] = useState<PaneId>("primary");
  const [tabDrag, setTabDrag] = useState<TabDragState | null>(null);
  const [tabDropTarget, setTabDropTarget] = useState<TabDropTarget | null>(null);
  const tabDragRef = useRef<TabDragState | null>(null);
  tabDragRef.current = tabDrag;
  const tabDropTargetRef = useRef<TabDropTarget | null>(null);
  tabDropTargetRef.current = tabDropTarget;
  const pendingTabDragRef = useRef<{
    sourcePane: PaneId;
    tab: EditorTab;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const suppressTabClickRef = useRef(false);

  const primaryPaneRef = useRef(primaryPane);
  primaryPaneRef.current = primaryPane;
  const secondaryPaneRef = useRef(secondaryPane);
  secondaryPaneRef.current = secondaryPane;
  const splitDirRef = useRef(splitDir);
  splitDirRef.current = splitDir;
  const splitRatioRef = useRef(splitRatio);
  splitRatioRef.current = splitRatio;
  const activePaneIdRef = useRef(activePaneId);
  activePaneIdRef.current = activePaneId;
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const tabs = activePaneId === "secondary" && splitDir ? secondaryPane.tabs : primaryPane.tabs;
  const activeTabId =
    activePaneId === "secondary" && splitDir ? secondaryPane.activeTabId : primaryPane.activeTabId;

  const [reads] = useState(() => new PreviewReads());
  const [binarySizes, setBinarySizes] = useState<Record<string, number>>({});
  const [mediaCache, setMediaCache] = useState<Record<string, ProjectMediaPreview>>({});
  const [svgSourceTabs, setSvgSourceTabs] = useState<Record<string, boolean>>({});
  const [imageZoomByPane, setImageZoomByPane] = useState<Record<string, number | "fit">>({});
  const [imageDimsByPane, setImageDimsByPane] = useState<
    Record<string, { width: number; height: number } | null>
  >({});
  const [loadingByPath, setLoadingByPath] = useState<Record<string, boolean>>({});
  const [errorByPath, setErrorByPath] = useState<Record<string, string>>({});
  const [activeLineByTab, setActiveLineByTab] = useState<Record<string, number>>({});
  const [wrap, setWrap] = useState(false);

  // Env compare state
  const [envRel, setEnvRel] = useState(".env");
  const [exampleRel, setExampleRel] = useState(".env.example");
  const [envDiff, setEnvDiff] = useState<EnvComparison | null>(null);
  const [envLoading, setEnvLoading] = useState(false);

  const [tool, setTool] = useState<Tool>(null);
  const [recents, setRecents] = useState<string[]>(() => {
    if (root)
      try {
        const paths: unknown = JSON.parse(localStorage.getItem("ce.recent:" + root) ?? "[]");
        if (Array.isArray(paths))
          return paths.filter((p): p is string => typeof p === "string").slice(0, 30);
      } catch {
        /* History is optional. */
      }
    return [];
  });
  const untitled = useRef(0);
  const [outlineTick, setOutlineTick] = useState(0);
  const outlineTimer = useRef<number | undefined>(undefined);
  // Global search (files + inside content)
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [searchCase, setSearchCase] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchIncludeIgnored, setSearchIncludeIgnored] = useState(false);
  const [searchFiltersOpen, setSearchFiltersOpen] = useState(false);
  const [searchInclude, setSearchInclude] = useState("");
  const [searchExclude, setSearchExclude] = useState("");
  const [searchResult, setSearchResult] = useState<ProjectGlobalSearchResult | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [collapsedSearchFiles, setCollapsedSearchFiles] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Quick Open (Ctrl+P)
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickIndex, setQuickIndex] = useState<string[] | null>(null);
  const [quickCursor, setQuickCursor] = useState(0);
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  // Inline git blame cache
  const [blameCache, setBlameCache] = useState<Record<string, ProjectGitBlameLine | null>>({});

  // Bottom integrated terminal drawer
  // A hidden drawer keeps shells alive. Closing the last tab unmounts it.
  // Start unmounted (null) so no shell spawns until the user opens it.
  const [termOpen, setTermOpen] = useState<boolean | null>(null);
  const [termHeight, setTermHeight] = useState(() =>
    readStoredNumber("rbox.editor.termHeight", 220),
  );
  const termHeightRef = useRef(termHeight);
  termHeightRef.current = termHeight;
  const [termMaximized, setTermMaximized] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastTimersRef = useRef<Set<number>>(new Set());
  const resizeModeRef = useRef<"x" | "y" | "split" | null>(null);
  const resizeRafRef = useRef<number | null>(null);

  useLook(theme);
  useAppOpacity();
  const { zoom, applyAction: applyZoomAction } = useAppZoom();

  const notify = useCallback((kind: "info" | "success" | "error", text: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-2), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2800);
    toastTimersRef.current.add(timer);
  }, []);

  useEffect(() => {
    document.title = `${folderName} — Luremo Editor`;
    let active = true;
    void api
      .getSettings()
      .then((s) => {
        if (active) setTheme(s.theme);
      })
      .catch(() => undefined);

    const timers = toastTimersRef.current;
    return () => {
      active = false;
      for (const timer of timers) window.clearTimeout(timer);
      timers.clear();
    };
  }, [folderName]);

  // Sync live theme updates without blocking native window close.
  // PTY cleanup is handled in Rust on WindowEvent::Destroyed so close can never hang.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<ThemeMode>("rbox-theme-updated", (e) => setTheme(e.payload)).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // rAF-throttled drag resizers (persist to localStorage only on mouseup)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const mode = resizeModeRef.current;
      if (!mode) return;
      const clientX = e.clientX;
      const clientY = e.clientY;
      if (resizeRafRef.current !== null) return;
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = null;
        if (mode === "x") {
          setSidebarWidth(Math.max(190, Math.min(520, clientX)));
        } else if (mode === "y") {
          setTermHeight(
            Math.max(120, Math.min(window.innerHeight - 200, window.innerHeight - clientY)),
          );
        } else if (mode === "split") {
          const box = splitContainerRef.current?.getBoundingClientRect();
          if (box && box.width > 0 && box.height > 0) {
            const raw =
              splitDirRef.current === "down"
                ? (clientY - box.top) / box.height
                : (clientX - box.left) / box.width;
            setSplitRatio(Math.max(0.2, Math.min(0.8, raw)));
          }
        }
      });
    };
    const onUp = () => {
      const mode = resizeModeRef.current;
      if (!mode) return;
      resizeModeRef.current = null;
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      document.body.classList.remove("is-ce-resizing-x", "is-ce-resizing-y");
      if (mode === "x") writeStoredNumber("rbox.editor.sidebarWidth", sidebarWidthRef.current);
      else if (mode === "y") writeStoredNumber("rbox.editor.termHeight", termHeightRef.current);
      else if (mode === "split") writeStoredRatio("rbox.editor.splitRatio", splitRatioRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (resizeRafRef.current !== null) window.cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? null,
    [activeTabId, tabs],
  );

  const activeMediaKind = useMemo(
    () => (activeTab?.kind === "file" ? detectMediaFileKind(activeTab.relPath) : null),
    [activeTab],
  );
  const activeSvgAsSource = Boolean(activeTab && svgSourceTabs[activeTab.relPath]);
  const isShowingMedia = Boolean(
    activeTab?.kind === "file" &&
    (activeMediaKind === "image" ||
      activeMediaKind === "pdf" ||
      (activeMediaKind === "svg" && !activeSvgAsSource)),
  );

  const setPaneState = useCallback(
    (paneId: PaneId, updater: (prev: EditorPaneState) => EditorPaneState) => {
      if (paneId === "secondary") setSecondaryPane(updater);
      else setPrimaryPane(updater);
    },
    [],
  );

  const getPaneRef = useCallback(
    (paneId: PaneId) =>
      paneId === "secondary" ? secondaryPaneRef.current : primaryPaneRef.current,
    [],
  );

  const remember = useCallback(
    (path: string) => {
      setRecents((prev) => rememberFile(prev, path, root));
    },
    [root],
  );
  useEffect(() => {
    if (!root)
      void invoke<string[]>("editor_recent_files")
        .then((paths) => setRecents((list) => (list.length ? list : (paths ?? []))))
        .catch(() => {});
    return () => window.clearTimeout(outlineTimer.current);
  }, [root]);
  useEffect(() => {
    if (root)
      try {
        localStorage.setItem(
          "ce.recent:" + root,
          JSON.stringify(recents.filter((p) => !/^(?:[a-z]:)?\//i.test(p))),
        );
      } catch {
        /* optional */
      }
  }, [root, recents]);
  const renamed = useCallback(
    (id: string, path: string) => {
      const relPath = editorPath(root, path);
      const rename = (prev: EditorPaneState) => ({
        ...prev,
        tabs: prev.tabs.map((t) =>
          t.id === id ? { ...t, relPath, name: fileNameOf(path), scratch: false } : t,
        ),
      });
      setPrimaryPane(rename);
      setSecondaryPane(rename);
      pendingProjectIndex.invalidate(root);
      setQuickIndex(null);
      setRefreshSignal((n) => n + 1);
      remember(relPath);
    },
    [remember, root],
  );
  // Multi-file drops can leave background tabs unopened until the first activation.
  const isOpenElsewhere = useCallback(
    (id: string, path: string) => {
      const rel = editorPath(root, path);
      return [primaryPaneRef.current, secondaryPaneRef.current].some((pane) =>
        pane.tabs.some(
          (tab) =>
            tab.id !== id &&
            tab.kind === "file" &&
            !tab.scratch &&
            sameFile(tab.relPath, rel, root),
        ),
      );
    },
    [root],
  );
  const { docs, save, update, confirm, retain, prompt } = useDocuments(
    renamed,
    notify,
    isOpenElsewhere,
  );
  const activeDoc = !isShowingMedia ? docs.get(activeTabId) : undefined;
  const fail = useCallback((message: string) => notify("error", message), [notify]);
  const addScratch = useCallback(
    (content = "", language?: string, pane = activePaneIdRef.current) => {
      const id = "scratch:" + crypto.randomUUID();
      const name = "Untitled " + ++untitled.current;
      const tab: EditorTab = { id, name, kind: "file", relPath: name, scratch: true, jumpSeq: 0 };
      docs.set(id, new CodeDocument(name, content, null, language ?? scratchLanguage(content)));
      setActivePaneId(pane);
      setPaneState(pane, (prev) => ({ ...prev, tabs: [...prev.tabs, tab], activeTabId: id }));
      setTool(null);
    },
    [docs, setPaneState],
  );

  const openFileTab = useCallback(
    (relPath: string, line?: number, col?: number, highlightTerm?: string, targetPane?: PaneId) => {
      const clean = editorPath(root, relPath);
      if (!clean) return;
      const paneId: PaneId =
        targetPane ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      if (paneId === "secondary" && !splitDirRef.current) {
        setSplitDir("right");
      }
      setActivePaneId(paneId);

      const pane = getPaneRef(paneId);
      const matches = (t: EditorTab) =>
        t.kind === "file" && !t.scratch && sameFile(t.relPath, clean, root);
      const existing = pane.tabs.find(matches);
      setTool(null);
      if (existing) {
        remember(clean);
        setPaneState(paneId, (prev) => ({
          ...prev,
          activeTabId: existing.id,
          tabs:
            line && line > 0
              ? prev.tabs.map((t) =>
                  t.id === existing.id
                    ? {
                        ...t,
                        targetLine: line,
                        targetCol: col,
                        targetQuery: highlightTerm,
                        jumpSeq: t.jumpSeq + 1,
                      }
                    : t,
                )
              : prev.tabs,
        }));
        if (line && line > 0) {
          setActiveLineByTab((m) => ({ ...m, [`${paneId}:${existing.id}`]: line }));
        }
        requestAnimationFrame(() => docs.get(existing.id)?.views.get(paneId)?.focus());
        return;
      }
      const shared = getPaneRef(paneId === "primary" ? "secondary" : "primary").tabs.find(matches);
      const id = shared?.id ?? crypto.randomUUID();
      const next: EditorTab = {
        id,
        relPath: clean,
        name: fileNameOf(clean),
        kind: "file",
        targetLine: line,
        targetCol: col,
        targetQuery: highlightTerm,
        jumpSeq: 1,
      };
      setPaneState(paneId, (prev) => ({
        ...prev,
        tabs: prev.tabs.some(matches) ? prev.tabs : [...prev.tabs, next],
        activeTabId: prev.tabs.find(matches)?.id ?? id,
      }));
      if (line && line > 0) {
        setActiveLineByTab((m) => ({ ...m, [`${paneId}:${id}`]: line }));
      }
    },
    [getPaneRef, setPaneState, root, remember, docs],
  );
  const openPaths = useCallback(
    (paths: string[]) => {
      for (const path of new Set(paths)) openFileTab(path);
    },
    [openFileTab],
  );
  const pickFiles = useCallback(
    () =>
      void invoke<string[]>("editor_pick_files")
        .then(openPaths)
        .catch((e) => fail(String(e))),
    [openPaths, fail],
  );
  useEffect(() => {
    let active = true;
    const off = getCurrentWindow().listen<string[]>("editor-files", (e) => {
      if (active) openPaths(e.payload);
    });
    void invoke<string[]>("editor_take_pending_files")
      .then((pending) => {
        if (active && pending.length > 0) openPaths(pending);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      void off.then((stop) => stop());
    };
  }, [openPaths]);
  useEffect(() => {
    if (openedInitialFilesRef.current || !initialFiles?.length) return;
    openedInitialFilesRef.current = true;
    openPaths(initialFiles);
  }, [initialFiles, openPaths]);
  useEffect(() => {
    setTool(null);
  }, [activeTabId]);
  const openEnvCompareTab = useCallback(
    (targetPane?: PaneId) => {
      const paneId: PaneId =
        targetPane ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      const id = "env:compare";
      setActivePaneId(paneId);
      setPaneState(paneId, (prev) => {
        if (prev.tabs.some((t) => t.id === id)) {
          return { ...prev, activeTabId: id };
        }
        return {
          ...prev,
          tabs: [...prev.tabs, { id, relPath: ".env", name: ".env diff", kind: "env", jumpSeq: 1 }],
          activeTabId: id,
        };
      });
    },
    [setPaneState],
  );

  const canClose = useCallback(
    (pane: PaneId, ids: string[]) => {
      const other = getPaneRef(pane === "primary" ? "secondary" : "primary");
      return confirm(ids.filter((id) => !other.tabs.some((t) => t.id === id)));
    },
    [confirm, getPaneRef],
  );
  const closePane = useCallback(
    async (paneId: PaneId) => {
      const ids = getPaneRef(paneId).tabs.map((t) => t.id);
      if (!(await canClose(paneId, ids))) return;
      if (getPaneRef(paneId).tabs.some((t) => !ids.includes(t.id))) return;
      if (!splitDirRef.current) return;
      if (paneId === "primary") {
        const promoted = secondaryPaneRef.current;
        setPrimaryPane({
          id: "primary",
          tabs: promoted.tabs,
          activeTabId: promoted.activeTabId,
        });
      }
      setSecondaryPane({ id: "secondary", tabs: [], activeTabId: "" });
      setSplitDir(null);
      setActivePaneId("primary");
    },
    [canClose, getPaneRef],
  );
  const closeTab = useCallback(
    async (id: string, targetPane?: PaneId) => {
      const paneId: PaneId =
        targetPane ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      const cur = getPaneRef(paneId);
      const idx = cur.tabs.findIndex((t) => t.id === id);
      if (idx === -1) return;
      if (cur.tabs.length === 1 && splitDirRef.current) {
        closePane(paneId);
        return;
      }
      if (!(await canClose(paneId, [id]))) return;
      setPaneState(paneId, (prev) => {
        const tabs = prev.tabs.filter((t) => t.id !== id);
        return {
          ...prev,
          tabs,
          activeTabId:
            prev.activeTabId === id
              ? (tabs[Math.min(idx, tabs.length - 1)]?.id ?? "")
              : prev.activeTabId,
        };
      });
    },
    [canClose, closePane, getPaneRef, setPaneState],
  );

  const splitEditor = useCallback(
    (dir: "right" | "down", sourcePaneId?: PaneId) => {
      const srcId: PaneId =
        sourcePaneId ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      const src = getPaneRef(srcId);
      const srcTab = src.tabs.find((t) => t.id === src.activeTabId) ?? null;

      if (!splitDirRef.current) {
        setSplitDir(dir);
        if (srcTab) {
          setSecondaryPane({
            id: "secondary",
            tabs: [{ ...srcTab, jumpSeq: 1 }],
            activeTabId: srcTab.id,
          });
        } else {
          setSecondaryPane({ id: "secondary", tabs: [], activeTabId: "" });
        }
        setActivePaneId("secondary");
        return;
      }

      if (splitDirRef.current !== dir) {
        setSplitDir(dir);
        return;
      }

      const dstId: PaneId = srcId === "primary" ? "secondary" : "primary";
      if (srcTab) {
        setPaneState(dstId, (prev) => {
          const exists = prev.tabs.some((t) => t.id === srcTab.id);
          return {
            ...prev,
            tabs: exists ? prev.tabs : [...prev.tabs, { ...srcTab, jumpSeq: 1 }],
            activeTabId: srcTab.id,
          };
        });
      }
      setActivePaneId(dstId);
    },
    [getPaneRef, setPaneState],
  );

  // Load previews for active tabs in BOTH primary and secondary panes
  const primaryActiveTab = useMemo(
    () => primaryPane.tabs.find((t) => t.id === primaryPane.activeTabId) ?? null,
    [primaryPane],
  );
  const secondaryActiveTab = useMemo(
    () =>
      splitDir
        ? (secondaryPane.tabs.find((t) => t.id === secondaryPane.activeTabId) ?? null)
        : null,
    [secondaryPane, splitDir],
  );

  useEffect(() => {
    const paths = new Set<string>();
    const ids = new Set<string>();
    const lines = new Set<string>();
    const images = new Set<string>();
    const keys = new Set(["env:compare"]);
    for (const pane of [primaryPane, secondaryPane]) {
      for (const tab of pane.tabs) {
        ids.add(tab.id);
        lines.add(`${pane.id}:${tab.id}`);
        images.add(`${pane.id}:${tab.relPath}`);
        if (tab.kind !== "file") continue;
        paths.add(tab.relPath);
        keys.add("media:" + tab.relPath);
        keys.add("text:" + tab.id);
      }
    }
    retain(ids);
    reads.retain(keys);
    setLoadingByPath((prev) => retainEntries(prev, keys));
    setErrorByPath((prev) => retainEntries(prev, keys));
    setBinarySizes((prev) => retainEntries(prev, ids));
    setActiveLineByTab((prev) => retainEntries(prev, lines));
    setSvgSourceTabs((prev) => retainEntries(prev, paths));
    setImageZoomByPane((prev) => retainEntries(prev, images));
    setImageDimsByPane((prev) => retainEntries(prev, images));
    setMediaCache((prev) => retainEntries(prev, paths));
  }, [primaryPane.tabs, secondaryPane.tabs, reads, retain]);
  useEffect(() => {
    if (root) return;
    const timer = window.setTimeout(() => {
      if (!untitled.current && !primaryPaneRef.current.tabs.length) addScratch();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [root, addScratch]);

  useEffect(() => {
    const targets = [primaryActiveTab, secondaryActiveTab].filter((t): t is EditorTab =>
      Boolean(t && t.kind === "file"),
    );
    for (const tab of targets) {
      if (tab.scratch) continue;
      const rel = tab.relPath;
      const mediaKind = detectMediaFileKind(rel);
      const wantsMedia =
        mediaKind === "image" ||
        mediaKind === "pdf" ||
        (mediaKind === "svg" && !cachedPreview(svgSourceTabs, rel));
      const cacheKey = wantsMedia ? "media:" + rel : "text:" + tab.id;
      const existing = docs.get(tab.id);
      const original = existing?.target;
      if (
        wantsMedia
          ? cachedPreview(mediaCache, rel)
          : existing
            ? !existing.needsRefresh || existing.dirty || existing.saving
            : Object.hasOwn(binarySizes, tab.id)
      )
        continue;
      if (loadingByPath[cacheKey] || errorByPath[cacheKey]) continue;
      const finish = reads.begin(cacheKey);
      if (!finish) continue;

      if (!wantsMedia && existing) existing.needsRefresh = false;
      setLoadingByPath((prev) => ({ ...prev, [cacheKey]: true }));
      const load = async () => {
        let completed = false;
        try {
          if (wantsMedia) {
            const absolute = /^(?:[a-z]:)?\//i.test(rel);
            const result = await api.readProjectMediaPreview(
              absolute ? rel.slice(0, rel.lastIndexOf("/") + 1) : root,
              absolute ? fileNameOf(rel) : rel,
            );
            if (!finish()) return;
            completed = true;
            setMediaCache((prev) => ({ ...prev, [rel]: result }));
          } else {
            const result = await invoke<EditorFile>("read_editor_file", { root, relPath: rel });
            if (!finish()) return;
            completed = true;
            // A save, edit or close while the read was pending takes precedence.
            if (
              docs.get(tab.id) === existing &&
              existing?.target === original &&
              !existing?.dirty &&
              !existing?.saving
            ) {
              if (!existing) remember(rel);
              if (result.isBinary) {
                docs.delete(tab.id);
                setBinarySizes((prev) => ({ ...prev, [tab.id]: result.size }));
              } else if (
                !existing ||
                !result.version ||
                result.version !== original?.version ||
                result.path !== original?.path
              ) {
                const { path, version, language } = result;
                const preview = version
                  ? undefined
                  : { reason: result.reason ?? "Read-only file", size: result.size };
                docs.set(
                  tab.id,
                  new CodeDocument(
                    tab.name,
                    result.content,
                    { path, version, language },
                    language,
                    preview,
                  ),
                );
              }
            }
          }
        } catch (err) {
          if (!completed && !finish()) return;
          if (!wantsMedia && existing) fail(`Could not refresh ${tab.name}. ${String(err)}`);
          else setErrorByPath((prev) => ({ ...prev, [cacheKey]: String(err) }));
        }
        setLoadingByPath((prev) => {
          const next = { ...prev };
          delete next[cacheKey];
          return next;
        });
      };
      void load();
    }
  }, [
    reads,
    docs,
    remember,
    errorByPath,
    loadingByPath,
    mediaCache,
    binarySizes,
    refreshSignal,
    fail,
    primaryActiveTab,
    root,
    secondaryActiveTab,
    svgSourceTabs,
  ]);

  // Load env comparison when either visible pane shows env compare
  const envTabVisible = primaryActiveTab?.kind === "env" || secondaryActiveTab?.kind === "env";
  useEffect(() => {
    if (!envTabVisible) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      setEnvLoading(true);
      setErrorByPath((prev) => {
        const next = { ...prev };
        delete next["env:compare"];
        return next;
      });
      void api
        .compareEnvFiles(root, envRel, exampleRel)
        .then((res) => {
          if (!cancelled) setEnvDiff(res);
        })
        .catch((err) => {
          if (!cancelled) setErrorByPath((prev) => ({ ...prev, "env:compare": String(err) }));
        })
        .finally(() => {
          if (!cancelled) setEnvLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [envRefreshSeq, envRel, envTabVisible, exampleRel, root]);

  // Debounced global search (code files + inside content)
  useEffect(() => {
    if (!sidebarOpen || sidebarMode !== "search") return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResult(null);
      setSearchError("");
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchResult(null);
    setSearchLoading(true);
    setSearchError("");
    let running = false;
    const timer = window.setTimeout(() => {
      running = true;
      void api
        .searchProjectGlobal({
          root,
          query: q,
          matchCase: searchCase,
          wholeWord: searchWholeWord,
          includeIgnored: searchIncludeIgnored,
          includePattern: searchInclude,
          excludePattern: searchExclude,
          maxResults: 300,
          maxFileResults: 100,
        })
        .then((res) => {
          if (!cancelled) {
            setSearchResult(res);
            setCollapsedSearchFiles({});
          }
        })
        .catch((err) => {
          if (!cancelled) setSearchError(String(err));
        })
        .finally(() => {
          running = false;
          if (!cancelled) setSearchLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (running) void invoke("cancel_project_search").catch(() => undefined);
    };
  }, [
    root,
    refreshSignal,
    searchCase,
    searchExclude,
    searchInclude,
    searchIncludeIgnored,
    searchQuery,
    searchWholeWord,
    sidebarMode,
    sidebarOpen,
  ]);

  const groupedContentMatches = useMemo(() => {
    const groups: { relPath: string; matches: ProjectTextMatch[] }[] = [];
    if (!searchResult) return groups;
    const byFile = new Map<string, ProjectTextMatch[]>();
    for (const hit of searchResult.contentMatches) {
      const list = byFile.get(hit.relPath);
      if (list) list.push(hit);
      else byFile.set(hit.relPath, [hit]);
    }
    for (const [relPath, matches] of byFile) {
      groups.push({ relPath, matches });
    }
    return groups;
  }, [searchResult]);

  // Quick open file index
  useEffect(() => {
    if (!root || !quickOpen || quickIndex !== null) return;
    let cancelled = false;
    void pendingProjectIndex
      .list(root)
      .then((list) => {
        if (!cancelled) setQuickIndex(list);
      })
      .catch(() => {
        if (!cancelled) setQuickIndex([]);
      });
    return () => {
      cancelled = true;
    };
  }, [quickIndex, quickOpen, refreshSignal, root]);

  useEffect(() => {
    if (quickOpen) {
      setQuickCursor(0);
      setQuickQuery("");
      requestAnimationFrame(() => quickInputRef.current?.select());
    }
  }, [quickOpen]);

  useEffect(() => {
    if (quickOpen)
      document
        .querySelector(".ce-quick-open-row.is-selected")
        ?.scrollIntoView({ block: "nearest" });
  }, [quickOpen, quickCursor]);

  const location = useMemo(() => quickLocation(quickQuery, root), [quickQuery, root]);
  const quickPaths = useMemo(() => {
    if (!quickOpen) return [];
    const opened = [...primaryPane.tabs, ...secondaryPane.tabs]
      .filter((t) => t.kind === "file" && !t.scratch)
      .map((t) => t.relPath);
    const seen = new Set<string>();
    return [...recents, ...opened, ...(quickIndex ?? [])].filter((path) => {
      const key = fileKey(path, root);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [root, quickOpen, quickIndex, recents, primaryPane.tabs, secondaryPane.tabs]);
  const quickMatches = useMemo(() => {
    const q = location.path;
    if (!q) return quickPaths.slice(0, 60);
    return quickPaths
      .map((path) => ({ path, score: fuzzyScore(q, path) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.path);
  }, [quickPaths, location.path]);

  // Lazy: only parse outline when Outline sidebar is actually visible
  const outlineSymbols: OutlineSymbol[] = useMemo(() => {
    if (sidebarOpen && sidebarMode === "outline" && activeDoc)
      return extractCodeOutline(activeDoc.state.doc.toString(), activeDoc.language);
    return [];
  }, [activeDoc, outlineTick, sidebarMode, sidebarOpen]);

  const activeLine = activeTab
    ? (activeLineByTab[`${activePaneId}:${activeTab.id}`] ?? activeTab.targetLine ?? 0)
    : 0;

  // Fetch inline git blame for active line (debounced + cached)
  const blameKey =
    activeTab?.kind === "file" && activeLine > 0 ? `${activeTab.relPath}:${activeLine}` : "";
  useEffect(() => {
    if (
      !root ||
      activeTab?.scratch ||
      !activeDoc ||
      /^(?:[a-z]:)?\//i.test(activeTab?.relPath ?? "") ||
      activeDoc.dirty ||
      !blameKey ||
      !activeTab ||
      activeTab.kind !== "file" ||
      activeLine <= 0
    )
      return;
    if (blameKey in blameCache) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const cache = (result: ProjectGitBlameLine | null) => {
        if (cancelled) return;
        setBlameCache((prev) => {
          const next = { ...prev, [blameKey]: result };
          const keys = Object.keys(next);
          if (keys.length > 100) delete next[keys[0]];
          return next;
        });
      };
      void api
        .getProjectGitBlameLine(root, activeTab.relPath, activeLine)
        .then(cache, () => cache(null));
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeDoc, activeDoc?.dirty, activeLine, activeTab, blameCache, blameKey, root]);

  const openGlobalSearch = useCallback(() => {
    setSidebarOpen(true);
    setSidebarMode("search");
    requestAnimationFrame(() => searchInputRef.current?.select());
  }, []);

  const handleRefresh = useCallback(() => {
    for (const doc of docs.values()) {
      doc.needsRefresh = Boolean(doc.target && !doc.dirty && !doc.saving);
    }
    reads.retain(new Set());
    if (root) pendingProjectIndex.invalidate(root);
    setRefreshSignal((s) => s + 1);
    setEnvRefreshSeq((s) => s + 1);
    setQuickIndex(null);
    setLoadingByPath({});
    setBlameCache({});
    setBinarySizes({});
    setMediaCache({});
    setErrorByPath({});
  }, [docs, reads, root]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")) {
        if (e.target instanceof Element && e.target.closest(".xterm") && e.key !== "F5") return;
        e.preventDefault();
        if (!prompt && !e.repeat) handleRefresh();
        return;
      }
      if (prompt || e.isComposing || (e.target instanceof Element && e.target.closest(".xterm")))
        return;
      if (e.key === "Escape") {
        if (tool && !quickOpen) {
          e.preventDefault();
          setTool(null);
          activeDoc?.views.get(activePaneId)?.focus();
          return;
        }
        if (quickOpen) {
          e.preventDefault();
          setQuickOpen(false);
          activeDoc?.views.get(activePaneId)?.focus();
        }
        return;
      }
      if (quickOpen || !(e.ctrlKey || e.metaKey)) return;
      const zoomAction = resolveZoomAction(e);
      if (zoomAction) {
        e.preventDefault();
        applyZoomAction(zoomAction);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "n") {
        e.preventDefault();
        addScratch();
      } else if (key === "o") {
        e.preventDefault();
        pickFiles();
      } else if (key === "s") {
        e.preventDefault();
        if (activeDoc) void save(activeTabId, e.shiftKey);
      } else if (activeDoc && !e.shiftKey && ["f", "h", "g"].includes(key)) {
        e.preventDefault();
        const mode = key === "g" ? "line" : key === "h" && !activeDoc.preview ? "replace" : "find";
        if (mode === tool)
          activeDoc.views
            .get(activePaneId)
            ?.dom.closest(".ce-edit")
            ?.querySelector<HTMLInputElement>(".ce-tools input")
            ?.select();
        setTool(mode);
      } else if (key === "p" && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (root && key === "f" && e.shiftKey) {
        e.preventDefault();
        openGlobalSearch();
      } else if (key === "w" && activeTabId) {
        e.preventDefault();
        closeTab(activeTabId, activePaneId);
      } else if (root && key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key === "\\") {
        e.preventDefault();
        splitEditor(e.altKey ? "down" : "right");
      } else if (root && e.key === "`") {
        e.preventDefault();
        setTermOpen((v) => !v);
      } else if (e.key === "Tab" && tabs.length > 1) {
        e.preventDefault();
        const cur = tabs.findIndex((t) => t.id === activeTabId);
        const nextIdx = e.shiftKey
          ? (cur - 1 + tabs.length) % tabs.length
          : (cur + 1) % tabs.length;
        const nextId = tabs[nextIdx].id;
        setPaneState(activePaneId, (prev) => ({ ...prev, activeTabId: nextId }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    prompt,
    tool,
    activeDoc,
    root,
    addScratch,
    save,
    pickFiles,
    activePaneId,
    activeTab?.kind,
    activeTabId,
    applyZoomAction,
    closeTab,
    handleRefresh,
    openGlobalSearch,
    quickOpen,
    setPaneState,
    splitEditor,
    tabs,
  ]);

  const copyText = (text: string, label: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => notify("info", `${label} copied`))
      .catch(() => notify("error", `Could not copy ${label.toLowerCase()}`));
  };

  const handleSelectLine = useCallback((paneId: PaneId, tabId: string, lineNum: number) => {
    setActivePaneId(paneId);
    setActiveLineByTab((prev) => ({ ...prev, [`${paneId}:${tabId}`]: lineNum }));
  }, []);

  const handleOpenFileLink = useCallback(
    (relPath: string, line: number, col?: number) => {
      openFileTab(relPath, line, col);
    },
    [openFileTab],
  );

  const visibleFileMatches = searchScope === "content" ? [] : (searchResult?.fileMatches ?? []);
  const visibleContentGroups = searchScope === "files" ? [] : groupedContentMatches;

  const moveTabToTarget = useCallback(
    (sourcePane: PaneId, tab: EditorTab, target: TabDropTarget) => {
      const insertAt = (list: EditorTab[], item: EditorTab): EditorTab[] => {
        const filtered = list.filter((t) => t.id !== item.id);
        if (target.position === "append" || !target.tabId) {
          return [...filtered, item];
        }
        const idx = filtered.findIndex((t) => t.id === target.tabId);
        if (idx === -1) return [...filtered, item];
        const pos = target.position === "after" ? idx + 1 : idx;
        const copy = [...filtered];
        copy.splice(pos, 0, item);
        return copy;
      };

      if (sourcePane === target.paneId) {
        const cur = getPaneRef(sourcePane);
        if (target.tabId === tab.id) return;
        const nextTabs = insertAt(cur.tabs, tab);
        setPaneState(sourcePane, (prev) => ({
          ...prev,
          tabs: nextTabs,
          activeTabId: tab.id,
        }));
        setActivePaneId(sourcePane);
        return;
      }

      const src = getPaneRef(sourcePane);
      const dst = getPaneRef(target.paneId);
      const srcIdx = src.tabs.findIndex((t) => t.id === tab.id);
      if (srcIdx === -1) return;
      const nextSrcTabs = src.tabs.filter((t) => t.id !== tab.id);
      const nextDstTabs = insertAt(dst.tabs, tab);

      if (nextSrcTabs.length === 0 && splitDirRef.current) {
        // Source pane became empty: promote remaining tabs into primary and collapse split.
        setPrimaryPane({
          id: "primary",
          tabs: nextDstTabs,
          activeTabId: tab.id,
        });
        setSecondaryPane({ id: "secondary", tabs: [], activeTabId: "" });
        setSplitDir(null);
        setActivePaneId("primary");
        return;
      }

      const nextSrcActive =
        src.activeTabId === tab.id
          ? (nextSrcTabs[Math.min(srcIdx, nextSrcTabs.length - 1)]?.id ?? "")
          : src.activeTabId;
      setPaneState(sourcePane, (prev) => ({
        ...prev,
        tabs: nextSrcTabs,
        activeTabId: nextSrcActive,
      }));
      setPaneState(target.paneId, (prev) => ({
        ...prev,
        tabs: nextDstTabs,
        activeTabId: tab.id,
      }));
      setActivePaneId(target.paneId);
    },
    [getPaneRef, setPaneState],
  );

  useEffect(() => {
    const resolveDrop = (
      clientX: number,
      clientY: number,
      sourcePane: PaneId,
    ): TabDropTarget | null => {
      const el = document.elementFromPoint(clientX, clientY);
      if (!(el instanceof Element)) return null;

      const tabEl = el.closest<HTMLElement>(".ce-tab[data-tab-id][data-pane-id]");
      if (tabEl) {
        const paneId = tabEl.dataset.paneId as PaneId | undefined;
        const tabId = tabEl.dataset.tabId ?? null;
        if (paneId === "primary" || paneId === "secondary") {
          const rect = tabEl.getBoundingClientRect();
          const position = clientX < rect.left + rect.width / 2 ? "before" : "after";
          return { paneId, tabId, position };
        }
      }

      const stripEl = el.closest<HTMLElement>(".ce-tabs[data-pane-id]");
      if (stripEl) {
        const paneId = stripEl.dataset.paneId as PaneId | undefined;
        if (paneId === "primary" || paneId === "secondary") {
          return { paneId, tabId: null, position: "append" };
        }
      }

      if (splitDirRef.current) {
        const paneEl = el.closest<HTMLElement>(".ce-pane[data-pane-id]");
        if (paneEl) {
          const paneId = paneEl.dataset.paneId as PaneId | undefined;
          if ((paneId === "primary" || paneId === "secondary") && paneId !== sourcePane) {
            return { paneId, tabId: null, position: "append" };
          }
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      const pending = pendingTabDragRef.current;
      if (!pending) return;
      if (!pending.active) {
        const dx = e.clientX - pending.startX;
        const dy = e.clientY - pending.startY;
        if (Math.hypot(dx, dy) < TAB_DRAG_THRESHOLD_PX) return;
        pending.active = true;
        document.body.classList.add("is-ce-dragging-tab");
      }
      setTabDrag({
        sourcePane: pending.sourcePane,
        tab: pending.tab,
        x: e.clientX,
        y: e.clientY,
      });
      setTabDropTarget(resolveDrop(e.clientX, e.clientY, pending.sourcePane));
    };

    const finishDrag = () => {
      const pending = pendingTabDragRef.current;
      if (!pending) return;
      pendingTabDragRef.current = null;
      const wasActive = pending.active;
      const drop = tabDropTargetRef.current;
      document.body.classList.remove("is-ce-dragging-tab");
      setTabDrag(null);
      setTabDropTarget(null);
      if (wasActive) {
        suppressTabClickRef.current = true;
        window.setTimeout(() => {
          suppressTabClickRef.current = false;
        }, 0);
        if (drop) {
          moveTabToTarget(pending.sourcePane, pending.tab, drop);
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      document.body.classList.remove("is-ce-dragging-tab");
    };
  }, [moveTabToTarget]);

  useEffect(() => {
    for (const tab of document.querySelectorAll<HTMLElement>(".ce-tab.is-active")) {
      tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [primaryPane.activeTabId, secondaryPane.activeTabId]);
  const renderTabStrip = (pane: EditorPaneState) => {
    const isStripAppendTarget =
      tabDropTarget?.paneId === pane.id && tabDropTarget.position === "append";
    return (
      <div
        className={`ce-tabs ${isStripAppendTarget ? "is-drop-append" : ""}`}
        data-pane-id={pane.id}
        role="tablist"
        aria-label="Open files"
      >
        {pane.tabs.map((tab) => {
          const isActive = tab.id === pane.activeTabId;
          const isDraggingThis = tabDrag?.sourcePane === pane.id && tabDrag.tab.id === tab.id;
          const dropPos =
            tabDropTarget?.paneId === pane.id && tabDropTarget.tabId === tab.id
              ? tabDropTarget.position
              : null;
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              data-pane-id={pane.id}
              role="tab"
              aria-selected={isActive}
              className={`ce-tab ${isActive ? "is-active" : ""} ${
                isDraggingThis ? "is-dragging" : ""
              } ${dropPos === "before" ? "is-drop-before" : ""} ${
                dropPos === "after" ? "is-drop-after" : ""
              }`}
              title={tab.relPath}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as Element | null)?.closest(".ce-tab-close")) return;
                pendingTabDragRef.current = {
                  sourcePane: pane.id,
                  tab,
                  startX: e.clientX,
                  startY: e.clientY,
                  active: false,
                };
              }}
              onClick={() => {
                if (suppressTabClickRef.current) {
                  suppressTabClickRef.current = false;
                  return;
                }
                setActivePaneId(pane.id);
                if (isActive) docs.get(tab.id)?.views.get(pane.id)?.focus();
                setPaneState(pane.id, (prev) => ({ ...prev, activeTabId: tab.id }));
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id, pane.id);
                }
              }}
            >
              {tab.kind === "env" ? (
                <ShieldCheck size={12} className="ce-tab-icon" />
              ) : detectMediaFileKind(tab.relPath) === "pdf" ? (
                <FileText size={12} className="ce-tab-icon" />
              ) : detectMediaFileKind(tab.relPath) ? (
                <FileImage size={12} className="ce-tab-icon" />
              ) : (
                <FileCode2 size={12} className="ce-tab-icon" />
              )}
              <span className="ce-tab-name">{tab.name}</span>
              {docs.get(tab.id)?.dirty && (
                <span className="ce-dirty" aria-label="Unsaved changes" title="Unsaved changes" />
              )}
              <button
                type="button"
                className="ce-tab-close"
                aria-label={`Close ${tab.name}`}
                title="Close (Ctrl+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id, pane.id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="aui-icon-btn ce-tab-add"
          title="New scratch tab (Ctrl+N)"
          aria-label="New scratch tab"
          onClick={() => addScratch("", undefined, pane.id)}
        >
          <Plus size={14} />
        </button>
      </div>
    );
  };

  const renderPane = (pane: EditorPaneState, styleOverride?: React.CSSProperties) => {
    const isFocusedPane = pane.id === activePaneId || !splitDir;
    const paneTab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? null;
    const paneMediaKind = paneTab?.kind === "file" ? detectMediaFileKind(paneTab.relPath) : null;
    const paneSvgAsSource = Boolean(paneTab && cachedPreview(svgSourceTabs, paneTab.relPath));
    const paneIsMedia = Boolean(
      paneTab?.kind === "file" &&
      (paneMediaKind === "image" ||
        paneMediaKind === "pdf" ||
        (paneMediaKind === "svg" && !paneSvgAsSource)),
    );
    const doc = paneTab && !paneIsMedia ? docs.get(paneTab.id) : undefined;
    const paneCacheKey = paneTab
      ? paneIsMedia
        ? "media:" + paneTab.relPath
        : "text:" + paneTab.id
      : "";
    const binarySize = paneTab && !paneIsMedia ? binarySizes[paneTab.id] : undefined;
    const paneMedia =
      paneTab?.kind === "file" && paneIsMedia ? cachedPreview(mediaCache, paneTab.relPath) : null;
    const paneLoading = Boolean(paneCacheKey && loadingByPath[paneCacheKey]);
    const paneError =
      paneTab?.kind === "env"
        ? (errorByPath["env:compare"] ?? "")
        : paneCacheKey
          ? (errorByPath[paneCacheKey] ?? "")
          : "";
    const paneFullPath =
      doc?.target?.path ??
      (paneTab && /^(?:[a-z]:)?\//i.test(paneTab.relPath)
        ? paneTab.relPath
        : paneTab
          ? `${root.replace(/[/\\]+$/, "")}/${paneTab.relPath}`.replace(
              /\//g,
              navigator.userAgent.includes("Windows") ? "\\" : "/",
            )
          : root);
    const paneIsEnvFile = Boolean(
      paneTab?.kind === "file" &&
      (paneTab.relPath.endsWith(".env") || paneTab.relPath.includes(".env.")),
    );
    const paneLine = paneTab
      ? (activeLineByTab[`${pane.id}:${paneTab.id}`] ?? paneTab.targetLine ?? 0)
      : 0;
    const paneBlameKey =
      paneTab?.kind === "file" && paneLine > 0 ? `${paneTab.relPath}:${paneLine}` : "";
    const paneBlame = paneBlameKey ? (blameCache[paneBlameKey] ?? null) : null;
    const paneZoomKey = paneTab ? `${pane.id}:${paneTab.relPath}` : pane.id;
    const paneImageZoom = imageZoomByPane[paneZoomKey] ?? "fit";
    const paneImageDims = imageDimsByPane[paneZoomKey] ?? null;

    const isPaneDropTarget = Boolean(
      tabDrag &&
      tabDrag.sourcePane !== pane.id &&
      tabDropTarget?.paneId === pane.id &&
      tabDropTarget.position === "append",
    );

    return (
      <div
        key={pane.id}
        data-pane-id={pane.id}
        className={`ce-pane ${isFocusedPane ? "is-active" : ""} ${
          pane.id === "secondary" ? "is-secondary" : ""
        } ${isPaneDropTarget ? "is-drop-target" : ""}`}
        style={styleOverride}
        onMouseDown={() => {
          if (activePaneId !== pane.id) setActivePaneId(pane.id);
        }}
      >
        {splitDir && (
          <div className="ce-group-tabbar">
            {renderTabStrip(pane)}
            <div className="ce-group-tabbar-actions">
              <button
                type="button"
                className="aui-icon-btn"
                title={
                  splitDir === "right"
                    ? "Switch to Split Down (Alt+Click)"
                    : "Switch to Split Right"
                }
                aria-label="Toggle split orientation"
                onClick={(e) => {
                  e.stopPropagation();
                  splitEditor(splitDir === "right" ? "down" : "right", pane.id);
                }}
              >
                {splitDir === "right" ? <Rows2 size={13} /> : <Columns2 size={13} />}
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Split Editor Right (Ctrl+\) · [Alt] Split Editor Down"
                aria-label="Split Editor"
                onClick={(e) => {
                  e.stopPropagation();
                  splitEditor(e.altKey ? "down" : "right", pane.id);
                }}
              >
                <Columns2 size={13} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Close Editor Group"
                aria-label="Close Editor Group"
                onClick={(e) => {
                  e.stopPropagation();
                  closePane(pane.id);
                }}
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {paneTab && (
          <div className={doc ? "ce-breadcrumb has-document" : "ce-breadcrumb"}>
            <div className="ce-breadcrumb-path" title={paneFullPath}>
              {paneTab.kind === "env" ? (
                <span>.env vs .env.example</span>
              ) : (
                (paneTab.scratch ? paneTab.name : paneTab.relPath).split("/").map((seg, i, arr) => (
                  <span key={i} className="ce-crumb">
                    {i > 0 && <ChevronRight size={11} className="ce-crumb-sep" />}
                    <span className={i === arr.length - 1 ? "is-leaf" : ""}>{seg}</span>
                  </span>
                ))
              )}
            </div>
            <div className="ce-breadcrumb-meta">
              {paneTab.kind === "file" && paneIsMedia && paneMedia && (
                <span className="term-badge">
                  {paneMedia.kind === "pdf" ? "pdf" : paneMedia.mimeType.replace("image/", "")} ·{" "}
                  {formatBytes(paneMedia.size)}
                  {paneMedia.kind === "image" && paneImageDims
                    ? ` · ${paneImageDims.width} × ${paneImageDims.height}`
                    : ""}
                </span>
              )}
              {doc?.preview && (
                <span className="term-badge">
                  {doc.language} · {formatBytes(doc.preview.size)}
                </span>
              )}
              {paneTab.kind === "file" && !paneIsMedia && paneLine > 0 && (
                <span className="term-badge">L{paneLine}</span>
              )}
              {doc && !doc.preview ? (
                <>
                  <span className="term-badge">{doc.language}</span>
                  <button
                    className="aui-icon-btn"
                    title="Save (Ctrl+S)"
                    aria-label="Save"
                    onClick={() => void save(paneTab.id)}
                  >
                    <Save size={14} />
                  </button>
                  <button
                    className="aui-btn aui-btn-sm"
                    title="Save As (Ctrl+Shift+S)"
                    onClick={() => void save(paneTab.id, true)}
                  >
                    Save As
                  </button>
                  <button
                    className="aui-icon-btn"
                    title="Format JSON"
                    aria-label="Format JSON"
                    onClick={() => {
                      const v = doc.views.get(pane.id);
                      if (v) formatSelection(v, fail);
                    }}
                  >
                    <Braces size={14} />
                  </button>
                  <button
                    className="aui-icon-btn"
                    title="Find and replace (Ctrl+H)"
                    aria-label="Find and replace"
                    onClick={() => setTool("replace")}
                  >
                    <Replace size={14} />
                  </button>
                </>
              ) : (
                !paneLoading && (
                  <span className="term-badge">{doc?.preview?.reason ?? "read-only"}</span>
                )
              )}
              {paneTab.kind === "file" && paneMediaKind === "svg" && (
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() =>
                    setSvgSourceTabs((prev) => ({
                      ...prev,
                      [paneTab.relPath]: !prev[paneTab.relPath],
                    }))
                  }
                >
                  {paneSvgAsSource ? "Preview" : "Source"}
                </button>
              )}
              {paneIsEnvFile && (
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => openEnvCompareTab(pane.id)}
                >
                  <ShieldCheck size={12} />
                  Compare .env
                </button>
              )}
              {paneTab.kind === "file" && paneIsMedia && paneMedia?.kind === "image" && (
                <>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Zoom out"
                    aria-label="Zoom out"
                    onClick={() =>
                      setImageZoomByPane((prev) => {
                        const cur =
                          (prev[paneZoomKey] ?? "fit") === "fit"
                            ? 1
                            : (prev[paneZoomKey] as number);
                        return {
                          ...prev,
                          [paneZoomKey]: Math.max(0.1, Math.round((cur - 0.25) * 100) / 100),
                        };
                      })
                    }
                  >
                    <Minus size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    title={paneImageZoom === "fit" ? "Show actual size" : "Fit to window"}
                    onClick={() =>
                      setImageZoomByPane((prev) => ({
                        ...prev,
                        [paneZoomKey]: (prev[paneZoomKey] ?? "fit") === "fit" ? 1 : "fit",
                      }))
                    }
                  >
                    {paneImageZoom === "fit" ? (
                      <>
                        <Maximize2 size={11} /> Fit
                      </>
                    ) : (
                      <>
                        <Minimize2 size={11} /> {Math.round(paneImageZoom * 100)}%
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Zoom in"
                    aria-label="Zoom in"
                    onClick={() =>
                      setImageZoomByPane((prev) => {
                        const cur =
                          (prev[paneZoomKey] ?? "fit") === "fit"
                            ? 1
                            : (prev[paneZoomKey] as number);
                        return {
                          ...prev,
                          [paneZoomKey]: Math.min(8, Math.round((cur + 0.25) * 100) / 100),
                        };
                      })
                    }
                  >
                    <Plus size={13} />
                  </button>
                </>
              )}
              {paneTab.kind === "file" && (
                <>
                  {doc && (
                    <>
                      <button
                        type="button"
                        className={`aui-icon-btn ${isFocusedPane && tool === "find" ? "is-active" : ""}`}
                        title="Find in file (Ctrl+F)"
                        aria-label="Find in file"
                        onClick={() => {
                          setActivePaneId(pane.id);
                          setTool("find");
                        }}
                      >
                        <Search size={13} />
                      </button>
                      <button
                        type="button"
                        className={`aui-icon-btn ${wrap ? "is-active" : ""}`}
                        title="Toggle word wrap"
                        aria-pressed={wrap}
                        onClick={() => setWrap((v) => !v)}
                      >
                        <WrapText size={13} />
                      </button>
                    </>
                  )}
                  {!paneTab.scratch && (
                    <button
                      type="button"
                      className="aui-icon-btn"
                      title="Copy file path"
                      onClick={() => copyText(paneFullPath, "Path")}
                    >
                      <Copy size={13} />
                    </button>
                  )}
                  {doc && (
                    <button
                      className="aui-btn aui-btn-sm"
                      title="Copy contents"
                      onClick={() => copyText(doc.state.doc.toString(), "Contents")}
                    >
                      Copy
                    </button>
                  )}
                </>
              )}
              {root && (
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Open project folder in Explorer"
                  onClick={() =>
                    void api.openFolderInExplorer(root).catch((err) => notify("error", String(err)))
                  }
                >
                  <ExternalLink size={13} />
                </button>
              )}
            </div>
          </div>
        )}

        {doc && paneIsEnvFile && (
          <div className="pfv-truncated-banner">
            Environment file · Check for secrets before sharing or copying.
          </div>
        )}
        <div
          className={`ce-code-scroll ${
            paneMedia?.kind === "pdf" ? "is-pdf" : paneIsMedia ? "is-media" : ""
          }`}
        >
          {!paneTab ? (
            <div className="ce-empty-state">
              <span className="ce-empty-badge">{initialsForFolder(folderName)}</span>
              <h2>{folderName}</h2>
              <p>
                {root
                  ? "Choose a project file or start a scratch tab."
                  : "Drop a file here or start a scratch tab."}
              </p>
              <div className="ce-shortcuts">
                <button className="aui-btn aui-btn-sm" onClick={() => addScratch()}>
                  <Plus size={13} /> New scratch tab <kbd>Ctrl+N</kbd>
                </button>
                <button className="aui-btn aui-btn-sm" onClick={pickFiles}>
                  <FolderOpen size={13} /> Open file <kbd>Ctrl+O</kbd>
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setActivePaneId(pane.id);
                    setQuickOpen(true);
                  }}
                >
                  <Search size={13} /> Quick Open <kbd>Ctrl+P</kbd>
                </button>
                {root && (
                  <>
                    <button type="button" className="aui-btn aui-btn-sm" onClick={openGlobalSearch}>
                      <Search size={13} /> Global Search <kbd>Ctrl+Shift+F</kbd>
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => setTermOpen(true)}
                    >
                      <SquareTerminal size={13} /> Terminal <kbd>Ctrl+`</kbd>
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : paneTab.kind === "env" ? (
            <div className="pfv-env-wrap">
              <div className="pfv-env-controls">
                <label>
                  Local file
                  <input
                    className="aui-input"
                    value={envRel}
                    onChange={(e) => setEnvRel(e.target.value)}
                  />
                </label>
                <label>
                  Example file
                  <input
                    className="aui-input"
                    value={exampleRel}
                    onChange={(e) => setExampleRel(e.target.value)}
                  />
                </label>
              </div>
              <p className="pfv-env-note">
                Values are masked by default and never leave your machine or sync to GitHub.
              </p>
              {envLoading ? (
                <div className="pfv-state">Comparing environment keys…</div>
              ) : paneError ? (
                <div className="pfv-state is-error">{paneError}</div>
              ) : (
                envDiff && (
                  <table className="pfv-env-table">
                    <thead>
                      <tr>
                        <th>Key</th>
                        <th>Status</th>
                        <th>Local value</th>
                        <th>Example hint</th>
                      </tr>
                    </thead>
                    <tbody>
                      {envDiff.keys.length === 0 ? (
                        <tr>
                          <td colSpan={4}>No keys found in either file.</td>
                        </tr>
                      ) : (
                        envDiff.keys.map((row) => {
                          const status = !row.inEnv
                            ? "Missing in .env"
                            : !row.inExample
                              ? "Extra"
                              : row.isEmptyInEnv
                                ? "Empty"
                                : "Present";
                          const statusClass = !row.inEnv
                            ? "is-miss"
                            : row.isEmptyInEnv
                              ? "is-warn"
                              : !row.inExample
                                ? "is-extra"
                                : "is-ok";
                          return (
                            <tr key={row.key}>
                              <td>
                                <code>{row.key}</code>
                              </td>
                              <td>
                                <span className={`pfv-env-status ${statusClass}`}>{status}</span>
                              </td>
                              <td>
                                {row.inEnv ? (
                                  <span className="pfv-env-masked">
                                    <code>
                                      {row.isEmptyInEnv ? "(empty)" : row.maskedValue || "••••"}
                                    </code>
                                    {!row.isEmptyInEnv && (
                                      <span
                                        className="pfv-env-lock"
                                        title="Raw secret values are never sent to the UI"
                                      >
                                        <Lock size={11} aria-hidden="true" />
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td>
                                <code>{row.exampleHint ?? "—"}</code>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                )
              )}
            </div>
          ) : doc ? (
            <CodeSurface
              key={paneTab.id}
              doc={doc}
              pane={pane.id}
              focused={isFocusedPane}
              wrap={wrap}
              line={paneTab.targetLine}
              col={paneTab.targetCol}
              targetQuery={paneTab.targetQuery}
              jump={paneTab.jumpSeq}
              tool={isFocusedPane ? (doc.preview && tool === "replace" ? "find" : tool) : null}
              closeTool={() => setTool(null)}
              onLine={(line) => {
                if (!isFocusedPane || line !== paneLine)
                  handleSelectLine(pane.id, paneTab.id, line);
              }}
              scratch={(text) => addScratch(text, doc.language, pane.id)}
              fail={fail}
              changed={(dirtyChanged) => {
                if (dirtyChanged) update(doc);
                if (sidebarOpen && sidebarMode === "outline") {
                  window.clearTimeout(outlineTimer.current);
                  outlineTimer.current = window.setTimeout(() => setOutlineTick((n) => n + 1), 200);
                }
              }}
            />
          ) : paneLoading ? (
            <div className="pfv-state">Loading file…</div>
          ) : paneError ? (
            <div className="pfv-state is-error">{paneError}</div>
          ) : paneIsMedia && paneMedia ? (
            paneMedia.kind === "pdf" ? (
              <PdfViewer media={paneMedia} />
            ) : (
              <ImageViewer
                media={paneMedia}
                zoom={paneImageZoom}
                onToggleFit={() =>
                  setImageZoomByPane((prev) => ({
                    ...prev,
                    [paneZoomKey]: (prev[paneZoomKey] ?? "fit") === "fit" ? 1 : "fit",
                  }))
                }
                onDimensions={(dims) =>
                  setImageDimsByPane((prev) => {
                    const curr = prev[paneZoomKey] ?? null;
                    if (
                      curr === dims ||
                      (curr && dims && curr.width === dims.width && curr.height === dims.height)
                    ) {
                      return prev;
                    }
                    return { ...prev, [paneZoomKey]: dims };
                  })
                }
              />
            )
          ) : binarySize !== undefined ? (
            <div className="pfv-state">
              Binary file ({formatBytes(binarySize)}) — preview disabled.
            </div>
          ) : null}
        </div>
        {doc && !doc.dirty && paneBlame && (
          <div className="ce-line-credit" title={paneBlame.summary}>
            <GitCommitHorizontal size={12} /> {paneBlame.author} · {paneBlame.date} ·{" "}
            {paneBlame.summary}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="ce-shell">
      <AppContextMenu
        zoom={zoom}
        onZoom={applyZoomAction}
        actions={[
          { label: "New scratch tab", icon: Plus, shortcut: "Ctrl+N", run: () => addScratch() },
          { label: "Open file…", icon: FolderOpen, shortcut: "Ctrl+O", run: pickFiles },
          { label: "Quick open", icon: Search, shortcut: "Ctrl+P", run: () => setQuickOpen(true) },
        ]}
      />
      <header
        className="ce-topbar"
        data-controls-side={localWindowControlsSide}
        onMouseDown={handleTitleBarMouseDown}
        onDoubleClick={handleTitleBarDoubleClick}
      >
        <div className="ce-topbar-left">
          {localWindowControlsSide === "left" && <WindowControls side="left" />}
          {root && (
            <>
              <button
                type="button"
                className="ce-back-btn"
                title={`Back to Luremo Terminals (${root})`}
                aria-label="Back to Luremo Terminals"
                onClick={() =>
                  void api
                    .openMainTerminalForRoot(root)
                    .catch((err) => notify("error", String(err)))
                }
              >
                <ArrowLeft size={13} aria-hidden="true" />
                <span>Luremo</span>
              </button>
              <button
                type="button"
                className={`aui-icon-btn ${sidebarOpen ? "is-active" : ""}`}
                title="Toggle sidebar (Ctrl+B)"
                aria-label="Toggle sidebar"
                onClick={() => setSidebarOpen((v) => !v)}
              >
                <PanelLeft size={15} />
              </button>
            </>
          )}
          {(!root || !sidebarOpen) && (
            <button
              className="aui-icon-btn"
              title="Refresh files and clean tabs (Ctrl+R)"
              aria-label="Refresh files"
              onClick={handleRefresh}
            >
              <RefreshCw size={14} />
            </button>
          )}
          <button
            className="aui-icon-btn"
            title="Open file (Ctrl+O)"
            aria-label="Open file"
            onClick={pickFiles}
          >
            <FolderOpen size={15} />
          </button>
          <button
            className="aui-icon-btn"
            title="Quick Open (Ctrl+P)"
            aria-label="Quick Open"
            onClick={() => setQuickOpen(true)}
          >
            <Search size={15} />
          </button>
        </div>

        {splitDir ? <div className="ce-topbar-spacer" /> : renderTabStrip(primaryPane)}

        <div className="ce-topbar-right">
          {!splitDir && (
            <button
              type="button"
              className="aui-icon-btn"
              title="Split Editor Right (Ctrl+\) · [Alt] Split Editor Down"
              aria-label="Split Editor Right"
              onClick={(e) => splitEditor(e.altKey ? "down" : "right", "primary")}
            >
              <Columns2 size={14} />
            </button>
          )}
          {root && (
            <>
              <button
                type="button"
                className={`aui-icon-btn ${sidebarOpen && sidebarMode === "search" ? "is-active" : ""}`}
                title="Global Search — files & content (Ctrl+Shift+F)"
                aria-label="Global Search"
                onClick={openGlobalSearch}
              >
                <Search size={14} />
              </button>
              <button
                type="button"
                className={`aui-icon-btn ${termOpen ? "is-active" : ""}`}
                title="Toggle terminal (Ctrl+`)"
                aria-label="Toggle terminal"
                onClick={() => setTermOpen((v) => !v)}
              >
                <SquareTerminal size={14} />
              </button>
            </>
          )}
          {localWindowControlsSide === "right" && <WindowControls side="right" />}
        </div>
      </header>

      <div className="ce-workspace">
        {root && sidebarOpen && (
          <>
            <aside className="ce-sidebar" style={{ width: sidebarWidth }}>
              <div className="ce-sidebar-header">
                <div className="ce-workspace-title" title={root}>
                  <span className="ce-workspace-badge">{initialsForFolder(folderName)}</span>
                  <span className="ce-workspace-name">{folderName}</span>
                </div>
                <div className="ce-sidebar-actions">
                  <button
                    type="button"
                    className={`aui-icon-btn ${showIgnored ? "is-active" : ""}`}
                    title={showIgnored ? "Hide ignored folders" : "Show ignored folders"}
                    aria-pressed={showIgnored}
                    onClick={() => setShowIgnored((v) => !v)}
                  >
                    {showIgnored ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Refresh files and clean tabs (Ctrl+R)"
                    aria-label="Refresh files"
                    onClick={handleRefresh}
                  >
                    <RefreshCw size={13} />
                  </button>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Collapse all folders"
                    aria-label="Collapse all folders"
                    onClick={() => setCollapseSignal((s) => s + 1)}
                  >
                    <ChevronsDownUp size={13} />
                  </button>
                </div>
              </div>

              <div className="ce-sidebar-mode-bar" role="tablist" aria-label="Sidebar panels">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "files"}
                  className={`ce-mode-btn ${sidebarMode === "files" ? "is-active" : ""}`}
                  title="Files"
                  onClick={() => setSidebarMode("files")}
                >
                  <FolderTree size={13} />
                  <span>Files</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "search"}
                  className={`ce-mode-btn ${sidebarMode === "search" ? "is-active" : ""}`}
                  title="Global Search (Ctrl+Shift+F)"
                  onClick={openGlobalSearch}
                >
                  <Search size={13} />
                  <span>Search</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarMode === "outline"}
                  className={`ce-mode-btn ${sidebarMode === "outline" ? "is-active" : ""}`}
                  title="Outline"
                  onClick={() => setSidebarMode("outline")}
                >
                  <ListTree size={13} />
                  <span>Outline</span>
                </button>
              </div>

              <div className="ce-sidebar-body">
                {sidebarMode === "files" && (
                  <ProjectFileTree
                    root={root}
                    activeRelPath={activeTab?.kind === "file" ? activeTab.relPath : undefined}
                    hideHeaderExtras
                    collapseSignal={collapseSignal}
                    refreshSignal={refreshSignal}
                    showIgnoredOverride={showIgnored}
                    onOpenFile={(_r, relPath) => openFileTab(relPath)}
                    onOpenToSide={(_r, relPath) => {
                      if (!splitDirRef.current) setSplitDir("right");
                      openFileTab(relPath, undefined, undefined, undefined, "secondary");
                    }}
                    onCompareEnv={() => openEnvCompareTab()}
                    onNotify={notify}
                    onEntryDeleted={(relPath, isDir) => {
                      const matches = (p: string) =>
                        isDir ? p === relPath || p.startsWith(`${relPath}/`) : p === relPath;
                      const prunePane = (pane: EditorPaneState): EditorPaneState => {
                        const next = pane.tabs.filter(
                          (t) =>
                            t.kind !== "file" ||
                            t.scratch ||
                            docs.get(t.id)?.dirty ||
                            !matches(t.relPath),
                        );
                        const nextActive = next.some((t) => t.id === pane.activeTabId)
                          ? pane.activeTabId
                          : (next[next.length - 1]?.id ?? "");
                        return { ...pane, tabs: next, activeTabId: nextActive };
                      };
                      const nextPrimary = prunePane(primaryPaneRef.current);
                      const nextSecondary = prunePane(secondaryPaneRef.current);
                      if (splitDirRef.current && nextSecondary.tabs.length === 0) {
                        setPrimaryPane(nextPrimary);
                        setSecondaryPane({ id: "secondary", tabs: [], activeTabId: "" });
                        setSplitDir(null);
                        setActivePaneId("primary");
                      } else if (splitDirRef.current && nextPrimary.tabs.length === 0) {
                        setPrimaryPane({
                          id: "primary",
                          tabs: nextSecondary.tabs,
                          activeTabId: nextSecondary.activeTabId,
                        });
                        setSecondaryPane({ id: "secondary", tabs: [], activeTabId: "" });
                        setSplitDir(null);
                        setActivePaneId("primary");
                      } else {
                        setPrimaryPane(nextPrimary);
                        setSecondaryPane(nextSecondary);
                      }
                      setRecents((list) => list.filter((path) => !matches(path)));
                      setQuickIndex(null);
                    }}
                    onFindInFolder={(relFolder) => {
                      const clean = relFolder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
                      setSearchInclude(clean ? `${clean}/` : "");
                      if (clean) setSearchFiltersOpen(true);
                      openGlobalSearch();
                    }}
                  />
                )}

                {sidebarMode === "search" && (
                  <div className="ce-search-panel">
                    <div className="ce-search-input-row">
                      <input
                        ref={searchInputRef}
                        className="aui-input"
                        placeholder="Search files & code…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchCase ? "is-active" : ""}`}
                        title="Match case"
                        aria-pressed={searchCase}
                        onClick={() => setSearchCase((v) => !v)}
                      >
                        Aa
                      </button>
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchWholeWord ? "is-active" : ""}`}
                        title="Match whole word"
                        aria-pressed={searchWholeWord}
                        onClick={() => setSearchWholeWord((v) => !v)}
                      >
                        ab
                      </button>
                      <button
                        type="button"
                        className={`ce-toggle-btn ${searchFiltersOpen ? "is-active" : ""}`}
                        title="Include / exclude filters"
                        aria-pressed={searchFiltersOpen}
                        onClick={() => setSearchFiltersOpen((v) => !v)}
                      >
                        <SlidersHorizontal size={12} />
                      </button>
                    </div>

                    <div className="ce-search-scope-row">
                      <div className="ce-scope-pills" role="group" aria-label="Search scope">
                        {(["all", "files", "content"] as SearchScope[]).map((scope) => (
                          <button
                            key={scope}
                            type="button"
                            className={`ce-scope-pill ${searchScope === scope ? "is-active" : ""}`}
                            onClick={() => setSearchScope(scope)}
                          >
                            {scope === "all" ? "All" : scope === "files" ? "Files" : "Content"}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={`ce-toggle-inline ${searchIncludeIgnored ? "is-active" : ""}`}
                        title="Include ignored folders (node_modules, target, dist…)"
                        aria-pressed={searchIncludeIgnored}
                        onClick={() => setSearchIncludeIgnored((v) => !v)}
                      >
                        {searchIncludeIgnored ? <Eye size={11} /> : <EyeOff size={11} />}
                        <span>Ignored</span>
                      </button>
                    </div>

                    {searchFiltersOpen && (
                      <div className="ce-search-filters">
                        <input
                          className="aui-input"
                          placeholder="Include (e.g. *.ts, src/)"
                          value={searchInclude}
                          onChange={(e) => setSearchInclude(e.target.value)}
                        />
                        <input
                          className="aui-input"
                          placeholder="Exclude (e.g. *.test.ts, dist/)"
                          value={searchExclude}
                          onChange={(e) => setSearchExclude(e.target.value)}
                        />
                      </div>
                    )}

                    {searchResult && searchQuery.trim() && !searchLoading && (
                      <div className="ce-search-summary">
                        <span>
                          {visibleFileMatches.length} files ·{" "}
                          {visibleContentGroups.reduce((sum, g) => sum + g.matches.length, 0)}{" "}
                          matches
                          {searchResult.truncated ? " (capped)" : ""}
                        </span>
                        {visibleContentGroups.length > 0 && (
                          <button
                            type="button"
                            className="ce-link-btn"
                            onClick={() => {
                              const allCollapsed = visibleContentGroups.every(
                                (g) => collapsedSearchFiles[g.relPath],
                              );
                              if (allCollapsed) {
                                setCollapsedSearchFiles({});
                              } else {
                                const next: Record<string, boolean> = {};
                                for (const g of visibleContentGroups) next[g.relPath] = true;
                                setCollapsedSearchFiles(next);
                              }
                            }}
                          >
                            {visibleContentGroups.every((g) => collapsedSearchFiles[g.relPath])
                              ? "Expand"
                              : "Collapse"}
                          </button>
                        )}
                      </div>
                    )}

                    {searchError && <div className="proj-tree-error">{searchError}</div>}

                    <div className="ce-search-results">
                      {searchLoading ? (
                        <div className="ce-panel-empty">Searching project…</div>
                      ) : !searchQuery.trim() ? (
                        <div className="ce-panel-empty">
                          Type to search code file names and contents across the entire directory.
                        </div>
                      ) : visibleFileMatches.length === 0 && visibleContentGroups.length === 0 ? (
                        <div className="ce-panel-empty">
                          No matches found
                          {searchResult
                            ? ` (${searchResult.totalFilesScanned} files scanned).`
                            : "."}
                        </div>
                      ) : (
                        <>
                          {visibleFileMatches.length > 0 && (
                            <div className="ce-search-section">
                              <div className="ce-search-section-title">
                                Files ({visibleFileMatches.length})
                              </div>
                              {visibleFileMatches.map((relPath) => (
                                <button
                                  key={`file-${relPath}`}
                                  type="button"
                                  className="ce-search-file-hit"
                                  title={relPath}
                                  onClick={() => openFileTab(relPath)}
                                >
                                  <FileCode2 size={12} />
                                  <span className="ce-search-file-name">{fileNameOf(relPath)}</span>
                                  <span className="ce-search-file-dir">{relPath}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {visibleContentGroups.length > 0 && (
                            <div className="ce-search-section">
                              <div className="ce-search-section-title">
                                Content ({visibleContentGroups.length} files)
                              </div>
                              {visibleContentGroups.map((group) => {
                                const isCollapsed = Boolean(collapsedSearchFiles[group.relPath]);
                                return (
                                  <div key={group.relPath} className="ce-search-group">
                                    <button
                                      type="button"
                                      className="ce-search-group-header"
                                      title={group.relPath}
                                      onClick={() =>
                                        setCollapsedSearchFiles((prev) => ({
                                          ...prev,
                                          [group.relPath]: !prev[group.relPath],
                                        }))
                                      }
                                    >
                                      {isCollapsed ? (
                                        <ChevronRight size={12} />
                                      ) : (
                                        <ChevronDown size={12} />
                                      )}
                                      <span className="ce-search-group-name">
                                        {fileNameOf(group.relPath)}
                                      </span>
                                      <span className="ce-search-group-count">
                                        {group.matches.length}
                                      </span>
                                    </button>
                                    {!isCollapsed &&
                                      group.matches.map((hit, idx) => (
                                        <button
                                          key={`${hit.relPath}:${hit.line}:${idx}`}
                                          type="button"
                                          className="ce-search-hit"
                                          title={`${hit.relPath}:${hit.line}`}
                                          onClick={() =>
                                            openFileTab(
                                              hit.relPath,
                                              hit.line,
                                              hit.col,
                                              searchQuery.trim(),
                                            )
                                          }
                                        >
                                          <span className="ce-search-hit-lineno">{hit.line}</span>
                                          <code className="ce-search-hit-text">
                                            {renderHighlightedSnippet(
                                              hit.text,
                                              hit.col,
                                              hit.matchLen,
                                            )}
                                          </code>
                                        </button>
                                      ))}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}

                {sidebarMode === "outline" && (
                  <div className="ce-outline-panel">
                    {activeTab?.kind !== "file" ? (
                      <div className="ce-panel-empty">Open a file to inspect its outline.</div>
                    ) : outlineSymbols.length === 0 ? (
                      <div className="ce-panel-empty">No symbols detected in this file.</div>
                    ) : (
                      outlineSymbols.map((sym, idx) => (
                        <button
                          key={`${sym.name}:${sym.line}:${idx}`}
                          type="button"
                          className="ce-outline-row"
                          onClick={() => {
                            if (activeDoc) {
                              const v = activeDoc.views.get(activePaneId);
                              if (v) gotoLine(v, sym.line);
                            } else openFileTab(activeTab.relPath, sym.line);
                          }}
                          title={`${sym.kind} ${sym.name} (line ${sym.line})`}
                        >
                          <span className={`ce-outline-kind kind-${sym.kind}`}>
                            {sym.kind.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="ce-outline-name">{sym.name}</span>
                          <span className="ce-outline-line">{sym.line}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="ce-sidebar-footer">
                <button
                  type="button"
                  className="ce-footer-btn"
                  onClick={() => setSidebarMode("outline")}
                  title="Show outline"
                >
                  <ListTree size={12} />
                  <span>Outline</span>
                </button>
                <button
                  type="button"
                  className="ce-footer-btn"
                  onClick={() => openEnvCompareTab()}
                  title="Compare .env vs .env.example (values masked)"
                >
                  <ShieldCheck size={12} />
                  <span>.env diff</span>
                </button>
              </div>
            </aside>
            <div
              className="ce-resizer-x"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={(e) => {
                if (e.button === 0) {
                  resizeModeRef.current = "x";
                  document.body.classList.add("is-ce-resizing-x");
                }
              }}
            />
          </>
        )}

        <main className="ce-main">
          {(!termOpen || !termMaximized) && (
            <section className="ce-editor-area">
              {splitDir ? (
                <div ref={splitContainerRef} className={`ce-split-container is-${splitDir}`}>
                  {renderPane(primaryPane, { flex: `${splitRatio} 1 0` })}
                  <div
                    className={`ce-split-resizer is-${splitDir}`}
                    role="separator"
                    aria-orientation={splitDir === "right" ? "vertical" : "horizontal"}
                    aria-label="Resize split editor"
                    onMouseDown={(e) => {
                      if (e.button === 0) {
                        resizeModeRef.current = "split";
                        document.body.classList.add(
                          splitDir === "right" ? "is-ce-resizing-x" : "is-ce-resizing-y",
                        );
                      }
                    }}
                  />
                  {renderPane(secondaryPane, { flex: `${1 - splitRatio} 1 0` })}
                </div>
              ) : (
                renderPane(primaryPane, { flex: "1 1 0" })
              )}
            </section>
          )}

          {termOpen !== null && (
            <>
              {termOpen && !termMaximized && (
                <div
                  className="ce-resizer-y"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize terminal panel"
                  onMouseDown={(e) => {
                    if (e.button === 0) {
                      resizeModeRef.current = "y";
                      document.body.classList.add("is-ce-resizing-y");
                    }
                  }}
                />
              )}
              <div
                className="ce-term-wrap"
                style={
                  !termOpen
                    ? { display: "none" }
                    : termMaximized
                      ? { flex: 1, minHeight: 0 }
                      : { height: termHeight }
                }
              >
                <Suspense fallback={<div className="ce-panel-empty">Opening terminal…</div>}>
                  <CodeEditorTerminal
                    root={root}
                    theme={theme}
                    visible={termOpen}
                    maximized={termMaximized}
                    onToggleMaximize={() => setTermMaximized((v) => !v)}
                    onClosePanel={() => {
                      setTermMaximized(false);
                      setTermOpen(false);
                    }}
                    onCloseLastTab={() => {
                      setTermMaximized(false);
                      setTermOpen(null);
                    }}
                    onOpenFileLink={handleOpenFileLink}
                  />
                </Suspense>
              </div>
            </>
          )}
        </main>
      </div>

      {prompt}
      {quickOpen && (
        <div
          className="ce-quick-open-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Quick open file"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setQuickOpen(false);
          }}
        >
          <div className="ce-quick-open">
            <div className="ce-quick-open-input-wrap">
              <Search size={14} />
              <input
                ref={quickInputRef}
                className="ce-quick-open-input"
                placeholder={root ? "File name or path:line…" : "Find a recent file…"}
                value={quickQuery}
                onChange={(e) => {
                  setQuickQuery(e.target.value);
                  setQuickCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setQuickCursor((c) => Math.min(Math.max(0, quickMatches.length - 1), c + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setQuickCursor((c) => Math.max(0, c - 1));
                  } else if (e.key === "Enter" && quickMatches[quickCursor]) {
                    e.preventDefault();
                    openFileTab(quickMatches[quickCursor], location.line, location.col);
                    setQuickOpen(false);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setQuickOpen(false);
                  }
                }}
              />
            </div>
            <div className="ce-quick-open-list">
              {root && quickIndex === null && quickMatches.length === 0 ? (
                <div className="ce-panel-empty">Indexing project files…</div>
              ) : quickMatches.length === 0 ? (
                <div className="ce-panel-empty">No matching files.</div>
              ) : (
                quickMatches.map((relPath, idx) => (
                  <button
                    key={relPath}
                    type="button"
                    className={`ce-quick-open-row ${idx === quickCursor ? "is-selected" : ""}`}
                    onMouseEnter={() => setQuickCursor(idx)}
                    onClick={() => {
                      openFileTab(relPath, location.line, location.col);
                      setQuickOpen(false);
                    }}
                  >
                    <FileCode2 size={13} />
                    <span className="ce-quick-open-name">{fileNameOf(relPath)}</span>
                    <span className="ce-quick-open-path">{relPath}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tabDrag && (
        <div
          className="ce-tab-drag-ghost"
          style={{ left: tabDrag.x + 12, top: tabDrag.y + 12 }}
          aria-hidden="true"
        >
          {tabDrag.tab.kind === "env" ? (
            <ShieldCheck size={12} />
          ) : detectMediaFileKind(tabDrag.tab.relPath) === "pdf" ? (
            <FileText size={12} />
          ) : detectMediaFileKind(tabDrag.tab.relPath) ? (
            <FileImage size={12} />
          ) : (
            <FileCode2 size={12} />
          )}
          <span>{tabDrag.tab.name}</span>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.kind}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
