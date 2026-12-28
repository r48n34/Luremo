import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SCHEDULED_JOBS_ENABLED } from "../../lib/featureFlags";
import {
  AppWindow,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Folders,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import type { AiCliLauncher } from "../../lib/aiLaunchers";
import { configuredIdes, type IdeEntry } from "../../lib/ides";
import { ProjectFileTree } from "./ProjectFileTree";
import { api } from "../../lib/tauri";
import {
  blankPane,
  findBlockedEnvKeys,
  getPaneSteps,
  getRootGroupId,
  hasRootGroupName,
  mergeEnv,
  parseEnvText,
  partitionRootsByGroup,
  pathBaseName,
  pathParentLabel,
  resolveRootDropSlot,
  rootKey,
  type RootGroup,
  type Session,
  type Workbench,
} from "../../lib/workbench";
import { TermIcon } from "./ProfileMetaControls";
import { TerminalRemoveConfirmModal } from "./TerminalRemoveConfirmModal";

interface TerminalSidebarProps {
  work: Workbench;
  vault: string;
  ides: IdeEntry[];
  aiLaunchers: AiCliLauncher[];
  focusRequest?: { root: string; seq: number } | null;
  onCloseSession: (session: Session) => void;
  onOpenExplorer: (path: string) => void;
  onOpenExternalTerminal: (path: string) => void;
  onOpenCodeEditor: (path: string) => void;
  onOpenIde: (path: string, ide: IdeEntry) => void;
  onOpenIdeSettings: () => void;
  onCopyPath: (path: string) => void;
  onNewProfile: () => void;
  onOpenFilePreview: (root: string, relPath: string) => void;
  activeRelPath?: string;
  onCloseFilePreview: () => void;
  onCompareEnv: (root: string) => void;
  onLaunchAiCli: (root: string, launcher: AiCliLauncher) => void;
}

interface MenuState {
  root: string;
  top: number;
  left: number;
}

interface GroupMenuState {
  group: RootGroup;
  top: number;
  left: number;
}

type PendingRemoval =
  | { kind: "directory"; root: string }
  | { kind: "group"; group: RootGroup; directoryCount: number };

type ContextSubmenuId = "profiles" | "ides" | "agents" | "files" | "groups";

interface SubmenuState {
  id: ContextSubmenuId;
  top: number;
  left: number;
}

type DropTargetState =
  | {
      kind: "row";
      root: string;
      key: string;
      groupId: string | null;
      position: "before" | "after";
    }
  | {
      kind: "group";
      groupId: string;
    }
  | {
      kind: "ungroup";
    };

interface DragState {
  root: string;
  key: string;
  pinned: boolean;
  groupId: string | null;
  x: number;
  y: number;
}

interface PendingDrag {
  root: string;
  key: string;
  pinned: boolean;
  groupId: string | null;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;
}

const DRAG_THRESHOLD_PX = 4;

export function TerminalSidebar({
  work,
  vault,
  ides,
  aiLaunchers,
  focusRequest,
  onCloseSession,
  onOpenExplorer,
  onOpenExternalTerminal,
  onOpenCodeEditor,
  onOpenIde,
  onOpenIdeSettings,
  onCopyPath,
  onNewProfile,
  onOpenFilePreview,
  activeRelPath,
  onCloseFilePreview,
  onCompareEnv,
  onLaunchAiCli,
}: TerminalSidebarProps) {
  const {
    roots,
    pinnedRoots,
    rootGroups,
    rootGroupMap,
    addRootGroup,
    renameRootGroup,
    removeRootGroup,
    toggleRootGroup,
    expandRootGroup,
    setRootGroup,
    moveRootToGroup,
    selectedRoot,
    setSelectedRoot,
    addRoot,
    removeRoot,
    togglePinRoot,
    reorderRoots,
    moveRoot,
    profiles,
    sessions,
    active,
    setActive,
  } = work;
  const [query, setQuery] = useState("");
  const [sidebarTab, setSidebarTab] = useState<"roots" | "files">("roots");
  const [adding, setAdding] = useState(false);
  const [addingToGroupId, setAddingToGroupId] = useState<string | null>(null);
  const [draftPath, setDraftPath] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [draftGroupName, setDraftGroupName] = useState("");
  const [pendingAssignRoot, setPendingAssignRoot] = useState<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [groupMenu, setGroupMenu] = useState<GroupMenuState | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [pulsingRootKey, setPulsingRootKey] = useState("");
  const pulseTimerRef = useRef<number | undefined>(undefined);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [contextMenu, setContextMenu] = useState<MenuState | null>(null);
  const [submenu, setSubmenu] = useState<SubmenuState | null>(null);
  const [rootActionsMenu, setRootActionsMenu] = useState<MenuState | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null);
  const [removalReturnFocus, setRemovalReturnFocus] = useState<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTargetState | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const newGroupInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRenameRef = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const rootActionsMenuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const submenuCloseTimerRef = useRef<number | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dropTargetRef = useRef<DropTargetState | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | undefined>(undefined);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const reorderRootsRef = useRef(reorderRoots);
  const moveRootToGroupRef = useRef(moveRootToGroup);
  const rootGroupsRef = useRef(rootGroups);
  const rootGroupMapRef = useRef(rootGroupMap);
  const pinnedRootsRef = useRef(pinnedRoots);
  const expandRootGroupRef = useRef(expandRootGroup);
  reorderRootsRef.current = reorderRoots;
  moveRootToGroupRef.current = moveRootToGroup;
  rootGroupsRef.current = rootGroups;
  rootGroupMapRef.current = rootGroupMap;
  pinnedRootsRef.current = pinnedRoots;
  expandRootGroupRef.current = expandRootGroup;

  useEffect(
    () => () => {
      cleanupDragRef.current?.();
      window.clearTimeout(pulseTimerRef.current);
      window.clearTimeout(suppressClickTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!focusRequest?.root) return;
    const targetKey = rootKey(focusRequest.root);
    if (!targetKey) return;
    setSidebarTab("roots");
    setQuery("");
    const isPinned = pinnedRootsRef.current.some((p) => rootKey(p) === targetKey);
    if (!isPinned) {
      const gid = getRootGroupId(rootGroupMapRef.current, rootGroupsRef.current, focusRequest.root);
      if (gid) expandRootGroupRef.current(gid);
    }
    setPulsingRootKey(targetKey);
    window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsingRootKey((cur) => (cur === targetKey ? "" : cur));
    }, 1250);
    const raf = requestAnimationFrame(() => {
      const container = listRef.current;
      if (!container) return;
      const selector = `[data-root-key="${CSS.escape(targetKey)}"]`;
      const row = container.querySelector<HTMLElement>(selector);
      row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [focusRequest?.root, focusRequest?.seq]);

  useEffect(() => {
    if (adding) {
      requestAnimationFrame(() => addInputRef.current?.focus());
    }
  }, [adding, addingToGroupId]);

  useEffect(() => {
    if (creatingGroup) {
      requestAnimationFrame(() => newGroupInputRef.current?.focus());
    }
  }, [creatingGroup]);

  useEffect(() => {
    if (renamingGroupId) {
      cancelRenameRef.current = false;
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingGroupId]);

  useEffect(() => {
    if (!groupMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (groupMenuRef.current?.contains(target)) return;
      setGroupMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setGroupMenu(null);
      }
    };
    const onClose = () => setGroupMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [groupMenu]);

  useEffect(() => {
    if (!rootActionsMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (rootActionsMenuRef.current?.contains(target) || target?.closest(".term-root-menu-btn")) {
        return;
      }
      setRootActionsMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setRootActionsMenu(null);
      }
    };
    const onClose = () => setRootActionsMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [rootActionsMenu]);

  // Clamp popovers directly in layout phase so they never clip or trigger an extra re-render.
  useLayoutEffect(() => {
    const el = contextMenuRef.current;
    if (!contextMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    el.style.top = `${Math.max(8, Math.min(contextMenu.top, maxTop))}px`;
    el.style.left = `${Math.max(8, Math.min(contextMenu.left, maxLeft))}px`;
  }, [contextMenu]);

  useLayoutEffect(() => {
    const el = submenuRef.current;
    if (!submenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    el.style.top = `${Math.max(8, Math.min(submenu.top, maxTop))}px`;
    const parentRect = contextMenuRef.current?.getBoundingClientRect();
    if (parentRect && rect.right > window.innerWidth - 8) {
      const flippedLeft = Math.max(8, parentRect.left - rect.width - 4);
      el.style.left = `${flippedLeft}px`;
    } else if (rect.left < 8) {
      el.style.left = "8px";
    }
  }, [submenu]);

  useLayoutEffect(() => {
    const el = groupMenuRef.current;
    if (!groupMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    el.style.top = `${Math.max(8, Math.min(groupMenu.top, maxTop))}px`;
    el.style.left = `${Math.max(8, Math.min(groupMenu.left, maxLeft))}px`;
  }, [groupMenu]);

  useLayoutEffect(() => {
    const el = rootActionsMenuRef.current;
    if (!rootActionsMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    el.style.top = `${Math.max(8, Math.min(rootActionsMenu.top, maxTop))}px`;
    el.style.left = `${Math.max(8, Math.min(rootActionsMenu.left, maxLeft))}px`;
  }, [rootActionsMenu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target)) return;
      setMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menu]);

  useEffect(() => {
    if (!contextMenu) {
      setSubmenu(null);
      window.clearTimeout(submenuCloseTimerRef.current);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (contextMenuRef.current?.contains(target) || submenuRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setContextMenu(null);
      }
    };
    const onClose = () => setContextMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    return () => {
      window.clearTimeout(submenuCloseTimerRef.current);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
    };
  }, [contextMenu]);

  const cancelSubmenuClose = () => {
    window.clearTimeout(submenuCloseTimerRef.current);
  };

  const scheduleSubmenuClose = () => {
    window.clearTimeout(submenuCloseTimerRef.current);
    submenuCloseTimerRef.current = window.setTimeout(() => {
      setSubmenu(null);
    }, 140);
  };

  const openSubmenuFromItem = (id: ContextSubmenuId, el: HTMLElement, itemCount: number) => {
    cancelSubmenuClose();
    const rect = el.getBoundingClientRect();
    const subWidth = 236;
    const estHeight = Math.min(340, 20 + itemCount * 36);
    const fitsRight = rect.right + 4 + subWidth <= window.innerWidth - 8;
    const left = fitsRight ? rect.right + 4 : Math.max(8, rect.left - subWidth - 4);
    const top = Math.max(8, Math.min(rect.top - 5, window.innerHeight - estHeight - 8));
    setSubmenu({ id, top, left });
  };

  const validIdes = useMemo(() => configuredIdes(ides), [ides]);

  const isFiltering = query.trim().length > 0;
  const filteredRoots = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roots;
    return roots.filter(
      (r) => r.toLowerCase().includes(q) || pathBaseName(r).toLowerCase().includes(q),
    );
  }, [query, roots]);

  const pinnedKeySet = useMemo(
    () => new Set(pinnedRoots.map((p) => rootKey(p)).filter(Boolean)),
    [pinnedRoots],
  );
  const pinnedList = useMemo(
    () => filteredRoots.filter((r) => pinnedKeySet.has(rootKey(r))),
    [filteredRoots, pinnedKeySet],
  );
  const unpinnedList = useMemo(
    () => filteredRoots.filter((r) => !pinnedKeySet.has(rootKey(r))),
    [filteredRoots, pinnedKeySet],
  );
  const { grouped: groupedUnpinned, ungrouped: ungroupedUnpinned } = useMemo(
    () => partitionRootsByGroup(unpinnedList, rootGroups, rootGroupMap),
    [rootGroupMap, rootGroups, unpinnedList],
  );
  const visibleGroups = useMemo(
    () =>
      isFiltering ? groupedUnpinned.filter((entry) => entry.roots.length > 0) : groupedUnpinned,
    [groupedUnpinned, isFiltering],
  );
  const addingGroup = useMemo(
    () => (addingToGroupId ? (rootGroups.find((g) => g.id === addingToGroupId) ?? null) : null),
    [addingToGroupId, rootGroups],
  );
  const newGroupDuplicate = useMemo(
    () => creatingGroup && hasRootGroupName(rootGroups, draftGroupName),
    [creatingGroup, draftGroupName, rootGroups],
  );
  const renameDuplicate = useMemo(
    () =>
      Boolean(
        renamingGroupId &&
        renameDraft.trim() &&
        hasRootGroupName(rootGroups, renameDraft, renamingGroupId),
      ),
    [renameDraft, renamingGroupId, rootGroups],
  );
  const contextMenuGroupId = useMemo(
    () => (contextMenu ? getRootGroupId(rootGroupMap, rootGroups, contextMenu.root) : null),
    [contextMenu, rootGroupMap, rootGroups],
  );
  const contextMenuGroupName = useMemo(
    () =>
      contextMenuGroupId
        ? (rootGroups.find((g) => g.id === contextMenuGroupId)?.name ?? null)
        : null,
    [contextMenuGroupId, rootGroups],
  );
  const actionsRoot = rootActionsMenu?.root ?? "";
  const actionsRootPinned = Boolean(actionsRoot) && pinnedKeySet.has(rootKey(actionsRoot));
  const actionsRootName = actionsRoot ? pathBaseName(actionsRoot) : "";

  const sessionsByRoot = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (s.jobId || !s.root) continue;
      const key = rootKey(s.root);
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    return map;
  }, [sessions]);

  const jobSessions = useMemo(() => sessions.filter((s) => Boolean(s.jobId)), [sessions]);

  const rootKeys = useMemo(() => new Set(roots.map((r) => rootKey(r))), [roots]);
  const detachedSessions = useMemo(
    () => sessions.filter((s) => !s.jobId && (!s.root || !rootKeys.has(rootKey(s.root)))),
    [rootKeys, sessions],
  );

  const selectedKey = rootKey(selectedRoot);
  const hasVaultRoot = Boolean(vault) && rootKeys.has(rootKey(vault));

  const submitDraftPath = () => {
    const added = addRoot(draftPath, addingToGroupId ?? undefined);
    if (!added) return;
    setDraftPath("");
    setAdding(false);
    setAddingToGroupId(null);
    setActive("");
  };

  const pickDirectory = async (targetGroupId?: string | null) => {
    const picked = await api.pickFolder("Add project root directory");
    if (!picked) return;
    const gid = targetGroupId !== undefined ? targetGroupId : addingToGroupId;
    addRoot(picked, gid ?? undefined);
    setDraftPath("");
    setAdding(false);
    setAddingToGroupId(null);
    setActive("");
  };

  const openNewGroupForm = (assignRoot: string | null = null) => {
    setAdding(false);
    setAddingToGroupId(null);
    setPendingAssignRoot(assignRoot);
    setDraftGroupName("");
    setCreatingGroup(true);
    setSidebarTab("roots");
  };

  const submitNewGroup = () => {
    if (newGroupDuplicate) return;
    const created = addRootGroup(draftGroupName);
    if (!created) return;
    if (pendingAssignRoot) {
      setRootGroup(pendingAssignRoot, created.id);
    }
    setDraftGroupName("");
    setPendingAssignRoot(null);
    setCreatingGroup(false);
  };

  const startRenameGroup = (group: RootGroup) => {
    setGroupMenu(null);
    cancelRenameRef.current = false;
    setRenamingGroupId(group.id);
    setRenameDraft(group.name);
  };

  const commitRenameGroup = (keepOpenOnDuplicate = false) => {
    if (cancelRenameRef.current) {
      cancelRenameRef.current = false;
      setRenamingGroupId(null);
      return;
    }
    if (renamingGroupId && renameDraft.trim()) {
      if (hasRootGroupName(rootGroups, renameDraft, renamingGroupId)) {
        if (keepOpenOnDuplicate) return;
        setRenamingGroupId(null);
        return;
      }
      renameRootGroup(renamingGroupId, renameDraft);
    }
    setRenamingGroupId(null);
  };

  const openAddToGroup = (groupId: string) => {
    setGroupMenu(null);
    setCreatingGroup(false);
    setPendingAssignRoot(null);
    setAddingToGroupId(groupId);
    setAdding(true);
    setSidebarTab("roots");
  };

  const rootMenuButtonFor = (root: string) =>
    listRef.current?.querySelector<HTMLElement>(
      `[data-root-key="${CSS.escape(rootKey(root))}"] .term-root-menu-btn`,
    ) ?? null;

  const groupToggleButtonFor = (groupId: string) =>
    listRef.current?.querySelector<HTMLElement>(
      `.term-group-header[data-group-id="${CSS.escape(groupId)}"] .term-group-toggle`,
    ) ?? null;

  const openRemoveRootConfirm = (
    root: string,
    trigger: HTMLElement | null = rootMenuButtonFor(root),
  ) => {
    setMenu(null);
    setContextMenu(null);
    setGroupMenu(null);
    setRootActionsMenu(null);
    setSubmenu(null);
    setRemovalReturnFocus(trigger);
    setPendingRemoval({ kind: "directory", root });
  };

  const openRemoveRootGroupConfirm = (
    group: RootGroup,
    trigger: HTMLElement | null = groupToggleButtonFor(group.id),
  ) => {
    const directoryCount = roots.filter(
      (root) =>
        !pinnedKeySet.has(rootKey(root)) &&
        getRootGroupId(rootGroupMap, rootGroups, root) === group.id,
    ).length;
    setMenu(null);
    setContextMenu(null);
    setGroupMenu(null);
    setRootActionsMenu(null);
    setSubmenu(null);
    setRemovalReturnFocus(trigger);
    setPendingRemoval({ kind: "group", group, directoryCount });
  };

  const closeRemoveConfirm = () => {
    setPendingRemoval(null);
    setRemovalReturnFocus(null);
  };

  const confirmRemove = () => {
    const pending = pendingRemoval;
    if (!pending) return;
    setPendingRemoval(null);
    setRemovalReturnFocus(null);
    if (pending.kind === "directory") {
      removeRoot(pending.root);
    } else {
      removeRootGroup(pending.group.id);
    }
  };

  const openGroupContextMenu = (e: React.MouseEvent<HTMLDivElement>, group: RootGroup) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 212;
    const estHeight = 128;
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const top = Math.max(8, Math.min(e.clientY, window.innerHeight - estHeight - 8));
    setMenu(null);
    setContextMenu(null);
    setRootActionsMenu(null);
    setSubmenu(null);
    setGroupMenu({ group, top, left });
  };

  const openProfileMenuAt = (
    root: string,
    anchorLeft: number,
    anchorTop: number,
    anchorBottom: number,
  ) => {
    const menuWidth = 224;
    const estHeight = Math.min(320, 110 + profiles.length * 42);
    const left = Math.min(Math.max(8, anchorLeft), window.innerWidth - menuWidth - 8);
    const top =
      anchorBottom + 4 + estHeight > window.innerHeight
        ? Math.max(8, anchorTop - estHeight - 4)
        : anchorBottom + 4;
    setContextMenu(null);
    setGroupMenu(null);
    setRootActionsMenu(null);
    setMenu((prev) => (prev && rootKey(prev.root) === rootKey(root) ? null : { root, top, left }));
  };

  const openRootActionsMenu = (e: React.MouseEvent<HTMLButtonElement>, root: string) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 228;
    const estHeight = 226;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const top =
      rect.bottom + 4 + estHeight > window.innerHeight
        ? Math.max(8, rect.top - estHeight - 4)
        : rect.bottom + 4;
    setMenu(null);
    setContextMenu(null);
    setGroupMenu(null);
    setSubmenu(null);
    setRootActionsMenu((prev) =>
      prev && rootKey(prev.root) === rootKey(root) ? null : { root, top, left },
    );
  };

  const enabledLaunchers = useMemo(() => aiLaunchers.filter((l) => l.enabled), [aiLaunchers]);

  const openContextMenu = (e: React.MouseEvent<HTMLDivElement>, root: string) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 248;
    const itemCount = 10 + (enabledLaunchers.length > 0 ? 1 : 0);
    const estHeight = 40 + itemCount * 29;
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const top = Math.max(8, Math.min(e.clientY, window.innerHeight - estHeight - 8));
    setMenu(null);
    setGroupMenu(null);
    setRootActionsMenu(null);
    setSubmenu(null);
    setContextMenu({ root, top, left });
  };

  const launchQuickShell = (root: string) => {
    work.start({
      id: crypto.randomUUID(),
      name: pathBaseName(root) || root,
      split: false,
      root,
      panes: [blankPane(root)],
    });
    setMenu(null);
  };

  const renderSessionRow = (s: Session, targetRoot?: string) => {
    const isActive = s.id === active;
    const selectSession = () => {
      if (targetRoot) setSelectedRoot(targetRoot);
      work.showOutput(s.id);
    };
    return (
      <div
        key={s.id}
        className={`term-session-item ${isActive ? "is-active" : ""}`}
        onClick={selectSession}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selectSession();
          }
        }}
        title={s.panes.map((p) => `${p.name}: ${p.cwd}`).join("\n")}
      >
        <span
          className={`term-status-dot ${s.ended ? "is-ended" : "is-running"}`}
          aria-label={s.ended ? "Ended" : "Running"}
        />
        <span className="term-session-name">{s.name}</span>
        {s.panes.length > 1 && <span className="term-session-count">{s.panes.length}</span>}
        <button
          type="button"
          className="aui-icon-btn term-session-close"
          title="Close session"
          aria-label={`Close ${s.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onCloseSession(s);
          }}
        >
          <X size={12} />
        </button>
      </div>
    );
  };

  const startPointerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    root: string,
    key: string,
    pinned: boolean,
    groupId: string | null,
    canDrag: boolean,
  ) => {
    if (!canDrag || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, select, textarea")) return;

    cleanupDragRef.current?.();
    const pending: PendingDrag = {
      root,
      key,
      pinned,
      groupId,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      active: false,
    };
    pendingDragRef.current = pending;

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      document.body.classList.remove("is-term-root-dragging");
      pendingDragRef.current = null;
      dropTargetRef.current = null;
      cleanupDragRef.current = null;
      setDragState(null);
      setDropTarget(null);
    };

    const finish = (commit: boolean) => {
      const wasActive = pending.active;
      const drop = dropTargetRef.current;
      cleanup();
      if (wasActive) {
        suppressClickRef.current = true;
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (commit && drop) {
          if (drop.kind === "group") {
            moveRootToGroupRef.current(pending.root, drop.groupId);
          } else if (drop.kind === "ungroup") {
            moveRootToGroupRef.current(pending.root, null);
          } else if (pending.pinned) {
            reorderRootsRef.current(pending.root, drop.root, drop.position);
          } else {
            moveRootToGroupRef.current(pending.root, drop.groupId, drop.root, drop.position);
          }
        }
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
        setMenu(null);
        setContextMenu(null);
        setGroupMenu(null);
        setRootActionsMenu(null);
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-term-root-dragging");
        setDragState({
          root: pending.root,
          key: pending.key,
          pinned: pending.pinned,
          groupId: pending.groupId,
          x: ev.clientX,
          y: ev.clientY,
        });
      } else if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${ev.clientX + 12}px, ${ev.clientY - 14}px, 0)`;
      }

      let nextTarget: DropTargetState | null = null;
      const container = listRef.current;
      if (!pending.pinned && container) {
        const groupHeaders = Array.from(
          container.querySelectorAll<HTMLElement>(".term-group-header"),
        );
        for (const header of groupHeaders) {
          const rect = header.getBoundingClientRect();
          if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
            const gid = header.dataset.groupId ?? "";
            if (gid && gid !== pending.groupId) {
              nextTarget = { kind: "group", groupId: gid };
            }
            break;
          }
        }
        if (!nextTarget) {
          // Also treat the empty-group placeholder area as dropping into that group.
          const emptyHints = Array.from(
            container.querySelectorAll<HTMLElement>(".term-group-empty-hint"),
          );
          for (const hint of emptyHints) {
            const rect = hint.getBoundingClientRect();
            if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
              const gid = hint.closest<HTMLElement>(".term-group-folder")?.dataset.groupId ?? "";
              if (gid && gid !== pending.groupId) {
                nextTarget = { kind: "group", groupId: gid };
              }
              break;
            }
          }
        }
        if (!nextTarget && pending.groupId !== null) {
          const ungroupZone = container.querySelector<HTMLElement>(".term-ungrouped-drop-zone");
          if (ungroupZone) {
            const rect = ungroupZone.getBoundingClientRect();
            if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
              nextTarget = { kind: "ungroup" };
            }
          }
        }
      }

      if (!nextTarget) {
        const rowEls = Array.from(
          container?.querySelectorAll<HTMLElement>(".term-root-row") ?? [],
        ).filter((el) => el.dataset.rootPinned === String(pending.pinned));

        if (pending.pinned) {
          const rows = rowEls
            .map((el) => {
              const rect = el.getBoundingClientRect();
              return {
                root: el.dataset.rootPath ?? "",
                key: el.dataset.rootKey ?? "",
                midY: rect.top + rect.height / 2,
              };
            })
            .filter((row) => Boolean(row.key && row.root));
          const slot = resolveRootDropSlot(rows, pending.key, ev.clientY);
          if (slot) {
            nextTarget = { kind: "row", ...slot, groupId: null };
          }
        } else {
          // Determine the hovered unpinned row across groups or ungrouped
          let hoveredEl: HTMLElement | null = null;
          let bestDist = Number.POSITIVE_INFINITY;
          for (const el of rowEls) {
            const rect = el.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            const dist = Math.abs(ev.clientY - mid);
            if (dist < bestDist) {
              bestDist = dist;
              hoveredEl = el;
            }
          }
          if (hoveredEl) {
            const targetGroupId = hoveredEl.dataset.rootGroup || null;
            if (targetGroupId === pending.groupId) {
              const sameGroupRows = rowEls
                .filter((el) => (el.dataset.rootGroup || null) === pending.groupId)
                .map((el) => {
                  const rect = el.getBoundingClientRect();
                  return {
                    root: el.dataset.rootPath ?? "",
                    key: el.dataset.rootKey ?? "",
                    midY: rect.top + rect.height / 2,
                  };
                })
                .filter((row) => Boolean(row.key && row.root));
              const slot = resolveRootDropSlot(sameGroupRows, pending.key, ev.clientY);
              if (slot) {
                nextTarget = { kind: "row", ...slot, groupId: pending.groupId };
              }
            } else {
              const targetRoot = hoveredEl.dataset.rootPath ?? "";
              const targetKey = hoveredEl.dataset.rootKey ?? "";
              if (targetRoot && targetKey && targetKey !== pending.key) {
                const rect = hoveredEl.getBoundingClientRect();
                const position = ev.clientY < rect.top + rect.height / 2 ? "before" : "after";
                nextTarget = {
                  kind: "row",
                  root: targetRoot,
                  key: targetKey,
                  groupId: targetGroupId,
                  position,
                };
              }
            }
          }
        }
      }

      const prev = dropTargetRef.current;
      const changed =
        prev?.kind !== nextTarget?.kind ||
        (prev?.kind === "row" &&
          nextTarget?.kind === "row" &&
          (prev.key !== nextTarget.key ||
            prev.position !== nextTarget.position ||
            prev.groupId !== nextTarget.groupId)) ||
        (prev?.kind === "group" &&
          nextTarget?.kind === "group" &&
          prev.groupId !== nextTarget.groupId);
      if (changed) {
        dropTargetRef.current = nextTarget;
        setDropTarget(nextTarget);
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      finish(true);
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

  const renderRootGroup = (root: string, groupId: string | null = null) => {
    const key = rootKey(root);
    const pinned = pinnedKeySet.has(key);
    const rootSessions = sessionsByRoot.get(key) ?? [];
    const runningCount = rootSessions.filter((s) => !s.ended).length;
    const isSelected = key === selectedKey;
    const isLauncherActive = isSelected && !active;
    const isExpanded = !collapsed[key] && rootSessions.length > 0;
    const isActionsOpen = Boolean(rootActionsMenu && rootKey(rootActionsMenu.root) === key);
    const baseName = pathBaseName(root);
    const parentLabel = pathParentLabel(root);
    const isDragging = dragState !== null && dragState.key === key;
    const dropPos =
      dropTarget?.kind === "row" && dropTarget.key === key ? dropTarget.position : null;
    const canDrag =
      !isFiltering &&
      (pinned ? pinnedList.length > 1 : unpinnedList.length > 1 || rootGroups.length > 0);

    return (
      <div key={key} className="term-root-group">
        <div
          className={[
            "term-root-row",
            isSelected ? "is-selected" : "",
            pulsingRootKey === key ? "is-focus-pulse" : "",
            isLauncherActive ? "is-launcher" : "",
            isActionsOpen ? "is-actions-open" : "",
            pinned ? "is-pinned" : "",
            canDrag ? "is-draggable" : "",
            isDragging ? "is-dragging" : "",
            dropPos === "before" ? "is-drop-before" : "",
            dropPos === "after" ? "is-drop-after" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-root-key={key}
          data-root-path={root}
          data-root-pinned={String(pinned)}
          data-root-group={pinned ? "" : (groupId ?? "")}
          onPointerDown={(e) => startPointerDrag(e, root, key, pinned, groupId, canDrag)}
          onContextMenu={(e) => openContextMenu(e, root)}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            setSelectedRoot(root);
            setActive("");
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
              e.preventDefault();
              moveRoot(root, e.key === "ArrowUp" ? -1 : 1);
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSelectedRoot(root);
              setActive("");
            }
          }}
          title={canDrag ? `${root}\nDrag or Alt+↑/↓ to reorder` : root}
        >
          {rootSessions.length > 0 ? (
            <button
              type="button"
              className="term-root-chevron"
              aria-label={isExpanded ? "Collapse sessions" : "Expand sessions"}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
              }}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="term-root-chevron-spacer" aria-hidden="true" />
          )}

          <span className="term-root-icon">
            {isSelected ? <FolderOpen size={14} /> : <Folder size={14} />}
          </span>

          <div className="term-root-meta">
            <span className="term-root-name">{baseName}</span>
            {parentLabel && <span className="term-root-sub">{parentLabel}</span>}
          </div>

          {pinned && (
            <span className="term-root-pin-indicator" aria-hidden="true" title="Pinned">
              <Pin size={11} />
            </span>
          )}

          {runningCount > 0 && (
            <span
              className="term-root-live-badge"
              title={`${runningCount} running session${runningCount === 1 ? "" : "s"}`}
            >
              {runningCount}
            </span>
          )}

          <div className="term-root-actions">
            <button
              type="button"
              className="aui-icon-btn term-root-menu-btn"
              title="Directory actions"
              aria-label={`More actions for ${baseName}`}
              aria-haspopup="menu"
              aria-expanded={isActionsOpen}
              onClick={(e) => openRootActionsMenu(e, root)}
            >
              <MoreHorizontal size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="term-session-list">
            {rootSessions.map((s) => renderSessionRow(s, root))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="sidebar-header">
        <div
          className="segmented term-sidebar-tabs"
          role="tablist"
          aria-label="Project sidebar tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "roots"}
            className={`segmented-btn ${sidebarTab === "roots" ? "is-active" : ""}`}
            onClick={() => {
              setSidebarTab("roots");
              onCloseFilePreview();
            }}
          >
            Directories
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "files"}
            className={`segmented-btn ${sidebarTab === "files" ? "is-active" : ""}`}
            onClick={() => setSidebarTab("files")}
          >
            Files
          </button>
        </div>
        <div className="sidebar-actions term-sidebar-actions">
          {sidebarTab === "roots" && (
            <>
              <button
                type="button"
                className="aui-icon-btn"
                title="New group"
                aria-label="New group"
                onClick={() => {
                  if (creatingGroup && !pendingAssignRoot) {
                    setCreatingGroup(false);
                    setDraftGroupName("");
                  } else {
                    openNewGroupForm(null);
                  }
                }}
              >
                <Folders size={15} />
              </button>
              <button
                type="button"
                className="aui-icon-btn"
                title="Add directory"
                aria-label="Add directory"
                onClick={() => {
                  setCreatingGroup(false);
                  setPendingAssignRoot(null);
                  void pickDirectory(null);
                }}
              >
                <FolderPlus size={15} />
              </button>
            </>
          )}
        </div>
      </div>

      {sidebarTab === "files" ? (
        <ProjectFileTree
          root={selectedRoot}
          activeRelPath={activeRelPath}
          onOpenFile={onOpenFilePreview}
          onCompareEnv={onCompareEnv}
        />
      ) : (
        <>
          {creatingGroup && (
            <form
              className="term-sidebar-add"
              onSubmit={(e) => {
                e.preventDefault();
                submitNewGroup();
              }}
            >
              {pendingAssignRoot && (
                <div className="term-sidebar-add-target">
                  <FolderInput size={12} />
                  <span>Move "{pathBaseName(pendingAssignRoot)}" into new group</span>
                </div>
              )}
              <input
                ref={newGroupInputRef}
                className={`aui-input ${newGroupDuplicate ? "is-invalid" : ""}`}
                placeholder="Group name…"
                aria-invalid={newGroupDuplicate || undefined}
                value={draftGroupName}
                onChange={(e) => setDraftGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setCreatingGroup(false);
                    setDraftGroupName("");
                    setPendingAssignRoot(null);
                  }
                }}
              />
              {newGroupDuplicate && (
                <div className="term-sidebar-add-error" role="alert">
                  A group with this name already exists.
                </div>
              )}
              <div className="term-sidebar-add-actions">
                <button
                  type="submit"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={!draftGroupName.trim() || newGroupDuplicate}
                >
                  Create
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setCreatingGroup(false);
                    setDraftGroupName("");
                    setPendingAssignRoot(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {adding && (
            <form
              className="term-sidebar-add"
              onSubmit={(e) => {
                e.preventDefault();
                submitDraftPath();
              }}
            >
              {addingGroup && (
                <div className="term-sidebar-add-target">
                  <Folder size={12} />
                  <span>Add to "{addingGroup.name}"</span>
                  <button
                    type="button"
                    className="aui-icon-btn"
                    title="Add ungrouped instead"
                    aria-label="Add ungrouped instead"
                    onClick={() => setAddingToGroupId(null)}
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              <div className="term-sidebar-add-row">
                <input
                  ref={addInputRef}
                  className="aui-input"
                  placeholder="Paste project root path…"
                  value={draftPath}
                  onChange={(e) => setDraftPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setAdding(false);
                      setAddingToGroupId(null);
                      setDraftPath("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="aui-icon-btn"
                  title="Browse folder"
                  aria-label="Browse folder"
                  onClick={() => void pickDirectory()}
                >
                  <FolderOpen size={14} />
                </button>
              </div>
              <div className="term-sidebar-add-actions">
                <button
                  type="submit"
                  className="aui-btn aui-btn-primary aui-btn-sm"
                  disabled={!draftPath.trim()}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => {
                    setAdding(false);
                    setAddingToGroupId(null);
                    setDraftPath("");
                  }}
                >
                  Cancel
                </button>
                {vault && !hasVaultRoot && (
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm term-vault-quick-btn"
                    onClick={() => {
                      addRoot(vault, addingToGroupId ?? undefined);
                      setAdding(false);
                      setAddingToGroupId(null);
                      setDraftPath("");
                      setActive("");
                    }}
                  >
                    Use vault
                  </button>
                )}
              </div>
            </form>
          )}

          {roots.length > 0 && (
            <div className="sidebar-search">
              <div className="aui-input-wrap">
                <span className="aui-input-icon">
                  <Search size={13} />
                </span>
                <input
                  className="aui-input has-icon"
                  placeholder="Filter directories…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="sidebar-content">
            {roots.length === 0 && rootGroups.length === 0 ? (
              <div className="term-sidebar-empty">
                <p>
                  Add a project directory to select it and run reusable terminal profiles inside it.
                </p>
                <form
                  className="term-sidebar-empty-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitDraftPath();
                  }}
                >
                  <input
                    className="aui-input"
                    placeholder="D:\path\to\project"
                    value={draftPath}
                    onChange={(e) => setDraftPath(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="aui-btn aui-btn-primary aui-btn-sm"
                    disabled={!draftPath.trim()}
                  >
                    <Plus size={13} />
                    Add
                  </button>
                </form>
                <div className="term-sidebar-empty-actions">
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() => void pickDirectory()}
                  >
                    <FolderOpen size={13} />
                    Browse folder…
                  </button>
                  {vault && (
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => {
                        addRoot(vault);
                        setActive("");
                      }}
                    >
                      Add Notes Vault
                    </button>
                  )}
                </div>
              </div>
            ) : isFiltering && filteredRoots.length === 0 ? (
              <div className="term-sidebar-no-match">No directories match "{query}".</div>
            ) : (
              <div ref={listRef} className="term-root-list">
                {pinnedList.length > 0 && (
                  <>
                    <div className="term-root-section-label">
                      <Pin size={11} /> Pinned
                    </div>
                    {pinnedList.map((r) => renderRootGroup(r, null))}
                  </>
                )}

                {visibleGroups.length > 0 && (
                  <div
                    className={`term-groups-section ${pinnedList.length > 0 ? "term-root-section-spaced" : ""}`}
                  >
                    {visibleGroups.map(({ group, roots: groupRoots }) => {
                      const isExpanded = isFiltering || !group.collapsed;
                      const isDropTarget =
                        dropTarget?.kind === "group" && dropTarget.groupId === group.id;
                      const isRenaming = renamingGroupId === group.id;
                      return (
                        <div key={group.id} className="term-group-folder" data-group-id={group.id}>
                          <div
                            className={`term-group-header ${isDropTarget ? "is-drop-target" : ""}`}
                            data-group-id={group.id}
                            onContextMenu={(e) => openGroupContextMenu(e, group)}
                            title={`${group.name} (${groupRoots.length}) — Right-click for options`}
                          >
                            {isRenaming ? (
                              <div className="term-group-toggle-wrap">
                                <span className="term-group-chevron" aria-hidden="true">
                                  {isExpanded ? (
                                    <ChevronDown size={13} />
                                  ) : (
                                    <ChevronRight size={13} />
                                  )}
                                </span>
                                <span className="term-group-icon" aria-hidden="true">
                                  {isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
                                </span>
                                <input
                                  ref={renameInputRef}
                                  className={`term-group-rename-input ${renameDuplicate ? "is-invalid" : ""}`}
                                  aria-label={`Rename group ${group.name}`}
                                  aria-invalid={renameDuplicate || undefined}
                                  title={
                                    renameDuplicate
                                      ? "A group with this name already exists"
                                      : undefined
                                  }
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => commitRenameGroup(false)}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      commitRenameGroup(true);
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      cancelRenameRef.current = true;
                                      setRenamingGroupId(null);
                                    }
                                  }}
                                />
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="term-group-toggle"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleRootGroup(group.id)}
                                >
                                  <span className="term-group-chevron" aria-hidden="true">
                                    {isExpanded ? (
                                      <ChevronDown size={13} />
                                    ) : (
                                      <ChevronRight size={13} />
                                    )}
                                  </span>
                                  <span className="term-group-icon" aria-hidden="true">
                                    {isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
                                  </span>
                                  <span className="term-group-name">{group.name}</span>
                                </button>
                                <span className="term-group-count">{groupRoots.length}</span>
                                <div className="term-group-actions">
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title="Add directory to group"
                                    aria-label={`Add directory to ${group.name}`}
                                    onClick={() => openAddToGroup(group.id)}
                                  >
                                    <Plus size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title="Rename group"
                                    aria-label={`Rename ${group.name}`}
                                    onClick={() => startRenameGroup(group)}
                                  >
                                    <Pencil size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aui-icon-btn danger"
                                    title="Delete group (directories are kept)"
                                    aria-label={`Delete ${group.name}`}
                                    onClick={() => openRemoveRootGroupConfirm(group)}
                                  >
                                    <Trash2 size={11} />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                          {isExpanded && (
                            <div className="term-group-children">
                              {groupRoots.length === 0 ? (
                                <button
                                  type="button"
                                  className="term-group-empty-hint"
                                  onClick={() => openAddToGroup(group.id)}
                                >
                                  Empty group — drop a directory here or click to add
                                </button>
                              ) : (
                                groupRoots.map((r) => renderRootGroup(r, group.id))
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {(ungroupedUnpinned.length > 0 ||
                  (dragState !== null && !dragState.pinned && dragState.groupId !== null)) && (
                  <>
                    {(pinnedList.length > 0 || visibleGroups.length > 0) && (
                      <div
                        className={[
                          "term-root-section-label",
                          "term-root-section-spaced",
                          visibleGroups.length > 0 ? "term-ungrouped-drop-zone" : "",
                          dropTarget?.kind === "ungroup" ? "is-drop-target" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        Directories
                        {dropTarget?.kind === "ungroup" && (
                          <span className="term-ungroup-hint">Drop to remove from group</span>
                        )}
                      </div>
                    )}
                    {ungroupedUnpinned.map((r) => renderRootGroup(r, null))}
                  </>
                )}
              </div>
            )}

            {detachedSessions.length > 0 && (
              <div className="term-sidebar-section">
                <div className="term-sidebar-section-label">Other sessions</div>
                <div className="term-session-list">
                  {detachedSessions.map((s) => renderSessionRow(s))}
                </div>
              </div>
            )}

            {SCHEDULED_JOBS_ENABLED && jobSessions.length > 0 && (
              <div className="term-sidebar-section">
                <div className="term-sidebar-section-label">
                  <Clock3 size={11} /> Scheduled jobs
                </div>
                <div className="term-session-list">
                  {jobSessions.map((s) => renderSessionRow(s))}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {dragState && (
        <div
          ref={ghostRef}
          className="term-root-drag-ghost"
          aria-hidden="true"
          style={{
            transform: `translate3d(${dragState.x + 12}px, ${dragState.y - 14}px, 0)`,
          }}
        >
          <Folder size={13} />
          <span>{pathBaseName(dragState.root)}</span>
        </div>
      )}

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="term-menu-popover term-context-menu"
          role="menu"
          aria-label={`Actions for ${pathBaseName(contextMenu.root)}`}
          style={{ top: contextMenu.top, left: contextMenu.left }}
        >
          <div className="term-menu-header" title={contextMenu.root}>
            {pathBaseName(contextMenu.root)}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              launchQuickShell(target);
            }}
          >
            <SquareTerminal size={14} />
            <span className="term-menu-item-body">
              <strong>Quick shell</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onOpenCodeEditor(target);
            }}
          >
            <FileCode2 size={14} />
            <span className="term-menu-item-body">
              <strong>Open code editor</strong>
            </span>
          </button>
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "profiles" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "profiles"}
            onMouseEnter={(e) =>
              openSubmenuFromItem("profiles", e.currentTarget, profiles.length + 1)
            }
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("profiles", e.currentTarget, profiles.length + 1)}
          >
            <Plus size={14} />
            <span className="term-menu-item-body">
              <strong>Run profile</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          {enabledLaunchers.length > 0 && (
            <button
              type="button"
              className={`term-menu-item ${submenu?.id === "agents" ? "is-sub-open" : ""}`}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={submenu?.id === "agents"}
              onMouseEnter={(e) =>
                openSubmenuFromItem("agents", e.currentTarget, enabledLaunchers.length)
              }
              onMouseLeave={scheduleSubmenuClose}
              onClick={(e) =>
                openSubmenuFromItem("agents", e.currentTarget, enabledLaunchers.length)
              }
            >
              <Sparkles size={14} />
              <span className="term-menu-item-body">
                <strong>AI Agents</strong>
              </span>
              <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "ides" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "ides"}
            onMouseEnter={(e) => openSubmenuFromItem("ides", e.currentTarget, validIdes.length + 1)}
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("ides", e.currentTarget, validIdes.length + 1)}
          >
            <Code2 size={14} />
            <span className="term-menu-item-body">
              <strong>Open in IDE</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "files" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "files"}
            onMouseEnter={(e) => openSubmenuFromItem("files", e.currentTarget, 3)}
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => openSubmenuFromItem("files", e.currentTarget, 3)}
          >
            <FileCode2 size={14} />
            <span className="term-menu-item-body">
              <strong>Files</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>

          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onOpenExternalTerminal(target);
            }}
          >
            <AppWindow size={14} />
            <span className="term-menu-item-body">
              <strong>Open terminal in new window</strong>
            </span>
          </button>
          <button
            type="button"
            className={`term-menu-item ${submenu?.id === "groups" ? "is-sub-open" : ""}`}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={submenu?.id === "groups"}
            onMouseEnter={(e) => {
              const count = rootGroups.length + (contextMenuGroupId ? 2 : 1);
              openSubmenuFromItem("groups", e.currentTarget, count);
            }}
            onMouseLeave={scheduleSubmenuClose}
            onClick={(e) => {
              const count = rootGroups.length + (contextMenuGroupId ? 2 : 1);
              openSubmenuFromItem("groups", e.currentTarget, count);
            }}
          >
            <FolderInput size={14} />
            <span className="term-menu-item-body">
              <strong>Move to group</strong>
            </span>
            {contextMenuGroupName && <span className="term-menu-meta">{contextMenuGroupName}</span>}
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              togglePinRoot(target);
            }}
          >
            <Pin size={14} />
            <span className="term-menu-item-body">
              <strong>
                {pinnedKeySet.has(rootKey(contextMenu.root)) ? "Unpin directory" : "Pin directory"}
              </strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              setContextMenu(null);
              onCopyPath(target);
            }}
          >
            <Copy size={14} />
            <span className="term-menu-item-body">
              <strong>Copy path</strong>
            </span>
          </button>

          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item danger"
            role="menuitem"
            onMouseEnter={scheduleSubmenuClose}
            onClick={() => {
              const target = contextMenu.root;
              openRemoveRootConfirm(target);
            }}
          >
            <Trash2 size={14} />
            <span className="term-menu-item-body">
              <strong>Remove from list</strong>
            </span>
          </button>
        </div>
      )}

      {contextMenu && submenu && (
        <div
          ref={submenuRef}
          className="term-menu-popover term-submenu-popover"
          role="menu"
          style={{ top: submenu.top, left: submenu.left }}
          onMouseEnter={cancelSubmenuClose}
          onMouseLeave={scheduleSubmenuClose}
        >
          {submenu.id === "profiles" && (
            <>
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.root;
                    setContextMenu(null);
                    work.startOnRoot(p, target);
                  }}
                >
                  <TermIcon name={p.icon} size={14} color={p.color} />
                  <span className="term-menu-item-body">
                    <strong>{p.name}</strong>
                    <small>{p.description || `${p.panes.map((t) => t.name).join(" · ")}`}</small>
                  </span>
                  {p.pinned && <Pin size={11} className="term-menu-pin" aria-label="Pinned" />}
                </button>
              ))}
              {profiles.length > 0 && <div className="term-menu-divider" />}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  setSelectedRoot(target);
                  setActive("");
                  onNewProfile();
                }}
              >
                <Plus size={14} />
                <span className="term-menu-item-body">
                  <strong>New profile…</strong>
                </span>
              </button>
            </>
          )}

          {submenu.id === "agents" &&
            enabledLaunchers.map((launcher) => (
              <button
                key={launcher.id}
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onLaunchAiCli(target, launcher);
                }}
              >
                <TermIcon name={launcher.icon} size={14} color={launcher.color} />
                <span className="term-menu-item-body">
                  <strong>{launcher.label}</strong>
                  <small>{launcher.command}</small>
                </span>
              </button>
            ))}

          {submenu.id === "ides" && (
            <>
              {validIdes.map((ide) => (
                <button
                  key={ide.id}
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.root;
                    setContextMenu(null);
                    onOpenIde(target, ide);
                  }}
                >
                  <Code2 size={14} />
                  <span className="term-menu-item-body">
                    <strong>{ide.name.trim() || "IDE"}</strong>
                  </span>
                </button>
              ))}
              {validIdes.length > 0 && <div className="term-menu-divider" />}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  setContextMenu(null);
                  onOpenIdeSettings();
                }}
              >
                <Settings2 size={14} />
                <span className="term-menu-item-body">
                  <strong>{validIdes.length > 0 ? "Manage IDEs…" : "Configure IDEs…"}</strong>
                </span>
              </button>
            </>
          )}

          {submenu.id === "groups" && (
            <>
              {rootGroups.map((group) => {
                const isMember = contextMenuGroupId === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.root;
                      setContextMenu(null);
                      setRootGroup(target, isMember ? null : group.id);
                    }}
                  >
                    <Folder size={14} />
                    <span className="term-menu-item-body">
                      <strong>{group.name}</strong>
                    </span>
                    {isMember && (
                      <Check size={13} className="term-menu-pin" aria-label="In group" />
                    )}
                  </button>
                );
              })}
              {contextMenuGroupId && (
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.root;
                    setContextMenu(null);
                    setRootGroup(target, null);
                  }}
                >
                  <X size={14} />
                  <span className="term-menu-item-body">
                    <strong>Remove from group</strong>
                  </span>
                </button>
              )}
              {(rootGroups.length > 0 || contextMenuGroupId) && (
                <div className="term-menu-divider" />
              )}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  openNewGroupForm(target);
                }}
              >
                <Plus size={14} />
                <span className="term-menu-item-body">
                  <strong>New group…</strong>
                </span>
              </button>
            </>
          )}

          {submenu.id === "files" && (
            <>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  setSelectedRoot(target);
                  setSidebarTab("files");
                }}
              >
                <FileCode2 size={14} />
                <span className="term-menu-item-body">
                  <strong>Browse files (read-only)</strong>
                </span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onCompareEnv(target);
                }}
              >
                <ShieldCheck size={14} />
                <span className="term-menu-item-body">
                  <strong>Compare .env keys</strong>
                </span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.root;
                  setContextMenu(null);
                  onOpenExplorer(target);
                }}
              >
                <ExternalLink size={14} />
                <span className="term-menu-item-body">
                  <strong>Open in Explorer</strong>
                </span>
              </button>
            </>
          )}
        </div>
      )}

      {groupMenu && (
        <div
          ref={groupMenuRef}
          className="term-menu-popover term-group-context-menu"
          role="menu"
          aria-label={`Actions for group ${groupMenu.group.name}`}
          style={{ top: groupMenu.top, left: groupMenu.left }}
        >
          <div className="term-menu-header" title={groupMenu.group.name}>
            {groupMenu.group.name}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => openAddToGroup(groupMenu.group.id)}
          >
            <FolderPlus size={14} />
            <span className="term-menu-item-body">
              <strong>Add directory…</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => startRenameGroup(groupMenu.group)}
          >
            <Pencil size={14} />
            <span className="term-menu-item-body">
              <strong>Rename group</strong>
            </span>
          </button>
          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item danger"
            role="menuitem"
            onClick={() => {
              const group = groupMenu.group;
              openRemoveRootGroupConfirm(group, groupToggleButtonFor(group.id));
            }}
          >
            <Trash2 size={14} />
            <span className="term-menu-item-body">
              <strong>Delete group</strong>
            </span>
          </button>
        </div>
      )}

      {rootActionsMenu && (
        <div
          ref={rootActionsMenuRef}
          className="term-menu-popover term-root-actions-menu"
          role="menu"
          aria-label={`Directory actions for ${actionsRootName}`}
          style={{ top: rootActionsMenu.top, left: rootActionsMenu.left }}
        >
          <div className="term-menu-header" title={actionsRoot}>
            {actionsRootName}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              togglePinRoot(actionsRoot);
              setRootActionsMenu(null);
            }}
          >
            <Pin size={14} aria-hidden="true" />
            <span className="term-menu-item-body">
              <strong>{actionsRootPinned ? "Unpin directory" : "Pin directory"}</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            aria-haspopup="menu"
            onClick={(e) => {
              const target = actionsRoot;
              const rect = e.currentTarget.getBoundingClientRect();
              setRootActionsMenu(null);
              openProfileMenuAt(target, rect.left, rect.top, rect.bottom);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span className="term-menu-item-body">
              <strong>Run profile…</strong>
            </span>
            <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              const target = actionsRoot;
              setRootActionsMenu(null);
              onOpenCodeEditor(target);
            }}
          >
            <FileCode2 size={14} aria-hidden="true" />
            <span className="term-menu-item-body">
              <strong>Open code editor</strong>
            </span>
          </button>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              const target = actionsRoot;
              setRootActionsMenu(null);
              onOpenExplorer(target);
            }}
          >
            <ExternalLink size={14} aria-hidden="true" />
            <span className="term-menu-item-body">
              <strong>Open in Explorer</strong>
            </span>
          </button>
          <div className="term-menu-divider" role="separator" />
          <button
            type="button"
            className="term-menu-item danger"
            role="menuitem"
            onClick={() => openRemoveRootConfirm(actionsRoot)}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span className="term-menu-item-body">
              <strong>Remove directory</strong>
            </span>
          </button>
        </div>
      )}

      {menu && (
        <div
          ref={menuRef}
          className="term-menu-popover"
          role="menu"
          style={{ top: menu.top, left: menu.left }}
        >
          <div className="term-menu-header" title={menu.root}>
            Run in {pathBaseName(menu.root)}
          </div>
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => launchQuickShell(menu.root)}
          >
            <SquareTerminal size={14} />
            <span className="term-menu-item-body">
              <strong>Quick shell</strong>
              <small>Blank terminal at root</small>
            </span>
          </button>
          {aiLaunchers.some((l) => l.enabled) && (
            <>
              <div className="term-menu-divider" />
              {aiLaunchers
                .filter((l) => l.enabled)
                .map((launcher) => (
                  <button
                    key={launcher.id}
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      const target = menu.root;
                      setMenu(null);
                      onLaunchAiCli(target, launcher);
                    }}
                  >
                    <TermIcon name={launcher.icon} size={14} color={launcher.color} />
                    <span className="term-menu-item-body">
                      <strong>{launcher.label}</strong>
                      <small>{launcher.command}</small>
                    </span>
                  </button>
                ))}
            </>
          )}
          {profiles.length > 0 && <div className="term-menu-divider" />}
          {profiles.map((p) => {
            const allEnv = p.panes.reduce<Record<string, string>>(
              (acc, t) => ({ ...acc, ...mergeEnv(p.env, t.env) }),
              parseEnvText(p.env),
            );
            const envKeys = Object.keys(allEnv);
            const blockedKeys = findBlockedEnvKeys(allEnv);
            const cmdCount = p.panes.reduce(
              (sum, t) => sum + getPaneSteps(t).filter((s) => s.command.trim().length > 0).length,
              0,
            );
            const metaParts = [
              p.description ||
                `${p.panes.map((t) => t.name).join(" · ")} · ${p.split ? "Split" : "Tabs"}`,
              cmdCount > 0 ? `${cmdCount} cmd${cmdCount === 1 ? "" : "s"}` : "",
              envKeys.length > 0
                ? `env: ${envKeys.slice(0, 3).join(", ")}${envKeys.length > 3 ? "…" : ""}`
                : "",
              blockedKeys.length > 0 ? "blocked env" : "",
            ].filter(Boolean);
            return (
              <button
                key={p.id}
                type="button"
                className="term-menu-item"
                role="menuitem"
                title={[
                  cmdCount > 0
                    ? `Commands:\n${p.panes
                        .flatMap((t) =>
                          getPaneSteps(t)
                            .filter((s) => s.command.trim())
                            .map((s) => `[${s.action}] ${s.command.trim()}`),
                        )
                        .join("\n")}`
                    : "",
                  envKeys.length > 0 ? `Env keys: ${envKeys.join(", ")}` : "",
                  blockedKeys.length > 0 ? `Blocked env: ${blockedKeys.join(", ")}` : "",
                ]
                  .filter(Boolean)
                  .join("\n")}
                onClick={() => {
                  work.startOnRoot(p, menu.root);
                  setMenu(null);
                }}
              >
                <TermIcon name={p.icon} size={14} color={p.color} />
                <span className="term-menu-item-body">
                  <strong>{p.name}</strong>
                  <small>{metaParts.join(" · ")}</small>
                </span>
                {p.pinned && <Pin size={11} className="term-menu-pin" aria-label="Pinned" />}
              </button>
            );
          })}
          <div className="term-menu-divider" />
          <button
            type="button"
            className="term-menu-item"
            role="menuitem"
            onClick={() => {
              const target = menu.root;
              setMenu(null);
              setSelectedRoot(target);
              setActive("");
              onNewProfile();
            }}
          >
            <Plus size={14} />
            <span className="term-menu-item-body">
              <strong>New profile…</strong>
            </span>
          </button>
        </div>
      )}

      {pendingRemoval?.kind === "directory" && (
        <TerminalRemoveConfirmModal
          title="Remove directory?"
          description="This removes the directory from your terminal sidebar. Files on disk are untouched, and any open sessions stay available under Other sessions."
          targetName={pathBaseName(pendingRemoval.root) || pendingRemoval.root}
          targetDetail={pendingRemoval.root}
          targetIcon={<Folder size={16} />}
          confirmLabel="Remove directory"
          returnFocus={removalReturnFocus}
          onCancel={closeRemoveConfirm}
          onConfirm={confirmRemove}
        />
      )}
      {pendingRemoval?.kind === "group" && (
        <TerminalRemoveConfirmModal
          title="Delete group?"
          description={
            pendingRemoval.directoryCount === 0
              ? "This deletes the empty group. No directories or files will be removed."
              : `This deletes the group and moves its ${pendingRemoval.directoryCount} ${
                  pendingRemoval.directoryCount === 1 ? "directory" : "directories"
                } back to the ungrouped list. Nothing on disk is removed.`
          }
          targetName={pendingRemoval.group.name}
          targetDetail={
            pendingRemoval.directoryCount === 0
              ? "Empty group"
              : `${pendingRemoval.directoryCount} ${
                  pendingRemoval.directoryCount === 1 ? "directory" : "directories"
                }`
          }
          targetIcon={<Folders size={16} />}
          confirmLabel="Delete group"
          returnFocus={removalReturnFocus}
          onCancel={closeRemoveConfirm}
          onConfirm={confirmRemove}
        />
      )}
    </>
  );
}
