import { nextTheme } from "../../lib/appearance";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Command,
  FilePlus,
  FileText,
  Moon,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { fuzzyScore } from "../../lib/fuzzy";
import { ensureNoteExtension } from "../../lib/noteFormat";
import type { ThemeMode, VaultEntry } from "../../types";

export interface CommandItem {
  id: string;
  section: "Notes" | "Sync & App";
  title: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ReactNode;
  searchText: string;
  run: () => void;
}

interface CommandPaletteProps {
  projects: string[];
  onRun: (cwd: string, command: string) => void;
  extra: CommandItem[];
  open: boolean;
  notes: VaultEntry[];
  theme: ThemeMode;
  onClose: () => void;
  onOpenNote: (path: string) => void;
  onCreateNote: (title: string) => void;
  onSyncNow: () => void;
  onOpenSyncPanel: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onToggleSidebar: () => void;
  onCycleEditorMode: () => void;
}

function flattenNotes(entries: VaultEntry[]): VaultEntry[] {
  const out: VaultEntry[] = [];
  for (const e of entries) {
    if (e.isDir) {
      out.push(...flattenNotes(e.children));
    } else {
      out.push(e);
    }
  }
  return out;
}

export function CommandPalette({
  open,
  extra,
  projects,
  onRun,
  notes,
  theme,
  onClose,
  onOpenNote,
  onCreateNote,
  onSyncNow,
  onOpenSyncPanel,
  onOpenSettings,
  onToggleTheme,
  onToggleSidebar,
  onCycleEditorMode,
}: CommandPaletteProps) {
  const [rawQuery, setRawQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const selectedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const pointerMovedRef = useRef(false);

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setRawQuery("");
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus?.();
      previousFocusRef.current = null;
    }
  }, [open]);

  const flatNotes = useMemo(() => flattenNotes(notes), [notes]);

  const items = useMemo<CommandItem[]>(() => {
    if (!open) return [];
    const trimmed = rawQuery.trim();
    if (trimmed.startsWith("!")) {
      const command = trimmed.slice(1).trim();
      return projects.map((cwd) => ({
        id: "shell:" + cwd,
        section: "Sync & App",
        title: command ? "Run " + command : "Start shell",
        subtitle: cwd,
        icon: <Command size={15} />,
        searchText: cwd,
        run: () => {
          onClose();
          onRun(cwd, command);
        },
      }));
    }
    let mode: "all" | "commands" | "notes" = "all";
    let query = trimmed;
    if (trimmed.startsWith(">")) {
      mode = "commands";
      query = trimmed.slice(1).trim();
    } else if (trimmed.startsWith("#")) {
      mode = "notes";
      query = trimmed.slice(1).trim();
    }

    const candidates: CommandItem[] = [];

    if (mode === "all" || mode === "notes") {
      for (const n of flatNotes) {
        candidates.push({
          id: `note:${n.path}`,
          section: "Notes",
          title: n.name,
          subtitle: n.path,
          icon: <FileText size={15} />,
          searchText: `${n.name} ${n.path}`,
          run: () => {
            onOpenNote(n.path);
            onClose();
          },
        });
      }
    }

    if (mode === "all" || mode === "commands") {
      const actions: CommandItem[] = [
        {
          id: "cmd:sync-now",
          section: "Sync & App",
          title: "Sync Notes & Settings with GitHub Now",
          subtitle: "Pull remote updates and push local changes",
          shortcut: "Ctrl+Shift+S",
          icon: <RefreshCw size={15} />,
          searchText: "sync github push pull cloud",
          run: () => {
            onSyncNow();
            onClose();
          },
        },
        {
          id: "cmd:open-sync",
          section: "Sync & App",
          title: "Open GitHub Sync Panel",
          subtitle: "Manage login, repository, history, and conflicts",
          icon: <RefreshCw size={15} />,
          searchText: "github sync status repo login",
          run: () => {
            onOpenSyncPanel();
            onClose();
          },
        },
        {
          id: "cmd:toggle-theme",
          section: "Sync & App",
          title: "Switch theme to " + nextTheme(theme),
          subtitle: "Toggle Affect UI appearance",
          icon: theme === "dark" ? <Sun size={15} /> : <Moon size={15} />,
          searchText: "theme dark light ocean forest paper mode appearance",
          run: () => {
            onToggleTheme();
            onClose();
          },
        },
        {
          id: "cmd:toggle-sidebar",
          section: "Sync & App",
          title: "Toggle Sidebar",
          shortcut: "Ctrl+B",
          icon: <PanelLeft size={15} />,
          searchText: "toggle sidebar collapse expand",
          run: () => {
            onToggleSidebar();
            onClose();
          },
        },
        {
          id: "cmd:cycle-editor",
          section: "Sync & App",
          title: "Cycle Editor Mode (Edit / Split / Read)",
          shortcut: "Ctrl+E",
          icon: <Command size={15} />,
          searchText: "editor preview split read mode",
          run: () => {
            onCycleEditorMode();
            onClose();
          },
        },
        {
          id: "cmd:settings",
          section: "Sync & App",
          title: "Open Settings",
          subtitle: "Vault folder, tray behavior, OAuth",
          icon: <Settings size={15} />,
          searchText: "settings preferences config vault tray",
          run: () => {
            onOpenSettings();
            onClose();
          },
        },
      ];
      candidates.push(
        ...extra.map((item) => ({
          ...item,
          run: () => {
            onClose();
            item.run();
          },
        })),
        ...actions,
      );
    }

    let results: CommandItem[];
    if (!query) {
      results = candidates.slice(0, 24);
    } else {
      results = candidates
        .map((item) => ({ item, score: fuzzyScore(query, item.searchText) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 24)
        .map((x) => x.item);
    }

    // Always allow instant note creation from the typed query when in all/notes mode
    if (query && (mode === "all" || mode === "notes")) {
      const exactMatch = flatNotes.some((n) => n.name.toLowerCase() === query.toLowerCase());
      if (!exactMatch) {
        results.push({
          id: `create:${query}`,
          section: "Notes",
          title: `Create new note "${query}"`,
          subtitle: ensureNoteExtension(query),
          icon: <FilePlus size={15} />,
          searchText: query,
          run: () => {
            onCreateNote(query);
            onClose();
          },
        });
      }
    }

    return results;
  }, [
    open,
    extra,
    projects,
    onRun,
    rawQuery,
    flatNotes,
    theme,
    onClose,
    onOpenNote,
    onCreateNote,
    onSyncNow,
    onOpenSyncPanel,
    onOpenSettings,
    onToggleTheme,
    onToggleSidebar,
    onCycleEditorMode,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [rawQuery]);

  useEffect(() => {
    setSelectedIdx((prev) => (items.length === 0 ? 0 : Math.min(prev, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    if (open && !pointerMovedRef.current) {
      selectedRef.current?.scrollIntoView({ block: "nearest" });
    }
    pointerMovedRef.current = false;
  }, [open, selectedIdx, rawQuery]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[selectedIdx];
      if (target) {
        target.run();
      }
    }
  };

  let lastSection = "";

  return (
    <div
      className="cmd-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Command Palette"
    >
      <div className="cmd-dialog" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmd-input-row">
          <Search size={16} style={{ color: "var(--aui-ink-muted)" }} />
          <input
            ref={inputRef}
            className="cmd-input"
            role="combobox"
            aria-expanded="true"
            aria-label="Search notes, commands, or run shell command"
            aria-autocomplete="list"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            placeholder="Note (#), action (>) or shell (!command)…"
          />
          <span className="aui-kbd">Esc</span>
        </div>

        <div className="cmd-list" role="listbox">
          {items.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", color: "var(--aui-ink-muted)" }}>
              No matching notes or commands.
            </div>
          ) : (
            items.map((item, idx) => {
              const showSection = item.section !== lastSection;
              lastSection = item.section;
              return (
                <div key={item.id}>
                  {showSection && <div className="cmd-section-title">{item.section}</div>}
                  <div
                    ref={idx === selectedIdx ? selectedRef : null}
                    role="option"
                    aria-selected={idx === selectedIdx}
                    className={`cmd-item ${idx === selectedIdx ? "is-selected" : ""}`}
                    onMouseEnter={() => {
                      pointerMovedRef.current = true;
                      setSelectedIdx(idx);
                    }}
                    onClick={() => item.run()}
                  >
                    <span className="cmd-item-icon">{item.icon}</span>
                    <div className="cmd-item-body">
                      <div className="cmd-item-title">{item.title}</div>
                      {item.subtitle && <div className="cmd-item-sub">{item.subtitle}</div>}
                    </div>
                    {item.shortcut && <span className="aui-kbd">{item.shortcut}</span>}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="cmd-footer">
          <div className="cmd-hints">
            <span>
              <span className="aui-kbd">!</span> Shell
            </span>
            <span>
              <span className="aui-kbd">#</span> Notes
            </span>
            <span>
              <span className="aui-kbd">&gt;</span> Commands
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
