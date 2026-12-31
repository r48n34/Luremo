import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Folders,
  GitBranch,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../lib/tauri";
import { confirmDialog } from "../../lib/dialogs";
import {
  SHELL_OPTIONS_BY_OS,
  SHELL_OS_LABELS,
  SHELL_OS_LIST,
  blankPane,
  blankStep,
  clampDelaySecs,
  cleanPaneShells,
  defaultPlatformShell,
  detectShellOs,
  filterProfiles,
  findBlockedEnvKeys,
  getPaneSteps,
  hasCustomPaneShell,
  hasProfileGroupName,
  isLegacyAbsoluteCwd,
  mergeEnv,
  paneShellsForEditor,
  parseEnvText,
  partitionProfilesByGroup,
  profileGroupKey,
  profileHasLegacyAbsoluteCwd,
  projectRootPlaceholder,
  resolveProfileDropSlot,
  resolveProfileGroup,
  stepsToCommandText,
  uniquePaths,
  type CommandAction,
  type CommandStep,
  type ExecutionMode,
  type Job,
  type Pane,
  type Profile,
  type ProfileGroup,
  type ShellOs,
  type Workbench,
} from "../../lib/workbench";
import { ColorSwatches, IconPicker, TermIcon, termColorHex } from "./ProfileMetaControls";
import { TerminalRemoveConfirmModal } from "./TerminalRemoveConfirmModal";

type Props = {
  work: Workbench;
  vault: string;
  openNewProfile?: boolean;
  onConsumeNewProfile?: () => void;
  onOpenGit?: (root: string) => void;
};

function makeEditablePane(pane: Pane): Pane {
  const steps = getPaneSteps(pane);
  return {
    ...pane,
    shells: paneShellsForEditor(pane),
    icon: pane.icon ?? "",
    color: pane.color ?? "",
    env: pane.env ?? "",
    executionMode: pane.executionMode === "continue" ? "continue" : "sequential",
    steps: steps.length > 0 ? steps : [blankStep("")],
  };
}

function makeEditableProfile(profile: Profile): Profile {
  return {
    ...profile,
    description: profile.description ?? "",
    icon: profile.icon ?? "terminal",
    color: profile.color ?? "",
    group: profile.group ?? "",
    defaultCwd: profile.defaultCwd ?? "",
    env: profile.env ?? "",
    askBeforeRunOnStartup: Boolean(profile.askBeforeRunOnStartup),
    askBeforeRun: Boolean(profile.askBeforeRun),
    panes: profile.panes.map(makeEditablePane),
  };
}

function finalizeProfileForSave(draft: Profile): Profile {
  const group = (draft.group ?? "").trim();
  const { group: _discardGroup, ...restDraft } = draft;
  return {
    ...restDraft,
    name: draft.name.trim(),
    description: (draft.description ?? "").trim(),
    icon: draft.icon || "terminal",
    color: draft.color ?? "",
    ...(group ? { group } : {}),
    defaultCwd: (draft.defaultCwd ?? "").trim(),
    env: (draft.env ?? "").replace(/\r\n/g, "\n").trimEnd(),
    askBeforeRunOnStartup: Boolean(draft.askBeforeRunOnStartup),
    askBeforeRun: Boolean(draft.askBeforeRun),
    panes: draft.panes.map((pane) => {
      const cleanedSteps = (pane.steps ?? getPaneSteps(pane))
        .map((step) => ({
          id: step.id || crypto.randomUUID(),
          action: step.action === "type" ? ("type" as const) : ("run" as const),
          command: step.command,
          delaySecs: clampDelaySecs(step.delaySecs),
        }))
        .filter((step) => step.command.trim().length > 0 || step.delaySecs > 0);
      const cleanedShells = cleanPaneShells(pane.shells);
      return {
        name: pane.name.trim() || "Shell",
        cwd: pane.cwd.trim(),
        shell: "",
        ...(cleanedShells ? { shells: cleanedShells } : {}),
        command: stepsToCommandText(cleanedSteps),
        icon: pane.icon ?? "",
        color: pane.color ?? "",
        env: (pane.env ?? "").replace(/\r\n/g, "\n").trimEnd(),
        executionMode: pane.executionMode === "continue" ? "continue" : "sequential",
        steps: cleanedSteps,
      };
    }),
  };
}

function freshProfile(groupName?: string): Profile {
  const trimmedGroup = (groupName ?? "").trim();
  return {
    id: crypto.randomUUID(),
    name: "",
    description: "",
    icon: "terminal",
    color: "blue",
    ...(trimmedGroup ? { group: trimmedGroup } : {}),
    split: true,
    defaultCwd: "",
    env: "",
    askBeforeRunOnStartup: false,
    askBeforeRun: false,
    panes: [
      {
        name: "Shell",
        cwd: "",
        shell: "",
        command: "",
        icon: "",
        color: "",
        env: "",
        executionMode: "sequential",
        steps: [blankStep("")],
      },
    ],
  };
}

function defaultShellLabelForOs(os: ShellOs): string {
  const def = defaultPlatformShell(os);
  const match = SHELL_OPTIONS_BY_OS[os].find((opt) => opt.value === def);
  return `Default (${match?.label ?? def})`;
}

