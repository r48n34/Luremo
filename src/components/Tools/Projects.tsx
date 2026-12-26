import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  FolderOpen,
  FolderPlus,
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
import {
  blankPane,
  blankStep,
  clampDelaySecs,
  filterProfiles,
  findBlockedEnvKeys,
  getPaneSteps,
  isAbsolutePath,
  isLegacyAbsoluteCwd,
  mergeEnv,
  parseEnvText,
  profileHasLegacyAbsoluteCwd,
  stepsToCommandText,
  uniquePaths,
  type CommandAction,
  type CommandStep,
  type ExecutionMode,
  type Job,
  type Pane,
  type Profile,
  type Workbench,
} from "../../lib/workbench";
import { ColorSwatches, IconPicker, TermIcon, termColorHex } from "./ProfileMetaControls";

type Props = {
  work: Workbench;
  vault: string;
  openNewProfile?: boolean;
  onConsumeNewProfile?: () => void;
};

function makeEditablePane(pane: Pane): Pane {
  const steps = getPaneSteps(pane);
  return {
    ...pane,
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
    defaultCwd: profile.defaultCwd ?? "",
    env: profile.env ?? "",
    askBeforeRunOnStartup: Boolean(profile.askBeforeRunOnStartup),
    askBeforeRun: Boolean(profile.askBeforeRun),
    panes: profile.panes.map(makeEditablePane),
  };
}

