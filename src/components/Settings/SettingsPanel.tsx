import "../../styles/pill.css";
import { useEffect, useRef, useState } from "react";
import { BORDER_RADIUS_PRESETS, type Look } from "../../lib/appearance";
import type { BackdropConfig } from "../../lib/backdrop";
import {
  DEFAULT_OPACITY,
  formatOpacityPercent,
  MAX_OPACITY,
  MIN_OPACITY,
  OPACITY_PRESETS,
  OPACITY_STEP,
} from "../../lib/opacity";
import { BackgroundSection } from "./BackgroundSection";
import { ThemeGallery } from "./ThemeGallery";
import { ThemeSelect } from "./ThemeSelect";
import { UpdatesCard } from "./UpdatesCard";
import {
  DEFAULT_PILL_PANEL_SECTIONS,
  matchPillOrderPreset,
  movePillItem,
  movePillPanelSection,
  normalizePillItemOrder,
  normalizePillPanelSections,
  PILL_ANIMATION_SPEEDS,
  PILL_ANIMATIONS,
  PILL_BORDER_STYLES,
  PILL_DOCK_PRESETS,
  PILL_FONT_STYLES,
  PILL_ITEMS,
  PILL_ORDER_PRESETS,
  PILL_ORIENTATIONS,
  PILL_PANEL_SECTIONS,
  PILL_SHAPES,
  PILL_SIZES,
  PILL_STYLE_PRESETS,
  reorderPillItems,
  togglePillPanelSection,
} from "../../lib/pill";
import { PillHoverCarousel } from "../Pill/PillHoverCarousel";
import { PillSurface, pillStageStyleVars } from "../Pill/PillSurface";
import type { MachineStats, ProcessSnapshot } from "../../lib/preferences";
import {
  AI_PROVIDERS,
  defaultRibbonMenu,
  moveRibbonItem,
  reorderRibbonMenu,
  RIBBON_ITEMS,
  toggleRibbonItem,
  type AiProviderId,
  type RibbonItemId,
  type RibbonMenuItem,
  type TopBarConfig,
} from "../../lib/preferences";
import { useLocal } from "../../lib/workbench";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  Code2,
  FolderSearch,
  GripVertical,
  Laptop,
  Lock,
  MoveHorizontal,
  MoveVertical,
  Palette,
  PanelLeft,
  PanelTop,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlock,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AiCliLauncher } from "../../lib/aiLaunchers";
import { mergeDetectedIdes, moveIde, type IdeEntry } from "../../lib/ides";
import {
  AI_USAGE_ENABLED,
  GITHUB_BROWSER_SIGN_IN_ENABLED,
  SCHEDULED_JOBS_ENABLED,
} from "../../lib/featureFlags";
import { api } from "../../lib/tauri";
import { formatZoomPercent, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from "../../lib/zoom";
import {
  CLOSE_BEHAVIOR_OPTIONS,
  combineSyncInterval,
  formatSyncInterval,
  resolveCloseBehavior,
  resolveRestoreNoteTabs,
  resolveSyncStrategy,
  splitSyncInterval,
  SYNC_STRATEGY_OPTIONS,
  type SyncIntervalUnit,
} from "../../lib/settingsSync";
import type {
  AppBackgroundImage,
  AppSettings,
  ContextMenuStatus,
  EditorMode,
  PillConfig,
  PillDockPreset,
  PillItemId,
} from "../../types";

const RIBBON_META = new Map(RIBBON_ITEMS.map((item) => [item.id, item]));

const PILL_PREVIEW_STATS: MachineStats = {
  cpu: 38,
  gpu: 24,
  used: 12 * 1073741824,
  total: 32 * 1073741824,
  cores: 16,
  up: 142 * 1024,
  down: 2.6 * 1024 * 1024,
  uptime: 12720,
  disks: [{ name: "C:\\", total: 512, free: 180 }],
};

const PILL_PREVIEW_PROCESSES: ProcessSnapshot = {
  timestamp: Date.UTC(2026, 11, 23, 20, 3),
  os: "windows",
  totalMemory: 32 * 1073741824,
  usedMemory: 12 * 1073741824,
  availableMemory: 20 * 1073741824,
  swapUsed: 0,
  swapTotal: 4 * 1073741824,
  cores: 16,
  processCount: 214,
  cpuUsage: 38,
  gpuUsage: 24,
  gpuSource: "Windows PDH",
  gpuPerProcessAvailable: true,
  gpuPerProcessNote: null,
  warmingUp: false,
  topCpu: [
    {
      pid: 4120,
      name: "Google Chrome",
      rawName: "chrome.exe",
      processCount: 16,
      cpu: 18.4,
      memory: 4.2 * 1073741824,
      memoryPercent: 13.1,
      gpu: 12.0,
      runTime: 9420,
    },
    {
      pid: 8832,
      name: "Code",
      rawName: "Code.exe",
      processCount: 9,
      cpu: 9.6,
      memory: 2.6 * 1073741824,
      memoryPercent: 8.1,
      gpu: 4.2,
      runTime: 11200,
    },
    {
      pid: 1204,
      name: "rustc",
      rawName: "rustc.exe",
      processCount: 2,
      cpu: 6.2,
      memory: 1.1 * 1073741824,
      memoryPercent: 3.4,
      gpu: 0,
      runTime: 48,
    },
  ],
  topMemory: [
    {
      pid: 4120,
      name: "Google Chrome",
      rawName: "chrome.exe",
      processCount: 16,
      cpu: 18.4,
      memory: 4.2 * 1073741824,
      memoryPercent: 13.1,
      gpu: 12.0,
      runTime: 9420,
    },
    {
      pid: 8832,
      name: "Code",
      rawName: "Code.exe",
      processCount: 9,
      cpu: 9.6,
      memory: 2.6 * 1073741824,
      memoryPercent: 8.1,
      gpu: 4.2,
      runTime: 11200,
    },
    {
      pid: 5510,
      name: "Discord",
      rawName: "Discord.exe",
      processCount: 6,
      cpu: 2.1,
      memory: 920 * 1048576,
      memoryPercent: 2.8,
      gpu: 1.5,
      runTime: 18600,
    },
  ],
  topGpu: [],
  topCpuProcesses: [],
  topMemoryProcesses: [],
  topGpuProcesses: [],
};

const PILL_PREVIEW_DATE = new Date(2026, 11, 23, 20, 3);

const PILL_PREVIEW_SNAPSHOT = {
  pinnedNotes: ["work/Sprint Notes.md", "daily/Standup.md"],
  bookmarks: [
    { id: "1", title: "GitHub", host: "github.com", url: "https://github.com", pinned: true },
    {
      id: "2",
      title: "Tauri Docs",
      host: "v2.tauri.app",
      url: "https://v2.tauri.app",
      pinned: false,
    },
  ],
  syncConnected: true,
  syncRepo: "user/luremo-vault",
  syncBranch: "main",
  lastSyncedAt: "2026-12-23T05:30:00Z",
};

const PILL_PREVIEW_USAGE = {
  providerId: "claude",
  providerLabel: "Claude",
  text: "74.0% left",
  title: "Sample quota preview (resets in 2h 15m)",
  hasError: false,
  alertLevel: "none" as const,
  peakPercent: 26,
};

const PILL_PREVIEW_MEDIA = {
  active: true,
  title: "Sunday Morning",
  artist: "Yunomi",
  album: "Preview",
  sourceApp: "Spotify",
  isPlaying: true,
  positionMs: 38_000,
  durationMs: 209_000,
  lastUpdatedMs: 0,
  thumbnailDataUrl: null,
  canSeek: true,
  canSkipNext: true,
  canSkipPrev: true,
};

const PILL_ITEM_META = new Map(PILL_ITEMS.map((item) => [item.id, item]));

type SettingsSectionId =
  | "appearance"
  | "toolbar"
  | "menu"
  | "pill"
  | "workspace"
  | "sync"
  | "updates";

interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  scope: string;
}

const ALL_SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  {
    id: "appearance",
    label: "Appearance & Editor",
    title: "Appearance & Editor",
    description:
      "Themes, background image, ambient light animations, app opacity, border radius, typography, and interface zoom.",
    icon: Palette,
    scope:
      "Theme, editor, typography, border radius, opacity, zoom & backdrop settings sync with GitHub (per OS for desktop preferences). Background image file stays local.",
  },
  {
    id: "toolbar",
    label: "Top Toolbar",
    title: "Top Toolbar",
    description: "Choose which AI usage details and controls appear beside the app menu.",
    icon: PanelTop,
    scope: "Saved on this device.",
  },
  {
    id: "menu",
    label: "Left Menu",
    title: "Left Menu",
    description:
      "Drag items to reorder them or toggle visibility. Hidden items stay available in the app menu and through Ctrl+K. Settings and GitHub Sync remain pinned at the bottom.",
    icon: PanelLeft,
    scope: "Saved on this device.",
  },
  {
    id: "pill",
    label: "Desktop Pill",
    title: "Desktop Pill",
    description:
      "View live system stats in a floating pill. Drag to move it, double-click to open Luremo, or right-click for quick actions.",
    icon: Activity,
    scope: "Synced with GitHub separately for Windows, macOS, and Linux (monitor coordinates stay local).",
  },
  {
    id: "workspace",
    label: "Workspace & OS",
    title: "Workspace & OS Integration",
    description:
      "Manage your local Markdown vault, default code editor, PC startup behavior, note tab restore, and what happens when closing the window.",
    icon: Laptop,
    scope:
      "Restore note tabs syncs with GitHub; vault path, code IDEs, startup & close behavior stay on this device.",
  },
  {
    id: "sync",
    label: "GitHub Sync",
    title: "GitHub Sync Options",
    description: "Control automatic background syncing and conflict resolution with GitHub.",
    icon: RefreshCw,
    scope: "Synced with GitHub when connected.",
  },
  {
    id: "updates",
    label: "Updates",
    title: "Version & Updates",
    description:
      "Check your installed Luremo version against the latest production release on GitHub.",
    icon: ArrowUpCircle,
    scope: "Checked directly from GitHub Releases.",
  },
] as const;

