import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  FileCode2,
  FileDown,
  FilePlus,
  FileSearch,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  isDroppedOutsideWindow,
  moveNoteTargetPath,
  noteFileName,
  noteParentDir,
  resolveNoteDropAction,
  type NoteDropAction,
  type NoteDropActionHit,
} from "../../lib/noteDrag";
import { isMdxPath, stripNoteExtension } from "../../lib/noteFormat";
import type { NoteExportFormat } from "../../lib/notePdf";
import { confirmDialog } from "../../lib/dialogs";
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
  normalizeCustomOrder,
  normalizeNoteTreePrefs,
  NOTE_TEMPLATES,
  placeLeafInOrderList,
  renameCustomOrderEntries,
  type NoteTreeCustomOrder,
  type NoteTreeDisplay,
  type NoteTreeFormat,
  type NoteTreePrefs,
  type NoteTreeSort,
} from "../../lib/noteTree";
import { useLocal } from "../../lib/workbench";
import { NoteSearchPanel } from "./NoteSearchPanel";
import type { NoteSearchScopeSelection } from "../../lib/noteSearch";
import type { OpenTab, VaultEntry } from "../../types";

interface OpenMenuState {
  entry: VaultEntry;
  top: number;
  left: number;
}

interface ActiveEntryDrag {
  path: string;
  name: string;
  isDir: boolean;
  isMdx: boolean;
  fromDir: string;
  x: number;
  y: number;
}

interface PendingEntryDrag {
  path: string;
  name: string;
  isDir: boolean;
  isMdx: boolean;
  fromDir: string;
  startX: number;
  startY: number;
  pointerId: number;
  sourceEl: HTMLElement;
  active: boolean;
}

const DRAG_THRESHOLD_PX = 5;

function sameDropAction(a: NoteDropAction | null, b: NoteDropAction | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "into" && b.kind === "into") return a.targetDir === b.targetDir;
  if (a.kind === "reorder" && b.kind === "reorder") {
    return (
      a.parentDir === b.parentDir && a.targetPath === b.targetPath && a.position === b.position
    );
  }
  return false;
}

function getChildrenByDir(tree: VaultEntry[], dirPath: string): VaultEntry[] {
  if (!dirPath) return tree;
  const walk = (list: VaultEntry[]): VaultEntry[] | null => {
    for (const item of list) {
      if (!item.isDir) continue;
      if (item.path.toLowerCase() === dirPath.toLowerCase()) return item.children;
      const found = walk(item.children);
      if (found) return found;
    }
    return null;
  };
  return walk(tree) ?? [];
}

interface NoteTreeProps {
  rawCustomOrder: NoteTreeCustomOrder;
  setRawCustomOrder: React.Dispatch<React.SetStateAction<NoteTreeCustomOrder>>;
  pinnedNotes: ReadonlySet<string>;
  onTogglePin: (path: string) => void;
  entries: VaultEntry[];
  onSearchMode: (searching: boolean) => void;
  dirtyTabs: Pick<OpenTab, "path" | "content">[];
  activePath: string | null;
  searchOpenSeq?: number;
  onOpenNote: (path: string) => void;
  onOpenSearchMatch: (path: string, line: number, query: string, matchCase: boolean) => void;
  onCreateNote: (relPath: string, initialContent?: string) => Promise<boolean>;
  onCreateFolder: (relPath: string) => Promise<boolean>;
  onRenameEntry: (oldPath: string, newPath: string) => Promise<boolean>;
  onDeleteEntry: (path: string) => Promise<boolean>;
  onRevealInOs: (path: string) => Promise<void>;
  onExportNote: (path: string, format: NoteExportFormat) => Promise<void>;
  onPopOutNote: (path: string, x?: number, y?: number) => void;
}

