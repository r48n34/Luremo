import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  isDroppedOutsideWindow,
  moveNoteTargetPath,
  NOTE_DRAG_MIME,
} from "../../lib/noteDrag";
import { isMdxPath, stripNoteExtension } from "../../lib/noteFormat";
import {
  cleanTemplateTitle,
  collectDirPaths,
  countAllNotes,
  countNotesInEntry,
  DEFAULT_NOTE_TREE_PREFS,
  filterAndSortTree,
  flattenNotes,
  formatByteSize,
  formatRelativeDate,
  getNoteTemplate,
  normalizeNoteTreePrefs,
  NOTE_TEMPLATES,
  type NoteTreeDisplay,
  type NoteTreeFormat,
  type NoteTreePrefs,
  type NoteTreeSort,
} from "../../lib/noteTree";
import { useLocal } from "../../lib/workbench";
import type { VaultEntry } from "../../types";

interface OpenMenuState {
  entry: VaultEntry;
  top: number;
  left: number;
}

interface NoteTreeProps {
  entries: VaultEntry[];
  activePath: string | null;
  onOpenNote: (path: string) => void;
  onCreateNote: (relPath: string, initialContent?: string) => Promise<void>;
  onCreateFolder: (relPath: string) => Promise<void>;
  onRenameEntry: (oldPath: string, newPath: string) => Promise<void>;
  onDeleteEntry: (path: string) => Promise<void>;
  onRevealInOs: (path: string) => Promise<void>;
  onPopOutNote: (path: string, x?: number, y?: number) => void;
}

