import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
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
import { CodeEditorTerminal } from "./CodeEditorTerminal";
import { useLook } from "../../lib/appearance";
import { tokenizeCodeLine, type CodeToken } from "../../lib/codeHighlight";
import { extractCodeOutline, type OutlineSymbol } from "../../lib/codeOutline";
import { fuzzyScore } from "../../lib/fuzzy";
import { api } from "../../lib/tauri";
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

interface CodeEditorWindowProps {
  root: string;
}

interface EditorTab {
  id: string;
  relPath: string;
  name: string;
  kind: "file" | "env";
  targetLine?: number;
  targetCol?: number;
  jumpSeq: number;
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

const PaneCodeViewer = memo(function PaneCodeViewer({
  tabId,
  preview,
  wrap,
  isEnvFile,
  activeLine,
  highlightLine,
  highlightQuery,
  activeBlame,
  jumpSeq,
  onSelectLine,
}: Omit<CodeViewerProps, "tokenizedLines">) {
  const tokenizedLines = useMemo(() => {
    const lang = preview.language ?? "plain";
    return preview.content.split(/\r?\n/).map((line) => tokenizeCodeLine(line, lang));
  }, [preview.content, preview.language]);

  return (
    <CodeViewer
      tabId={tabId}
      preview={preview}
      tokenizedLines={tokenizedLines}
      wrap={wrap}
      isEnvFile={isEnvFile}
      activeLine={activeLine}
      highlightLine={highlightLine}
      highlightQuery={highlightQuery}
      activeBlame={activeBlame}
      jumpSeq={jumpSeq}
      onSelectLine={onSelectLine}
    />
  );
});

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
  const isFit = zoom === "fit";

  useEffect(() => {
    setDims(null);
    onDimensions(null);
  }, [media.relPath, onDimensions]);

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
              onDimensions(next);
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
  const start = col - 1;
  const end = Math.min(text.length, start + matchLen);
  if (start >= text.length) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark className="ce-match-mark">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

interface CodeViewerProps {
  tabId: string;
  preview: ProjectFilePreview;
  tokenizedLines: CodeToken[][];
  wrap: boolean;
  isEnvFile: boolean;
  activeLine: number;
  highlightLine: number;
  highlightQuery: string;
  activeBlame: ProjectGitBlameLine | null;
  jumpSeq: number;
  onSelectLine: (tabId: string, line: number) => void;
}

const CodeViewer = memo(function CodeViewer({
  tabId,
  preview,
  tokenizedLines,
  wrap,
  isEnvFile,
  activeLine,
  highlightLine,
  highlightQuery,
  activeBlame,
  jumpSeq,
  onSelectLine,
}: CodeViewerProps) {
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    lineRefs.current.clear();
  }, [tabId]);