function TerminalPaneCard({
  index,
  pane,
  profileColor,
  canRemove,
  canDuplicate,
  onChange,
  onDuplicate,
  onRemove,
}: {
  index: number;
  pane: Pane;
  profileColor?: string;
  canRemove: boolean;
  canDuplicate: boolean;
  onChange: (pane: Pane) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const hasLegacyCwd = isLegacyAbsoluteCwd(pane.cwd);
  const [advancedOpen, setAdvancedOpen] = useState(() =>
    Boolean(hasLegacyCwd || pane.cwd.trim() || pane.env?.trim() || hasCustomPaneShell(pane)),
  );
  const steps = pane.steps ?? [blankStep("")];
  const badgeColor = termColorHex(pane.color || profileColor);
  const currentOs = useMemo(() => detectShellOs(), []);
  const paneShells = useMemo(() => paneShellsForEditor(pane), [pane]);
  const patch = (data: Partial<Pane>) => onChange({ ...pane, ...data });
  const patchOsShell = (os: ShellOs, value: string) => {
    patch({
      shell: "",
      shells: {
        ...paneShells,
        [os]: value,
      },
    });
  };

  const updateStep = (stepIndex: number, data: Partial<CommandStep>) => {
    const next = steps.map((s, i) => (i === stepIndex ? { ...s, ...data } : s));
    patch({ steps: next });
  };

  const removeStep = (stepIndex: number) => {
    const next = steps.filter((_, i) => i !== stepIndex);
    patch({ steps: next.length > 0 ? next : [blankStep("")] });
  };

  const addStep = () => {
    patch({ steps: [...steps, blankStep("")] });
  };

  return (
    <div className="term-editor-pane-card">
      <div className="term-editor-pane-head">
        <span
          className="term-editor-index"
          style={
            badgeColor
              ? {
                  backgroundColor: `color-mix(in srgb, ${badgeColor} 20%, transparent)`,
                  color: badgeColor,
                  borderColor: `color-mix(in srgb, ${badgeColor} 45%, transparent)`,
                }
              : undefined
          }
        >
          {index + 1}
        </span>
        <input
          required
          className="term-editor-pane-name"
          aria-label={`Terminal ${index + 1} name`}
          value={pane.name}
          placeholder={`Terminal ${index + 1}`}
          onChange={(e) => patch({ name: e.target.value })}
        />
        <select
          className="term-editor-mode-select"
          aria-label={`Terminal ${index + 1} execution mode`}
          value={pane.executionMode === "continue" ? "continue" : "sequential"}
          onChange={(e) => patch({ executionMode: e.target.value as ExecutionMode })}
        >
          <option value="sequential">One by one</option>
          <option value="continue">Run all</option>
        </select>
        <button
          type="button"
          className="aui-icon-btn"
          title="Duplicate terminal"
          aria-label={`Duplicate ${pane.name || `terminal ${index + 1}`}`}
          disabled={!canDuplicate}
          onClick={onDuplicate}
        >
          <Copy size={14} />
        </button>
        {canRemove && (
          <button
            type="button"
            className="aui-icon-btn danger"
            title="Remove terminal"
            aria-label={`Remove ${pane.name || `terminal ${index + 1}`}`}
            onClick={onRemove}
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div className="term-editor-meta-grid">
        <div className="term-editor-field">
          <span className="term-editor-label">Terminal icon</span>
          <IconPicker
            allowDefault
            value={pane.icon}
            ariaLabel={`Terminal ${index + 1} icon`}
            onChange={(icon) => patch({ icon })}
          />
        </div>
        <div className="term-editor-field">
          <span className="term-editor-label">Terminal color</span>
          <ColorSwatches
            value={pane.color}
            ariaLabel={`Terminal ${index + 1} color`}
            onChange={(color) => patch({ color })}
          />
        </div>
      </div>

      <div className="term-editor-commands">
        <div className="term-editor-commands-head">
          <span>Commands</span>
          <span className="apps-count">
            {steps.filter((s) => s.command.trim().length > 0).length}
          </span>
        </div>
        <small style={{ display: "block", marginBottom: 6, color: "var(--aui-ink-muted)" }}>
          Commands are synced in plaintext with GitHub and stored unencrypted locally. Keep secrets
          out of commands.
        </small>
        <div className="term-step-list">
          {steps.map((step, si) => (
            <div className="term-step-row" key={step.id}>
              <select
                className="term-step-action"
                aria-label={`Step ${si + 1} action`}
                value={step.action}
                onChange={(e) => updateStep(si, { action: e.target.value as CommandAction })}
              >
                <option value="run">Run</option>
                <option value="type">Type</option>
              </select>
              <input
                className="term-step-cmd"
                spellCheck={false}
                placeholder={si === 0 ? "cd frontend" : "yarn dev"}
                value={step.command}
                onChange={(e) => updateStep(si, { command: e.target.value })}
              />
              <div className="term-step-delay-wrap" title="Delay in seconds before this step">
                <input
                  type="number"
                  min={0}
                  max={3600}
                  step="any"
                  aria-label={`Step ${si + 1} delay seconds`}
                  value={step.delaySecs}
                  onChange={(e) =>
                    updateStep(si, {
                      delaySecs: clampDelaySecs(e.target.value === "" ? 0 : e.target.value),
                    })
                  }
                />
                <span>s</span>
              </div>
              <button
                type="button"
                className="aui-icon-btn danger term-step-remove"
                title="Remove command"
                aria-label={`Remove step ${si + 1}`}
                onClick={() => removeStep(si)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="term-add-step-btn" onClick={addStep}>
          <Plus size={14} />
          Add command
        </button>
      </div>

      <button
        type="button"
        className="term-advanced-toggle"
        aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen((v) => !v)}
      >
        {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Advanced: working directory, environment, shell</span>
      </button>

      {advancedOpen && (
        <div className="term-advanced-body">
          <label>
            Working directory
            <input
              value={pane.cwd}
              placeholder="${workspaceFolder}/frontend"
              onChange={(e) => patch({ cwd: e.target.value })}
            />
            {hasLegacyCwd ? (
              <div className="term-legacy-hint">
                <span>Legacy absolute path is overridden by the selected root.</span>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  onClick={() => patch({ cwd: "" })}
                >
                  Clear path
                </button>
              </div>
            ) : (
              <small>
                Overrides profile working directory. Use <code>{"${workspaceFolder}"}</code> or a
                relative path.
              </small>
            )}
          </label>
          <div className="term-os-shells-section">
            <span className="term-editor-label">Shell per OS</span>
            <div className="term-os-shells-grid">
              {SHELL_OS_LIST.map((os) => (
                <label
                  key={os}
                  className={os === currentOs ? "term-os-shell-field is-current" : "term-os-shell-field"}
                >
                  <span className="term-os-shell-head">
                    <span>{SHELL_OS_LABELS[os]}</span>
                    {os === currentOs && <span className="term-os-current-tag">This OS</span>}
                  </span>
                  <select
                    aria-label={`Terminal ${index + 1} ${SHELL_OS_LABELS[os]} shell`}
                    value={paneShells[os]}
                    onChange={(e) => patchOsShell(os, e.target.value)}
                  >
                    <option value="">{defaultShellLabelForOs(os)}</option>
                    {SHELL_OPTIONS_BY_OS[os].map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <small>
              Configure an independent shell for Windows, macOS, and Linux. Each machine uses its
              own OS entry when synced.
            </small>
          </div>
          <label>
            Environment
            <textarea
              rows={3}
              spellCheck={false}
              placeholder="KEY=value, one per line"
              value={pane.env ?? ""}
              onChange={(e) => patch({ env: e.target.value })}
            />
            <small>
              Per-terminal values override profile environment variables. Synced in plaintext with
              GitHub and stored unencrypted locally—do not put API keys, tokens, or passwords here.
            </small>
          </label>
        </div>
      )}
    </div>
  );
}

function JobPaneFields({
  pane,
  suggestions,
  change,
}: {
  pane: Pane;
  suggestions: string[];
  change: (pane: Pane) => void;
}) {
  const list = useId();
  const patch = (data: Partial<Pane>) => change({ ...pane, ...data });
  return (
    <div className="pane-fields">
      <div className="tool-row">
        <label>
          Tab name
          <input required value={pane.name} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <label>
          Shell
          <select value={pane.shell} onChange={(e) => patch({ shell: e.target.value })}>
            {SHELL_OPTIONS_BY_OS[detectShellOs()].map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Working directory
        <div className="tool-row">
          <input
            required
            list={list}
            value={pane.cwd}
            onChange={(e) => patch({ cwd: e.target.value })}
          />
          <button
            type="button"
            className="aui-btn"
            title="Choose folder"
            onClick={async () => {
              const cwd = await api.pickFolder("Working directory");
              if (cwd) patch({ cwd });
            }}
          >
            <FolderOpen size={15} />
          </button>
        </div>
      </label>
      <datalist id={list}>
        {suggestions.map((dir) => (
          <option key={dir} value={dir} />
        ))}
      </datalist>
      <label>
        Commands · one per line
        <textarea
          rows={3}
          spellCheck={false}
          value={pane.command}
          onChange={(e) => patch({ command: e.target.value })}
          placeholder={"bun install\nbun run dev"}
        />
      </label>
    </div>
  );
}

type ProfileDropTargetState =
  | {
      kind: "card";
      id: string;
      groupId: string | null;
      groupName: string | null;
      position: "before" | "after";
    }
  | {
      kind: "group";
      groupId: string;
      groupName: string;
    }
  | {
      kind: "ungroup";
    };

interface ProfileDragState {
  id: string;
  name: string;
  pinned: boolean;
  groupId: string | null;
  x: number;
  y: number;
}

interface PendingProfileDrag {
  id: string;
  name: string;
  pinned: boolean;
  groupId: string | null;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;
}

interface GroupDragState {
  id: string;
  name: string;
  x: number;
  y: number;
}

interface GroupDropTargetState {
  id: string;
  position: "before" | "after";
}

interface PendingGroupDrag {
  id: string;
  name: string;
  startX: number;
  startY: number;
  pointerId: number;
  active: boolean;
}

const PROFILE_DRAG_THRESHOLD_PX = 4;

export function Projects({ work, vault, openNewProfile = false, onConsumeNewProfile, onOpenGit }: Props) {
  const {
    startOnRoot,
    profiles,
    setProfiles,
    togglePinProfile,
    profileGroups,
    addProfileGroup,
    renameProfileGroup,
    removeProfileGroup,
    toggleProfileGroup,
    setProfileGroup,
    reorderProfiles,
    moveProfileToGroup,
    moveProfile,
    reorderProfileGroups,
    moveProfileGroup,
    selectedRoot,
    addRoot,
  } = work;
  const [draft, set] = useState<Profile | null>(null);
  const [inlineRoot, setInlineRoot] = useState("");
  const [profileQuery, setProfileQuery] = useState("");
  const [profileMenu, setProfileMenu] = useState<{
    id: string;
    top: number;
    left: number;
  } | null>(null);
  const [groupSubmenu, setGroupSubmenu] = useState<{ top: number; left: number } | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [draftGroupName, setDraftGroupName] = useState("");
  const [pendingAssignProfileId, setPendingAssignProfileId] = useState<string | null>(null);
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [groupMenu, setGroupMenu] = useState<{
    group: ProfileGroup;
    top: number;
    left: number;
  } | null>(null);
  const [pendingGroupRemoval, setPendingGroupRemoval] = useState<{
    group: ProfileGroup;
    profileCount: number;
  } | null>(null);
  const [pendingProfileRemoval, setPendingProfileRemoval] = useState<Profile | null>(null);
  const [removalReturnFocus, setRemovalReturnFocus] = useState<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<ProfileDragState | null>(null);
  const [dropTarget, setDropTarget] = useState<ProfileDropTargetState | null>(null);
  const [groupDragState, setGroupDragState] = useState<GroupDragState | null>(null);
  const [groupDropTarget, setGroupDropTarget] = useState<GroupDropTargetState | null>(null);

  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const groupSubmenuRef = useRef<HTMLDivElement | null>(null);
  const groupSubmenuTimerRef = useRef<number | undefined>(undefined);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const newGroupInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRenameRef = useRef(false);
  const panelScrollRef = useRef<HTMLDivElement | null>(null);
  const profilesListRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const pendingDragRef = useRef<PendingProfileDrag | null>(null);
  const dropTargetRef = useRef<ProfileDropTargetState | null>(null);
  const pendingGroupDragRef = useRef<PendingGroupDrag | null>(null);
  const groupDropTargetRef = useRef<GroupDropTargetState | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | undefined>(undefined);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const reorderProfilesRef = useRef(reorderProfiles);
  const moveProfileToGroupRef = useRef(moveProfileToGroup);
  const reorderProfileGroupsRef = useRef(reorderProfileGroups);
  reorderProfilesRef.current = reorderProfiles;
  moveProfileToGroupRef.current = moveProfileToGroup;
  reorderProfileGroupsRef.current = reorderProfileGroups;

  useEffect(
    () => () => {
      cleanupDragRef.current?.();
      window.clearTimeout(suppressClickTimerRef.current);
      window.clearTimeout(groupSubmenuTimerRef.current);
    },
    [],
  );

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
    if (!profileMenu) {
      setGroupSubmenu(null);
      window.clearTimeout(groupSubmenuTimerRef.current);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        profileMenuRef.current?.contains(target) ||
        groupSubmenuRef.current?.contains(target) ||
        target?.closest(".term-profile-menu-btn")
      ) {
        return;
      }
      setProfileMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setProfileMenu(null);
      }
    };
    const onClose = () => setProfileMenu(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.clearTimeout(groupSubmenuTimerRef.current);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [profileMenu]);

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
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [groupMenu]);

  useLayoutEffect(() => {
    const el = profileMenuRef.current;
    if (!profileMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    el.style.top = `${Math.max(8, Math.min(profileMenu.top, maxTop))}px`;
    el.style.left = `${Math.max(8, Math.min(profileMenu.left, maxLeft))}px`;
  }, [profileMenu]);

  useLayoutEffect(() => {
    const el = groupSubmenuRef.current;
    if (!groupSubmenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    el.style.top = `${Math.max(8, Math.min(groupSubmenu.top, maxTop))}px`;
    const parentRect = profileMenuRef.current?.getBoundingClientRect();
    if (parentRect && rect.right > window.innerWidth - 8) {
      el.style.left = `${Math.max(8, parentRect.left - rect.width - 4)}px`;
    } else if (rect.left < 8) {
      el.style.left = "8px";
    }
  }, [groupSubmenu]);

  useLayoutEffect(() => {
    const el = groupMenuRef.current;
    if (!groupMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    el.style.top = `${Math.max(8, Math.min(groupMenu.top, maxTop))}px`;
    el.style.left = `${Math.max(8, Math.min(groupMenu.left, maxLeft))}px`;
  }, [groupMenu]);

  const cancelGroupSubmenuClose = () => {
    window.clearTimeout(groupSubmenuTimerRef.current);
  };

  const scheduleGroupSubmenuClose = () => {
    window.clearTimeout(groupSubmenuTimerRef.current);
    groupSubmenuTimerRef.current = window.setTimeout(() => {
      setGroupSubmenu(null);
    }, 140);
  };

  const openGroupSubmenuFromItem = (el: HTMLElement, itemCount: number) => {
    cancelGroupSubmenuClose();
    const rect = el.getBoundingClientRect();
    const subWidth = 220;
    const estHeight = Math.min(320, 20 + itemCount * 34);
    const fitsRight = rect.right + 4 + subWidth <= window.innerWidth - 8;
    const left = fitsRight ? rect.right + 4 : Math.max(8, rect.left - subWidth - 4);
    const top = Math.max(8, Math.min(rect.top - 5, window.innerHeight - estHeight - 8));
    setGroupSubmenu({ top, left });
  };

  const toggleProfileMenu = (profileId: string, button: HTMLButtonElement) => {
    if (profileMenu?.id === profileId) {
      setProfileMenu(null);
      return;
    }
    const rect = button.getBoundingClientRect();
    const menuWidth = 196;
    const estHeight = 200;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const fitsBelow = rect.bottom + 6 + estHeight <= window.innerHeight - 8;
    const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - estHeight - 6);
    setGroupMenu(null);
    setGroupSubmenu(null);
    setProfileMenu({ id: profileId, top, left });
  };

  const isFiltering = profileQuery.trim().length > 0;
  const filteredProfiles = useMemo(
    () => filterProfiles(profiles, profileQuery),
    [profiles, profileQuery],
  );
  const pinnedProfiles = useMemo(
    () => filteredProfiles.filter((p) => Boolean(p.pinned)),
    [filteredProfiles],
  );
  const unpinnedProfiles = useMemo(
    () => filteredProfiles.filter((p) => !p.pinned),
    [filteredProfiles],
  );
  const { grouped: groupedUnpinned, ungrouped: ungroupedUnpinned } = useMemo(
    () => partitionProfilesByGroup(unpinnedProfiles, profileGroups),
    [profileGroups, unpinnedProfiles],
  );
  const visibleGroups = useMemo(
    () =>
      isFiltering
        ? groupedUnpinned.filter((entry) => entry.profiles.length > 0)
        : groupedUnpinned,
    [groupedUnpinned, isFiltering],
  );
  const newGroupDuplicate = useMemo(
    () => creatingGroup && hasProfileGroupName(profileGroups, draftGroupName),
    [creatingGroup, draftGroupName, profileGroups],
  );
  const renameDuplicate = useMemo(
    () =>
      Boolean(
        renamingGroupId &&
        renameDraft.trim() &&
        hasProfileGroupName(profileGroups, renameDraft, renamingGroupId),
      ),
    [profileGroups, renameDraft, renamingGroupId],
  );
  const pendingAssignProfile = useMemo(
    () =>
      pendingAssignProfileId
        ? (profiles.find((p) => p.id === pendingAssignProfileId) ?? null)
        : null,
    [pendingAssignProfileId, profiles],
  );

  useEffect(() => {
    if (openNewProfile) {
      set(freshProfile());
      onConsumeNewProfile?.();
    }
  }, [openNewProfile, onConsumeNewProfile]);

  const submitInlineRoot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addRoot(inlineRoot)) return;
    setInlineRoot("");
  };

  const openNewGroupForm = (assignProfileId: string | null = null) => {
    setGroupMenu(null);
    setProfileMenu(null);
    setPendingAssignProfileId(assignProfileId);
    setDraftGroupName("");
    setCreatingGroup(true);
  };

  const submitNewGroup = () => {
    if (newGroupDuplicate) return;
    const created = addProfileGroup(draftGroupName);
    if (!created) return;
    if (pendingAssignProfileId) {
      setProfileGroup(pendingAssignProfileId, created.name);
    }
    setDraftGroupName("");
    setPendingAssignProfileId(null);
    setCreatingGroup(false);
  };

  const startRenameGroup = (group: ProfileGroup) => {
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
      if (hasProfileGroupName(profileGroups, renameDraft, renamingGroupId)) {
        if (keepOpenOnDuplicate) return;
        setRenamingGroupId(null);
        return;
      }
      renameProfileGroup(renamingGroupId, renameDraft);
    }
    setRenamingGroupId(null);
  };

  const groupToggleButtonFor = (groupId: string) =>
    profilesListRef.current?.querySelector<HTMLElement>(
      `.term-profile-group-header[data-group-id="${CSS.escape(groupId)}"] .term-group-toggle`,
    ) ?? null;

  const openRemoveGroupConfirm = (
    group: ProfileGroup,
    trigger: HTMLElement | null = groupToggleButtonFor(group.id),
  ) => {
    const groupKey = profileGroupKey(group.name);
    const profileCount = profiles.filter(
      (p) => !p.pinned && profileGroupKey(p.group) === groupKey,
    ).length;
    setGroupMenu(null);
    setProfileMenu(null);
    setRemovalReturnFocus(trigger);
    setPendingGroupRemoval({ group, profileCount });
  };

  const closeRemoveGroupConfirm = () => {
    setPendingGroupRemoval(null);
    setRemovalReturnFocus(null);
  };

  const confirmRemoveGroup = () => {
    const pending = pendingGroupRemoval;
    if (!pending) return;
    setPendingGroupRemoval(null);
    setRemovalReturnFocus(null);
    removeProfileGroup(pending.group.id);
  };

  const openGroupContextMenu = (e: React.MouseEvent<HTMLDivElement>, group: ProfileGroup) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 208;
    const estHeight = 132;
    const left = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const top = Math.max(8, Math.min(e.clientY, window.innerHeight - estHeight - 8));
    setProfileMenu(null);
    setGroupSubmenu(null);
    setGroupMenu({ group, top, left });
  };

  const duplicateProfile = (profile: Profile) => {
    const copy: Profile = {
      ...profile,
      id: crypto.randomUUID(),
      name: `${profile.name} (copy)`,
      pinned: false,
      panes: profile.panes.map((pane) => ({
        ...pane,
        steps: pane.steps?.map((s) => ({ ...s, id: crypto.randomUUID() })),
      })),
    };
    setProfiles((prev) => {
      const idx = prev.findIndex((x) => x.id === profile.id);
      if (idx === -1) return [copy, ...prev];
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const startProfileDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    profile: Profile,
    groupId: string | null,
    canDrag: boolean,
  ) => {
    if (!canDrag || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a, select, textarea")) return;

    cleanupDragRef.current?.();
    const pending: PendingProfileDrag = {
      id: profile.id,
      name: profile.name,
      pinned: Boolean(profile.pinned),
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
      document.body.classList.remove("is-term-profile-dragging");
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
            moveProfileToGroupRef.current(pending.id, drop.groupName);
          } else if (drop.kind === "ungroup") {
            moveProfileToGroupRef.current(pending.id, null);
          } else if (pending.pinned) {
            reorderProfilesRef.current(pending.id, drop.id, drop.position);
          } else {
            moveProfileToGroupRef.current(pending.id, drop.groupName, drop.id, drop.position);
          }
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      if (!pending.active) {
        if (
          Math.hypot(ev.clientX - pending.startX, ev.clientY - pending.startY) <
          PROFILE_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        pending.active = true;
        setProfileMenu(null);
        setGroupMenu(null);
        setGroupSubmenu(null);
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-term-profile-dragging");
        setDragState({
          id: pending.id,
          name: pending.name,
          pinned: pending.pinned,
          groupId: pending.groupId,
          x: ev.clientX,
          y: ev.clientY,
        });
      } else if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${ev.clientX + 12}px, ${ev.clientY - 14}px, 0)`;
      }

      let nextTarget: ProfileDropTargetState | null = null;
      const container = profilesListRef.current;

      if (!pending.pinned && container) {
        const groupHeaders = Array.from(
          container.querySelectorAll<HTMLElement>(".term-profile-group-header"),
        );
        for (const header of groupHeaders) {
          const rect = header.getBoundingClientRect();
          if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
            const gid = header.dataset.groupId ?? "";
            const gname = header.dataset.groupName ?? "";
            if (gid && gname && gid !== pending.groupId) {
              nextTarget = { kind: "group", groupId: gid, groupName: gname };
            }
            break;
          }
        }
        if (!nextTarget) {
          const emptyHints = Array.from(
            container.querySelectorAll<HTMLElement>(".term-profile-group-empty-hint"),
          );
          for (const hint of emptyHints) {
            const rect = hint.getBoundingClientRect();
            if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
              const folder = hint.closest<HTMLElement>(".term-profile-group-folder");
              const gid = folder?.dataset.groupId ?? "";
              const gname = folder?.dataset.groupName ?? "";
              if (gid && gname && gid !== pending.groupId) {
                nextTarget = { kind: "group", groupId: gid, groupName: gname };
              }
              break;
            }
          }
        }
        if (!nextTarget && pending.groupId !== null) {
          const ungroupZone = container.querySelector<HTMLElement>(
            ".term-profiles-ungrouped-drop-zone",
          );
          if (ungroupZone) {
            const rect = ungroupZone.getBoundingClientRect();
            if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
              nextTarget = { kind: "ungroup" };
            }
          }
        }
      }

      if (!nextTarget && container) {
        const cardEls = Array.from(
          container.querySelectorAll<HTMLElement>(".term-profile-card"),
        ).filter((el) => el.dataset.profilePinned === String(pending.pinned));

        if (pending.pinned) {
          const rows = cardEls
            .map((el) => {
              const rect = el.getBoundingClientRect();
              return { id: el.dataset.profileId ?? "", midY: rect.top + rect.height / 2 };
            })
            .filter((row) => Boolean(row.id));
          const slot = resolveProfileDropSlot(rows, pending.id, ev.clientY);
          if (slot) {
            nextTarget = { kind: "card", ...slot, groupId: null, groupName: null };
          }
        } else {
          let hoveredEl: HTMLElement | null = null;
          let bestDist = Number.POSITIVE_INFINITY;
          for (const el of cardEls) {
            const rect = el.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            const dist = Math.abs(ev.clientY - mid);
            if (dist < bestDist) {
              bestDist = dist;
              hoveredEl = el;
            }
          }
          if (hoveredEl) {
            const targetGroupId = hoveredEl.dataset.profileGroupId || null;
            const targetGroupName = hoveredEl.dataset.profileGroupName || null;
            if (targetGroupId === pending.groupId) {
              const sameGroupRows = cardEls
                .filter((el) => (el.dataset.profileGroupId || null) === pending.groupId)
                .map((el) => {
                  const rect = el.getBoundingClientRect();
                  return { id: el.dataset.profileId ?? "", midY: rect.top + rect.height / 2 };
                })
                .filter((row) => Boolean(row.id));
              const slot = resolveProfileDropSlot(sameGroupRows, pending.id, ev.clientY);
              if (slot) {
                nextTarget = {
                  kind: "card",
                  ...slot,
                  groupId: pending.groupId,
                  groupName: targetGroupName,
                };
              }
            } else {
              const targetId = hoveredEl.dataset.profileId ?? "";
              if (targetId && targetId !== pending.id) {
                const rect = hoveredEl.getBoundingClientRect();
                const position = ev.clientY < rect.top + rect.height / 2 ? "before" : "after";
                nextTarget = {
                  kind: "card",
                  id: targetId,
                  groupId: targetGroupId,
                  groupName: targetGroupName,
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
        (prev?.kind === "card" &&
          nextTarget?.kind === "card" &&
          (prev.id !== nextTarget.id ||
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

  const startGroupDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    group: ProfileGroup,
    canDrag: boolean,
  ) => {
    if (!canDrag || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".term-group-actions, input, a, select, textarea")) return;

    cleanupDragRef.current?.();
    const pending: PendingGroupDrag = {
      id: group.id,
      name: group.name,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      active: false,
    };
    pendingGroupDragRef.current = pending;

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      document.body.classList.remove("is-term-profile-dragging");
      pendingGroupDragRef.current = null;
      groupDropTargetRef.current = null;
      cleanupDragRef.current = null;
      setGroupDragState(null);
      setGroupDropTarget(null);
    };

    const finish = (commit: boolean) => {
      const wasActive = pending.active;
      const drop = groupDropTargetRef.current;
      cleanup();
      if (wasActive) {
        suppressClickRef.current = true;
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (commit && drop) {
          reorderProfileGroupsRef.current(pending.id, drop.id, drop.position);
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pending.pointerId) return;
      if (!pending.active) {
        if (
          Math.hypot(ev.clientX - pending.startX, ev.clientY - pending.startY) <
          PROFILE_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        pending.active = true;
        setProfileMenu(null);
        setGroupMenu(null);
        setGroupSubmenu(null);
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("is-term-profile-dragging");
        setGroupDragState({
          id: pending.id,
          name: pending.name,
          x: ev.clientX,
          y: ev.clientY,
        });
      } else if (ghostRef.current) {
        ghostRef.current.style.transform = `translate3d(${ev.clientX + 12}px, ${ev.clientY - 14}px, 0)`;
      }

      const container = profilesListRef.current;
      const folderEls = Array.from(
        container?.querySelectorAll<HTMLElement>(".term-profile-group-folder") ?? [],
      );
      const rows = folderEls
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return { id: el.dataset.groupId ?? "", midY: rect.top + rect.height / 2 };
        })
        .filter((row) => Boolean(row.id));
      const nextTarget = resolveProfileDropSlot(rows, pending.id, ev.clientY);

      const prev = groupDropTargetRef.current;
      if (prev?.id !== nextTarget?.id || prev?.position !== nextTarget?.position) {
        groupDropTargetRef.current = nextTarget;
        setGroupDropTarget(nextTarget);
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

  const renderProfileCard = (p: Profile, groupId: string | null = null) => {
    const hasLegacy = profileHasLegacyAbsoluteCwd(p);
    const colorHex = termColorHex(p.color);
    const allEnv = p.panes.reduce<Record<string, string>>(
      (acc, t) => ({ ...acc, ...mergeEnv(p.env, t.env) }),
      parseEnvText(p.env),
    );
    const envKeys = Object.keys(allEnv);
    const blockedEnvKeys = findBlockedEnvKeys(allEnv);
    const stepCount = p.panes.reduce(
      (sum, t) => sum + getPaneSteps(t).filter((s) => s.command.trim().length > 0).length,
      0,
    );
    const isPinned = Boolean(p.pinned);
    const resolvedGroup = resolveProfileGroup(profileGroups, p.group);
    const canDrag =
      !isFiltering &&
      (isPinned
        ? pinnedProfiles.length > 1
        : unpinnedProfiles.length > 1 || profileGroups.length > 0);
    const isDragging = dragState !== null && dragState.id === p.id;
    const dropPos =
      dropTarget?.kind === "card" && dropTarget.id === p.id ? dropTarget.position : null;
    return (
      <div
        className={[
          "tool-card",
          "tool-row",
          "term-profile-card",
          isPinned ? "is-pinned" : "",
          canDrag ? "is-draggable" : "",
          isDragging ? "is-dragging" : "",
          dropPos === "before" ? "is-drop-before" : "",
          dropPos === "after" ? "is-drop-after" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        key={p.id}
        data-profile-id={p.id}
        data-profile-pinned={String(isPinned)}
        data-profile-group-id={isPinned ? "" : (groupId ?? "")}
        data-profile-group-name={isPinned ? "" : (resolvedGroup?.name ?? "")}
        style={colorHex ? { borderLeftWidth: 3, borderLeftColor: colorHex } : undefined}
        tabIndex={canDrag ? 0 : undefined}
        title={canDrag ? "Drag or press Alt+↑/↓ to reorder" : undefined}
        onPointerDown={(e) => startProfileDrag(e, p, groupId, canDrag)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            moveProfile(p.id, e.key === "ArrowUp" ? -1 : 1);
          }
        }}
      >
        {canDrag && (
          <span
            className="term-profile-drag-handle"
            aria-hidden="true"
            title="Drag to reorder"
          >
            <GripVertical size={14} />
          </span>
        )}
        <span
          className="term-profile-badge-icon"
          style={
            colorHex
              ? {
                  backgroundColor: `color-mix(in srgb, ${colorHex} 16%, transparent)`,
                  borderColor: `color-mix(in srgb, ${colorHex} 40%, transparent)`,
                  color: colorHex,
                }
              : undefined
          }
        >
          <TermIcon name={p.icon} size={18} color={p.color} />
        </span>
        <div className="grow">
          <div className="term-profile-title-row">
            <strong>{p.name}</strong>
            {isPinned && (
              <span className="term-profile-pinned-badge" title="Pinned to top" aria-label="Pinned">
                <Pin size={12} aria-hidden="true" />
              </span>
            )}
            {isPinned && resolvedGroup && (
              <span className="term-badge term-profile-group-chip" title={`Group: ${resolvedGroup.name}`}>
                <Folder size={10} aria-hidden="true" />
                {resolvedGroup.name}
              </span>
            )}
            {hasLegacy && (
              <span
                className="term-badge is-warn"
                title="Contains a legacy absolute path. Edit to clear it; launching runs in the selected directory instead."
              >
                Legacy path
              </span>
            )}
            {envKeys.length > 0 && (
              <span
                className={`term-badge ${blockedEnvKeys.length > 0 ? "is-warn" : ""}`}
                title={
                  blockedEnvKeys.length > 0
                    ? `Env keys: ${envKeys.join(", ")}\nBlocked for security: ${blockedEnvKeys.join(", ")}`
                    : `Env keys: ${envKeys.join(", ")}`
                }
              >
                {envKeys.length} env ({envKeys.slice(0, 3).join(", ")}
                {envKeys.length > 3 ? "…" : ""})
              </span>
            )}
            {blockedEnvKeys.length > 0 && (
              <span
                className="term-badge is-warn"
                title={`Blocked environment override(s): ${blockedEnvKeys.join(", ")}`}
              >
                Blocked env
              </span>
            )}
            {stepCount > 0 && (
              <span className="term-badge">
                {stepCount} cmd{stepCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          {p.description && <small className="term-profile-desc">{p.description}</small>}
        </div>
        <button
          type="button"
          className={`aui-icon-btn term-profile-menu-btn ${profileMenu?.id === p.id ? "is-active" : ""}`}
          title="More actions"
          aria-label={`More actions for ${p.name}`}
          aria-haspopup="menu"
          aria-expanded={profileMenu?.id === p.id}
          onClick={(e) => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            toggleProfileMenu(p.id, e.currentTarget);
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        <button
          className="aui-btn aui-btn-primary"
          disabled={!selectedRoot}
          title={
            selectedRoot ? `Run in ${selectedRoot}` : "Add or select a directory on the left first"
          }
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            startOnRoot(p, selectedRoot);
          }}
        >
          <Play size={14} />
          Run
        </button>
      </div>
    );
  };

  const isEditingExisting = Boolean(draft && profiles.some((p) => p.id === draft.id));
  const draftModeKey = draft ? (isEditingExisting ? `edit:${draft.id}` : `new:${draft.id}`) : "list";

  useEffect(() => {
    panelScrollRef.current?.scrollTo({ top: 0 });
    if (draft) {
      setProfileMenu(null);
      setGroupMenu(null);
      setGroupSubmenu(null);
    }
  }, [draftModeKey]);

  const draftHasLegacyDefaultCwd = Boolean(draft && isLegacyAbsoluteCwd(draft.defaultCwd));
  const activeMenuProfile = profileMenu
    ? (profiles.find((x) => x.id === profileMenu.id) ?? null)
    : null;
  const activeMenuGroup = activeMenuProfile
    ? resolveProfileGroup(profileGroups, activeMenuProfile.group)
    : null;
  const draftGroupValue = useMemo(() => {
    if (!draft?.group) return "";
    return resolveProfileGroup(profileGroups, draft.group)?.name ?? draft.group;
  }, [draft?.group, profileGroups]);

  if (draft) {
    return (
      <div className="tools panel-scroll" ref={panelScrollRef}>
        <div className="tool-page term-editor-page">
          <header className="term-editor-page-head">
            <div className="term-editor-page-title">
              <button
                type="button"
                className="aui-btn aui-btn-sm term-editor-back-btn"
                title="Back to profiles"
                aria-label="Back to profiles"
                onClick={() => set(null)}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Back
              </button>
              <div>
                <h1>{isEditingExisting ? "Edit profile" : "New profile"}</h1>
                <p>
                  Configure commands, layout, group, icon, and environment variables (synced via
                  GitHub).
                </p>
              </div>
            </div>
          </header>

          <form
            className="term-editor-form"
            onSubmit={(e) => {
              e.preventDefault();
              const finalized = finalizeProfileForSave(draft);
              if (!finalized.name) return;
              setProfiles((prev) =>
                prev.some((p) => p.id === finalized.id)
                  ? prev.map((p) => (p.id === finalized.id ? finalized : p))
                  : [finalized, ...prev],
              );
              set(null);
            }}
          >
            <div className="tool-card term-editor-card">
              <div className="term-editor-two-col">
                <label>
                  <span>
                    Name <span className="term-req">*</span>
                  </span>
                  <input
                    required
                    placeholder="Open Frontend and Backend"
                    value={draft.name}
                    onChange={(e) => set({ ...draft, name: e.target.value })}
                  />
                </label>
                <label>
                  Description
                  <input
                    placeholder="Optional short description"
                    value={draft.description ?? ""}
                    onChange={(e) => set({ ...draft, description: e.target.value })}
                  />
                </label>
              </div>

              <div className="term-editor-meta-grid">
                <div className="term-editor-field">
                  <span className="term-editor-label">Profile icon</span>
                  <IconPicker
                    value={draft.icon}
                    ariaLabel="Profile icon"
                    onChange={(icon) => set({ ...draft, icon })}
                  />
                </div>
                <div className="term-editor-field">
                  <span className="term-editor-label">Profile color</span>
                  <ColorSwatches
                    value={draft.color}
                    ariaLabel="Profile color"
                    onChange={(color) => set({ ...draft, color })}
                  />
                </div>
              </div>

              <div className="term-editor-two-col">
                <label>
                  Layout
                  <select
                    value={draft.split ? "Split" : "Tabs"}
                    onChange={(e) => set({ ...draft, split: e.target.value === "Split" })}
                  >
                    <option value="Split">Split layout</option>
                    <option value="Tabs">Tabs layout</option>
                  </select>
                  <small>How terminals open when this profile runs.</small>
                </label>
                <label>
                  Group
                  <select
                    aria-label="Profile group"
                    value={draftGroupValue}
                    onChange={(e) => set({ ...draft, group: e.target.value })}
                  >
                    <option value="">No group</option>
                    {profileGroups.map((group) => (
                      <option key={group.id} value={group.name}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <small>Organize profiles into collapsible groups.</small>
                </label>
              </div>

              <label>
                Working directory
                <input
                  placeholder="${workspaceFolder}"
                  value={draft.defaultCwd ?? ""}
                  onChange={(e) => set({ ...draft, defaultCwd: e.target.value })}
                />
                {draftHasLegacyDefaultCwd ? (
                  <div className="term-legacy-hint">
                    <span>Legacy absolute path is overridden by the selected root.</span>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => set({ ...draft, defaultCwd: "" })}
                    >
                      Clear path
                    </button>
                  </div>
                ) : (
                  <small>
                    Default folder for every terminal. Supports{" "}
                    <code>{"${workspaceFolder}"}</code>.
                  </small>
                )}
              </label>

              <label>
                Environment
                <textarea
                  rows={3}
                  spellCheck={false}
                  placeholder="KEY=value, one per line"
                  value={draft.env ?? ""}
                  onChange={(e) => set({ ...draft, env: e.target.value })}
                />
                <small>
                  Applied to every terminal; per-terminal values win. Synced in plaintext with
                  GitHub and stored unencrypted locally—do not put API keys, tokens, or passwords
                  here.
                </small>
              </label>
            </div>

            <div className="term-editor-section-head">
              <div className="term-editor-section-title">
                <span className="term-editor-section-icon">
                  <SquareTerminal size={15} />
                </span>
                <div>
                  <h2>Terminals</h2>
                  <p>
                    Each terminal runs its own commands. In split layout they open side by side.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                disabled={draft.panes.length >= 4}
                onClick={() =>
                  set({
                    ...draft,
                    panes: [
                      ...draft.panes,
                      {
                        name: "Shell " + (draft.panes.length + 1),
                        cwd: "",
                        shell: "",
                        command: "",
                        icon: "",
                        color: "",
                        env: "",
                        executionMode: "sequential",
                        steps: [blankStep("")],
                      },
                    ],
                  })
                }
              >
                <Plus size={14} />
                Add terminal
              </button>
            </div>

            <div className="term-editor-pane-list">
              {draft.panes.map((pane, i) => (
                <TerminalPaneCard
                  key={i}
                  index={i}
                  pane={pane}
                  profileColor={draft.color}
                  canRemove={draft.panes.length > 1}
                  canDuplicate={draft.panes.length < 4}
                  onChange={(updated) =>
                    set({ ...draft, panes: draft.panes.map((x, n) => (n === i ? updated : x)) })
                  }
                  onDuplicate={() => {
                    if (draft.panes.length >= 4) return;
                    const copy: Pane = {
                      ...pane,
                      name: `${pane.name || `Shell ${i + 1}`} copy`,
                      steps: (pane.steps ?? getPaneSteps(pane)).map((s) => ({
                        ...s,
                        id: crypto.randomUUID(),
                      })),
                    };
                    const nextPanes = [...draft.panes];
                    nextPanes.splice(i + 1, 0, copy);
                    set({ ...draft, panes: nextPanes });
                  }}
                  onRemove={() => set({ ...draft, panes: draft.panes.filter((_, n) => n !== i) })}
                />
              ))}
            </div>

            <div className="tool-card term-behaviour-card">
              <div className="term-editor-section-title">
                <span className="term-editor-section-icon">
                  <Play size={14} />
                </span>
                <div>
                  <h2>Startup and run behaviour</h2>
                  <p>Confirmation prompts before running commands.</p>
                </div>
              </div>

              <div className="term-behaviour-toggles">
                <div className="term-behaviour-toggle-row">
                  <div className="term-behaviour-toggle-info">
                    <strong>Ask before running on startup</strong>
                    <small>Shows a confirmation before any command runs.</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(draft.askBeforeRunOnStartup)}
                    aria-label="Ask before running on startup"
                    className={`aui-switch ${draft.askBeforeRunOnStartup ? "is-on" : ""}`}
                    onClick={() =>
                      set({ ...draft, askBeforeRunOnStartup: !draft.askBeforeRunOnStartup })
                    }
                  />
                </div>
                <div className="term-behaviour-toggle-row">
                  <div className="term-behaviour-toggle-info">
                    <strong>Ask before running</strong>
                    <small>
                      Shows a confirmation when you click Run or restart this profile. Startup is
                      not affected.
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(draft.askBeforeRun)}
                    aria-label="Ask before running"
                    className={`aui-switch ${draft.askBeforeRun ? "is-on" : ""}`}
                    onClick={() => set({ ...draft, askBeforeRun: !draft.askBeforeRun })}
                  />
                </div>
              </div>
            </div>

            <div className="term-editor-footer">
              <button type="button" className="aui-btn" onClick={() => set(null)}>
                Cancel
              </button>
              <button type="submit" className="aui-btn aui-btn-primary">
                Save profile
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="tools panel-scroll" ref={panelScrollRef}>
      <div className="tool-page">
        <header>
          <div>
            <h1>Terminals</h1>
            <p>
              Save reusable terminal profiles (synced via GitHub), then pick a local directory on
              the left to run them inside that root.
            </p>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {onOpenGit && (selectedRoot || work.roots[0]) && (
              <button
                type="button"
                className="aui-btn aui-btn-sm"
                title="Open Git view for selected repository"
                aria-label="Open Git view"
                onClick={() => onOpenGit(selectedRoot || work.roots[0])}
              >
                <GitBranch size={14} aria-hidden="true" />
                <span>Git</span>
              </button>
            )}
            <button
              type="button"
              className="aui-btn aui-btn-primary tool-header-icon-btn"
              title="New profile"
              aria-label="New profile"
              onClick={() => set(freshProfile())}
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        {!selectedRoot && (
          <div className="tool-card term-root-banner is-empty">
            <div className="term-root-banner-head">
              <span className="term-root-banner-icon" aria-hidden="true">
                <FolderPlus size={18} />
              </span>
              <div className="term-root-banner-copy">
                <strong>No target directory selected</strong>
                <small>
                  Add a local project root here or from the left panel (directories are never synced
                  between PCs).
                </small>
              </div>
            </div>
            <form className="term-root-inline-form" onSubmit={submitInlineRoot}>
              <input
                type="text"
                aria-label="Project root directory path"
                placeholder={projectRootPlaceholder()}
                value={inlineRoot}
                onChange={(e) => setInlineRoot(e.target.value)}
              />
              <div className="term-root-inline-actions">
                <button
                  type="submit"
                  className="aui-btn aui-btn-primary"
                  disabled={!inlineRoot.trim()}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="aui-btn"
                  onClick={async () => {
                    const picked = await api.pickFolder("Add project root directory");
                    if (picked) addRoot(picked);
                  }}
                >
                  <FolderOpen size={14} />
                  Browse
                </button>
                {vault && (
                  <button type="button" className="aui-btn" onClick={() => addRoot(vault)}>
                    Add Vault
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        <div className="term-profiles-head">
          <div className="term-profiles-head-title">
            <h2>Saved profiles</h2>
            {profiles.length > 0 && (
              <span className="apps-count">
                {profileQuery.trim()
                  ? `${filteredProfiles.length} / ${profiles.length}`
                  : profiles.length}
              </span>
            )}
          </div>
          <div className="term-profiles-head-actions">
            <div className="term-profiles-search">
              <Search size={13} className="term-profiles-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="aui-input"
                aria-label="Search saved profiles"
                placeholder="Search profiles…"
                value={profileQuery}
                onChange={(e) => setProfileQuery(e.target.value)}
              />
              {profileQuery && (
                <button
                  type="button"
                  className="aui-icon-btn term-profiles-search-clear"
                  title="Clear search"
                  aria-label="Clear profile search"
                  onClick={() => setProfileQuery("")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              type="button"
              className="aui-btn aui-btn-sm term-profiles-new-group-btn"
              title="New group"
              aria-label="New group"
              aria-expanded={creatingGroup && !pendingAssignProfileId}
              onClick={() => {
                if (creatingGroup && !pendingAssignProfileId) {
                  setCreatingGroup(false);
                  setDraftGroupName("");
                } else {
                  openNewGroupForm(null);
                }
              }}
            >
              <Folders size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {creatingGroup && (
          <form
            className="tool-card term-profile-group-form"
            onSubmit={(e) => {
              e.preventDefault();
              submitNewGroup();
            }}
          >
            {pendingAssignProfile && (
              <div className="term-sidebar-add-target">
                <FolderInput size={13} />
                <span>Move "{pendingAssignProfile.name}" into new group</span>
              </div>
            )}
            <div className="term-profile-group-form-row">
              <input
                ref={newGroupInputRef}
                className={`aui-input ${newGroupDuplicate ? "is-invalid" : ""}`}
                placeholder="Group name…"
                aria-label="New profile group name"
                aria-invalid={newGroupDuplicate || undefined}
                value={draftGroupName}
                onChange={(e) => setDraftGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setCreatingGroup(false);
                    setDraftGroupName("");
                    setPendingAssignProfileId(null);
                  }
                }}
              />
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
                  setPendingAssignProfileId(null);
                }}
              >
                Cancel
              </button>
            </div>
            {newGroupDuplicate && (
              <div className="term-sidebar-add-error" role="alert">
                A group with this name already exists.
              </div>
            )}
          </form>
        )}

        {profiles.length === 0 && profileGroups.length === 0 && !draft && (
          <div className="tool-card term-empty-profiles">
            <SquareTerminal size={20} />
            <strong>No saved profiles yet</strong>
            <small>
              Create a reusable preset with custom icons, colors, env vars, and command steps, then
              run it on any directory.
            </small>
            <button
              type="button"
              className="aui-btn aui-btn-primary aui-btn-sm"
              onClick={() => set(freshProfile())}
            >
              <Plus size={14} />
              New profile
            </button>
          </div>
        )}

        {profiles.length > 0 && filteredProfiles.length === 0 && (
          <div className="tool-card term-empty-profiles">
            <Search size={18} />
            <strong>No profiles match "{profileQuery.trim()}"</strong>
            <small>Try a different name, description, command, or shell keyword.</small>
            <button
              type="button"
              className="aui-btn aui-btn-sm"
              onClick={() => setProfileQuery("")}
            >
              Clear search
            </button>
          </div>
        )}

        {(pinnedProfiles.length > 0 ||
          visibleGroups.length > 0 ||
          ungroupedUnpinned.length > 0) && (
          <div ref={profilesListRef} className="term-profiles-list">
            {pinnedProfiles.length > 0 && (
              <>
                <div className="term-profiles-section-label">
                  <Pin size={11} /> Pinned
                </div>
                {pinnedProfiles.map((p) => renderProfileCard(p, null))}
              </>
            )}

            {visibleGroups.length > 0 && (
              <div
                className={`term-profile-groups-section ${pinnedProfiles.length > 0 ? "term-profiles-section-spaced" : ""}`}
              >
                {visibleGroups.map(({ group, profiles: groupProfiles }) => {
                  const isExpanded = isFiltering || !group.collapsed;
                  const isDropTarget =
                    dropTarget?.kind === "group" && dropTarget.groupId === group.id;
                  const isRenaming = renamingGroupId === group.id;
                  const canDragGroup = !isFiltering && !isRenaming && visibleGroups.length > 1;
                  const isGroupDragging = groupDragState !== null && groupDragState.id === group.id;
                  const groupDropPos =
                    groupDropTarget?.id === group.id ? groupDropTarget.position : null;
                  return (
                    <div
                      key={group.id}
                      className={[
                        "term-profile-group-folder",
                        isGroupDragging ? "is-dragging" : "",
                        groupDropPos === "before" ? "is-drop-before" : "",
                        groupDropPos === "after" ? "is-drop-after" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      data-group-id={group.id}
                      data-group-name={group.name}
                    >
                      <div
                        className={[
                          "term-profile-group-header",
                          isDropTarget ? "is-drop-target" : "",
                          canDragGroup ? "is-draggable" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        data-group-id={group.id}
                        data-group-name={group.name}
                        onPointerDown={(e) => startGroupDrag(e, group, canDragGroup)}
                        onContextMenu={(e) => openGroupContextMenu(e, group)}
                        title={
                          canDragGroup
                            ? `${group.name} (${groupProfiles.length}) — Drag or Alt+↑/↓ to reorder · Right-click for options`
                            : `${group.name} (${groupProfiles.length}) — Right-click for options`
                        }
                      >
                        {isRenaming ? (
                          <div className="term-group-toggle-wrap">
                            <span className="term-group-chevron" aria-hidden="true">
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </span>
                            <span className="term-group-icon" aria-hidden="true">
                              {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
                            </span>
                            <input
                              ref={renameInputRef}
                              className={`term-group-rename-input term-profile-group-rename-input ${renameDuplicate ? "is-invalid" : ""}`}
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
                            {canDragGroup && (
                              <span
                                className="term-profile-group-drag-handle"
                                aria-hidden="true"
                                title="Drag to reorder group"
                              >
                                <GripVertical size={13} />
                              </span>
                            )}
                            <button
                              type="button"
                              className="term-group-toggle"
                              aria-expanded={isExpanded}
                              onClick={() => {
                                if (suppressClickRef.current) {
                                  suppressClickRef.current = false;
                                  return;
                                }
                                toggleProfileGroup(group.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                                  e.preventDefault();
                                  moveProfileGroup(group.id, e.key === "ArrowUp" ? -1 : 1);
                                }
                              }}
                            >
                              <span className="term-group-chevron" aria-hidden="true">
                                {isExpanded ? (
                                  <ChevronDown size={14} />
                                ) : (
                                  <ChevronRight size={14} />
                                )}
                              </span>
                              <span className="term-group-icon" aria-hidden="true">
                                {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
                              </span>
                              <span className="term-profile-group-name">{group.name}</span>
                            </button>
                            <span className="term-group-count">{groupProfiles.length}</span>
                            <div className="term-group-actions">
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="New profile in group"
                                aria-label={`New profile in ${group.name}`}
                                onClick={() => set(freshProfile(group.name))}
                              >
                                <Plus size={13} />
                              </button>
                              <button
                                type="button"
                                className="aui-icon-btn"
                                title="Rename group"
                                aria-label={`Rename ${group.name}`}
                                onClick={() => startRenameGroup(group)}
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                type="button"
                                className="aui-icon-btn danger"
                                title="Delete group (profiles are kept)"
                                aria-label={`Delete ${group.name}`}
                                onClick={() => openRemoveGroupConfirm(group)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                      {isExpanded && (
                        <div className="term-profile-group-children">
                          {groupProfiles.length === 0 ? (
                            <button
                              type="button"
                              className="term-profile-group-empty-hint"
                              onClick={() => set(freshProfile(group.name))}
                            >
                              Empty group — drop a profile here or click to add a new profile
                            </button>
                          ) : (
                            groupProfiles.map((p) => renderProfileCard(p, group.id))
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
                {(pinnedProfiles.length > 0 || visibleGroups.length > 0) && (
                  <div
                    className={[
                      "term-profiles-section-label",
                      "term-profiles-section-spaced",
                      visibleGroups.length > 0 ? "term-profiles-ungrouped-drop-zone" : "",
                      dropTarget?.kind === "ungroup" ? "is-drop-target" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span>Profiles</span>
                    {dropTarget?.kind === "ungroup" && (
                      <span className="term-ungroup-hint">Drop to remove from group</span>
                    )}
                  </div>
                )}
                {ungroupedUnpinned.map((p) => renderProfileCard(p, null))}
              </>
            )}
          </div>
        )}

        {(dragState || groupDragState) &&
          createPortal(
            <div
              ref={ghostRef}
              className="term-profile-drag-ghost"
              aria-hidden="true"
              style={{
                transform: `translate3d(${(dragState ?? groupDragState)!.x + 12}px, ${(dragState ?? groupDragState)!.y - 14}px, 0)`,
              }}
            >
              {groupDragState ? <Folder size={13} /> : <SquareTerminal size={13} />}
              <span>{(dragState ?? groupDragState)!.name}</span>
            </div>,
            document.body,
          )}

        {activeMenuProfile &&
          profileMenu &&
          createPortal(
            <div
              ref={profileMenuRef}
              className="term-menu-popover term-profile-menu"
              role="menu"
              aria-label={`Actions for ${activeMenuProfile.name}`}
              style={{ top: profileMenu.top, left: profileMenu.left }}
            >
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onMouseEnter={scheduleGroupSubmenuClose}
                onClick={() => {
                  togglePinProfile(activeMenuProfile.id);
                  setProfileMenu(null);
                }}
              >
                <Pin size={14} aria-hidden="true" />
                <span className="term-menu-item-body">
                  <strong>{activeMenuProfile.pinned ? "Unpin profile" : "Pin to top"}</strong>
                </span>
              </button>
              <button
                type="button"
                className={`term-menu-item ${groupSubmenu ? "is-sub-open" : ""}`}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={Boolean(groupSubmenu)}
                onMouseEnter={(e) => {
                  const count = profileGroups.length + (activeMenuGroup ? 2 : 1);
                  openGroupSubmenuFromItem(e.currentTarget, count);
                }}
                onMouseLeave={scheduleGroupSubmenuClose}
                onClick={(e) => {
                  const count = profileGroups.length + (activeMenuGroup ? 2 : 1);
                  openGroupSubmenuFromItem(e.currentTarget, count);
                }}
              >
                <FolderInput size={14} aria-hidden="true" />
                <span className="term-menu-item-body">
                  <strong>Move to group</strong>
                </span>
                {activeMenuGroup && <span className="term-menu-meta">{activeMenuGroup.name}</span>}
                <ChevronRight size={13} className="term-menu-caret" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onMouseEnter={scheduleGroupSubmenuClose}
                onClick={() => {
                  duplicateProfile(activeMenuProfile);
                  setProfileMenu(null);
                }}
              >
                <Copy size={14} aria-hidden="true" />
                <span className="term-menu-item-body">
                  <strong>Copy / Duplicate</strong>
                </span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onMouseEnter={scheduleGroupSubmenuClose}
                onClick={() => {
                  set(makeEditableProfile(activeMenuProfile));
                  setProfileMenu(null);
                }}
              >
                <Pencil size={14} aria-hidden="true" />
                <span className="term-menu-item-body">
                  <strong>Edit</strong>
                </span>
              </button>
              <div className="term-menu-divider" role="separator" />
              <button
                type="button"
                className="term-menu-item danger"
                role="menuitem"
                onMouseEnter={scheduleGroupSubmenuClose}
                onClick={() => {
                  const target = activeMenuProfile;
                  const trigger =
                    profilesListRef.current?.querySelector<HTMLElement>(
                      `.term-profile-card[data-profile-id="${CSS.escape(target.id)}"] .term-profile-menu-btn`,
                    ) ?? null;
                  setProfileMenu(null);
                  setRemovalReturnFocus(trigger);
                  setPendingProfileRemoval(target);
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span className="term-menu-item-body">
                  <strong>Delete</strong>
                </span>
              </button>
            </div>,
            document.body,
          )}

        {activeMenuProfile &&
          profileMenu &&
          groupSubmenu &&
          createPortal(
            <div
              ref={groupSubmenuRef}
              className="term-menu-popover term-submenu-popover"
              role="menu"
              style={{ top: groupSubmenu.top, left: groupSubmenu.left }}
              onMouseEnter={cancelGroupSubmenuClose}
              onMouseLeave={scheduleGroupSubmenuClose}
            >
              {profileGroups.map((group) => {
                const isMember = activeMenuGroup?.id === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className="term-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setProfileGroup(activeMenuProfile.id, isMember ? null : group.name);
                      setProfileMenu(null);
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
              {activeMenuGroup && (
                <button
                  type="button"
                  className="term-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setProfileGroup(activeMenuProfile.id, null);
                    setProfileMenu(null);
                  }}
                >
                  <X size={14} />
                  <span className="term-menu-item-body">
                    <strong>Remove from group</strong>
                  </span>
                </button>
              )}
              {(profileGroups.length > 0 || activeMenuGroup) && (
                <div className="term-menu-divider" />
              )}
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => openNewGroupForm(activeMenuProfile.id)}
              >
                <Plus size={14} />
                <span className="term-menu-item-body">
                  <strong>New group…</strong>
                </span>
              </button>
            </div>,
            document.body,
          )}

        {groupMenu &&
          createPortal(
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
                onClick={() => {
                  const name = groupMenu.group.name;
                  setGroupMenu(null);
                  set(freshProfile(name));
                }}
              >
                <Plus size={14} />
                <span className="term-menu-item-body">
                  <strong>New profile…</strong>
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
                  openRemoveGroupConfirm(group, groupToggleButtonFor(group.id));
                }}
              >
                <Trash2 size={14} />
                <span className="term-menu-item-body">
                  <strong>Delete group</strong>
                </span>
              </button>
            </div>,
            document.body,
          )}

        {pendingProfileRemoval && (
          <TerminalRemoveConfirmModal
            title="Delete profile?"
            description="This permanently removes this saved terminal profile from your list (and from GitHub sync when synced). Active terminal sessions are unaffected."
            targetName={pendingProfileRemoval.name}
            targetDetail={
              pendingProfileRemoval.description ||
              `${pendingProfileRemoval.panes.map((t) => t.name).join(" · ")} · ${pendingProfileRemoval.split ? "Split" : "Tabs"}`
            }
            targetIcon={
              <TermIcon
                name={pendingProfileRemoval.icon}
                size={16}
                color={pendingProfileRemoval.color}
              />
            }
            confirmLabel="Delete profile"
            returnFocus={removalReturnFocus}
            onCancel={() => {
              setPendingProfileRemoval(null);
              setRemovalReturnFocus(null);
            }}
            onConfirm={() => {
              const target = pendingProfileRemoval;
              setPendingProfileRemoval(null);
              setRemovalReturnFocus(null);
              setProfiles((prev) => prev.filter((x) => x.id !== target.id));
            }}
          />
        )}

        {pendingGroupRemoval && (
          <TerminalRemoveConfirmModal
            title="Delete group?"
            description={
              pendingGroupRemoval.profileCount === 0
                ? "This deletes the empty group. No profiles will be deleted."
                : `This deletes the group and moves its ${pendingGroupRemoval.profileCount} ${
                    pendingGroupRemoval.profileCount === 1 ? "profile" : "profiles"
                  } back to the ungrouped list. Profiles are never deleted.`
            }
            targetName={pendingGroupRemoval.group.name}
            targetDetail={
              pendingGroupRemoval.profileCount === 0
                ? "Empty group"
                : `${pendingGroupRemoval.profileCount} ${
                    pendingGroupRemoval.profileCount === 1 ? "profile" : "profiles"
                  }`
            }
            targetIcon={<Folders size={16} />}
            confirmLabel="Delete group"
            returnFocus={removalReturnFocus}
            onCancel={closeRemoveGroupConfirm}
            onConfirm={confirmRemoveGroup}
          />
        )}
      </div>
    </div>
  );
}

function dateField(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "";
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return new Date(value - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function Jobs({ work, vault }: Props) {
  const { jobs, setJobs, sessions, run, roots, selectedRoot } = work;
  const [job, set] = useState<Job | null>(null);
  const suggestions = useMemo(() => uniquePaths([...roots, vault]), [roots, vault]);
  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>Scheduled jobs</h1>
            <p>
              Runs locally while Luremo is open, including in the tray. Missed runs resume once on
              launch.
            </p>
          </div>
          <button
            type="button"
            className="aui-btn aui-btn-primary tool-header-icon-btn"
            title="New job"
            aria-label="New job"
            onClick={() =>
              set({
                id: crypto.randomUUID(),
                pane: blankPane(selectedRoot || vault),
                mode: "once",
                next: Math.floor(Date.now() / 60000) * 60000 + 300000,
                minutes: 30,
                enabled: true,
                name: "",
              })
            }
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </header>
        {job && (
          <form
            className="tool-card"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmedName = job.name.trim();
              if (!trimmedName || !Number.isFinite(job.next) || job.next <= 0) return;
              const nextJob = { ...job, name: trimmedName, enabled: true };
              setJobs((prev) =>
                prev.some((j) => j.id === nextJob.id)
                  ? prev.map((j) => (j.id === nextJob.id ? nextJob : j))
                  : [nextJob, ...prev],
              );
              set(null);
            }}
          >
            <label>
              Job name
              <input
                required
                value={job.name}
                onChange={(e) => set({ ...job, name: e.target.value })}
              />
            </label>
            <JobPaneFields
              suggestions={suggestions}
              pane={job.pane}
              change={(pane) => set({ ...job, pane })}
            />
            <div className="tool-row">
              <label>
                First run · local time
                <input
                  required
                  type="datetime-local"
                  value={job.next ? dateField(job.next) : ""}
                  onChange={(e) => {
                    const parsed = Date.parse(e.target.value);
                    set({ ...job, next: Number.isFinite(parsed) ? parsed : 0 });
                  }}
                />
              </label>
              <label>
                Repeat
                <select
                  value={job.mode}
                  onChange={(e) => set({ ...job, mode: e.target.value as Job["mode"] })}
                >
                  <option value="once">Once</option>
                  <option value="daily">Daily</option>
                  <option value="interval">Interval</option>
                </select>
              </label>
              {job.mode === "interval" && (
                <label>
                  Minutes
                  <input
                    type="number"
                    required
                    min="1"
                    value={job.minutes}
                    onChange={(e) => set({ ...job, minutes: Number(e.target.value) })}
                  />
                </label>
              )}
            </div>
            <p>
              Enter trusted commands only. A past start time will run immediately. Job output
              appears in Terminals.
            </p>
            <div className="tool-row">
              <button type="button" className="aui-btn" onClick={() => set(null)}>
                Cancel
              </button>
              <button className="aui-btn aui-btn-primary" disabled={!job.pane.command.trim()}>
                Save and enable
              </button>
            </div>
          </form>
        )}
        {!jobs.length && !job && (
          <div className="tool-card">
            <Clock3 />
            <h2>No jobs scheduled</h2>
            <p>Schedule a build, test suite or project script. Overlapping runs are skipped.</p>
          </div>
        )}
        {jobs.map((j) => {
          const session = sessions.find((s) => s.jobId === j.id);
          const running = session && !session.ended;
          return (
            <div className="tool-card" key={j.id}>
              <div className="tool-row">
                <Clock3 size={18} />
                <strong className="grow">{j.name}</strong>
                <button
                  className="aui-btn"
                  onClick={() =>
                    setJobs((prev) =>
                      prev.map((x) => (x.id === j.id ? { ...x, enabled: !x.enabled } : x)),
                    )
                  }
                >
                  {j.enabled ? "Pause" : "Enable"}
                </button>
                {session && (
                  <button className="aui-btn" onClick={() => work.showOutput(session.id)}>
                    Output
                  </button>
                )}
                <button className="aui-btn" disabled={running} onClick={() => run(j)}>
                  <Play size={14} />
                  Run now
                </button>
                <button
                  className="aui-icon-btn"
                  title="Edit"
                  disabled={running}
                  onClick={() => set(j)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="aui-icon-btn"
                  title="Delete"
                  disabled={running}
                  onClick={() => {
                    void (async () => {
                      const ok = await confirmDialog({
                        title: "Remove scheduled job?",
                        message: `Remove job "${j.name}"?`,
                        confirmLabel: "Remove job",
                        tone: "danger",
                      });
                      if (ok) setJobs((prev) => prev.filter((x) => x.id !== j.id));
                    })();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <code>{j.pane.command}</code>
              <small>{j.pane.cwd}</small>
              <small>
                {j.mode === "interval" ? "Every " + j.minutes + " min" : j.mode} ·{" "}
                {j.enabled ? "Next " + new Date(j.next).toLocaleString() : "Disabled"} ·{" "}
                {j.last === "Running" && !running ? "Interrupted" : j.last || "Never run"}
              </small>
            </div>
          );
        })}
      </div>
    </div>
  );
}