const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = ALL_SETTINGS_SECTIONS.filter(
  (s) => s.id !== "toolbar" || AI_USAGE_ENABLED,
);

const VALID_SECTIONS = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));

interface SettingsPanelProps {
  look: Look;
  setLook: (look: Look) => void;
  settings: AppSettings;
  appOpacity: number;
  onSetAppOpacity: (opacity: number) => void;
  onResetAppOpacity: () => void;
  backdrop: {
    config: BackdropConfig;
    image: AppBackgroundImage | null;
    uploading: boolean;
    error: string | null;
    updateConfig: (patch: Partial<BackdropConfig>) => void;
    uploadFromPicker: () => Promise<void>;
    uploadFromPath: (path: string) => Promise<void>;
    uploadFromFile: (file: File) => Promise<void>;
    removeImage: () => Promise<void>;
    resetBackdrop: () => Promise<void>;
  };
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onSetZoom: (zoom: number) => void;
  ribbonMenu: RibbonMenuItem[];
  onChangeRibbonMenu: (next: RibbonMenuItem[]) => void;
  topBarConfig: TopBarConfig;
  onUpdateTopBarConfig: (patch: Partial<TopBarConfig>) => void;
  pillConfig: PillConfig;
  onUpdatePillConfig: (patch: Partial<PillConfig>) => Promise<void>;
  onResetPillPosition: () => Promise<void>;
  onSnapPillPosition: (dock: PillDockPreset) => Promise<void>;
  autostartEnabled: boolean;
  autostartBusy: boolean;
  onToggleAutostart: (enabled: boolean) => Promise<void>;
  activeVaultDir: string;
  ides: IdeEntry[];
  onChangeIdes: (next: IdeEntry[] | ((prev: IdeEntry[]) => IdeEntry[])) => void;
  aiLaunchers: AiCliLauncher[];
  onChangeAiLaunchers: (
    next: AiCliLauncher[] | ((prev: AiCliLauncher[]) => AiCliLauncher[]),
  ) => void;
  osNotifyEnabled: boolean;
  onChangeOsNotifyEnabled: (enabled: boolean) => void;
  clipboardSecretMode: "skip" | "mask";
  onChangeClipboardSecretMode: (mode: "skip" | "mask") => void;
  scratchpadShortcut: string;
  onChangeScratchpadShortcut: (shortcut: string) => void;
  openIdeSettings?: boolean;
  onConsumeOpenIdeSettings?: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onOpenVaultInExplorer: () => void;
}