  useEffect(() => {
    if (highlightLine <= 0) return;
    const raf = requestAnimationFrame(() => {
      lineRefs.current.get(highlightLine)?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(raf);
  }, [highlightLine, jumpSeq, tabId]);

  const lowerQuery = highlightQuery.trim().toLowerCase();

  return (
    <div className={`pfv-code ce-code ${wrap ? "is-wrap" : ""}`}>
      {isEnvFile && (
        <div className="pfv-truncated-banner">
          Raw environment file preview — avoid sharing screenshots or copying secrets into web
          tools. Use Compare .env for masked key diffs.
        </div>
      )}
      {preview.truncated && (
        <div className="pfv-truncated-banner">
          Showing first 512 KiB of {formatBytes(preview.size)}.
        </div>
      )}
      {tokenizedLines.map((tokens, idx) => {
        const lineNum = idx + 1;
        const isActiveLine = activeLine === lineNum;
        const isTarget = highlightLine === lineNum;
        const showInlineMatch = Boolean(isTarget && lowerQuery);

        return (
          <div
            key={lineNum}
            ref={(el) => {
              if (el) lineRefs.current.set(lineNum, el);
              else lineRefs.current.delete(lineNum);
            }}
            className={`pfv-line ce-line ${isTarget ? "is-target" : ""} ${
              isActiveLine ? "is-active-line" : ""
            }`}
            onClick={() => onSelectLine(tabId, lineNum)}
          >
            <span className="pfv-gutter">{lineNum}</span>
            <span className="pfv-line-text">
              {tokens.length === 0
                ? "\u00a0"
                : showInlineMatch
                  ? renderTokenLineWithMatch(tokens, lowerQuery)
                  : tokens.map((t, ti) => (
                      <span key={ti} className={t.kind === "plain" ? undefined : `tok-${t.kind}`}>
                        {t.text}
                      </span>
                    ))}
              {isActiveLine && activeBlame && (
                <span
                  className="ce-blame-hint"
                  title={`${activeBlame.commitSha} · ${activeBlame.author}${
                    activeBlame.date ? ` (${activeBlame.date})` : ""
                  }\n${activeBlame.summary}`}
                >
                  <GitCommitHorizontal size={11} aria-hidden="true" />
                  {activeBlame.author}
                  {activeBlame.date ? `, ${activeBlame.date}` : ""}
                  {activeBlame.summary ? ` · ${activeBlame.summary}` : ""}
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
});

function renderTokenLineWithMatch(tokens: CodeToken[], lowerQuery: string) {
  if (!lowerQuery) return null;
  const full = tokens.map((t) => t.text).join("");
  const lower = full.toLowerCase();
  const ranges: [number, number][] = [];
  let from = 0;
  while (from < lower.length) {
    const idx = lower.indexOf(lowerQuery, from);
    if (idx === -1) break;
    ranges.push([idx, idx + lowerQuery.length]);
    from = idx + lowerQuery.length;
  }
  if (ranges.length === 0) {
    return tokens.map((t, ti) => (
      <span key={ti} className={t.kind === "plain" ? undefined : `tok-${t.kind}`}>
        {t.text}
      </span>
    ));
  }
  const nodes: React.ReactNode[] = [];
  let pos = 0;
  let rIdx = 0;
  for (let ti = 0; ti < tokens.length; ti += 1) {
    const tok = tokens[ti];
    const tokEnd = pos + tok.text.length;
    const cls = tok.kind === "plain" ? undefined : `tok-${tok.kind}`;
    let cursor = pos;
    while (rIdx < ranges.length && ranges[rIdx][0] < tokEnd) {
      const [mStart, mEnd] = ranges[rIdx];
      if (mEnd <= cursor) {
        rIdx += 1;
        continue;
      }
      if (mStart > cursor) {
        nodes.push(
          <span key={`${ti}-${cursor}`} className={cls}>
            {full.slice(cursor, mStart)}
          </span>,
        );
      }
      const hiStart = Math.max(cursor, mStart);
      const hiEnd = Math.min(tokEnd, mEnd);
      nodes.push(
        <mark key={`${ti}-m-${hiStart}`} className="ce-match-mark">
          {full.slice(hiStart, hiEnd)}
        </mark>,
      );
      cursor = hiEnd;
      if (mEnd <= tokEnd) rIdx += 1;
      else break;
    }
    if (cursor < tokEnd) {
      nodes.push(
        <span key={`${ti}-e-${cursor}`} className={cls}>
          {full.slice(cursor, tokEnd)}
        </span>,
      );
    }
    pos = tokEnd;
  }
  return nodes;
}

export function CodeEditorWindow({ root }: CodeEditorWindowProps) {
  const folderName = pathBaseName(root) || root;
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [sidebarOpen, setSidebarOpen] = useState(true);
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
    activePaneId === "secondary" && splitDir
      ? secondaryPane.activeTabId
      : primaryPane.activeTabId;

  const [previewCache, setPreviewCache] = useState<Record<string, ProjectFilePreview>>({});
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

  // In-file Find
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [jumpHighlightQuery, setJumpHighlightQuery] = useState("");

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
  const { applyAction: applyZoomAction } = useAppZoom();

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

  const activePreview = useMemo(() => {
    if (!activeTab || activeTab.kind !== "file" || isShowingMedia) return null;
    return previewCache[activeTab.relPath] ?? null;
  }, [activeTab, isShowingMedia, previewCache]);

  const setPaneState = useCallback(
    (paneId: PaneId, updater: (prev: EditorPaneState) => EditorPaneState) => {
      if (paneId === "secondary") setSecondaryPane(updater);
      else setPrimaryPane(updater);
    },
    [],
  );

  const getPaneRef = useCallback(
    (paneId: PaneId) => (paneId === "secondary" ? secondaryPaneRef.current : primaryPaneRef.current),
    [],
  );

  const openFileTab = useCallback(
    (
      relPath: string,
      line?: number,
      col?: number,
      highlightTerm?: string,
      targetPane?: PaneId,
    ) => {
      const clean = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!clean) return;
      const paneId: PaneId =
        targetPane ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      if (paneId === "secondary" && !splitDirRef.current) {
        setSplitDir("right");
      }
      setActivePaneId(paneId);

      const pane = getPaneRef(paneId);
      const existing = pane.tabs.find((t) => t.kind === "file" && t.relPath === clean);
      if (existing) {
        setPaneState(paneId, (prev) => ({
          ...prev,
          activeTabId: existing.id,
          tabs:
            line && line > 0
              ? prev.tabs.map((t) =>
                  t.id === existing.id
                    ? { ...t, targetLine: line, targetCol: col, jumpSeq: t.jumpSeq + 1 }
                    : t,
                )
              : prev.tabs,
        }));
        if (line && line > 0) {
          setActiveLineByTab((m) => ({ ...m, [`${paneId}:${existing.id}`]: line }));
          setJumpHighlightQuery(highlightTerm ?? "");
        } else if (highlightTerm !== undefined) {
          setJumpHighlightQuery(highlightTerm);
        }
        return;
      }

      const id = `file:${clean}`;
      const next: EditorTab = {
        id,
        relPath: clean,
        name: fileNameOf(clean),
        kind: "file",
        targetLine: line,
        targetCol: col,
        jumpSeq: 1,
      };
      setPaneState(paneId, (prev) => ({
        ...prev,
        tabs: [...prev.tabs, next],
        activeTabId: id,
      }));
      if (line && line > 0) {
        setActiveLineByTab((m) => ({ ...m, [`${paneId}:${id}`]: line }));
      }
      setJumpHighlightQuery(highlightTerm ?? "");
    },
    [getPaneRef, setPaneState],
  );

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
          tabs: [
            ...prev.tabs,
            { id, relPath: ".env", name: ".env diff", kind: "env", jumpSeq: 1 },
          ],
          activeTabId: id,
        };
      });
    },
    [setPaneState],
  );

  const closePane = useCallback((paneId: PaneId) => {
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
  }, []);

  const closeTab = useCallback(
    (id: string, targetPane?: PaneId) => {
      const paneId: PaneId =
        targetPane ?? (splitDirRef.current ? activePaneIdRef.current : "primary");
      const cur = getPaneRef(paneId);
      const idx = cur.tabs.findIndex((t) => t.id === id);
      if (idx === -1) return;
      const next = cur.tabs.filter((t) => t.id !== id);
      if (next.length === 0 && splitDirRef.current) {
        closePane(paneId);
        return;
      }
      const nextActive =
        cur.activeTabId === id ? (next[Math.min(idx, next.length - 1)]?.id ?? "") : cur.activeTabId;
      setPaneState(paneId, (prev) => ({
        ...prev,
        tabs: next,
        activeTabId: nextActive,
      }));
    },
    [closePane, getPaneRef, setPaneState],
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
    const targets = [primaryActiveTab, secondaryActiveTab].filter(
      (t): t is EditorTab => Boolean(t && t.kind === "file"),
    );
    const seen = new Set<string>();
    for (const tab of targets) {
      const rel = tab.relPath;
      if (seen.has(rel)) continue;
      seen.add(rel);
      const mediaKind = detectMediaFileKind(rel);
      const wantsMedia =
        mediaKind === "image" ||
        mediaKind === "pdf" ||
        (mediaKind === "svg" && !svgSourceTabs[rel]);
      const cacheKey = `${wantsMedia ? "media" : "text"}:${rel}`;
      if (wantsMedia ? mediaCache[rel] : previewCache[rel]) continue;
      if (loadingByPath[cacheKey] || errorByPath[cacheKey]) continue;

      setLoadingByPath((prev) => ({ ...prev, [cacheKey]: true }));
      const promise = wantsMedia
        ? api.readProjectMediaPreview(root, rel).then((res) => {
            setMediaCache((prev) => ({ ...prev, [rel]: res }));
          })
        : api.readProjectFilePreview(root, rel).then((res) => {
            setPreviewCache((prev) => ({ ...prev, [rel]: res }));
          });
      void promise
        .catch((err) => {
          setErrorByPath((prev) => ({ ...prev, [cacheKey]: String(err) }));
        })
        .finally(() => {
          setLoadingByPath((prev) => {
            const next = { ...prev };
            delete next[cacheKey];
            return next;
          });
        });
    }
  }, [
    errorByPath,
    loadingByPath,
    mediaCache,
    previewCache,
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
    setSearchLoading(true);
    setSearchError("");
    const timer = window.setTimeout(() => {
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
          if (!cancelled) setSearchLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    root,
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
    if (!quickOpen || quickIndex !== null) return;
    let cancelled = false;
    void api
      .listProjectFilesIndex(root)
      .then((list) => {
        if (!cancelled) setQuickIndex(list);
      })
      .catch(() => {
        if (!cancelled) setQuickIndex([]);
      });
    return () => {
      cancelled = true;
    };
  }, [quickIndex, quickOpen, root]);

  useEffect(() => {
    if (quickOpen) {
      setQuickCursor(0);
      requestAnimationFrame(() => quickInputRef.current?.select());
    }
  }, [quickOpen]);

  const quickMatches = useMemo(() => {
    if (!quickIndex) return [];
    const q = quickQuery.trim();
    if (!q) return quickIndex.slice(0, 60);
    return quickIndex
      .map((path) => ({ path, score: fuzzyScore(q, path) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.path);
  }, [quickIndex, quickQuery]);

  const lines = useMemo(() => {
    if (!activePreview || activePreview.isBinary) return [];
    return activePreview.content.split(/\r?\n/);
  }, [activePreview]);

  // Lazy: only parse outline when Outline sidebar is actually visible
  const outlineSymbols: OutlineSymbol[] = useMemo(() => {
    if (!sidebarOpen || sidebarMode !== "outline" || !activePreview || activePreview.isBinary) {
      return [];
    }
    return extractCodeOutline(activePreview.content, activePreview.language);
  }, [activePreview, sidebarMode, sidebarOpen]);

  const matchLines = useMemo(() => {
    if (!findOpen) return [];
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(q)) hits.push(i + 1);
    }
    return hits;
  }, [findOpen, findQuery, lines]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [findQuery]);

  const activeLine = activeTab
    ? (activeLineByTab[`${activePaneId}:${activeTab.id}`] ?? activeTab.targetLine ?? 0)
    : 0;

  // Fetch inline git blame for active line (debounced + cached)
  const blameKey =
    activeTab?.kind === "file" && activeLine > 0 ? `${activeTab.relPath}:${activeLine}` : "";
  useEffect(() => {
    if (!blameKey || !activeTab || activeTab.kind !== "file" || activeLine <= 0) return;
    if (blameKey in blameCache) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .getProjectGitBlameLine(root, activeTab.relPath, activeLine)
        .then((res) => {
          if (!cancelled) setBlameCache((prev) => ({ ...prev, [blameKey]: res }));
        })
        .catch(() => {
          if (!cancelled) setBlameCache((prev) => ({ ...prev, [blameKey]: null }));
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeLine, activeTab, blameCache, blameKey, root]);

  const openGlobalSearch = useCallback(() => {
    setSidebarOpen(true);
    setSidebarMode("search");
    requestAnimationFrame(() => searchInputRef.current?.select());
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (quickOpen) {
          e.preventDefault();
          setQuickOpen(false);
        } else if (findOpen) {
          e.preventDefault();
          setFindOpen(false);
        }
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.isComposing) return;
      const zoomAction = resolveZoomAction(e);
      if (zoomAction) {
        e.preventDefault();
        applyZoomAction(zoomAction);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "p" && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (key === "f" && e.shiftKey) {
        e.preventDefault();
        openGlobalSearch();
      } else if (key === "f" && !e.shiftKey && activeTab?.kind === "file") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.select());
      } else if (key === "w" && activeTabId) {
        e.preventDefault();
        closeTab(activeTabId, activePaneId);
      } else if (key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key === "\\") {
        e.preventDefault();
        splitEditor(e.altKey ? "down" : "right");
      } else if (e.key === "`") {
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
    activePaneId,
    activeTab?.kind,
    activeTabId,
    applyZoomAction,
    closeTab,
    findOpen,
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

  const handleRefresh = () => {
    setRefreshSignal((s) => s + 1);
    setEnvRefreshSeq((s) => s + 1);
    setQuickIndex(null);
    setBlameCache({});
    setPreviewCache({});
    setMediaCache({});
    setErrorByPath({});
  };

  const handleSelectLine = useCallback(
    (paneId: PaneId, tabId: string, lineNum: number) => {
      setActivePaneId(paneId);
      setActiveLineByTab((prev) => ({ ...prev, [`${paneId}:${tabId}`]: lineNum }));
    },
    [],
  );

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
    const resolveDrop = (clientX: number, clientY: number, sourcePane: PaneId): TabDropTarget | null => {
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
          const isDraggingThis =
            tabDrag?.sourcePane === pane.id && tabDrag.tab.id === tab.id;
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
          title="Quick Open file (Ctrl+P)"
          aria-label="Quick Open file"
          onClick={() => {
            setActivePaneId(pane.id);
            setQuickOpen(true);
          }}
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
    const paneSvgAsSource = Boolean(paneTab && svgSourceTabs[paneTab.relPath]);
    const paneIsMedia = Boolean(
      paneTab?.kind === "file" &&
        (paneMediaKind === "image" ||
          paneMediaKind === "pdf" ||
          (paneMediaKind === "svg" && !paneSvgAsSource)),
    );
    const paneCacheKey = paneTab ? `${paneIsMedia ? "media" : "text"}:${paneTab.relPath}` : "";
    const panePreview =
      paneTab?.kind === "file" && !paneIsMedia ? (previewCache[paneTab.relPath] ?? null) : null;
    const paneMedia =
      paneTab?.kind === "file" && paneIsMedia ? (mediaCache[paneTab.relPath] ?? null) : null;
    const paneLoading = Boolean(paneCacheKey && loadingByPath[paneCacheKey]);
    const paneError =
      paneTab?.kind === "env"
        ? (errorByPath["env:compare"] ?? "")
        : paneCacheKey
          ? (errorByPath[paneCacheKey] ?? "")
          : "";
    const paneFullPath = paneTab
      ? `${root.replace(/[/\\]+$/, "")}/${paneTab.relPath}`.replace(
          /\//g,
          navigator.userAgent.includes("Windows") ? "\\" : "/",
        )
      : root;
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
    const paneFindOpen = isFocusedPane && paneTab?.kind === "file" && !paneIsMedia && findOpen;
    const paneHighlightLine =
      paneFindOpen && matchLines.length > 0
        ? matchLines[activeMatchIdx % matchLines.length]
        : paneLine;
    const paneHighlightQuery = paneFindOpen ? findQuery : jumpHighlightQuery;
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
          <div className="ce-breadcrumb">
            <div className="ce-breadcrumb-path" title={paneFullPath}>
              {paneTab.kind === "env" ? (
                <span>.env vs .env.example</span>
              ) : (
                paneTab.relPath.split("/").map((seg, i, arr) => (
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
                  {paneMedia.kind === "pdf"
                    ? "pdf"
                    : paneMedia.mimeType.replace("image/", "")}{" "}
                  · {formatBytes(paneMedia.size)}
                  {paneMedia.kind === "image" && paneImageDims
                    ? ` · ${paneImageDims.width} × ${paneImageDims.height}`
                    : ""}
                </span>
              )}
              {paneTab.kind === "file" && !paneIsMedia && panePreview && (
                <span className="term-badge">
                  {panePreview.language} · {formatBytes(panePreview.size)}
                  {panePreview.truncated ? " · truncated" : ""}
                </span>
              )}
              {paneTab.kind === "file" && !paneIsMedia && paneLine > 0 && (
                <span className="term-badge">L{paneLine}</span>
              )}
              <span className="term-badge">read-only</span>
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
                        const cur = (prev[paneZoomKey] ?? "fit") === "fit" ? 1 : (prev[paneZoomKey] as number);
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
                        const cur = (prev[paneZoomKey] ?? "fit") === "fit" ? 1 : (prev[paneZoomKey] as number);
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
                  {!paneIsMedia && (
                    <>
                      <button
                        type="button"
                        className={`aui-icon-btn ${paneFindOpen ? "is-active" : ""}`}
                        title="Find in file (Ctrl+F)"
                        aria-label="Find in file"
                        onClick={() => {
                          setActivePaneId(pane.id);
                          setFindOpen(true);
                          requestAnimationFrame(() => findInputRef.current?.select());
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
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Copy file path"
                    onClick={() => copyText(paneFullPath, "Path")}
                  >
                    <Copy size={13} />
                  </button>
                  {!paneIsMedia && panePreview && !panePreview.isBinary && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => copyText(panePreview.content, "File contents")}
                    >
                      Copy
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="aui-icon-btn"
                title="Open project folder in Explorer"
                onClick={() =>
                  void api
                    .openFolderInExplorer(root)
                    .catch((err) => notify("error", String(err)))
                }
              >
                <ExternalLink size={13} />
              </button>
            </div>
          </div>
        )}

        {paneFindOpen && (
          <div className="pfv-find-bar">
            <input
              ref={findInputRef}
              className="aui-input"
              placeholder="Find in file…"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matchLines.length > 0) {
                  e.preventDefault();
                  setActiveMatchIdx((i) =>
                    e.shiftKey
                      ? (i - 1 + matchLines.length) % matchLines.length
                      : (i + 1) % matchLines.length,
                  );
                }
              }}
            />
            <span className="pfv-find-count">
              {findQuery.trim()
                ? matchLines.length === 0
                  ? "0 matches"
                  : `${(activeMatchIdx % matchLines.length) + 1} / ${matchLines.length} lines`
                : ""}
            </span>
            <button
              type="button"
              className="aui-icon-btn"
              disabled={matchLines.length === 0}
              onClick={() =>
                setActiveMatchIdx((i) => (i - 1 + matchLines.length) % matchLines.length)
              }
            >
              <ChevronUp size={13} />
            </button>
            <button
              type="button"
              className="aui-icon-btn"
              disabled={matchLines.length === 0}
              onClick={() => setActiveMatchIdx((i) => (i + 1) % matchLines.length)}
            >
              <ChevronDown size={13} />
            </button>
            <button type="button" className="aui-icon-btn" onClick={() => setFindOpen(false)}>
              <X size={13} />
            </button>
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
              <p>Lightweight read-only code reader for this project directory.</p>
              <div className="ce-shortcuts">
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
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={openGlobalSearch}
                >
                  <Search size={13} /> Global Search <kbd>Ctrl+Shift+F</kbd>
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => setTermOpen(true)}
                >
                  <SquareTerminal size={13} /> Terminal <kbd>Ctrl+`</kbd>
                </button>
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
                  setImageDimsByPane((prev) => ({ ...prev, [paneZoomKey]: dims }))
                }
              />
            )
          ) : panePreview?.isBinary ? (
            <div className="pfv-state">
              Binary file ({formatBytes(panePreview.size)}) — preview disabled.
            </div>
          ) : panePreview ? (
            <PaneCodeViewer
              tabId={paneTab.id}
              preview={panePreview}
              wrap={wrap}
              isEnvFile={paneIsEnvFile}
              activeLine={paneLine}
              highlightLine={paneHighlightLine}
              highlightQuery={paneHighlightQuery}
              activeBlame={paneBlame}
              jumpSeq={paneTab.jumpSeq}
              onSelectLine={(tabId, lineNum) => handleSelectLine(pane.id, tabId, lineNum)}
            />
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="ce-shell">
      <header
        className="ce-topbar"
        onMouseDown={handleTitleBarMouseDown}
        onDoubleClick={handleTitleBarDoubleClick}
      >
        <div className="ce-topbar-left">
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
        </div>

        {splitDir ? (
          <div className="ce-topbar-spacer" />
        ) : (
          renderTabStrip(primaryPane)
        )}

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
          <WindowControls />
        </div>
      </header>

      <div className="ce-workspace">
        {sidebarOpen && (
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
                    title="Refresh files & open tabs"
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
                          (t) => t.kind !== "file" || !matches(t.relPath),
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
                      setPreviewCache((prev) => {
                        const next: Record<string, ProjectFilePreview> = {};
                        for (const [k, v] of Object.entries(prev)) {
                          if (!matches(k)) next[k] = v;
                        }
                        return next;
                      });
                      setMediaCache((prev) => {
                        const next: Record<string, ProjectMediaPreview> = {};
                        for (const [k, v] of Object.entries(prev)) {
                          if (!matches(k)) next[k] = v;
                        }
                        return next;
                      });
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
                          onClick={() => openFileTab(activeTab.relPath, sym.line)}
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
                <div
                  ref={splitContainerRef}
                  className={`ce-split-container is-${splitDir}`}
                >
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
              </div>
            </>
          )}
        </main>
      </div>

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
                placeholder="Open file by name…"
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
                    openFileTab(quickMatches[quickCursor]);
                    setQuickOpen(false);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setQuickOpen(false);
                  }
                }}
              />
            </div>
            <div className="ce-quick-open-list">
              {quickIndex === null ? (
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
                      openFileTab(relPath);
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
