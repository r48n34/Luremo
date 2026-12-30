import { getThemeMeta, nextTheme, THEME_CATALOG } from "../../lib/appearance";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Command,
  FileCode2,
  FilePlus,
  FileText,
  Moon,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Wrench,
} from "lucide-react";
import { fuzzyScore } from "../../lib/fuzzy";
import { ensureNoteExtension } from "../../lib/noteFormat";
import { api } from "../../lib/tauri";
import type { UtilitiesTab, UtilityToolId } from "../Tools/UtilitiesPage";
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
  activeRoot: string;
  onRun: (cwd: string, command: string) => void;
  extra: CommandItem[];
  open: boolean;
  notes: VaultEntry[];
  theme: ThemeMode;
  onClose: () => void;
  onOpenNote: (path: string) => void;
  onOpenProjectFile: (root: string, relPath: string, line?: number) => void;
  onOpenUtility: (tab: UtilitiesTab, tool?: UtilityToolId) => void;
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
  activeRoot,
  onRun,
  notes,
  theme,
  onClose,
  onOpenNote,
  onOpenProjectFile,
  onOpenUtility,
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
  const [projectFiles, setProjectFiles] = useState<string[]>([]);
  const indexedRootRef = useRef("");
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

  useEffect(() => {
    if (indexedRootRef.current !== activeRoot) {
      indexedRootRef.current = "";
      setProjectFiles([]);
    }
  }, [activeRoot]);

  useEffect(() => {
    if (!open || !activeRoot || !rawQuery.trimStart().startsWith("@")) return;
    if (indexedRootRef.current === activeRoot) return;
    const targetRoot = activeRoot;
    indexedRootRef.current = targetRoot;
    let cancelled = false;
    void api
      .listProjectFilesIndex(targetRoot)
      .then((list) => {
        if (!cancelled && indexedRootRef.current === targetRoot) setProjectFiles(list);
      })
      .catch(() => {
        if (!cancelled && indexedRootRef.current === targetRoot) setProjectFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRoot, open, rawQuery]);

  const flatNotes = useMemo(() => flattenNotes(notes), [notes]);

  const items = useMemo<CommandItem[]>(() => {
    if (!open) return [];
    const trimmed = rawQuery.trim();
    if (trimmed.startsWith("@")) {
      const raw = trimmed.slice(1).trim();
      const lineMatch = raw.match(/^(.*):(\d+)$/);
      const query = (lineMatch ? lineMatch[1] : raw).trim();
      const line = lineMatch ? Number.parseInt(lineMatch[2], 10) : undefined;
      if (!activeRoot) {
        return [
          {
            id: "file:no-root",
            section: "Sync & App",
            title: "Select a project directory in Terminals first",
            icon: <FileCode2 size={15} />,
            searchText: "",
            run: () => onClose(),
          },
        ];
      }
      const list = !query
        ? projectFiles.slice(0, 24)
        : projectFiles
            .map((p) => ({ p, score: fuzzyScore(query, p) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 24)
            .map((x) => x.p);
      return list.map((relPath) => ({
        id: `pfile:${relPath}`,
        section: "Sync & App",
        title: relPath,
        subtitle: line ? `Preview at line ${line}` : "Read-only preview",
        icon: <FileCode2 size={15} />,
        searchText: relPath,
        run: () => {
          onClose();
          onOpenProjectFile(activeRoot, relPath, line);
        },
      }));
    }
    if (trimmed.startsWith("=")) {
      const q = trimmed.slice(1).trim().toLowerCase();
      const utils: {
        id: string;
        title: string;
        subtitle: string;
        tab: UtilitiesTab;
        tool?: UtilityToolId;
      }[] = [
        {
          id: "util:json",
          title: "JSON Format / Minify",
          subtitle: "Tools · Dev utilities",
          tab: "transforms",
          tool: "json",
        },
        {
          id: "util:jwt",
          title: "JWT Decoder",
          subtitle: "Decode header & payload",
          tab: "transforms",
          tool: "jwt",
        },
        {
          id: "util:base64",
          title: "Base64 Encode / Decode",
          subtitle: "UTF-8 safe",
          tab: "transforms",
          tool: "base64",
        },
        {
          id: "util:url",
          title: "URL Encode / Decode",
          subtitle: "Query component helper",
          tab: "transforms",
          tool: "url",
        },
        {
          id: "util:time",
          title: "Timestamp Converter",
          subtitle: "Unix ↔ ISO 8601",
          tab: "transforms",
          tool: "time",
        },
        {
          id: "util:regex",
          title: "Regex Tester",
          subtitle: "Match & capture groups",
          tab: "transforms",
          tool: "regex",
        },
        {
          id: "util:hash",
          title: "UUID v4 & SHA-256",
          subtitle: "Generate & hash",
          tab: "transforms",
          tool: "hash",
        },
        {
          id: "util:clip",
          title: "Clipboard History",
          subtitle: "Local-only ephemeral history",
          tab: "clipboard",
        },
      ];
      return utils
        .filter((u) => !q || u.title.toLowerCase().includes(q) || u.id.includes(q))
        .map((u) => ({
          id: u.id,
          section: "Sync & App" as const,
          title: u.title,
          subtitle: u.subtitle,
          icon: <Wrench size={15} />,
          searchText: u.title,
          run: () => {
            onClose();
            onOpenUtility(u.tab, u.tool);
          },
        }));
    }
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
          title: "Switch theme to " + getThemeMeta(nextTheme(theme)).label,
          subtitle: "Cycle workspace appearance theme",
          icon: getThemeMeta(theme).mode === "dark" ? <Sun size={15} /> : <Moon size={15} />,
          searchText:
            "theme mode appearance " +
            THEME_CATALOG.map((t) => `${t.id} ${t.label} ${t.mode} ${t.keywords.join(" ")}`).join(
              " ",
            ),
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
          subtitle: "Vault folder, themes, tray behavior, and updates",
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
    activeRoot,
    projectFiles,
    onRun,
    rawQuery,
    flatNotes,
    theme,
    onClose,
    onOpenNote,
    onOpenProjectFile,
    onOpenUtility,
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
