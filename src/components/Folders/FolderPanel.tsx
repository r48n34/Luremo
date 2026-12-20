import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Code2,
  Copy,
  FolderOpen,
  FolderPlus,
  Pencil,
  Pin,
  Search,
  Terminal,
  Trash2,
} from "lucide-react";
import { fuzzyFilter } from "../../lib/fuzzy";
import type { FolderBookmark, FolderBookmarkStatus, OsKind } from "../../types";

interface FolderPanelProps {
  bookmarks: FolderBookmark[];
  statuses: Record<string, FolderBookmarkStatus>;
  currentOs: OsKind;
  defaultEditor: string;
  onAddBookmark: () => void;
  onEditBookmark: (bookmark: FolderBookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onTogglePin: (id: string) => void;
  onOpenExplorer: (bookmark: FolderBookmark) => void;
  onShell: (cwd: string) => void;
  onOpenTerminal: (bookmark: FolderBookmark) => void;
  onOpenEditor: (bookmark: FolderBookmark) => void;
  onCopyPath: (path: string) => void;
}

export function FolderPanel({
  bookmarks,
  statuses,
  currentOs,
  defaultEditor,
  onAddBookmark,
  onEditBookmark,
  onDeleteBookmark,
  onTogglePin,
  onOpenExplorer,
  onShell,
  onOpenTerminal,
  onOpenEditor,
  onCopyPath,
}: FolderPanelProps) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(
    () =>
      fuzzyFilter(
        bookmarks,
        query,
        (b) => `${b.name} ${b.category} ${b.paths.windows ?? ""} ${b.paths.macos ?? ""}`,
      ),
    [bookmarks, query],
  );

  const pinned = filtered.filter((b) => b.pinned);
  const unpinned = filtered.filter((b) => !b.pinned);

  const explorerLabel = currentOs === "macos" ? "Finder" : "Explorer";

  const renderBookmark = (b: FolderBookmark) => {
    const status = statuses[b.id];
    const resolved =
      status?.resolvedPath ?? (currentOs === "windows" ? b.paths.windows : b.paths.macos);
    const exists = status ? status.exists : Boolean(resolved);
    const editorLabel = (b.preferredEditor || defaultEditor || "code").trim();

    return (
      <div key={b.id} className="folder-card">
        <div className="folder-card-top">
          <FolderOpen
            size={14}
            style={{
              color: exists ? "var(--aui-accent)" : "var(--aui-warning)",
              flexShrink: 0,
            }}
          />
          <span
            className="folder-card-name"
            onClick={() => onOpenExplorer(b)}
            title={`Open ${b.name} in ${explorerLabel}`}
          >
            {b.name}
          </span>
          <span className="aui-badge" style={{ fontSize: 10 }}>
            {b.category}
          </span>
          <button
            type="button"
            className="aui-icon-btn"
            title={b.pinned ? "Unpin folder" : "Pin to top"}
            onClick={() => onTogglePin(b.id)}
            style={b.pinned ? { color: "var(--aui-accent)" } : undefined}
          >
            <Pin size={12} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Edit or map OS path"
            onClick={() => onEditBookmark(b)}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            className="aui-icon-btn danger"
            title="Remove bookmark"
            onClick={() => {
              if (window.confirm(`Remove folder bookmark "${b.name}"?`)) {
                onDeleteBookmark(b.id);
              }
            }}
          >
            <Trash2 size={12} />
          </button>
        </div>

        <div
          className={`folder-card-path ${!exists ? "is-missing" : ""}`}
          title={resolved ?? `No ${currentOs} path assigned yet`}
        >
          {!exists && <AlertTriangle size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />}
          {resolved
            ? exists
              ? resolved
              : `Missing: ${resolved}`
            : `No ${currentOs === "windows" ? "Windows" : "macOS"} path set — click Edit`}
        </div>

        <div className="folder-card-actions">
          {resolved && (
            <button
              type="button"
              className="folder-quick-btn"
              onClick={() => onShell(resolved)}
              title="Open embedded shell"
            >
              <Terminal size={11} /> Dev-RBox
            </button>
          )}
          <button
            type="button"
            className="folder-quick-btn"
            onClick={() => onOpenExplorer(b)}
            disabled={!resolved}
            title={`Open in ${explorerLabel}`}
          >
            <FolderOpen size={11} />
            {explorerLabel}
          </button>
          <button
            type="button"
            className="folder-quick-btn"
            onClick={() => onOpenTerminal(b)}
            disabled={!resolved}
            title="Open in Terminal"
          >
            <Terminal size={11} />
            Terminal
          </button>
          <button
            type="button"
            className="folder-quick-btn"
            onClick={() => onOpenEditor(b)}
            disabled={!resolved}
            title={`Open in ${editorLabel}`}
          >
            <Code2 size={11} />
            {editorLabel}
          </button>
          {resolved && (
            <button
              type="button"
              className="folder-quick-btn"
              onClick={() => onCopyPath(resolved)}
              title="Copy path to clipboard"
            >
              <Copy size={11} />
              Copy
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="sidebar-header">
        <span className="sidebar-title">OS Folders</span>
        <div className="sidebar-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="Pin OS Folder"
            onClick={onAddBookmark}
          >
            <FolderPlus size={15} />
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <div className="aui-input-wrap">
          <span className="aui-input-icon">
            <Search size={13} />
          </span>
          <input
            className="aui-input has-icon"
            placeholder="Filter folders..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="sidebar-content">
        {bookmarks.length === 0 ? (
          <div
            style={{
              padding: "24px 10px",
              textAlign: "center",
              color: "var(--aui-ink-muted)",
              fontSize: 12.5,
            }}
          >
            <p style={{ margin: "0 0 10px" }}>
              Pin frequently used folders to jump straight into Explorer, Terminal, or VS Code.
            </p>
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              onClick={onAddBookmark}
            >
              <FolderPlus size={13} />
              Pin Folder
            </button>
          </div>
        ) : (
          <>
            {pinned.length > 0 && (
              <>
                <div className="folder-group-label">Pinned</div>
                {pinned.map(renderBookmark)}
              </>
            )}
            {unpinned.length > 0 && (
              <>
                <div className="folder-group-label">
                  {pinned.length > 0 ? "All Folders" : "Bookmarks"}
                </div>
                {unpinned.map(renderBookmark)}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