export const NoteTree = memo(function NoteTree({
  pinnedNotes,
  onTogglePin,
  onSearchMode,
  entries,
  rawCustomOrder,
  setRawCustomOrder,
  dirtyTabs,
  activePath,
  searchOpenSeq = 0,
  onOpenNote,
  onOpenSearchMatch,
  onCreateNote,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
  onRevealInOs,
  onExportNote,
  onPopOutNote,
}: NoteTreeProps) {
  const [sidebarMode, setSidebarMode] = useState<"tree" | "search">("tree");
  useEffect(() => onSearchMode(sidebarMode === "search"), [sidebarMode, onSearchMode]);
  const [searchSeedQuery, setSearchSeedQuery] = useState("");
  const [searchScopeSeed, setSearchScopeSeed] = useState<NoteSearchScopeSelection | null>(null);
  const [searchFocusSeq, setSearchFocusSeq] = useState(0);
  const [query, setQuery] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [rawPrefs, setRawPrefs] = useLocal<NoteTreePrefs>("noteTreePrefs", DEFAULT_NOTE_TREE_PREFS);
  const prefs = useMemo(() => normalizeNoteTreePrefs(rawPrefs), [rawPrefs]);
  const [previewOrder, setPreviewOrder] = useState<NoteTreeCustomOrder | null>(null);
  const customOrder = useMemo(
    () => previewOrder ?? normalizeCustomOrder(rawCustomOrder),
    [previewOrder, rawCustomOrder],
  );
  const submitting = useRef(false);
  const ordering = useRef(false);
  async function commitOrder(next: NoteTreeCustomOrder, action: () => Promise<boolean>) {
    if (ordering.current) return;
    ordering.current = true;
    setPreviewOrder(next);
    try {
      if (await action()) {
        setRawCustomOrder(next);
        return true;
      }
    } finally {
      ordering.current = false;
      setPreviewOrder(null);
    }
    return false;
  }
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
  const [exportSubmenuPos, setExportSubmenuPos] = useState<{ top: number; left: number } | null>(
    null,
  );
  const [dragState, setDragState] = useState<ActiveEntryDrag | null>(null);
  const [dropAction, setDropAction] = useState<NoteDropAction | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const viewPopoverRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const dropActionRef = useRef<NoteDropAction | null>(null);
  const suppressClickRef = useRef(false);
  const onRenameEntryRef = useRef(onRenameEntry);
  const onPopOutNoteRef = useRef(onPopOutNote);
  const entriesRef = useRef(entries);
  const filteredEntriesRef = useRef<VaultEntry[]>([]);
  const customOrderRef = useRef(customOrder);
  const prefsRef = useRef(prefs);

  useEffect(() => {
    onRenameEntryRef.current = onRenameEntry;
  }, [onRenameEntry]);

  useEffect(() => {
    onPopOutNoteRef.current = onPopOutNote;
  }, [onPopOutNote]);

  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  useEffect(() => {
    customOrderRef.current = customOrder;
  }, [customOrder]);

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

  const openContentSearch = (options?: {
    query?: string;
    scope?: NoteSearchScopeSelection | null;
  }) => {
    setViewOpen(false);
    setOpenMenu(null);
    if (options?.query !== undefined) {
      setSearchSeedQuery(options.query);
    }
    if (options?.scope !== undefined) {
      setSearchScopeSeed(options.scope);
    }
    setSidebarMode("search");
    setSearchFocusSeq((n) => n + 1);
  };

  useEffect(() => {
    if (searchOpenSeq <= 0) return;
    openContentSearch();
  }, [searchOpenSeq]);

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
    if (!openMenu) {
      setExportSubmenuPos(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        menuRef.current?.contains(target) ||
        submenuRef.current?.contains(target) ||
        target?.closest(".tree-menu-btn")
      ) {
        return;
      }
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

  const openExportSubmenu = (anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect();
    const submenuWidth = 172;
    const submenuHeight = 104;
    const fitsRight = rect.right + 4 + submenuWidth + 8 <= window.innerWidth;
    const left = fitsRight ? rect.right + 4 : Math.max(8, rect.left - submenuWidth - 4);
    const top = Math.max(8, Math.min(rect.top - 4, window.innerHeight - submenuHeight - 8));
    setExportSubmenuPos({ top, left });
  };

  const toggleMenu = (e: React.MouseEvent<HTMLButtonElement>, entry: VaultEntry) => {
    e.stopPropagation();
    if (openMenu?.entry.path === entry.path) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 176;
    const menuHeight = entry.isDir ? 156 : 224;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const openUp = rect.bottom + menuHeight + 8 > window.innerHeight;
    const top = openUp ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4;
    setOpenMenu({ entry, top, left });
  };

  const openContextMenu = (e: React.MouseEvent<HTMLDivElement>, entry: VaultEntry) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 176;
    const menuHeight = entry.isDir ? 156 : 224;
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const openUp = e.clientY + menuHeight + 8 > window.innerHeight;
    const top = openUp ? Math.max(8, e.clientY - menuHeight) : e.clientY;
    setOpenMenu({ entry, top, left });
  };

  const filteredEntries = useMemo(
    () => filterAndSortTree(entries, query, prefs.format, prefs.sort, customOrder, pinnedNotes),
    [entries, query, prefs.format, prefs.sort, customOrder, pinnedNotes],
  );
  filteredEntriesRef.current = filteredEntries;

  const showList = pinnedOnly || prefs.display === "list";
  const flatNotes = useMemo(() => {
    if (!showList) return [];
    const notes = flattenNotes(entries, query, prefs.format, prefs.sort, customOrder);
    if (pinnedOnly) return notes.filter(({ entry }) => pinnedNotes.has(entry.path));
    return notes.sort(
      (a, b) => Number(pinnedNotes.has(b.entry.path)) - Number(pinnedNotes.has(a.entry.path)),
    );
  }, [entries, query, showList, pinnedOnly, prefs.format, prefs.sort, customOrder, pinnedNotes]);

  const visibleCount = useMemo(
    () => (showList ? flatNotes.length : countAllNotes(filteredEntries)),
    [showList, flatNotes, filteredEntries],
  );

  const hasActiveFilter = pinnedOnly || prefs.format !== "all" || query.trim() !== "";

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
    if (!trimmed || !creatingKind || submitting.current) return;
    submitting.current = true;
    try {
      const raw = createPrefix ? `${createPrefix}/${trimmed}` : trimmed;
      if (creatingKind === "note" || creatingKind === "mdx") {
        const tpl = getNoteTemplate(templateId);
        const ext = tpl?.ext ?? (creatingKind === "mdx" ? "mdx" : "md");
        const target = /\.mdx?$/i.test(raw) ? raw : ext === "mdx" ? `${raw}.mdx` : raw;
        const content =
          tpl && tpl.id !== "blank-md" ? tpl.build(cleanTemplateTitle(target)) : undefined;
        if (!(await onCreateNote(target, content))) return;
      } else {
        if (!(await onCreateFolder(raw))) return;
        setExpandedDirs((prev) => ({ ...prev, [raw]: true }));
      }
      setCreatingKind(null);
      setCreatePrefix("");
      setNewName("");
    } finally {
      submitting.current = false;
    }
  };

  const startRename = (entry: VaultEntry) => {
    setRenamingPath(entry.path);
    setRenameValue(stripNoteExtension(entry.path));
  };

  const submitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingPath) return;
    const oldPath = renamingPath;
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== stripNoteExtension(oldPath)) {
      const oldLeaf = noteFileName(oldPath);
      const oldExt = /\.(mdx?)$/i.exec(oldLeaf)?.[1];
      const nextWithExt = oldExt && !/\.mdx?$/i.test(trimmed) ? `${trimmed}.${oldExt}` : trimmed;
      if (
        !(await commitOrder(renameCustomOrderEntries(customOrder, oldPath, nextWithExt), () =>
          onRenameEntry(oldPath, nextWithExt),
        ))
      )
        return;
    }
    setRenamingPath(null);
  };

  const isCompact = prefs.display === "compact";

  const draggingPath = dragState?.path ?? null;
  const isDraggingNestedEntry = dragState !== null && dragState.fromDir !== "";
  const isRootDropIntoActive =
    dropAction?.kind === "into" && dropAction.targetDir === "" && draggingPath !== null;

  const snapshotVisibleLeaves = (dirPath: string): string[] => {
    const visible = getChildrenByDir(filteredEntriesRef.current, dirPath).map((e) =>
      noteFileName(e.path),
    );
    const full = getChildrenByDir(entriesRef.current, dirPath).map((e) => noteFileName(e.path));
    const merged = [...visible];
    const seen = new Set(merged.map((n) => n.toLowerCase()));
    for (const leaf of full) {
      if (!seen.has(leaf.toLowerCase())) {
        merged.push(leaf);
        seen.add(leaf.toLowerCase());
      }
    }
    return merged;
  };

  const hitTestDropAction = (clientX: number, clientY: number): NoteDropActionHit => {
    const container = listRef.current;
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    if (!container || !el || !container.contains(el)) {
      return { inRootContainer: false };
    }
    const getSiblings = (dir: string) =>
      getChildrenByDir(filteredEntriesRef.current, dir).map((item) => item.path);

    const row = el.closest<HTMLElement>("[data-entry-path]");
    if (row && container.contains(row)) {
      const rect = row.getBoundingClientRect();
      const ratio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
      return {
        rowPath: row.dataset.entryPath ?? null,
        rowIsDir: row.dataset.entryIsDir === "true",
        rowParentDir: row.dataset.entryParentDir ?? "",
        rowRatio: ratio,
        inRootContainer: true,
        getSiblings,
      };
    }
    const folderGroup = el.closest<HTMLElement>("[data-folder-group-path]");
    if (folderGroup && container.contains(folderGroup)) {
      return {
        folderGroupPath: folderGroup.dataset.folderGroupPath ?? null,
        inRootContainer: true,
        getSiblings,
      };
    }
    return { inRootContainer: true, getSiblings };
  };

  const applyDropAction = (sourcePath: string, sourceIsDir: boolean, action: NoteDropAction) => {
    if (ordering.current) return;
    const sourceParent = noteParentDir(sourcePath);
    const sourceLeaf = noteFileName(sourcePath);
    const targetDir = action.kind === "into" ? action.targetDir : action.parentDir;
    const targetLeaf = action.kind === "into" ? null : noteFileName(action.targetPath);
    if (action.kind === "into" || sourceParent.toLowerCase() !== targetDir.toLowerCase()) {
      const nextPath = moveNoteTargetPath(sourcePath, targetDir);
      if (!nextPath) return;
      const leaves = snapshotVisibleLeaves(targetDir);
      if (leaves.some((leaf) => leaf.toLowerCase() === sourceLeaf.toLowerCase())) {
        void onRenameEntryRef.current(sourcePath, nextPath);
        return;
      }
      if (targetDir) setExpandedDirs((prev) => ({ ...prev, [targetDir]: true }));
      const migrated = renameCustomOrderEntries(customOrderRef.current, sourcePath, nextPath);
      migrated[targetDir] = placeLeafInOrderList(
        leaves,
        sourceLeaf,
        targetLeaf,
        action.kind === "into" ? undefined : action.position,
      );
      void commitOrder(migrated, () => onRenameEntryRef.current(sourcePath, nextPath)).then(
        (ok) => {
          if (ok && action.kind !== "into")
            setRawPrefs((prev) => ({ ...normalizeNoteTreePrefs(prev), sort: "custom" }));
        },
      );
      return;
    }

    // Same-folder reorder (notes or folders)
    const currentLeaves = snapshotVisibleLeaves(targetDir);
    const nextLeaves = placeLeafInOrderList(currentLeaves, sourceLeaf, targetLeaf, action.position);
    setRawCustomOrder((prev) => ({
      ...normalizeCustomOrder(prev),
      [targetDir]: nextLeaves,
    }));
    if (prefsRef.current.sort !== "custom") {
      setRawPrefs((prev) => ({ ...normalizeNoteTreePrefs(prev), sort: "custom" }));
    }
    // Keep unused warning away while retaining explicit intent
    void sourceIsDir;
  };

  const startPointerDrag = (e: React.PointerEvent<HTMLDivElement>, entry: VaultEntry) => {
    if (e.button !== 0 || renamingPath !== null) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, select, textarea")) return;

    cleanupDragRef.current?.();
    const pending: PendingEntryDrag = {
      path: entry.path,
      name: entry.name,
      isDir: entry.isDir,
      isMdx: !entry.isDir && isMdxPath(entry.path),
      fromDir: noteParentDir(entry.path),
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      sourceEl: e.currentTarget,
      active: false,
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      if (pending.active) {
        try {
          if (pending.sourceEl.hasPointerCapture(pending.pointerId)) {
            pending.sourceEl.releasePointerCapture(pending.pointerId);
          }
        } catch {
          // ignore if element was detached during drag
        }
      }
      document.body.classList.remove("is-note-dragging");
      dropActionRef.current = null;
      cleanupDragRef.current = null;
      setDragState(null);
      setDropAction(null);
    };

    const finish = (commit: boolean, endEvent?: PointerEvent) => {
      const wasActive = pending.active;
      const action = dropActionRef.current;
      cleanup();
      if (!wasActive) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      if (!commit) return;

      if (action) {
        applyDropAction(pending.path, pending.isDir, action);
        return;
      }

      if (
        !pending.isDir &&
        endEvent &&
        isDroppedOutsideWindow({
          dropEffect: "none",
          clientX: endEvent.clientX,
          clientY: endEvent.clientY,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          screenX: endEvent.screenX,
          screenY: endEvent.screenY,
          winScreenX: window.screenX,
          winScreenY: window.screenY,
          outerWidth: window.outerWidth,
          outerHeight: window.outerHeight,
        })
      ) {
        onPopOutNoteRef.current(pending.path, endEvent.screenX, endEvent.screenY);
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      if (!pending.active) {
        if (
          Math.hypot(ev.clientX - pending.startX, ev.clientY - pending.startY) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        pending.active = true;
        try {
          pending.sourceEl.setPointerCapture(pending.pointerId);
        } catch {
          // ignore if capture is unavailable
        }
        setOpenMenu(null);
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-note-dragging");
        setDragState({
          path: pending.path,
          name: pending.name,
          isDir: pending.isDir,
          isMdx: pending.isMdx,
          fromDir: pending.fromDir,
          x: ev.clientX,
          y: ev.clientY,
        });
      } else if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${ev.clientX + 12}px, ${ev.clientY - 14}px, 0)`;
      }

      // Gently scroll the vault list when dragging near top/bottom edges
      const container = listRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        if (ev.clientY < rect.top + 28) {
          container.scrollTop -= 8;
        } else if (ev.clientY > rect.bottom - 28) {
          container.scrollTop += 8;
        }
      }

      const nextAction = resolveNoteDropAction(
        pending.path,
        pending.isDir,
        hitTestDropAction(ev.clientX, ev.clientY),
      );
      if (!sameDropAction(dropActionRef.current, nextAction)) {
        dropActionRef.current = nextAction;
        setDropAction(nextAction);
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      finish(true, ev);
    };

    const onCancel = () => {
      finish(false);
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        finish(false);
      }
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onCancel);
  };

  const renderNoteRow = (entry: VaultEntry, depth: number, parentDir?: string) => {
    const pinned = pinnedNotes.has(entry.path);
    const pinLabel = `${pinned ? "Unpin" : "Pin"} ${entry.name}`;
    const isMdx = isMdxPath(entry.path);
    const metaParts: string[] = [];
    if (prefs.showMeta) {
      const rel = formatRelativeDate(entry.modifiedAt);
      if (rel) metaParts.push(rel);
      const sz = formatByteSize(entry.size);
      if (sz && !isCompact) metaParts.push(sz);
    }
    const isFlat = parentDir !== undefined;
    const dropPos =
      !isFlat && dropAction?.kind === "reorder" && dropAction.targetPath === entry.path
        ? dropAction.position
        : null;

    return (
      <div
        key={entry.path}
        data-entry-path={isFlat ? undefined : entry.path}
        data-entry-is-dir={isFlat ? undefined : "false"}
        data-entry-parent-dir={isFlat ? undefined : noteParentDir(entry.path)}
        className={`tree-item ${isCompact ? "is-compact" : ""} ${isFlat ? "is-flat" : ""} ${activePath === entry.path ? "is-active" : ""} ${openMenu?.entry.path === entry.path ? "is-menu-open" : ""} ${draggingPath === entry.path ? "is-dragging" : ""} ${dropPos ? `is-drop-${dropPos}` : ""}`}
        style={isFlat ? undefined : { paddingLeft: 22 + depth * 14 }}
        title={isFlat ? "Drag to move out of folder" : "Drag to reorder or move into folders"}
        onPointerDown={(e) => startPointerDrag(e, entry)}
        onContextMenu={(e) => openContextMenu(e, entry)}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          onOpenNote(entry.path);
        }}
      >
        {isMdx ? (
          <FileCode2
            size={isCompact ? 13 : 14}
            style={{ flexShrink: 0, color: "var(--aui-accent)" }}
          />
        ) : (
          <FileText
            size={isCompact ? 13 : 14}
            style={{ flexShrink: 0, color: "var(--aui-ink-muted)" }}
          />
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
          className="aui-icon-btn tree-menu-btn"
          aria-label={pinLabel}
          title={pinLabel}
          aria-pressed={pinned}
          style={pinned ? { color: "var(--aui-accent)", opacity: 1 } : undefined}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePin(entry.path);
          }}
        >
          <Pin size={13} fill={pinned ? "currentColor" : "none"} />
        </button>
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
    const isExpanded =
      query.trim() || prefs.format !== "all" ? true : (expandedDirs[entry.path] ?? true);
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
      const isDropIntoTarget =
        dropAction?.kind === "into" && dropAction.targetDir === entry.path && draggingPath !== null;
      const folderDropPos =
        dropAction?.kind === "reorder" && dropAction.targetPath === entry.path
          ? dropAction.position
          : null;
      const isDraggingSelf = draggingPath === entry.path;
      const folderCount = prefs.showMeta ? countNotesInEntry(entry) : 0;
      return (
        <div
          key={entry.path}
          className={`tree-folder-group ${isDropIntoTarget ? "is-drop-target-group" : ""} ${isDraggingSelf ? "is-dragging-group" : ""} ${folderDropPos ? `is-drop-${folderDropPos}` : ""}`}
          data-folder-group-path={entry.path}
        >
          <div
            data-entry-path={entry.path}
            data-entry-is-dir="true"
            data-entry-parent-dir={noteParentDir(entry.path)}
            className={`tree-item ${isCompact ? "is-compact" : ""} ${openMenu?.entry.path === entry.path ? "is-menu-open" : ""} ${isDropIntoTarget ? "is-drop-target" : ""} ${isDraggingSelf ? "is-dragging" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            title="Drag to reorder or move folder"
            onPointerDown={(e) => startPointerDrag(e, entry)}
            onContextMenu={(e) => openContextMenu(e, entry)}
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              toggleDir(entry.path);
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
          {isExpanded && (
            <div className="tree-folder-children">
              {entry.children.map((child) => renderNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    return renderNoteRow(entry, depth);
  };

  return (
    <>
      <div className="sidebar-header">
        <span className="sidebar-title">
          {sidebarMode === "search" ? "Search Notes" : "Notes Vault"}
        </span>
        <div className="sidebar-actions">
          {sidebarMode === "tree" && (
            <>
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
            </>
          )}
          <button
            type="button"
            className={`aui-icon-btn ${sidebarMode === "search" ? "is-active-tool" : ""}`}
            title={
              sidebarMode === "search" ? "Back to files" : "Search note contents (Ctrl+Shift+F)"
            }
            aria-label={sidebarMode === "search" ? "Back to files" : "Search note contents"}
            aria-pressed={sidebarMode === "search"}
            onClick={() => {
              if (sidebarMode === "search") {
                setSidebarMode("tree");
              } else {
                openContentSearch({ query: query.trim() || undefined });
              }
            }}
          >
            <FileSearch size={15} />
          </button>
          {sidebarMode === "tree" && (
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
          )}
        </div>
      </div>

      {sidebarMode === "search" ? (
        <NoteSearchPanel
          key={`${searchSeedQuery}\0${searchScopeSeed?.mode ?? "all"}\0${searchScopeSeed?.folders.join(",") ?? ""}\0${searchScopeSeed?.files.join(",") ?? ""}`}
          entries={entries}
          dirtyTabs={dirtyTabs}
          activePath={activePath}
          initialQuery={searchSeedQuery}
          initialScope={searchScopeSeed}
          focusSeq={searchFocusSeq}
          onOpenNote={onOpenNote}
          onOpenMatch={onOpenSearchMatch}
          onClose={() => setSidebarMode("tree")}
        />
      ) : (
        <>
          {viewOpen && (
            <div
              ref={viewPopoverRef}
              className="tree-view-popover"
              role="region"
              aria-label="Note tree display options"
            >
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
                  <option value="custom">Custom order</option>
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
            {(hasActiveFilter || prefs.showMeta || pinnedNotes.size > 0) && (
              <div className="tree-filter-strip">
                <span>
                  {prefs.format !== "all" ? `${prefs.format.toUpperCase()} · ` : ""}
                  {visibleCount} {visibleCount === 1 ? "note" : "notes"}
                </span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {(pinnedNotes.size > 0 || pinnedOnly) && (
                    <button
                      type="button"
                      className="tree-filter-clear"
                      aria-pressed={pinnedOnly}
                      onClick={() => setPinnedOnly((prev) => !prev)}
                    >
                      {pinnedOnly ? "All notes" : "Pinned only"}
                    </button>
                  )}
                  {query.trim() && (
                    <button
                      type="button"
                      className="tree-filter-clear"
                      onClick={() => openContentSearch({ query: query.trim() })}
                    >
                      Search text
                    </button>
                  )}
                  {hasActiveFilter && (
                    <button
                      type="button"
                      className="tree-filter-clear"
                      onClick={() => {
                        setQuery("");
                        setPinnedOnly(false);
                        updatePrefs({ format: "all" });
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div
            ref={listRef}
            className={`sidebar-content ${isRootDropIntoActive ? "is-root-drop-target" : ""}`}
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

            {showList ? (
              flatNotes.length === 0 ? (
                <div
                  style={{
                    padding: "24px 10px",
                    textAlign: "center",
                    color: "var(--aui-ink-muted)",
                    fontSize: 12.5,
                  }}
                >
                  {hasActiveFilter
                    ? "No matching notes."
                    : "No notes yet. Create your first note above."}
                </div>
              ) : (
                flatNotes.map(({ entry, parentDir }) =>
                  renamingPath === entry.path ? (
                    <form key={entry.path} className="tree-inline-form" onSubmit={submitRename}>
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
              <div
                style={{
                  padding: "24px 10px",
                  textAlign: "center",
                  color: "var(--aui-ink-muted)",
                  fontSize: 12.5,
                }}
              >
                {hasActiveFilter
                  ? "No matching notes."
                  : "No notes yet. Create your first note above."}
              </div>
            ) : (
              filteredEntries.map((entry) => renderNode(entry, 0))
            )}

            {isDraggingNestedEntry && (
              <div className={`tree-root-drop-slot ${isRootDropIntoActive ? "is-active" : ""}`}>
                <FolderUp size={13} />
                <span>Drop here to move to Vault Root</span>
              </div>
            )}
          </div>

          {dragState && (
            <div
              ref={ghostRef}
              className="tree-drag-ghost"
              aria-hidden="true"
              style={{
                transform: `translate3d(${dragState.x + 12}px, ${dragState.y - 14}px, 0)`,
              }}
            >
              {dragState.isDir ? (
                <Folder size={13} />
              ) : dragState.isMdx ? (
                <FileCode2 size={13} />
              ) : (
                <FileText size={13} />
              )}
              <span className="tree-drag-ghost-name">{dragState.name}</span>
              {dropAction?.kind === "into" && (
                <span className="tree-drag-ghost-dest">
                  {dropAction.targetDir === ""
                    ? "Vault Root"
                    : dropAction.targetDir.split("/").pop() || dropAction.targetDir}
                </span>
              )}
              {dropAction?.kind === "reorder" &&
                dropAction.parentDir.toLowerCase() !== dragState.fromDir.toLowerCase() && (
                  <span className="tree-drag-ghost-dest">
                    {dropAction.parentDir === ""
                      ? "Vault Root"
                      : dropAction.parentDir.split("/").pop() || dropAction.parentDir}
                  </span>
                )}
            </div>
          )}

          {openMenu &&
            createPortal(
              <>
                <div
                  ref={menuRef}
                  className="tree-menu"
                  role="menu"
                  aria-label={`Actions for ${openMenu.entry.name}`}
                  style={{ top: openMenu.top, left: openMenu.left }}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {openMenu.entry.isDir ? (
                    <>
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
                      <button
                        type="button"
                        role="menuitem"
                        className="tree-menu-item"
                        onClick={() => {
                          const path = openMenu.entry.path;
                          setOpenMenu(null);
                          openContentSearch({
                            scope: { mode: "folders", folders: [path], files: [] },
                          });
                        }}
                      >
                        <FileSearch size={13} />
                        <span>Search in folder</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className="tree-menu-item"
                        onMouseEnter={() => setExportSubmenuPos(null)}
                        onClick={() => {
                          const path = openMenu.entry.path;
                          setOpenMenu(null);
                          openContentSearch({
                            scope: { mode: "files", folders: [], files: [path] },
                          });
                        }}
                      >
                        <FileSearch size={13} />
                        <span>Search in note</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="tree-menu-item"
                        onMouseEnter={() => setExportSubmenuPos(null)}
                        onClick={() => {
                          onTogglePin(openMenu.entry.path);
                          setOpenMenu(null);
                        }}
                      >
                        {pinnedNotes.has(openMenu.entry.path) ? (
                          <>
                            <PinOff size={13} />
                            Unpin note
                          </>
                        ) : (
                          <>
                            <Pin size={13} />
                            Pin note
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="tree-menu-item"
                        onMouseEnter={() => setExportSubmenuPos(null)}
                        onClick={() => {
                          const path = openMenu.entry.path;
                          setOpenMenu(null);
                          void onRevealInOs(path);
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>Reveal in OS</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={exportSubmenuPos !== null}
                        className={`tree-menu-item has-submenu ${exportSubmenuPos ? "is-open" : ""}`}
                        onMouseEnter={(e) => openExportSubmenu(e.currentTarget)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (exportSubmenuPos) {
                            setExportSubmenuPos(null);
                          } else {
                            openExportSubmenu(e.currentTarget);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowRight") {
                            e.preventDefault();
                            openExportSubmenu(e.currentTarget);
                          } else if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setExportSubmenuPos(null);
                          }
                        }}
                      >
                        <FileDown size={13} />
                        <span>Export</span>
                        <ChevronRight size={13} className="tree-menu-submenu-arrow" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="tree-menu-item"
                    onMouseEnter={() => setExportSubmenuPos(null)}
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
                    onMouseEnter={() => setExportSubmenuPos(null)}
                    onClick={() => {
                      const target = openMenu.entry;
                      setOpenMenu(null);
                      const message = target.isDir
                        ? `Delete folder "${target.name}" and all notes inside?`
                        : `Delete note "${target.name}"?`;
                      void (async () => {
                        const ok = await confirmDialog({
                          title: target.isDir ? "Delete folder?" : "Delete note?",
                          message,
                          confirmLabel: "Delete",
                          tone: "danger",
                        });
                        if (ok) {
                          const order = { ...customOrder };
                          for (const key of Object.keys(order)) {
                            if (key === target.path || key.startsWith(target.path + "/"))
                              delete order[key];
                          }
                          const parent = noteParentDir(target.path);
                          if (order[parent])
                            order[parent] = order[parent].filter(
                              (leaf) => leaf !== noteFileName(target.path),
                            );
                          await commitOrder(order, () => onDeleteEntry(target.path));
                        }
                      })();
                    }}
                  >
                    <Trash2 size={13} />
                    <span>Delete</span>
                  </button>
                </div>

                {!openMenu.entry.isDir && exportSubmenuPos && (
                  <div
                    ref={submenuRef}
                    className="tree-menu tree-submenu"
                    role="menu"
                    aria-label={`Export ${openMenu.entry.name}`}
                    style={{ top: exportSubmenuPos.top, left: exportSubmenuPos.left }}
                    onContextMenu={(e) => e.preventDefault()}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        setExportSubmenuPos(null);
                      }
                    }}
                  >
                    {(
                      [
                        { format: "pdf", label: "PDF", ext: ".pdf" },
                        { format: "txt", label: "Plain Text", ext: ".txt" },
                        { format: "docx", label: "Word", ext: ".docx" },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.format}
                        type="button"
                        role="menuitem"
                        className="tree-menu-item"
                        onClick={() => {
                          const path = openMenu.entry.path;
                          setExportSubmenuPos(null);
                          setOpenMenu(null);
                          void onExportNote(path, item.format);
                        }}
                      >
                        <FileText size={13} />
                        <span>{item.label}</span>
                        <span className="tree-menu-ext">{item.ext}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>,
              document.body,
            )}
        </>
      )}
    </>
  );
});