export function NoteTree({
  entries,
  activePath,
  onOpenNote,
  onCreateNote,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
  onRevealInOs,
  onPopOutNote,
}: NoteTreeProps) {
  const [query, setQuery] = useState("");
  const [rawPrefs, setRawPrefs] = useLocal<NoteTreePrefs>("noteTreePrefs", DEFAULT_NOTE_TREE_PREFS);
  const prefs = useMemo(() => normalizeNoteTreePrefs(rawPrefs), [rawPrefs]);
  const updatePrefs = (patch: Partial<NoteTreePrefs>) => {
    setRawPrefs((prev) => ({ ...normalizeNoteTreePrefs(prev), ...patch }));
  };

  const [viewOpen, setViewOpen] = useState(false);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [creatingKind, setCreatingKind] = useState<"note" | "mdx" | "folder" | null>(null);
  const [templateId, setTemplateId] = useState("blank-md");
  const [createPrefix, setCreatePrefix] = useState("");
  const [newName, setNewName] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null);
  const [draggingNotePath, setDraggingNotePath] = useState<string | null>(null);
  const [dropDir, setDropDir] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const viewPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!viewOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (viewPopoverRef.current?.contains(target) || target?.closest(".tree-view-btn")) return;
      setViewOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setViewOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [viewOpen]);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target) || target?.closest(".tree-menu-btn")) return;
      setOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpenMenu(null);
      }
    };
    const onClose = () => setOpenMenu(null);

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [openMenu]);

  const toggleMenu = (e: React.MouseEvent<HTMLButtonElement>, entry: VaultEntry) => {
    e.stopPropagation();
    if (openMenu?.entry.path === entry.path) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 176;
    const menuHeight = 122;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const openUp = rect.bottom + menuHeight + 8 > window.innerHeight;
    const top = openUp ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4;
    setOpenMenu({ entry, top, left });
  };

  const filteredEntries = useMemo(
    () => filterAndSortTree(entries, query, prefs.format, prefs.sort),
    [entries, query, prefs.format, prefs.sort],
  );

  const flatNotes = useMemo(
    () =>
      prefs.display === "list"
        ? flattenNotes(entries, query, prefs.format, prefs.sort)
        : [],
    [entries, query, prefs.display, prefs.format, prefs.sort],
  );

  const visibleCount = useMemo(
    () => (prefs.display === "list" ? flatNotes.length : countAllNotes(filteredEntries)),
    [prefs.display, flatNotes, filteredEntries],
  );

  const hasActiveFilter = prefs.format !== "all" || query.trim() !== "";

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => ({ ...prev, [path]: !(prev[path] ?? true) }));
  };

  const setAllDirsExpanded = (expanded: boolean) => {
    const next: Record<string, boolean> = {};
    for (const dir of collectDirPaths(entries)) {
      next[dir] = expanded;
    }
    setExpandedDirs(next);
  };

  const startCreate = (kind: "note" | "mdx" | "folder", prefix = "") => {
    setCreatingKind(kind);
    setCreatePrefix(prefix);
    setNewName("");
    setTemplateId(kind === "mdx" ? "doc-mdx" : "blank-md");
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !creatingKind) return;
    const raw = createPrefix ? `${createPrefix}/${trimmed}` : trimmed;
    if (creatingKind === "note" || creatingKind === "mdx") {
      const tpl = getNoteTemplate(templateId);
      const ext = tpl?.ext ?? (creatingKind === "mdx" ? "mdx" : "md");
      const target = /\.mdx?$/i.test(raw) ? raw : ext === "mdx" ? `${raw}.mdx` : raw;
      const content = tpl && tpl.id !== "blank-md" ? tpl.build(cleanTemplateTitle(target)) : undefined;
      await onCreateNote(target, content);
    } else {
      await onCreateFolder(raw);
      setExpandedDirs((prev) => ({ ...prev, [raw]: true }));
    }
    setCreatingKind(null);
    setCreatePrefix("");
    setNewName("");
  };

  const startRename = (entry: VaultEntry) => {
    setRenamingPath(entry.path);
    setRenameValue(stripNoteExtension(entry.path));
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPath) return;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== stripNoteExtension(renamingPath)) {
      await onRenameEntry(renamingPath, trimmed);
    }
    setRenamingPath(null);
  };

  const isCompact = prefs.display === "compact";

  const renderNoteRow = (entry: VaultEntry, depth: number, parentDir?: string) => {
    const isMdx = isMdxPath(entry.path);
    const metaParts: string[] = [];
    if (prefs.showMeta) {
      const rel = formatRelativeDate(entry.modifiedAt);
      if (rel) metaParts.push(rel);
      const sz = formatByteSize(entry.size);
      if (sz && !isCompact) metaParts.push(sz);
    }

    return (
      <div
        key={entry.path}
        draggable
        className={`tree-item ${isCompact ? "is-compact" : ""} ${parentDir !== undefined ? "is-flat" : ""} ${activePath === entry.path ? "is-active" : ""} ${openMenu?.entry.path === entry.path ? "is-menu-open" : ""} ${draggingNotePath === entry.path ? "is-dragging" : ""}`}
        style={parentDir === undefined ? { paddingLeft: 22 + depth * 14 } : undefined}
        onClick={() => onOpenNote(entry.path)}
        onDragStart={(e) => {
          setOpenMenu(null);
          setDraggingNotePath(entry.path);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(NOTE_DRAG_MIME, entry.path);
          e.dataTransfer.setData("text/plain", entry.path);
        }}
        onDragEnd={(e) => {
          const path = entry.path;
          setDraggingNotePath(null);
          setDropDir(null);
          if (
            isDroppedOutsideWindow({
              dropEffect: e.dataTransfer?.dropEffect,
              clientX: e.clientX,
              clientY: e.clientY,
              innerWidth: window.innerWidth,
              innerHeight: window.innerHeight,
              screenX: e.screenX,
              screenY: e.screenY,
              winScreenX: window.screenX,
              winScreenY: window.screenY,
              outerWidth: window.outerWidth,
              outerHeight: window.outerHeight,
            })
          ) {
            onPopOutNote(path, e.screenX, e.screenY);
          }
        }}
      >
        {isMdx ? (
          <FileCode2 size={isCompact ? 13 : 14} style={{ flexShrink: 0, color: "var(--aui-accent)" }} />
        ) : (
          <FileText size={isCompact ? 13 : 14} style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }} />
        )}
        <div className="tree-item-body">
          <span className="tree-item-label">{entry.name}</span>
          {(parentDir || metaParts.length > 0) && (
            <span className="tree-item-sub">
              {parentDir ? parentDir : ""}
              {parentDir && metaParts.length > 0 ? " · " : ""}
              {metaParts.join(" · ")}
            </span>
          )}
        </div>
        {(isMdx || prefs.showMeta) && (
          <span className={`tree-ext-tag ${isMdx ? "is-mdx" : "is-md"}`}>
            {isMdx ? "MDX" : "MD"}
          </span>
        )}
        <button
          type="button"
          className={`aui-icon-btn tree-menu-btn ${openMenu?.entry.path === entry.path ? "is-open" : ""}`}
          title={`More actions for ${entry.name}`}
          aria-label={`More actions for ${entry.name}`}
          aria-haspopup="menu"
          aria-expanded={openMenu?.entry.path === entry.path}
          onClick={(e) => toggleMenu(e, entry)}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
    );
  };

  const renderNode = (entry: VaultEntry, depth: number) => {
    const isExpanded = query.trim() || prefs.format !== "all" ? true : (expandedDirs[entry.path] ?? true);
    const isRenaming = renamingPath === entry.path;

    if (isRenaming) {
      return (
        <form
          key={entry.path}
          className="tree-inline-form"
          style={{ paddingLeft: 8 + depth * 14 }}
          onSubmit={submitRename}
        >
          <input
            className="aui-input"
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => setRenamingPath(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRenamingPath(null);
            }}
          />
        </form>
      );
    }

    if (entry.isDir) {
      const isDropTarget = dropDir === entry.path && draggingNotePath !== null;
      const folderCount = prefs.showMeta ? countNotesInEntry(entry) : 0;
      return (
        <div key={entry.path}>
          <div
            className={`tree-item ${isCompact ? "is-compact" : ""} ${openMenu?.entry.path === entry.path ? "is-menu-open" : ""} ${isDropTarget ? "is-drop-target" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => toggleDir(entry.path)}
            onDragOver={(e) => {
              const source = draggingNotePath;
              if (!source || !moveNoteTargetPath(source, entry.path)) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              if (dropDir !== entry.path) setDropDir(entry.path);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropDir((prev) => (prev === entry.path ? null : prev));
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const source =
                draggingNotePath ||
                e.dataTransfer.getData(NOTE_DRAG_MIME) ||
                e.dataTransfer.getData("text/plain");
              setDropDir(null);
              setDraggingNotePath(null);
              if (!source) return;
              const nextPath = moveNoteTargetPath(source, entry.path);
              if (nextPath) {
                setExpandedDirs((prev) => ({ ...prev, [entry.path]: true }));
                void onRenameEntry(source, nextPath);
              }
            }}
          >
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {isExpanded ? (
              <FolderOpen size={isCompact ? 13 : 14} style={{ color: "var(--aui-ink-muted)" }} />
            ) : (
              <Folder size={isCompact ? 13 : 14} style={{ color: "var(--aui-ink-muted)" }} />
            )}
            <span className="tree-item-label">{entry.name}</span>
            {prefs.showMeta && <span className="tree-folder-count">{folderCount}</span>}
            <button
              type="button"
              className={`aui-icon-btn tree-menu-btn ${openMenu?.entry.path === entry.path ? "is-open" : ""}`}
              title={`More actions for ${entry.name}`}
              aria-label={`More actions for ${entry.name}`}
              aria-haspopup="menu"
              aria-expanded={openMenu?.entry.path === entry.path}
              onClick={(e) => toggleMenu(e, entry)}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
          {isExpanded && entry.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    return renderNoteRow(entry, depth);
  };

  return (
    <>
      <div className="sidebar-header">
        <span className="sidebar-title">Notes Vault</span>
        <div className="sidebar-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="New Markdown Note (Ctrl+N)"
            onClick={() => startCreate("note")}
          >
            <FilePlus size={15} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="New MDX Note (.mdx)"
            onClick={() => startCreate("mdx")}
          >
            <FileCode2 size={15} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="New Folder"
            onClick={() => startCreate("folder")}
          >
            <FolderPlus size={15} />
          </button>
          <button
            type="button"
            className={`aui-icon-btn tree-view-btn ${viewOpen || prefs.format !== "all" || prefs.display !== "tree" || prefs.sort !== "name-asc" || prefs.showMeta ? "is-active-tool" : ""}`}
            title="Display & sort options"
            aria-label="Display and sort options"
            aria-expanded={viewOpen}
            onClick={() => setViewOpen((o) => !o)}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>
      </div>

      {viewOpen && (
        <div ref={viewPopoverRef} className="tree-view-popover" role="region" aria-label="Note tree display options">
          <div className="tree-view-row">
            <span className="tree-view-label">Display</span>
            <div className="segmented tree-segmented">
              {(
                [
                  ["tree", "Tree"],
                  ["compact", "Compact"],
                  ["list", "List"],
                ] as [NoteTreeDisplay, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`segmented-btn ${prefs.display === id ? "is-active" : ""}`}
                  onClick={() => updatePrefs({ display: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="tree-view-row">
            <span className="tree-view-label">Format</span>
            <div className="segmented tree-segmented">
              {(
                [
                  ["all", "All"],
                  ["md", "MD"],
                  ["mdx", "MDX"],
                ] as [NoteTreeFormat, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`segmented-btn ${prefs.format === id ? "is-active" : ""}`}
                  onClick={() => updatePrefs({ format: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="tree-view-row">
            <label className="tree-view-label" htmlFor="tree-sort-select">
              Sort
            </label>
            <select
              id="tree-sort-select"
              className="aui-input tree-sort-select"
              value={prefs.sort}
              onChange={(e) => updatePrefs({ sort: e.target.value as NoteTreeSort })}
            >
              <option value="name-asc">Name (A–Z)</option>
              <option value="name-desc">Name (Z–A)</option>
              <option value="modified-desc">Recently modified</option>
              <option value="modified-asc">Oldest modified</option>
            </select>
          </div>

          <div className="tree-view-footer">
            <label className="tree-meta-toggle">
              <input
                type="checkbox"
                checked={prefs.showMeta}
                onChange={(e) => updatePrefs({ showMeta: e.target.checked })}
              />
              <span>Show badges & meta</span>
            </label>
            {prefs.display !== "list" && (
              <div className="tree-expand-actions">
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Expand all folders"
                  aria-label="Expand all folders"
                  onClick={() => setAllDirsExpanded(true)}
                >
                  <ChevronsUpDown size={13} />
                </button>
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Collapse all folders"
                  aria-label="Collapse all folders"
                  onClick={() => setAllDirsExpanded(false)}
                >
                  <ChevronsDownUp size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="sidebar-search">
        <div className="aui-input-wrap">
          <span className="aui-input-icon">
            <Search size={13} />
          </span>
          <input
            className="aui-input has-icon"
            placeholder="Filter notes..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {(hasActiveFilter || prefs.showMeta) && (
          <div className="tree-filter-strip">
            <span>
              {prefs.format !== "all" ? `${prefs.format.toUpperCase()} · ` : ""}
              {visibleCount} {visibleCount === 1 ? "note" : "notes"}
            </span>
            {hasActiveFilter && (
              <button
                type="button"
                className="tree-filter-clear"
                onClick={() => {
                  setQuery("");
                  updatePrefs({ format: "all" });
                }}
              >
                Reset
              </button>
            )}
          </div>
        )}
      </div>

      <div
        className={`sidebar-content ${dropDir === "" && draggingNotePath !== null ? "is-root-drop-target" : ""}`}
        onDragOver={(e) => {
          if (!draggingNotePath || !moveNoteTargetPath(draggingNotePath, "")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          if (dropDir !== "") setDropDir("");
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropDir((prev) => (prev === "" ? null : prev));
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          const source =
            draggingNotePath ||
            e.dataTransfer.getData(NOTE_DRAG_MIME) ||
            e.dataTransfer.getData("text/plain");
          setDropDir(null);
          setDraggingNotePath(null);
          if (!source) return;
          const nextPath = moveNoteTargetPath(source, "");
          if (nextPath) void onRenameEntry(source, nextPath);
        }}
      >
        {creatingKind && (
          <form className="tree-inline-form is-stacked" onSubmit={submitCreate}>
            <div className="tree-inline-row">
              <input
                className="aui-input"
                autoFocus
                placeholder={
                  creatingKind === "note"
                    ? createPrefix
                      ? `${createPrefix}/Note title`
                      : "New note (.md or .mdx)..."
                    : creatingKind === "mdx"
                      ? createPrefix
                        ? `${createPrefix}/Note.mdx`
                        : "New MDX note title..."
                      : "New folder name..."
                }
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setCreatingKind(null);
                }}
              />
              <button type="submit" className="aui-btn aui-btn-primary aui-btn-sm">
                Add
              </button>
            </div>
            {(creatingKind === "note" || creatingKind === "mdx") && (
              <select
                className="aui-input tree-template-select"
                aria-label="Note template"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                {NOTE_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.label}
                  </option>
                ))}
              </select>
            )}
          </form>
        )}

        {prefs.display === "list" ? (
          flatNotes.length === 0 ? (
            <div style={{ padding: "24px 10px", textAlign: "center", color: "var(--aui-ink-muted)", fontSize: 12.5 }}>
              {hasActiveFilter ? "No matching notes." : "No notes yet. Create your first note above."}
            </div>
          ) : (
            flatNotes.map(({ entry, parentDir }) =>
              renamingPath === entry.path ? (
                <form
                  key={entry.path}
                  className="tree-inline-form"
                  onSubmit={submitRename}
                >
                  <input
                    className="aui-input"
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => setRenamingPath(null)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setRenamingPath(null);
                    }}
                  />
                </form>
              ) : (
                renderNoteRow(entry, 0, parentDir)
              ),
            )
          )
        ) : filteredEntries.length === 0 ? (
          <div style={{ padding: "24px 10px", textAlign: "center", color: "var(--aui-ink-muted)", fontSize: 12.5 }}>
            {hasActiveFilter ? "No matching notes." : "No notes yet. Create your first note above."}
          </div>
        ) : (
          filteredEntries.map((entry) => renderNode(entry, 0))
        )}
      </div>

      {openMenu && (
        <div
          ref={menuRef}
          className="tree-menu"
          role="menu"
          aria-label={`Actions for ${openMenu.entry.name}`}
          style={{ top: openMenu.top, left: openMenu.left }}
        >
          {openMenu.entry.isDir ? (
            <button
              type="button"
              role="menuitem"
              className="tree-menu-item"
              onClick={() => {
                const path = openMenu.entry.path;
                setOpenMenu(null);
                startCreate("note", path);
              }}
            >
              <FilePlus size={13} />
              <span>New note inside</span>
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="tree-menu-item"
              onClick={() => {
                const path = openMenu.entry.path;
                setOpenMenu(null);
                void onRevealInOs(path);
              }}
            >
              <ExternalLink size={13} />
              <span>Reveal in OS</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="tree-menu-item"
            onClick={() => {
              const target = openMenu.entry;
              setOpenMenu(null);
              startRename(target);
            }}
          >
            <Pencil size={13} />
            <span>Rename</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="tree-menu-item danger"
            onClick={() => {
              const target = openMenu.entry;
              setOpenMenu(null);
              const prompt = target.isDir
                ? `Delete folder "${target.name}" and all notes inside?`
                : `Delete note "${target.name}"?`;
              if (window.confirm(prompt)) {
                void onDeleteEntry(target.path);
              }
            }}
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </button>
        </div>
      )}
    </>
  );
}
