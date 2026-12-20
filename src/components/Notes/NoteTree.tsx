import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import type { VaultEntry } from "../../types";

interface NoteTreeProps {
  entries: VaultEntry[];
  activePath: string | null;
  onOpenNote: (path: string) => void;
  onCreateNote: (relPath: string) => Promise<void>;
  onCreateFolder: (relPath: string) => Promise<void>;
  onRenameEntry: (oldPath: string, newPath: string) => Promise<void>;
  onDeleteEntry: (path: string) => Promise<void>;
  onRevealInOs: (path: string) => Promise<void>;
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
}: NoteTreeProps) {
  const [query, setQuery] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [creatingKind, setCreatingKind] = useState<"note" | "folder" | null>(null);
  const [createPrefix, setCreatePrefix] = useState("");
  const [newName, setNewName] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    const filterTree = (list: VaultEntry[]): VaultEntry[] => {
      const out: VaultEntry[] = [];
      for (const item of list) {
        if (item.isDir) {
          const kids = filterTree(item.children);
          if (kids.length > 0 || item.name.toLowerCase().includes(q)) {
            out.push({ ...item, children: kids });
          }
        } else if (
          item.name.toLowerCase().includes(q) ||
          item.path.toLowerCase().includes(q)
        ) {
          out.push(item);
        }
      }
      return out;
    };
    return filterTree(entries);
  }, [entries, query]);

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => ({ ...prev, [path]: !(prev[path] ?? true) }));
  };

  const startCreate = (kind: "note" | "folder", prefix = "") => {
    setCreatingKind(kind);
    setCreatePrefix(prefix);
    setNewName("");
  };

  const submitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !creatingKind) return;
    const full = createPrefix ? `${createPrefix}/${trimmed}` : trimmed;
    if (creatingKind === "note") {
      await onCreateNote(full);
    } else {
      await onCreateFolder(full);
      setExpandedDirs((prev) => ({ ...prev, [full]: true }));
    }
    setCreatingKind(null);
    setCreatePrefix("");
    setNewName("");
  };

  const startRename = (entry: VaultEntry) => {
    setRenamingPath(entry.path);
    setRenameValue(entry.path.replace(/\.md$/i, ""));
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPath) return;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== renamingPath.replace(/\.md$/i, "")) {
      await onRenameEntry(renamingPath, trimmed);
    }
    setRenamingPath(null);
  };

  const renderNode = (entry: VaultEntry, depth: number) => {
    const isExpanded = query.trim() ? true : (expandedDirs[entry.path] ?? true);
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
      return (
        <div key={entry.path}>
          <div
            className="tree-item"
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => toggleDir(entry.path)}
          >
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {isExpanded ? (
              <FolderOpen size={14} style={{ color: "var(--aui-ink-muted)" }} />
            ) : (
              <Folder size={14} style={{ color: "var(--aui-ink-muted)" }} />
            )}
            <span className="tree-item-label">{entry.name}</span>
            <span
              className="tree-item-actions"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="aui-icon-btn"
                title="New note inside folder"
                onClick={() => startCreate("note", entry.path)}
              >
                <FilePlus size={13} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Rename folder"
                onClick={() => startRename(entry)}
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                className="aui-icon-btn danger"
                title="Delete folder"
                onClick={() => {
                  if (window.confirm(`Delete folder "${entry.name}" and all notes inside?`)) {
                    void onDeleteEntry(entry.path);
                  }
                }}
              >
                <Trash2 size={12} />
              </button>
            </span>
          </div>
          {isExpanded && entry.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    return (
      <div
        key={entry.path}
        className={`tree-item ${activePath === entry.path ? "is-active" : ""}`}
        style={{ paddingLeft: 22 + depth * 14 }}
        onClick={() => onOpenNote(entry.path)}
      >
        <FileText size={14} style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }} />
        <span className="tree-item-label">{entry.name}</span>
        <span className="tree-item-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="aui-icon-btn"
            title="Reveal file in OS"
            onClick={() => void onRevealInOs(entry.path)}
          >
            <ExternalLink size={12} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="Rename note"
            onClick={() => startRename(entry)}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            className="aui-icon-btn danger"
            title="Delete note"
            onClick={() => {
              if (window.confirm(`Delete note "${entry.name}"?`)) {
                void onDeleteEntry(entry.path);
              }
            }}
          >
            <Trash2 size={12} />
          </button>
        </span>
      </div>
    );
  };

  return (
    <>
      <div className="sidebar-header">
        <span className="sidebar-title">Notes Vault</span>
        <div className="sidebar-actions">
          <button
            type="button"
            className="aui-icon-btn"
            title="New Note (Ctrl+N)"
            onClick={() => startCreate("note")}
          >
            <FilePlus size={15} />
          </button>
          <button
            type="button"
            className="aui-icon-btn"
            title="New Folder"
            onClick={() => startCreate("folder")}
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
            placeholder="Filter notes..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="sidebar-content">
        {creatingKind && (
          <form className="tree-inline-form" onSubmit={submitCreate}>
            <input
              className="aui-input"
              autoFocus
              placeholder={
                creatingKind === "note"
                  ? createPrefix
                    ? `${createPrefix}/Note title`
                    : "New note title..."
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
          </form>
        )}

        {filteredEntries.length === 0 ? (
          <div style={{ padding: "24px 10px", textAlign: "center", color: "var(--aui-ink-muted)", fontSize: 12.5 }}>
            {query ? "No matching notes." : "No notes yet. Create your first note above."}
          </div>
        ) : (
          filteredEntries.map((entry) => renderNode(entry, 0))
        )}
      </div>
    </>
  );
}