function finalizeProfileForSave(draft: Profile): Profile {
  return {
    ...draft,
    name: draft.name.trim(),
    description: (draft.description ?? "").trim(),
    icon: draft.icon || "terminal",
    color: draft.color ?? "",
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
      return {
        name: pane.name.trim() || "Shell",
        cwd: pane.cwd.trim(),
        shell: pane.shell,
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

function freshProfile(): Profile {
  return {
    id: crypto.randomUUID(),
    name: "",
    description: "",
    icon: "terminal",
    color: "blue",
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

function shellOptionsForEditor(): { value: string; label: string }[] {
  const isWin = navigator.userAgent.includes("Windows");
  const platform = isWin
    ? [
        { value: "powershell", label: "PowerShell" },
        { value: "pwsh", label: "PowerShell 7 (pwsh)" },
        { value: "cmd", label: "Command Prompt (cmd)" },
      ]
    : [
        { value: "bash", label: "Bash" },
        { value: "zsh", label: "Zsh" },
      ];
  return [{ value: "", label: "Default (OS)" }, ...platform];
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
    Boolean(hasLegacyCwd || pane.cwd.trim() || pane.env?.trim() || pane.shell),
  );
  const steps = pane.steps ?? [blankStep("")];
  const badgeColor = termColorHex(pane.color || profileColor);
  const shellOpts = useMemo(shellOptionsForEditor, []);
  const patch = (data: Partial<Pane>) => onChange({ ...pane, ...data });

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
          <div className="term-editor-two-col">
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
            <label>
              Shell
              <select value={pane.shell} onChange={(e) => patch({ shell: e.target.value })}>
                {shellOpts.map((opt) => (
                  <option key={opt.value || "default"} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                {pane.shell && !shellOpts.some((opt) => opt.value === pane.shell) && (
                  <option value={pane.shell}>{pane.shell}</option>
                )}
              </select>
              <small>Default (OS) adapts automatically across synced machines.</small>
            </label>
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
            {(navigator.userAgent.includes("Windows")
              ? ["powershell", "pwsh", "cmd"]
              : ["bash", "zsh"]
            ).map((s) => (
              <option key={s}>{s}</option>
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

export function Projects({ work, vault, openNewProfile = false, onConsumeNewProfile }: Props) {
  const { startOnRoot, profiles, setProfiles, togglePinProfile, selectedRoot, addRoot } = work;
  const [draft, set] = useState<Profile | null>(null);
  const [inlineRoot, setInlineRoot] = useState("");
  const [profileQuery, setProfileQuery] = useState("");
  const [profileMenu, setProfileMenu] = useState<{
    id: string;
    top: number;
    left: number;
  } | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profileMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (profileMenuRef.current?.contains(target) || target?.closest(".term-profile-menu-btn")) {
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
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [profileMenu]);

  const toggleProfileMenu = (profileId: string, button: HTMLButtonElement) => {
    if (profileMenu?.id === profileId) {
      setProfileMenu(null);
      return;
    }
    const rect = button.getBoundingClientRect();
    const menuWidth = 176;
    const estHeight = 160;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const fitsBelow = rect.bottom + 6 + estHeight <= window.innerHeight - 8;
    const top = fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - estHeight - 6);
    setProfileMenu({ id: profileId, top, left });
  };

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
    setProfiles((prev) => [copy, ...prev]);
  };

  const renderProfileCard = (p: Profile) => {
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
    const subpaths = p.panes
      .map((t) => t.cwd.trim())
      .filter((cwd) => cwd && (cwd.includes("${workspaceFolder}") || !isAbsolutePath(cwd)));
    const isPinned = Boolean(p.pinned);
    return (
      <div
        className={`tool-card tool-row term-profile-card ${isPinned ? "is-pinned" : ""}`}
        key={p.id}
        style={colorHex ? { borderLeftWidth: 3, borderLeftColor: colorHex } : undefined}
      >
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
          <small>
            {p.panes.map((t) => t.name).join(" · ")} · {p.split ? "Split" : "Tabs"}
            {subpaths.length > 0
              ? ` · ${subpaths.join(", ")}`
              : p.defaultCwd?.trim()
                ? ` · ${p.defaultCwd.trim()}`
                : " · Runs at root"}
          </small>
        </div>
        <button
          type="button"
          className={`aui-icon-btn term-profile-menu-btn ${profileMenu?.id === p.id ? "is-active" : ""}`}
          title="More actions"
          aria-label={`More actions for ${p.name}`}
          aria-haspopup="menu"
          aria-expanded={profileMenu?.id === p.id}
          onClick={(e) => toggleProfileMenu(p.id, e.currentTarget)}
        >
          <MoreHorizontal size={16} />
        </button>
        <button
          className="aui-btn aui-btn-primary"
          disabled={!selectedRoot}
          title={
            selectedRoot ? `Run in ${selectedRoot}` : "Add or select a directory on the left first"
          }
          onClick={() => startOnRoot(p, selectedRoot)}
        >
          <Play size={14} />
          Run
        </button>
      </div>
    );
  };

  const draftHasLegacyDefaultCwd = Boolean(draft && isLegacyAbsoluteCwd(draft.defaultCwd));
  const activeMenuProfile = profileMenu
    ? (profiles.find((x) => x.id === profileMenu.id) ?? null)
    : null;

  return (
    <div className="tools panel-scroll">
      <div className="tool-page">
        <header>
          <div>
            <h1>Terminals</h1>
            <p>
              Save reusable terminal profiles (synced via GitHub), then pick a local directory on
              the left to run them inside that root.
            </p>
          </div>
          <button
            type="button"
            className="aui-btn aui-btn-primary tool-header-icon-btn"
            title="New profile"
            aria-label="New profile"
            onClick={() => set(freshProfile())}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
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
                placeholder="D:\path\to\project"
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

        {draft && (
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
              </div>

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
        </div>

        {profiles.length === 0 && !draft && (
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

        {pinnedProfiles.length > 0 && (
          <>
            <div className="term-profiles-section-label">
              <Pin size={11} /> Pinned
            </div>
            {pinnedProfiles.map(renderProfileCard)}
            {unpinnedProfiles.length > 0 && (
              <div className="term-profiles-section-label term-profiles-section-spaced">
                Profiles
              </div>
            )}
          </>
        )}
        {unpinnedProfiles.map(renderProfileCard)}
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
                onClick={() => {
                  togglePinProfile(activeMenuProfile.id);
                  setProfileMenu(null);
                }}
              >
                <Pin size={14} aria-hidden="true" />
                <span>{activeMenuProfile.pinned ? "Unpin profile" : "Pin to top"}</span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  duplicateProfile(activeMenuProfile);
                  setProfileMenu(null);
                }}
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy / Duplicate</span>
              </button>
              <button
                type="button"
                className="term-menu-item"
                role="menuitem"
                onClick={() => {
                  set(makeEditableProfile(activeMenuProfile));
                  setProfileMenu(null);
                }}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Edit</span>
              </button>
              <div className="term-menu-divider" role="separator" />
              <button
                type="button"
                className="term-menu-item danger"
                role="menuitem"
                onClick={() => {
                  const target = activeMenuProfile;
                  setProfileMenu(null);
                  if (confirm("Delete profile " + target.name + "?"))
                    setProfiles((prev) => prev.filter((x) => x.id !== target.id));
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>,
            document.body,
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
                    if (confirm("Remove job " + j.name + "?"))
                      setJobs((prev) => prev.filter((x) => x.id !== j.id));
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