export function SettingsPanel({
  settings,
  look,
  setLook,
  appOpacity,
  onSetAppOpacity,
  onResetAppOpacity,
  backdrop,
  zoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onSetZoom,
  ribbonMenu,
  onChangeRibbonMenu,
  topBarConfig,
  onUpdateTopBarConfig,
  pillConfig,
  onUpdatePillConfig,
  onResetPillPosition,
  onSnapPillPosition,
  autostartEnabled,
  autostartBusy,
  onToggleAutostart,
  activeVaultDir,
  ides,
  onChangeIdes,
  aiLaunchers,
  onChangeAiLaunchers,
  osNotifyEnabled,
  onChangeOsNotifyEnabled,
  clipboardSecretMode,
  onChangeClipboardSecretMode,
  scratchpadShortcut,
  onChangeScratchpadShortcut,
  openIdeSettings = false,
  onConsumeOpenIdeSettings,
  onUpdateSettings,
  onOpenVaultInExplorer,
}: SettingsPanelProps) {
  const [rawSection, setRawSection] = useLocal<SettingsSectionId>("settingsSection", "appearance");
  const activeSection: SettingsSectionId = VALID_SECTIONS.has(rawSection)
    ? rawSection
    : "appearance";
  const sectionMeta = SETTINGS_SECTIONS.find((s) => s.id === activeSection) ?? SETTINGS_SECTIONS[0];

  const contentRef = useRef<HTMLDivElement>(null);
  const ideCardRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<RibbonItemId | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: RibbonItemId;
    position: "before" | "after";
  } | null>(null);
  const [draggingPillItemId, setDraggingPillItemId] = useState<PillItemId | null>(null);
  const [pillItemDropTarget, setPillItemDropTarget] = useState<{
    id: PillItemId;
    position: "before" | "after";
  } | null>(null);
  const [ideDetecting, setIdeDetecting] = useState(false);
  const [ideDrag, setIdeDrag] = useState<{ from: number; to: number } | null>(null);
  const [ideNotice, setIdeNotice] = useState<string | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState(scratchpadShortcut);
  const [shortcutStatus, setShortcutStatus] = useState<string | null>(null);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [newLauncherLabel, setNewLauncherLabel] = useState("");
  const [newLauncherCmd, setNewLauncherCmd] = useState("");
  const [ctxMenuStatus, setCtxMenuStatus] = useState<ContextMenuStatus | null>(null);
  const [ctxMenuBusy, setCtxMenuBusy] = useState(false);
  const [ctxMenuMsg, setCtxMenuMsg] = useState<{
    target: "file" | "directory" | "modern";
    kind: "success" | "error";
    text: string;
  } | null>(null);
  useEffect(() => {
    setShortcutDraft(scratchpadShortcut);
  }, [scratchpadShortcut]);
  useEffect(() => {
    if (activeSection !== "workspace") return;
    let cancelled = false;
    void api
      .getContextMenuStatus()
      .then((status) => {
        if (!cancelled) setCtxMenuStatus(status);
      })
      .catch(() => {
        if (!cancelled) setCtxMenuStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSection]);

  const handleToggleFileContextMenu = async (enabled: boolean) => {
    setCtxMenuBusy(true);
    setCtxMenuMsg(null);
    try {
      const next = await api.setFileContextMenu(enabled);
      setCtxMenuStatus(next);
      setCtxMenuMsg({
        target: "file",
        kind: "success",
        text: enabled
          ? 'Added "Open in Luremo" to Windows Explorer file context menu.'
          : 'Removed "Open in Luremo" from Windows Explorer file context menu.',
      });
    } catch (err) {
      setCtxMenuMsg({ target: "file", kind: "error", text: String(err) });
    } finally {
      setCtxMenuBusy(false);
    }
  };

  const handleToggleClassicContextMenu = async (enabled: boolean) => {
    setCtxMenuBusy(true);
    setCtxMenuMsg(null);
    try {
      const next = await api.setClassicContextMenu(enabled);
      setCtxMenuStatus(next);
      setCtxMenuMsg({
        target: "directory",
        kind: "success",
        text: enabled
          ? 'Added "Open in Luremo" to Windows Explorer directory context menu.'
          : 'Removed "Open in Luremo" from Windows Explorer directory context menu.',
      });
    } catch (err) {
      setCtxMenuMsg({ target: "directory", kind: "error", text: String(err) });
    } finally {
      setCtxMenuBusy(false);
    }
  };

  const handleToggleModernContextMenu = async (enable: boolean) => {
    setCtxMenuBusy(true);
    setCtxMenuMsg(null);
    try {
      const next = enable
        ? await api.registerModernContextMenu()
        : await api.unregisterModernContextMenu();
      setCtxMenuStatus(next);
      setCtxMenuMsg({
        target: "modern",
        kind: "success",
        text: enable
          ? 'Registered "Open in Luremo" on the Windows 11 top-level context menu.'
          : 'Removed "Open in Luremo" from the Windows 11 top-level context menu.',
      });
    } catch (err) {
      setCtxMenuMsg({ target: "modern", kind: "error", text: String(err) });
    } finally {
      setCtxMenuBusy(false);
    }
  };
  useEffect(() => {
    if (activeSection !== "workspace") return;
    void api
      .getScratchpadShortcutStatus()
      .then(([active, err]) => {
        setShortcutStatus(active);
        setShortcutError(err);
      })
      .catch(() => undefined);
  }, [activeSection]);
  const idesRef = useRef(ides);
  useEffect(() => {
    idesRef.current = ides;
  }, [ides]);
  const [intervalDraft, setIntervalDraft] = useState(() =>
    String(splitSyncInterval(settings.autoSyncIntervalSecs).value),
  );
  useEffect(() => {
    setIntervalDraft(String(splitSyncInterval(settings.autoSyncIntervalSecs).value));
  }, [settings.autoSyncIntervalSecs]);

  useEffect(() => {
    if (!openIdeSettings) return;
    setRawSection("workspace");
    onConsumeOpenIdeSettings?.();
    requestAnimationFrame(() => {
      ideCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [onConsumeOpenIdeSettings, openIdeSettings, setRawSection]);

  const handleAutoDetectIdes = async () => {
    setIdeDetecting(true);
    setIdeNotice(null);
    try {
      const detected = await api.detectInstalledIdes();
      if (detected.length === 0) {
        setIdeNotice("No common IDEs were detected automatically. Add one manually below.");
        return;
      }
      const merged = mergeDetectedIdes(idesRef.current, detected);
      if (merged.addedCount > 0) {
        onChangeIdes(merged.entries);
        setIdeNotice(
          `Added ${merged.addedCount} detected IDE${merged.addedCount === 1 ? "" : "s"}.`,
        );
      } else {
        setIdeNotice("All detected IDEs are already in your list.");
      }
    } catch (err) {
      setIdeNotice(`Auto-detect failed: ${String(err)}`);
    } finally {
      setIdeDetecting(false);
    }
  };

  const addIdeEntry = () => {
    setIdeNotice(null);
    onChangeIdes((prev) => [...prev, { id: crypto.randomUUID(), name: "", command: "" }]);
  };

  const updateIdeEntry = (id: string, patch: Partial<IdeEntry>) => {
    onChangeIdes((prev) => prev.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const removeIdeEntry = (id: string) => {
    onChangeIdes((prev) => prev.filter((entry) => entry.id !== id));
  };

  const selectSection = (id: SettingsSectionId) => {
    setRawSection(id);
    contentRef.current?.scrollTo({ top: 0 });
  };

  const togglePillItem = (id: PillItemId) => {
    void onUpdatePillConfig({
      items: {
        ...pillConfig.items,
        [id]: !pillConfig.items[id],
      },
    });
  };

  const defaults = defaultRibbonMenu();
  const isDefaultMenu = ribbonMenu.every(
    (item, idx) => item.id === defaults[idx]?.id && item.visible === defaults[idx]?.visible,
  );

  const pickCustomVault = async () => {
    const picked = await api.pickFolder("Select Local Notes Vault Folder");
    if (picked) {
      await onUpdateSettings({ vaultPath: picked });
    }
  };

  return (
    <div className="settings-shell">
      <nav className="settings-nav" aria-label="Settings sections">
        <div className="settings-nav-header">
          <h1>Settings</h1>
          <p>Preferences & integrations</p>
        </div>

        <div className="settings-nav-list">
          {SETTINGS_SECTIONS.map((section) => {
            const Icon = section.icon;
            const isActive = section.id === activeSection;
            return (
              <button
                key={section.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                className={`settings-nav-item ${isActive ? "is-active" : ""}`}
                onClick={() => selectSection(section.id)}
              >
                <span className="settings-nav-item-icon" aria-hidden="true">
                  <Icon size={15} strokeWidth={1.75} />
                </span>
                <span className="settings-nav-item-label">{section.label}</span>
                {section.id === "pill" && pillConfig.enabled && (
                  <span className="settings-nav-badge">On</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="settings-nav-footer">{sectionMeta.scope}</div>
      </nav>

      <div ref={contentRef} className="settings-content">
        <div className="settings-content-inner">
          <header className="settings-section-heading">
            <h2>{sectionMeta.title}</h2>
            <p>{sectionMeta.description}</p>
          </header>

          {activeSection === "appearance" && (
            <>
              <div className="aui-card">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Theme</div>
                    <div className="settings-row-desc">
                      Search and choose a workspace theme, or switch themes from Ctrl+K.
                    </div>
                  </div>
                  <ThemeSelect
                    value={settings.theme}
                    onChange={(t) => void onUpdateSettings({ theme: t })}
                  />
                </div>

                <ThemeGallery
                  value={settings.theme}
                  onChange={(t) => void onUpdateSettings({ theme: t })}
                />

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">
                      App Opacity ({formatOpacityPercent(appOpacity)})
                    </div>
                    <div className="settings-row-desc">
                      Lower the background opacity for a frosted glass effect. Text and controls
                      stay solid.
                    </div>
                  </div>
                  <div className="opacity-controls">
                    <div className="opacity-presets" role="group" aria-label="Opacity presets">
                      {OPACITY_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`opacity-preset-btn ${Math.abs(appOpacity - preset) < 0.005 ? "is-active" : ""}`}
                          aria-pressed={Math.abs(appOpacity - preset) < 0.005}
                          onClick={() => onSetAppOpacity(preset)}
                        >
                          {formatOpacityPercent(preset)}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      aria-label="App window opacity"
                      aria-valuetext={formatOpacityPercent(appOpacity)}
                      min={MIN_OPACITY}
                      max={MAX_OPACITY}
                      step={OPACITY_STEP}
                      value={appOpacity}
                      onChange={(e) => onSetAppOpacity(Number(e.target.value))}
                    />
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={appOpacity === DEFAULT_OPACITY}
                      onClick={onResetAppOpacity}
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Border Radius</div>
                    <div className="settings-row-desc">
                      Preset corner rounding for the whole window frame as well as cards, inputs,
                      panels, and dialogs. Desktop Pill keeps its own shape preset.
                    </div>
                  </div>
                  <div className="opacity-controls">
                    <div className="opacity-presets" role="group" aria-label="Border radius presets">
                      {BORDER_RADIUS_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`opacity-preset-btn radius-preset-btn ${look.radius === preset.id ? "is-active" : ""}`}
                          aria-pressed={look.radius === preset.id}
                          onClick={() => setLook({ ...look, radius: preset.id })}
                        >
                          <span
                            className="radius-preset-swatch"
                            aria-hidden="true"
                            style={{ borderRadius: preset.previewPx }}
                          />
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={look.radius === "default"}
                      onClick={() => setLook({ ...look, radius: "default" })}
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">
                      Interface Zoom ({formatZoomPercent(zoom)})
                    </div>
                    <div className="settings-row-desc">
                      Scale the whole app like VS Code using <code>Ctrl++</code> /{" "}
                      <code>Ctrl+-</code> to zoom and <code>Ctrl+0</code> to reset.
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      aria-label="Zoom out"
                      disabled={zoom <= MIN_ZOOM}
                      onClick={onZoomOut}
                    >
                      −
                    </button>
                    <input
                      type="range"
                      aria-label="Interface zoom level"
                      min={MIN_ZOOM}
                      max={MAX_ZOOM}
                      step={ZOOM_STEP}
                      value={zoom}
                      onChange={(e) => onSetZoom(Number(e.target.value))}
                    />
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      aria-label="Zoom in"
                      disabled={zoom >= MAX_ZOOM}
                      onClick={onZoomIn}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={zoom === 1}
                      onClick={onResetZoom}
                    >
                      Reset
                    </button>
                  </div>
                </div>
              </div>

              <BackgroundSection
                config={backdrop.config}
                image={backdrop.image}
                uploading={backdrop.uploading}
                error={backdrop.error}
                onUpdateConfig={backdrop.updateConfig}
                onPickImage={backdrop.uploadFromPicker}
                onDropPath={backdrop.uploadFromPath}
                onDropFile={backdrop.uploadFromFile}
                onRemoveImage={backdrop.removeImage}
                onResetBackdrop={backdrop.resetBackdrop}
              />

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Editor &amp; Typography</h3>
                    <p className="aui-card-desc">
                      Fine-tune reading width, font family, spacing, and default Markdown layout.
                    </p>
                  </div>
                </div>

                <div className="preset">
                  <label>
                    Editor font
                    <select
                      value={look.font}
                      onChange={(e) => setLook({ ...look, font: e.target.value as Look["font"] })}
                    >
                      {["Default", "Mono", "Book", "System", "Modern"].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Line height
                    <select
                      value={look.leading}
                      onChange={(e) => setLook({ ...look, leading: +e.target.value })}
                    >
                      {[1.3, 1.45, 1.65, 1.72, 1.9, 2].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Reading width
                    <select
                      value={look.width}
                      onChange={(e) => setLook({ ...look, width: +e.target.value })}
                    >
                      {[55, 64, 72, 74, 96, 120].map((v) => (
                        <option key={v} value={v}>
                          {v} ch
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Density
                    <select
                      value={look.density}
                      onChange={(e) =>
                        setLook({ ...look, density: e.target.value as Look["density"] })
                      }
                    >
                      <option value="normal">Normal</option>
                      <option value="compact">Compact</option>
                    </select>
                  </label>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Default Editor View</div>
                    <div className="settings-row-desc">
                      Choose between raw Markdown, side-by-side Split, or Reading preview.
                    </div>
                  </div>
                  <div className="segmented">
                    {(["edit", "split", "preview"] as EditorMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`segmented-btn ${settings.editorMode === m ? "is-active" : ""}`}
                        onClick={() => void onUpdateSettings({ editorMode: m })}
                      >
                        {m === "edit" ? "Edit" : m === "split" ? "Split" : "Read"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">
                      Editor Font Size ({settings.fontSize}px)
                    </div>
                    <div className="settings-row-desc">
                      Controls both Markdown writing and Reading preview text scale.
                    </div>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={20}
                    value={settings.fontSize}
                    onChange={(e) => void onUpdateSettings({ fontSize: Number(e.target.value) })}
                  />
                </div>
              </div>
            </>
          )}

          {AI_USAGE_ENABLED && activeSection === "toolbar" && (
            <div className="aui-card">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Show AI Usage (Top Right)</div>
                  <div className="settings-row-desc">
                    Display a compact token or quota summary chip in the top-right corner of the
                    toolbar. Click refresh there or Check in AI usage to update.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={topBarConfig.showAiUsage}
                  aria-label="Show AI usage in top toolbar"
                  className={`aui-switch ${topBarConfig.showAiUsage ? "is-on" : ""}`}
                  onClick={() => onUpdateTopBarConfig({ showAiUsage: !topBarConfig.showAiUsage })}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">AI Usage Provider</div>
                  <div className="settings-row-desc">
                    Choose which CLI or API provider is shown in the top-right toolbar readout.
                  </div>
                </div>
                <select
                  className="aui-input"
                  aria-label="Top-right AI usage provider"
                  style={{ width: 200 }}
                  disabled={!topBarConfig.showAiUsage}
                  value={topBarConfig.aiUsageProvider}
                  onChange={(e) =>
                    onUpdateTopBarConfig({ aiUsageProvider: e.target.value as AiProviderId })
                  }
                >
                  {AI_PROVIDERS.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.label} ({provider.cli ? "CLI" : "API"})
                    </option>
                  ))}
                </select>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Show AI Refresh Button</div>
                  <div className="settings-row-desc">
                    Keep a one-click refresh button beside the top-right AI usage readout.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={topBarConfig.showAiRefreshButton}
                  aria-label="Show AI usage refresh button"
                  disabled={!topBarConfig.showAiUsage}
                  className={`aui-switch ${topBarConfig.showAiRefreshButton ? "is-on" : ""}`}
                  onClick={() =>
                    onUpdateTopBarConfig({
                      showAiRefreshButton: !topBarConfig.showAiRefreshButton,
                    })
                  }
                />
              </div>
            </div>
          )}

          {activeSection === "menu" && (
            <div className="aui-card">
              <div className="aui-card-header">
                <div>
                  <h3 className="aui-card-title">Menu Order & Visibility</h3>
                  <p className="aui-card-desc">Drag rows or use arrow buttons to change order.</p>
                </div>
                <button
                  type="button"
                  className="aui-btn aui-btn-sm"
                  disabled={isDefaultMenu}
                  onClick={() => onChangeRibbonMenu(defaultRibbonMenu())}
                >
                  <RotateCcw size={13} />
                  Reset
                </button>
              </div>

              <div className="ribbon-config-list" role="list" aria-label="Left menu items">
                {ribbonMenu.map((item, idx) => {
                  const meta = RIBBON_META.get(item.id);
                  if (!meta) return null;
                  const Icon = meta.icon;
                  const isDragging = draggingId === item.id;
                  const dropPos =
                    dropTarget?.id === item.id && draggingId !== item.id
                      ? dropTarget.position
                      : null;

                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      draggable
                      className={`ribbon-config-row ${isDragging ? "is-dragging" : ""} ${item.visible ? "" : "is-hidden"} ${dropPos ? `is-drop-${dropPos}` : ""}`}
                      onDragStart={(e) => {
                        setDraggingId(item.id);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", item.id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (!draggingId || draggingId === item.id) return;
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position =
                          e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                        if (dropTarget?.id !== item.id || dropTarget.position !== position) {
                          setDropTarget({ id: item.id, position });
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setDropTarget((prev) => (prev?.id === item.id ? null : prev));
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const rawId =
                          draggingId ?? (e.dataTransfer.getData("text/plain") as RibbonItemId);
                        const position =
                          dropTarget?.id === item.id ? dropTarget.position : "before";
                        if (rawId && RIBBON_META.has(rawId)) {
                          onChangeRibbonMenu(
                            reorderRibbonMenu(ribbonMenu, rawId, item.id, position),
                          );
                        }
                        setDraggingId(null);
                        setDropTarget(null);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDropTarget(null);
                      }}
                    >
                      <span className="drag-handle" title="Drag to reorder" aria-hidden="true">
                        <GripVertical size={15} />
                      </span>
                      <span className="ribbon-config-icon" aria-hidden="true">
                        <Icon size={15} strokeWidth={1.75} />
                      </span>
                      <div className="settings-row-info">
                        <div className="settings-row-title">{meta.label}</div>
                        <div className="settings-row-desc">{meta.description}</div>
                      </div>
                      <div className="ribbon-config-actions">
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Move ${meta.label} up`}
                          aria-label={`Move ${meta.label} up`}
                          disabled={idx === 0}
                          onClick={() =>
                            onChangeRibbonMenu(moveRibbonItem(ribbonMenu, item.id, -1))
                          }
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          className="aui-icon-btn"
                          title={`Move ${meta.label} down`}
                          aria-label={`Move ${meta.label} down`}
                          disabled={idx === ribbonMenu.length - 1}
                          onClick={() => onChangeRibbonMenu(moveRibbonItem(ribbonMenu, item.id, 1))}
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.visible}
                          aria-label={`Show ${meta.label} in left menu`}
                          className={`aui-switch ${item.visible ? "is-on" : ""}`}
                          onClick={() => onChangeRibbonMenu(toggleRibbonItem(ribbonMenu, item.id))}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeSection === "pill" && (
            <>
              <div className="aui-card">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Show Desktop Pill</div>
                    <div className="settings-row-desc">
                      Turn the floating desktop PC info pill on or off. Stays visible even when
                      Luremo is closed to the system tray.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pillConfig.enabled}
                    aria-label="Show desktop PC info pill"
                    className={`aui-switch ${pillConfig.enabled ? "is-on" : ""}`}
                    onClick={() => void onUpdatePillConfig({ enabled: !pillConfig.enabled })}
                  />
                </div>

                <div className="pill-preview-panel">
                  <div className="pill-preview-backdrop">
                    <div
                      className="pill-stage is-preview"
                      data-pill-style={pillConfig.style}
                      data-pill-orientation={pillConfig.orientation}
                      data-pill-size={pillConfig.size}
                      data-pill-font={pillConfig.fontStyle}
                      data-pill-anim-speed={pillConfig.animationSpeed}
                      style={pillStageStyleVars(pillConfig, PILL_PREVIEW_STATS)}
                    >
                      <PillSurface
                        config={pillConfig}
                        interactive={false}
                        stats={PILL_PREVIEW_STATS}
                        usage={
                          AI_USAGE_ENABLED
                            ? {
                                providerId: "claude",
                                providerLabel: "AI",
                                text: "74%",
                                title: "Preview quota",
                                hasError: false,
                              }
                            : null
                        }
                        media={PILL_PREVIEW_MEDIA}
                        now={PILL_PREVIEW_DATE}
                      />
                    </div>
                  </div>
                  <div className="pill-preview-caption">
                    <span>
                      Live Preview (sample metrics)
                      {pillConfig.locked && (
                        <span className="pill-locked-badge">
                          <Lock size={10} /> Position locked
                        </span>
                      )}
                    </span>
                    <span>
                      {PILL_ORIENTATIONS.find((o) => o.id === pillConfig.orientation)?.label} ·{" "}
                      {PILL_SHAPES.find((s) => s.id === pillConfig.shape)?.label} ·{" "}
                      {PILL_STYLE_PRESETS.find((p) => p.id === pillConfig.style)?.label} ·{" "}
                      {PILL_ANIMATIONS.find((a) => a.id === pillConfig.animation)?.label}
                    </span>
                  </div>
                </div>
              </div>

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Layout & Position</h3>
                    <p className="aui-card-desc">
                      Switch between horizontal bar and vertical edge sidebar, or snap directly to
                      any monitor corner or edge.
                    </p>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Orientation</div>
                    <div className="settings-row-desc">
                      Use a horizontal taskbar strip or a compact vertical edge sidebar.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill orientation">
                    {PILL_ORIENTATIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`segmented-btn ${pillConfig.orientation === opt.id ? "is-active" : ""}`}
                        aria-pressed={pillConfig.orientation === opt.id}
                        title={opt.description}
                        onClick={() => void onUpdatePillConfig({ orientation: opt.id })}
                      >
                        {opt.id === "horizontal" ? (
                          <MoveHorizontal size={13} style={{ marginRight: 5 }} />
                        ) : (
                          <MoveVertical size={13} style={{ marginRight: 5 }} />
                        )}
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Size & Density</div>
                    <div className="settings-row-desc">
                      Scale padding, icons, and typography across both orientations.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill size">
                    {PILL_SIZES.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`segmented-btn ${pillConfig.size === opt.id ? "is-active" : ""}`}
                        aria-pressed={pillConfig.size === opt.id}
                        title={opt.description}
                        onClick={() => void onUpdatePillConfig({ size: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div
                      className="settings-row-title"
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      {pillConfig.locked ? <Lock size={13} /> : <Unlock size={13} />}
                      Lock Pill Position
                    </div>
                    <div className="settings-row-desc">
                      Prevent dragging, docking, or resetting the desktop pill until you unlock it
                      here in Settings.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pillConfig.locked}
                    aria-label="Lock desktop pill position"
                    className={`aui-switch ${pillConfig.locked ? "is-on" : ""}`}
                    onClick={() => void onUpdatePillConfig({ locked: !pillConfig.locked })}
                  />
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="pill-dock-header">
                    <div className="settings-row-info">
                      <div className="settings-row-title">Screen Dock Position</div>
                      <div className="settings-row-desc">
                        {pillConfig.locked
                          ? "Position is locked. Unlock above to drag or snap to another edge."
                          : pillConfig.x !== null && pillConfig.y !== null
                            ? `Custom dragged position (${pillConfig.x}, ${pillConfig.y} px). Click a tile to snap back to an edge.`
                            : `Snapped to ${PILL_DOCK_PRESETS.find((d) => d.id === pillConfig.dock)?.label ?? "Taskbar"}. Drag the pill anytime for free placement.`}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={
                        pillConfig.locked ||
                        (pillConfig.x === null &&
                          pillConfig.y === null &&
                          pillConfig.dock === "taskbar")
                      }
                      onClick={() => void onResetPillPosition()}
                    >
                      <RotateCcw size={13} />
                      Reset to Taskbar
                    </button>
                  </div>
                  <div
                    className="pill-dock-map"
                    role="radiogroup"
                    aria-label="Desktop pill dock position"
                  >
                    {PILL_DOCK_PRESETS.map((dock) => {
                      const isCustom = pillConfig.x !== null || pillConfig.y !== null;
                      const active = !isCustom && pillConfig.dock === dock.id;
                      return (
                        <button
                          key={dock.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={pillConfig.locked}
                          title={
                            pillConfig.locked
                              ? "Unlock pill position above to move"
                              : dock.description
                          }
                          className={`pill-dock-cell ${active ? "is-active" : ""} ${dock.id === "taskbar" ? "is-taskbar" : ""}`}
                          onClick={() => void onSnapPillPosition(dock.id)}
                        >
                          <span className="pill-dock-dot" aria-hidden="true" />
                          <span>{dock.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Shape, Style & Visuals</h3>
                    <p className="aui-card-desc">
                      Combine silhouettes, color palettes, borders, and micro-indicators.
                    </p>
                  </div>
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Pill Shape</div>
                    <div className="settings-row-desc">
                      Choose the capsule silhouette, bevelled HUD corners, or detached split chips.
                    </div>
                  </div>
                  <div
                    className="pill-shape-grid"
                    role="radiogroup"
                    aria-label="Desktop pill shape"
                  >
                    {PILL_SHAPES.map((shape) => {
                      const active = pillConfig.shape === shape.id;
                      return (
                        <button
                          key={shape.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          title={shape.description}
                          className={`pill-shape-card ${active ? "is-active" : ""}`}
                          onClick={() => void onUpdatePillConfig({ shape: shape.id })}
                        >
                          <span className={`pill-shape-glyph is-${shape.id}`} aria-hidden="true">
                            {shape.id === "split" ? (
                              <>
                                <span />
                                <span />
                                <span />
                              </>
                            ) : null}
                          </span>
                          <span className="pill-preset-label">{shape.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-info">
                    <div className="settings-row-title">UI Design</div>
                    <div className="settings-row-desc">
                      Choose between Obsidian Instrument, Liquid Glass, and Adaptive Minimal for the
                      floating pill and its Bento hover panel.
                    </div>
                  </div>
                  <div
                    className="pill-preset-grid"
                    role="radiogroup"
                    aria-label="Desktop pill UI design"
                  >
                    {PILL_STYLE_PRESETS.map((preset) => {
                      const active = pillConfig.style === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          title={preset.description}
                          className={`pill-preset-card ${active ? "is-active" : ""}`}
                          onClick={() => void onUpdatePillConfig({ style: preset.id })}
                        >
                          <span
                            className="pill-preset-swatch"
                            style={{
                              background: preset.swatchBg,
                              borderColor: preset.swatchBorder,
                              color: preset.swatchInk,
                            }}
                            aria-hidden="true"
                          >
                            <span
                              className="pill-preset-dot"
                              style={{ background: preset.swatchAccent }}
                            />
                            <span className="pill-preset-time">14:32</span>
                            <span className="pill-preset-stat">24%</span>
                          </span>
                          <span className="pill-preset-label">{preset.label}</span>
                          <span className="pill-preset-desc">{preset.description}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Border Treatment</div>
                    <div className="settings-row-desc">
                      Switch between crisp hairline, glowing halo, accent outline, or frameless.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill border style">
                    {PILL_BORDER_STYLES.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`segmented-btn ${pillConfig.borderStyle === opt.id ? "is-active" : ""}`}
                        aria-pressed={pillConfig.borderStyle === opt.id}
                        title={opt.description}
                        onClick={() => void onUpdatePillConfig({ borderStyle: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Typography</div>
                    <div className="settings-row-desc">
                      Choose geometric Sans, technical HUD Mono, or bold Display numerals.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill font style">
                    {PILL_FONT_STYLES.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`segmented-btn ${pillConfig.fontStyle === opt.id ? "is-active" : ""}`}
                        aria-pressed={pillConfig.fontStyle === opt.id}
                        title={opt.description}
                        onClick={() => void onUpdatePillConfig({ fontStyle: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Visual Accents</div>
                    <div className="settings-row-desc">
                      Add subtle section dividers and live micro progress bars beneath CPU, GPU,
                      RAM, and Disk metrics.
                    </div>
                  </div>
                  <div
                    className="pill-settings-chips"
                    role="group"
                    aria-label="Pill visual accents"
                  >
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pillConfig.showDividers}
                      className={`monitor-toggle-chip ${pillConfig.showDividers ? "is-on" : ""}`}
                      onClick={() =>
                        void onUpdatePillConfig({ showDividers: !pillConfig.showDividers })
                      }
                    >
                      <span>Dividers</span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pillConfig.showMiniBars}
                      className={`monitor-toggle-chip ${pillConfig.showMiniBars ? "is-on" : ""}`}
                      onClick={() =>
                        void onUpdatePillConfig({ showMiniBars: !pillConfig.showMiniBars })
                      }
                    >
                      <span>Mini bars</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Animations & Motion</h3>
                    <p className="aui-card-desc">
                      Bring your pill to life with GPU-composited gradients, shimmer sweeps, rim
                      beams, starlight, or load-reactive pulses. Automatically respects OS reduced
                      motion.
                    </p>
                  </div>
                  {(() => {
                    const rec = PILL_STYLE_PRESETS.find(
                      (p) => p.id === pillConfig.style,
                    )?.recommendedAnimation;
                    if (!rec || pillConfig.animation === rec) return null;
                    const recLabel = PILL_ANIMATIONS.find((a) => a.id === rec)?.label;
                    return (
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        onClick={() => void onUpdatePillConfig({ animation: rec })}
                      >
                        <Sparkles size={13} />
                        Try {recLabel}
                      </button>
                    );
                  })()}
                </div>

                <div className="settings-row settings-row-stacked">
                  <div
                    className="pill-anim-grid"
                    role="radiogroup"
                    aria-label="Desktop pill animation"
                  >
                    {PILL_ANIMATIONS.map((anim) => {
                      const active = pillConfig.animation === anim.id;
                      return (
                        <button
                          key={anim.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          title={anim.description}
                          className={`pill-anim-card ${active ? "is-active" : ""}`}
                          onClick={() => void onUpdatePillConfig({ animation: anim.id })}
                        >
                          <span className="pill-anim-title">{anim.label}</span>
                          <span className="pill-anim-desc">{anim.description}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Animation Speed</div>
                    <div className="settings-row-desc">
                      Adjust motion tempo from ambient and calm to lively.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill animation speed">
                    {PILL_ANIMATION_SPEEDS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={pillConfig.animation === "none"}
                        className={`segmented-btn ${pillConfig.animationSpeed === opt.id ? "is-active" : ""}`}
                        aria-pressed={pillConfig.animationSpeed === opt.id}
                        title={opt.description}
                        onClick={() => void onUpdatePillConfig({ animationSpeed: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Hover Panel Cards</h3>
                    <p className="aui-card-desc">
                      Choose which left-panel features appear when you hover the desktop pill.
                      Scroll your mouse wheel, click arrows, or tap dots to switch pages.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="aui-btn aui-btn-sm"
                    onClick={() =>
                      void onUpdatePillConfig({
                        panelSections: [...DEFAULT_PILL_PANEL_SECTIONS],
                      })
                    }
                  >
                    <RotateCcw size={13} />
                    Reset
                  </button>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Top CPU & Memory apps</div>
                    <div className="settings-row-desc">
                      Show the top 3 CPU and top 3 memory consumption stacks inside the System
                      monitor hover panel.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pillConfig.showTopApps}
                    aria-label="Show top 3 CPU and memory apps in desktop hover panel"
                    className={`aui-switch ${pillConfig.showTopApps ? "is-on" : ""}`}
                    onClick={() =>
                      void onUpdatePillConfig({ showTopApps: !pillConfig.showTopApps })
                    }
                  />
                </div>

                {(() => {
                  const enabledSections = normalizePillPanelSections(pillConfig.panelSections);
                  const disabledSections = PILL_PANEL_SECTIONS.filter(
                    (s) => !enabledSections.includes(s.id),
                  );
                  const sectionMetaMap = new Map(PILL_PANEL_SECTIONS.map((s) => [s.id, s]));
                  return (
                    <div className="pill-carousel-settings-grid">
                      <div className="pill-carousel-settings-col">
                        <div className="pill-carousel-settings-label">
                          Enabled pages ({enabledSections.length}) — order of carousel
                        </div>
                        <div className="pill-carousel-order-list" role="list">
                          {enabledSections.map((id, idx) => {
                            const meta = sectionMetaMap.get(id);
                            if (!meta) return null;
                            return (
                              <div key={id} role="listitem" className="pill-carousel-order-row">
                                <div className="pill-carousel-order-info">
                                  <span className="pill-carousel-order-num">{idx + 1}</span>
                                  <div>
                                    <div className="pill-carousel-order-title">{meta.label}</div>
                                    <div className="pill-carousel-order-desc">
                                      {meta.description}
                                    </div>
                                  </div>
                                </div>
                                <div className="ribbon-config-actions">
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title={`Move ${meta.label} earlier`}
                                    aria-label={`Move ${meta.label} earlier`}
                                    disabled={idx === 0}
                                    onClick={() =>
                                      void onUpdatePillConfig({
                                        panelSections: movePillPanelSection(
                                          enabledSections,
                                          id,
                                          -1,
                                        ),
                                      })
                                    }
                                  >
                                    <ArrowUp size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    className="aui-icon-btn"
                                    title={`Move ${meta.label} later`}
                                    aria-label={`Move ${meta.label} later`}
                                    disabled={idx === enabledSections.length - 1}
                                    onClick={() =>
                                      void onUpdatePillConfig({
                                        panelSections: movePillPanelSection(enabledSections, id, 1),
                                      })
                                    }
                                  >
                                    <ArrowDown size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={true}
                                    disabled={enabledSections.length <= 1}
                                    aria-label={`Show ${meta.label} in hover carousel`}
                                    className="aui-switch is-on"
                                    onClick={() =>
                                      void onUpdatePillConfig({
                                        panelSections: togglePillPanelSection(enabledSections, id),
                                      })
                                    }
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {disabledSections.length > 0 && (
                          <>
                            <div className="pill-carousel-settings-label" style={{ marginTop: 10 }}>
                              Add more left-panel features
                            </div>
                            <div className="pill-settings-chips">
                              {disabledSections.map((meta) => (
                                <button
                                  key={meta.id}
                                  type="button"
                                  className="monitor-toggle-chip"
                                  title={meta.description}
                                  onClick={() =>
                                    void onUpdatePillConfig({
                                      panelSections: togglePillPanelSection(
                                        enabledSections,
                                        meta.id,
                                      ),
                                    })
                                  }
                                >
                                  <Plus size={12} />
                                  <span>{meta.label}</span>
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </div>

                      <div className="pill-carousel-preview-col">
                        <div className="pill-carousel-settings-label">
                          Interactive preview (try scrolling or clicking the icon rail)
                        </div>
                        <div
                          className="pill-stage is-preview"
                          data-pill-style={pillConfig.style}
                          data-pill-orientation={pillConfig.orientation}
                          data-pill-size={pillConfig.size}
                          data-pill-font={pillConfig.fontStyle}
                          data-pill-anim-speed={pillConfig.animationSpeed}
                          style={pillStageStyleVars(pillConfig, PILL_PREVIEW_STATS)}
                        >
                          <PillHoverCarousel
                            isPreview
                            config={pillConfig}
                            stats={PILL_PREVIEW_STATS}
                            processes={PILL_PREVIEW_PROCESSES}
                            onToggleTopApps={(show) => void onUpdatePillConfig({ showTopApps: show })}
                            usage={AI_USAGE_ENABLED ? PILL_PREVIEW_USAGE : null}
                            snapshot={PILL_PREVIEW_SNAPSHOT}
                            media={PILL_PREVIEW_MEDIA}
                            mediaPositionMs={PILL_PREVIEW_MEDIA.positionMs}
                            now={PILL_PREVIEW_DATE}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="aui-card">
                <div className="aui-card-header">
                  <div>
                    <h3 className="aui-card-title">Display Items, Order & Data</h3>
                    <p className="aui-card-desc">
                      Choose a preset or drag items into your preferred order.
                    </p>
                  </div>
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Order Presets</div>
                    <div className="settings-row-desc">
                      Quickly apply a layout order. You can fine-tune individual positions below.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Pill item order presets">
                    {(() => {
                      const activePresetId = matchPillOrderPreset(pillConfig.itemOrder);
                      return PILL_ORDER_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`segmented-btn ${activePresetId === preset.id ? "is-active" : ""}`}
                          aria-pressed={activePresetId === preset.id}
                          title={preset.description}
                          onClick={() => void onUpdatePillConfig({ itemOrder: [...preset.order] })}
                        >
                          {preset.label}
                        </button>
                      ));
                    })()}
                  </div>
                </div>

                <div className="settings-row settings-row-stacked">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Item Order & Visibility</div>
                    <div className="settings-row-desc">
                      Drag rows or use arrow buttons to reorder. Adjacent CPU/GPU and RAM/Upload
                      items automatically stack into compact two-row pairs.
                    </div>
                  </div>
                  {(() => {
                    const orderedItems = normalizePillItemOrder(pillConfig.itemOrder);
                    return (
                      <div
                        className="ribbon-config-list"
                        role="list"
                        aria-label="Desktop pill display items"
                      >
                        {orderedItems.map((id, idx) => {
                          const meta = PILL_ITEM_META.get(id);
                          if (!meta) return null;
                          const on = pillConfig.items[id];
                          const isDragging = draggingPillItemId === id;
                          const dropPos =
                            pillItemDropTarget?.id === id && draggingPillItemId !== id
                              ? pillItemDropTarget.position
                              : null;
                          return (
                            <div
                              key={id}
                              role="listitem"
                              draggable
                              className={`ribbon-config-row pill-item-order-row ${isDragging ? "is-dragging" : ""} ${on ? "" : "is-hidden"} ${dropPos ? `is-drop-${dropPos}` : ""}`}
                              onDragStart={(e) => {
                                setDraggingPillItemId(id);
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData("text/plain", id);
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                                if (!draggingPillItemId || draggingPillItemId === id) return;
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position =
                                  e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                                if (
                                  pillItemDropTarget?.id !== id ||
                                  pillItemDropTarget.position !== position
                                ) {
                                  setPillItemDropTarget({ id, position });
                                }
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                  setPillItemDropTarget((prev) => (prev?.id === id ? null : prev));
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const rawId =
                                  draggingPillItemId ??
                                  (e.dataTransfer.getData("text/plain") as PillItemId);
                                const position =
                                  pillItemDropTarget?.id === id
                                    ? pillItemDropTarget.position
                                    : "before";
                                if (rawId && PILL_ITEM_META.has(rawId)) {
                                  void onUpdatePillConfig({
                                    itemOrder: reorderPillItems(orderedItems, rawId, id, position),
                                  });
                                }
                                setDraggingPillItemId(null);
                                setPillItemDropTarget(null);
                              }}
                              onDragEnd={() => {
                                setDraggingPillItemId(null);
                                setPillItemDropTarget(null);
                              }}
                            >
                              <span
                                className="drag-handle"
                                title="Drag to reorder"
                                aria-hidden="true"
                              >
                                <GripVertical size={15} />
                              </span>
                              <span className="pill-carousel-order-num" aria-hidden="true">
                                {idx + 1}
                              </span>
                              <div className="pill-item-order-info">
                                <span className="settings-row-title">{meta.label}</span>
                                <span className="settings-row-desc">{meta.description}</span>
                              </div>
                              <div className="ribbon-config-actions">
                                <button
                                  type="button"
                                  className="aui-icon-btn"
                                  title={`Move ${meta.label} earlier`}
                                  aria-label={`Move ${meta.label} earlier`}
                                  disabled={idx === 0}
                                  onClick={() =>
                                    void onUpdatePillConfig({
                                      itemOrder: movePillItem(orderedItems, id, -1),
                                    })
                                  }
                                >
                                  <ArrowUp size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="aui-icon-btn"
                                  title={`Move ${meta.label} later`}
                                  aria-label={`Move ${meta.label} later`}
                                  disabled={idx === orderedItems.length - 1}
                                  onClick={() =>
                                    void onUpdatePillConfig({
                                      itemOrder: movePillItem(orderedItems, id, 1),
                                    })
                                  }
                                >
                                  <ArrowDown size={13} />
                                </button>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={on}
                                  aria-label={`Show ${meta.label} in desktop pill`}
                                  className={`aui-switch ${on ? "is-on" : ""}`}
                                  onClick={() => togglePillItem(id)}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Clock Format</div>
                    <div className="settings-row-desc">
                      Display 24-hour or 12-hour time inside the pill and hover panel.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Clock format">
                    <button
                      type="button"
                      disabled={!pillConfig.items.clock}
                      className={`segmented-btn ${pillConfig.use24Hour ? "is-active" : ""}`}
                      aria-pressed={pillConfig.use24Hour}
                      onClick={() => void onUpdatePillConfig({ use24Hour: true })}
                    >
                      24h
                    </button>
                    <button
                      type="button"
                      disabled={!pillConfig.items.clock}
                      className={`segmented-btn ${!pillConfig.use24Hour ? "is-active" : ""}`}
                      aria-pressed={!pillConfig.use24Hour}
                      onClick={() => void onUpdatePillConfig({ use24Hour: false })}
                    >
                      12h
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeSection === "workspace" && (
            <>
              <div className="aui-card">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Local Notes Vault Folder</div>
                    <div
                      className="settings-row-desc"
                      style={{ fontFamily: "var(--aui-font-mono)", wordBreak: "break-all" }}
                    >
                      {activeVaultDir}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={onOpenVaultInExplorer}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => void pickCustomVault()}
                    >
                      <FolderSearch size={13} />
                      Change
                    </button>
                    {settings.vaultPath && (
                      <button
                        type="button"
                        className="aui-btn aui-btn-sm"
                        title="Reset to default vault directory"
                        onClick={() => void onUpdateSettings({ vaultPath: null })}
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Restore Open Note Tabs</div>
                    <div className="settings-row-desc">
                      Reopen the note tabs you left open the next time you launch Luremo. This
                      on/off setting syncs with GitHub; open tab lists stay on this device.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={resolveRestoreNoteTabs(settings)}
                    aria-label="Restore open note tabs on launch"
                    className={`aui-switch ${resolveRestoreNoteTabs(settings) ? "is-on" : ""}`}
                    onClick={() =>
                      void onUpdateSettings({
                        restoreNoteTabs: !resolveRestoreNoteTabs(settings),
                      })
                    }
                  />
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Start on PC Login</div>
                    <div className="settings-row-desc">
                      Launch Luremo automatically when you sign in to your PC. Starts quietly in the
                      system tray (and keeps the desktop pill visible if enabled).
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autostartEnabled}
                    aria-label="Start Luremo on PC login"
                    disabled={autostartBusy}
                    className={`aui-switch ${autostartEnabled ? "is-on" : ""}`}
                    onClick={() => void onToggleAutostart(!autostartEnabled)}
                  />
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">When Closing the App</div>
                    <div className="settings-row-desc">
                      {
                        CLOSE_BEHAVIOR_OPTIONS.find(
                          (opt) => opt.id === resolveCloseBehavior(settings),
                        )?.description
                      }
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Close behavior">
                    {CLOSE_BEHAVIOR_OPTIONS.map((opt) => {
                      const active = resolveCloseBehavior(settings) === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`segmented-btn ${active ? "is-active" : ""}`}
                          aria-pressed={active}
                          onClick={() =>
                            void onUpdateSettings({
                              closeBehavior: opt.id,
                              minimizeToTray: opt.id === "tray",
                            })
                          }
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {ctxMenuStatus?.supported && (
                  <>
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-title">
                          File Context Menu (“Open in Luremo”)
                        </div>
                        <div className="settings-row-desc">
                          {ctxMenuStatus.fileRegistered
                            ? 'Active on right-clicking files (under "Show more options" on Windows 11). Opens the file in a tab inside its parent folder workspace.'
                            : "Add right-click support on files to open them directly in Luremo Code Editor. No admin rights needed."}
                        </div>
                        {ctxMenuMsg?.target === "file" && (
                          <div
                            className="settings-row-desc"
                            style={{
                              color:
                                ctxMenuMsg.kind === "error"
                                  ? "var(--aui-danger, #f87171)"
                                  : "var(--aui-success, #4ade80)",
                              marginTop: 6,
                            }}
                          >
                            {ctxMenuMsg.text}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={ctxMenuStatus.fileRegistered}
                        aria-label="Enable Windows file context menu"
                        disabled={ctxMenuBusy}
                        title="Toggle per-user HKCU file context menu (no admin rights required)."
                        className={`aui-switch ${ctxMenuStatus.fileRegistered ? "is-on" : ""}`}
                        onClick={() =>
                          void handleToggleFileContextMenu(!ctxMenuStatus.fileRegistered)
                        }
                      />
                    </div>

                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-title">
                          Directory Context Menu (“Open in Luremo”)
                        </div>
                        <div className="settings-row-desc">
                          {ctxMenuStatus.modernRegistered
                            ? "Active in both the Windows 11 top-level menu and classic menu."
                            : ctxMenuStatus.directoryRegistered
                              ? 'Active on folders and folder backgrounds (under "Show more options" on Windows 11). No admin rights needed.'
                              : "Add right-click support on folders and folder backgrounds to open them in Luremo Code Editor."}
                        </div>
                        {ctxMenuMsg?.target === "directory" && (
                          <div
                            className="settings-row-desc"
                            style={{
                              color:
                                ctxMenuMsg.kind === "error"
                                  ? "var(--aui-danger, #f87171)"
                                  : "var(--aui-success, #4ade80)",
                              marginTop: 6,
                            }}
                          >
                            {ctxMenuMsg.text}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={ctxMenuStatus.directoryRegistered}
                        aria-label="Enable classic Windows directory context menu"
                        disabled={ctxMenuBusy || ctxMenuStatus.modernRegistered}
                        title={
                          ctxMenuStatus.modernRegistered
                            ? "Suppressed automatically while the Windows 11 top-level package is registered to prevent duplicate entries."
                            : "Toggle per-user HKCU directory context menu (no admin rights required)."
                        }
                        className={`aui-switch ${ctxMenuStatus.directoryRegistered ? "is-on" : ""}`}
                        onClick={() =>
                          void handleToggleClassicContextMenu(!ctxMenuStatus.directoryRegistered)
                        }
                      />
                    </div>

                    {(ctxMenuStatus.modernRegistered || ctxMenuStatus.modernPackageAvailable) && (
                      <div className="settings-row">
                        <div className="settings-row-info">
                          <div className="settings-row-title">Windows 11 Top-Level Menu</div>
                          <div className="settings-row-desc">
                            {ctxMenuStatus.modernRegistered
                              ? "Registered via sparse MSIX package (Open in Luremo appears next to Open in Terminal and VS Code)."
                              : "Package files detected next to Luremo. Register to show Open in Luremo directly on the top-level menu."}
                          </div>
                          {ctxMenuMsg?.target === "modern" && (
                            <div
                              className="settings-row-desc"
                              style={{
                                color:
                                  ctxMenuMsg.kind === "error"
                                    ? "var(--aui-danger, #f87171)"
                                    : "var(--aui-success, #4ade80)",
                                marginTop: 6,
                              }}
                            >
                              {ctxMenuMsg.text}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          className={`aui-btn aui-btn-sm ${ctxMenuStatus.modernRegistered ? "" : "aui-btn-primary"}`}
                          disabled={ctxMenuBusy}
                          onClick={() =>
                            void handleToggleModernContextMenu(!ctxMenuStatus.modernRegistered)
                          }
                        >
                          {ctxMenuBusy
                            ? "Working…"
                            : ctxMenuStatus.modernRegistered
                              ? "Remove"
                              : "Enable"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div ref={ideCardRef} className="aui-card ide-settings-card">
                <div className="ide-settings-head">
                  <div className="settings-row-info">
                    <div className="settings-row-title">
                      <Code2 size={14} className="ide-settings-icon" aria-hidden="true" />
                      Code IDEs
                    </div>
                    <div className="settings-row-desc">
                      Drag the handles to order editors in Terminal. The first configured editor
                      appears on the file preview button. Saved locally on this PC.
                    </div>
                  </div>
                  <div className="ide-settings-actions">
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      disabled={ideDetecting}
                      onClick={() => void handleAutoDetectIdes()}
                    >
                      <Sparkles size={13} />
                      {ideDetecting ? "Detecting…" : "Auto-detect"}
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-primary aui-btn-sm"
                      onClick={addIdeEntry}
                    >
                      <Plus size={13} />
                      Add IDE
                    </button>
                  </div>
                </div>

                {ideNotice && <div className="ide-settings-notice">{ideNotice}</div>}

                {ides.length === 0 ? (
                  <div className="ide-settings-empty">
                    No IDEs configured yet. Click <strong>Auto-detect</strong> to scan common
                    installations or <strong>Add IDE</strong> to enter a custom command/path.
                  </div>
                ) : (
                  <div className="ide-settings-list">
                    {ides.map((ide, index) => (
                      <div
                        key={ide.id}
                        className="ide-settings-row"
                        data-ide-index={index}
                        data-drop={
                          ideDrag?.to === index && ideDrag.from !== index
                            ? ideDrag.from < index
                              ? "after"
                              : "before"
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          className="aui-icon-btn ide-drag-handle"
                          title="Drag or use the up and down arrow keys to reorder"
                          aria-label={`Reorder ${ide.name || "IDE"}, position ${index + 1} of ${ides.length}`}
                          disabled={ides.length < 2}
                          onKeyDown={(e) => {
                            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                            e.preventDefault();
                            const to = index + (e.key === "ArrowUp" ? -1 : 1);
                            onChangeIdes((prev) => moveIde(prev, index, to));
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0 || !e.isPrimary) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setIdeDrag({ from: index, to: index });
                          }}
                          onPointerMove={(e) => {
                            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                            const row = document
                              .elementFromPoint(e.clientX, e.clientY)
                              ?.closest<HTMLElement>("[data-ide-index]");
                            const to = Number(row?.dataset.ideIndex ?? index);
                            if (to !== ideDrag?.to) setIdeDrag({ from: index, to });
                          }}
                          onPointerUp={(e) => {
                            if (!ideDrag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                            onChangeIdes((prev) => moveIde(prev, ideDrag.from, ideDrag.to));
                            setIdeDrag(null);
                          }}
                          onLostPointerCapture={() => setIdeDrag(null)}
                        >
                          <GripVertical size={15} />
                        </button>
                        <input
                          type="text"
                          className="aui-input ide-settings-name"
                          aria-label="IDE display name"
                          placeholder="Name (e.g. VS Code)"
                          value={ide.name}
                          onChange={(e) => updateIdeEntry(ide.id, { name: e.target.value })}
                        />
                        <div className="ide-settings-cmd-wrap">
                          <input
                            type="text"
                            className="aui-input ide-settings-cmd"
                            aria-label="IDE command or executable path"
                            spellCheck={false}
                            placeholder="Command or full path (e.g. code)"
                            value={ide.command}
                            onChange={(e) => updateIdeEntry(ide.id, { command: e.target.value })}
                          />
                          <button
                            type="button"
                            className="aui-icon-btn"
                            title="Browse executable"
                            aria-label={`Browse executable for ${ide.name || "IDE"}`}
                            onClick={async () => {
                              const picked = await api.pickExecutable(
                                `Select executable for ${ide.name || "IDE"}`,
                              );
                              if (picked) updateIdeEntry(ide.id, { command: picked });
                            }}
                          >
                            <FolderSearch size={14} />
                          </button>
                        </div>
                        <input
                          type="text"
                          className="aui-input ide-settings-args"
                          aria-label="Optional IDE launch arguments"
                          spellCheck={false}
                          placeholder="Args (optional)"
                          title="Optional flags passed before the folder path (e.g. --reuse-window)"
                          value={ide.args ?? ""}
                          onChange={(e) => updateIdeEntry(ide.id, { args: e.target.value })}
                        />
                        <button
                          type="button"
                          className="aui-icon-btn danger"
                          title="Remove IDE"
                          aria-label={`Remove ${ide.name || "IDE"}`}
                          onClick={() => removeIdeEntry(ide.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="aui-card">
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Global Scratchpad</div>
                    <div className="settings-row-desc">
                      Floating local-only scratchpad. Rebind hotkey (e.g.{" "}
                      <code>CmdOrCtrl+Shift+Space</code>) or open directly.
                      {shortcutStatus && !shortcutError && (
                        <>
                          {" "}
                          Active: <code>{shortcutStatus}</code>.
                        </>
                      )}
                    </div>
                    {shortcutError && (
                      <div className="util-error" style={{ marginTop: 6 }}>
                        {shortcutError}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <input
                      className="aui-input term-mono-input"
                      style={{ width: 185 }}
                      value={shortcutDraft}
                      onChange={(e) => setShortcutDraft(e.target.value)}
                      placeholder="CmdOrCtrl+Shift+Space"
                      aria-label="Global scratchpad shortcut"
                    />
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => {
                        void api
                          .setScratchpadShortcut(shortcutDraft)
                          .then((registered) => {
                            onChangeScratchpadShortcut(registered);
                            setShortcutStatus(registered || null);
                            setShortcutError(null);
                          })
                          .catch((err) => {
                            setShortcutError(String(err));
                          });
                      }}
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      className="aui-btn aui-btn-sm"
                      onClick={() => void api.toggleScratchpadWindow().catch(() => undefined)}
                    >
                      Open
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Clipboard Secret Handling</div>
                    <div className="settings-row-desc">
                      Decide what happens when copied text looks like an API key, token, or private
                      key.
                    </div>
                  </div>
                  <div className="segmented" role="group" aria-label="Clipboard secret mode">
                    <button
                      type="button"
                      className={`segmented-btn ${clipboardSecretMode === "skip" ? "is-active" : ""}`}
                      onClick={() => onChangeClipboardSecretMode("skip")}
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${clipboardSecretMode === "mask" ? "is-active" : ""}`}
                      onClick={() => onChangeClipboardSecretMode("mask")}
                    >
                      Mask
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">Background OS Notifications</div>
                    <div className="settings-row-desc">
                      {AI_USAGE_ENABLED && SCHEDULED_JOBS_ENABLED
                        ? "Send native OS notifications for AI quota alerts and finished terminal jobs when Luremo is unfocused."
                        : AI_USAGE_ENABLED
                          ? "Send native OS notifications for AI quota alerts and finished terminal commands when Luremo is unfocused."
                          : SCHEDULED_JOBS_ENABLED
                            ? "Send native OS notifications for finished terminal and scheduled jobs when Luremo is unfocused."
                            : "Send native OS notifications for finished terminal commands when Luremo is unfocused."}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={osNotifyEnabled}
                    className={`aui-switch ${osNotifyEnabled ? "is-on" : ""}`}
                    onClick={() => onChangeOsNotifyEnabled(!osNotifyEnabled)}
                  />
                </div>
              </div>

              <div className="aui-card">
                <div className="settings-row-info" style={{ marginBottom: 10 }}>
                  <div className="settings-row-title">AI CLI Launchers</div>
                  <div className="settings-row-desc">
                    Quick-launch commands shown under AI Agents in Terminals and <code>Ctrl+K</code>
                    . Stored locally.
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
                  {aiLaunchers.map((l) => (
                    <div key={l.id} className="settings-row" style={{ padding: "6px 0" }}>
                      <div className="settings-row-info">
                        <div className="settings-row-title" style={{ fontSize: 13 }}>
                          {l.label} <code style={{ fontSize: 11 }}>{l.command}</code>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={l.enabled}
                          className={`aui-switch ${l.enabled ? "is-on" : ""}`}
                          onClick={() =>
                            onChangeAiLaunchers((prev) =>
                              prev.map((item) =>
                                item.id === l.id ? { ...item, enabled: !item.enabled } : item,
                              ),
                            )
                          }
                        />
                        <button
                          type="button"
                          className="aui-icon-btn danger"
                          title={`Remove ${l.label}`}
                          onClick={() =>
                            onChangeAiLaunchers((prev) => prev.filter((item) => item.id !== l.id))
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <form
                  style={{ display: "flex", gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const label = newLauncherLabel.trim();
                    const command = newLauncherCmd.trim();
                    if (!label || !command) return;
                    onChangeAiLaunchers((prev) => [
                      ...prev,
                      {
                        id: `ai-${crypto.randomUUID().slice(0, 8)}`,
                        label,
                        command,
                        icon: "bot",
                        color: "cyan",
                        enabled: true,
                      },
                    ]);
                    setNewLauncherLabel("");
                    setNewLauncherCmd("");
                  }}
                >
                  <input
                    className="aui-input"
                    placeholder="Name (e.g. OpenCode)"
                    value={newLauncherLabel}
                    onChange={(e) => setNewLauncherLabel(e.target.value)}
                  />
                  <input
                    className="aui-input term-mono-input"
                    placeholder="Command (e.g. opencode)"
                    value={newLauncherCmd}
                    onChange={(e) => setNewLauncherCmd(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="aui-btn aui-btn-sm"
                    disabled={!newLauncherLabel.trim() || !newLauncherCmd.trim()}
                  >
                    <Plus size={13} /> Add
                  </button>
                </form>
              </div>
            </>
          )}

          {activeSection === "sync" && (
            <div className="aui-card">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">Auto-Sync on App Launch</div>
                  <div className="settings-row-desc">
                    Automatically pull latest notes and settings when Luremo starts.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.autoSyncOnStart}
                  className={`aui-switch ${settings.autoSyncOnStart ? "is-on" : ""}`}
                  onClick={() =>
                    void onUpdateSettings({
                      autoSyncOnStart: !settings.autoSyncOnStart,
                    })
                  }
                />
              </div>

              {(() => {
                const interval = splitSyncInterval(settings.autoSyncIntervalSecs);
                const strategy = resolveSyncStrategy(settings);
                const activeStrategy = SYNC_STRATEGY_OPTIONS.find((opt) => opt.id === strategy);
                return (
                  <>
                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-title">Scheduled Auto-Sync</div>
                        <div className="settings-row-desc">
                          Allow Luremo to sync with your GitHub repository every X interval (
                          {formatSyncInterval(settings.autoSyncIntervalSecs)}).
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={interval.enabled}
                        aria-label="Enable scheduled GitHub sync"
                        className={`aui-switch ${interval.enabled ? "is-on" : ""}`}
                        onClick={() =>
                          void onUpdateSettings({
                            autoSyncIntervalSecs: combineSyncInterval(
                              !interval.enabled,
                              interval.value,
                              interval.unit,
                            ),
                          })
                        }
                      />
                    </div>

                    {interval.enabled && (
                      <div className="settings-row">
                        <div className="settings-row-info">
                          <div className="settings-row-title">Sync Interval</div>
                          <div className="settings-row-desc">
                            Choose between minutes (1–1440) or hours (1–24) while the app is open.
                          </div>
                        </div>
                        <div className="sync-interval-controls">
                          <input
                            type="number"
                            className="aui-input sync-interval-input"
                            aria-label="Sync interval value"
                            min={1}
                            max={interval.unit === "hours" ? 24 : 1440}
                            value={intervalDraft}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setIntervalDraft(raw);
                              if (!raw.trim()) return;
                              const nextVal = Number(raw);
                              if (Number.isFinite(nextVal) && nextVal >= 1) {
                                void onUpdateSettings({
                                  autoSyncIntervalSecs: combineSyncInterval(
                                    true,
                                    nextVal,
                                    interval.unit,
                                  ),
                                });
                              }
                            }}
                            onBlur={() => {
                              const nextSecs = combineSyncInterval(
                                true,
                                Number(intervalDraft),
                                interval.unit,
                              );
                              setIntervalDraft(String(splitSyncInterval(nextSecs).value));
                              void onUpdateSettings({ autoSyncIntervalSecs: nextSecs });
                            }}
                          />
                          <select
                            className="aui-input sync-interval-unit"
                            aria-label="Sync interval unit"
                            value={interval.unit}
                            onChange={(e) => {
                              const unit = e.target.value as SyncIntervalUnit;
                              const adjusted =
                                unit === "hours"
                                  ? Math.min(24, Math.max(1, Math.round(interval.value / 60) || 1))
                                  : interval.value * 60;
                              void onUpdateSettings({
                                autoSyncIntervalSecs: combineSyncInterval(true, adjusted, unit),
                              });
                            }}
                          >
                            <option value="minutes">Minutes</option>
                            <option value="hours">Hours</option>
                          </select>
                        </div>
                      </div>
                    )}

                    <div className="settings-row">
                      <div className="settings-row-info">
                        <div className="settings-row-title">Version Conflict Strategy</div>
                        <div className="settings-row-desc">{activeStrategy?.description}</div>
                      </div>
                      <div className="segmented" role="group" aria-label="Sync conflict strategy">
                        {SYNC_STRATEGY_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`segmented-btn ${strategy === opt.id ? "is-active" : ""}`}
                            onClick={() => void onUpdateSettings({ syncConflictStrategy: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                );
              })()}

              {GITHUB_BROWSER_SIGN_IN_ENABLED && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">GitHub OAuth App Client ID (Optional)</div>
                    <div className="settings-row-desc">
                      Enables 1-click browser Device Flow sign-in. Create a free GitHub OAuth App
                      with Device Flow enabled and paste its public Client ID here.
                    </div>
                  </div>
                  <input
                    className="aui-input"
                    style={{ width: 220, fontFamily: "var(--aui-font-mono)" }}
                    placeholder="Ov23li..."
                    value={settings.githubClientId}
                    onChange={(e) => void onUpdateSettings({ githubClientId: e.target.value })}
                  />
                </div>
              )}
            </div>
          )}

          {activeSection === "updates" && <UpdatesCard />}
        </div>
      </div>
    </div>
  );
}
