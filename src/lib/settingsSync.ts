import { isThemeMode } from "./appearance";
import type {
  AppSettings,
  CloseBehavior,
  DesktopPreferences,
  EditorMode,
  OsKind,
  SyncConflictStrategy,
  ThemeMode,
} from "../types";

export type SyncIntervalUnit = "minutes" | "hours";

export const SYNC_STRATEGY_OPTIONS: readonly {
  id: SyncConflictStrategy;
  label: string;
  description: string;
}[] = [
  {
    id: "ask",
    label: "Ask on conflict",
    description: "Prompts you to choose Local, Cloud, or Keep Both whenever a file diverges.",
  },
  {
    id: "preferLocal",
    label: "Always use local",
    description: "Treats this device as the latest version when both sides changed.",
  },
  {
    id: "preferRemote",
    label: "Always use cloud",
    description: "Treats GitHub as the latest version when both sides changed.",
  },
] as const;

export function resolveSyncStrategy(
  settings: Pick<AppSettings, "syncConflictStrategy">,
): SyncConflictStrategy {
  if (
    settings.syncConflictStrategy === "preferLocal" ||
    settings.syncConflictStrategy === "preferRemote" ||
    settings.syncConflictStrategy === "ask"
  ) {
    return settings.syncConflictStrategy;
  }
  return "ask";
}

export function splitSyncInterval(secs: number): {
  enabled: boolean;
  value: number;
  unit: SyncIntervalUnit;
} {
  if (!Number.isFinite(secs) || secs <= 0) {
    return { enabled: false, value: 15, unit: "minutes" };
  }
  const rounded = Math.max(60, Math.round(secs));
  if (rounded >= 3600 && rounded % 3600 === 0) {
    return { enabled: true, value: Math.min(24, rounded / 3600), unit: "hours" };
  }
  return {
    enabled: true,
    value: Math.min(1440, Math.max(1, Math.round(rounded / 60))),
    unit: "minutes",
  };
}

export function combineSyncInterval(
  enabled: boolean,
  value: number,
  unit: SyncIntervalUnit,
): number {
  if (!enabled) return 0;
  const safe = Number.isFinite(value) ? Math.round(value) : 15;
  if (unit === "hours") {
    return Math.min(24, Math.max(1, safe)) * 3600;
  }
  return Math.min(1440, Math.max(1, safe)) * 60;
}

export function formatSyncInterval(secs: number): string {
  const { enabled, value, unit } = splitSyncInterval(secs);
  if (!enabled) return "Off";
  const label = value === 1 ? unit.slice(0, -1) : unit;
  return `Every ${value} ${label}`;
}

export const CLOSE_BEHAVIOR_OPTIONS: readonly {
  id: CloseBehavior;
  label: string;
  description: string;
}[] = [
  {
    id: "tray",
    label: "Close to system tray",
    description:
      "Hiding the window keeps Luremo running in the system tray (and keeps the desktop pill active).",
  },
  {
    id: "saveAndClose",
    label: "Save & close",
    description: "Prompts to save pending notes, settings, or unsynced changes before quitting.",
  },
  {
    id: "closeWithoutSaving",
    label: "Close without saving",
    description: "Closes the app immediately without flushing unsaved note drafts.",
  },
] as const;

export function resolveCloseBehavior(
  settings: Pick<AppSettings, "closeBehavior" | "minimizeToTray">,
): CloseBehavior {
  if (
    settings.closeBehavior === "tray" ||
    settings.closeBehavior === "saveAndClose" ||
    settings.closeBehavior === "closeWithoutSaving"
  ) {
    return settings.closeBehavior;
  }
  return settings.minimizeToTray ? "tray" : "saveAndClose";
}

export function resolveRestoreNoteTabs(settings: Pick<AppSettings, "restoreNoteTabs">): boolean {
  return settings.restoreNoteTabs !== false;
}

export type SettingsRestoreGroup = "appearance" | "workspace" | "syncOptions";

export interface SettingsRestoreSelection {
  appearance: boolean;
  workspace: boolean;
  syncOptions: boolean;
}

export const SETTINGS_RESTORE_GROUPS: readonly {
  id: SettingsRestoreGroup;
  label: string;
  description: string;
}[] = [
  { id: "appearance", label: "Appearance", description: "Theme, editor mode, font size" },
  {
    id: "workspace",
    label: "Workspace",
    description: "Tray, close behavior & restore note tabs",
  },
  { id: "syncOptions", label: "Sync Options", description: "Auto-sync & OAuth Client ID" },
] as const;

export function defaultRestoreSelection(): SettingsRestoreSelection {
  return {
    appearance: true,
    workspace: true,
    syncOptions: false,
  };
}

export function mergeSelectedSettings(
  current: AppSettings,
  incoming: AppSettings,
  selection: SettingsRestoreSelection,
): AppSettings {
  const next: AppSettings = { ...current };

  if (selection.appearance) {
    next.theme = incoming.theme;
    next.editorMode = incoming.editorMode;
    next.fontSize = incoming.fontSize;
  }

  if (selection.workspace) {
    next.minimizeToTray = incoming.minimizeToTray;
    next.closeBehavior = resolveCloseBehavior(incoming);
    next.restoreNoteTabs = resolveRestoreNoteTabs(incoming);
  }

  if (selection.syncOptions) {
    next.autoSyncOnStart = incoming.autoSyncOnStart;
    next.autoSyncIntervalSecs = incoming.autoSyncIntervalSecs;
    // Keep security-relevant local sync/OAuth preferences unchanged unless already unset
    if (!current.githubClientId.trim() && incoming.githubClientId.trim()) {
      next.githubClientId = incoming.githubClientId;
    }
  }

  // Always preserve machine-local vault path
  next.vaultPath = current.vaultPath;
  return next;
}

const VALID_MODES = new Set<string>(["edit", "split", "preview"]);

export function parseImportedSettings(raw: string): AppSettings | null {
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const theme: ThemeMode = isThemeMode(parsed.theme) ? parsed.theme : "dark";
    const editorMode: EditorMode =
      typeof parsed.editorMode === "string" && VALID_MODES.has(parsed.editorMode)
        ? (parsed.editorMode as EditorMode)
        : "split";
    return {
      theme,
      editorMode,
      fontSize:
        typeof parsed.fontSize === "number" && parsed.fontSize >= 10 && parsed.fontSize <= 28
          ? Math.round(parsed.fontSize)
          : 15,
      vaultPath: null,
      minimizeToTray: Boolean(parsed.minimizeToTray),
      closeBehavior: resolveCloseBehavior({
        closeBehavior: parsed.closeBehavior,
        minimizeToTray: Boolean(parsed.minimizeToTray),
      }),
      restoreNoteTabs:
        typeof parsed.restoreNoteTabs === "boolean" ? parsed.restoreNoteTabs : true,
      autoSyncOnStart: Boolean(parsed.autoSyncOnStart),
      autoSyncIntervalSecs:
        typeof parsed.autoSyncIntervalSecs === "number" &&
        Number.isFinite(parsed.autoSyncIntervalSecs) &&
        parsed.autoSyncIntervalSecs >= 0
          ? Math.min(86400, Math.round(parsed.autoSyncIntervalSecs))
          : 0,
      syncConflictStrategy: resolveSyncStrategy({
        syncConflictStrategy: parsed.syncConflictStrategy,
      }),
      githubClientId: typeof parsed.githubClientId === "string" ? parsed.githubClientId : "",
    };
  } catch {
    return null;
  }
}

export function serializeExportableSettings(settings: AppSettings): string {
  return JSON.stringify({ ...settings, vaultPath: null }, null, 2);
}

export function desktopPreferencesRepoPath(os: OsKind): string {
  return `settings/desktop-preferences.${os}.json`;
}

export function osKindLabel(os: OsKind): string {
  if (os === "macos") return "macOS";
  if (os === "linux") return "Linux";
  return "Windows";
}

export function detectClientOsKind(
  userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "",
): OsKind {
  const ua = userAgent.toLowerCase();
  if (ua.includes("mac os") || ua.includes("macintosh")) return "macos";
  if (ua.includes("linux") && !ua.includes("android")) return "linux";
  return "windows";
}

export function isDesktopPreferencesRepoPath(path: string): boolean {
  return (
    path === "settings/desktop-preferences.windows.json" ||
    path === "settings/desktop-preferences.macos.json" ||
    path === "settings/desktop-preferences.linux.json"
  );
}

export function summarizeDesktopPreferences(prefs: DesktopPreferences | null | undefined): string[] {
  if (!prefs) return [];
  const tags: string[] = [];
  if (prefs.pill) {
    tags.push(`Pill: ${prefs.pill.enabled ? prefs.pill.style : "off"}`);
  }
  if (typeof prefs.opacity === "number" && Number.isFinite(prefs.opacity)) {
    tags.push(`Opacity: ${Math.round(prefs.opacity * 100)}%`);
  }
  if (prefs.backdrop) {
    tags.push(
      prefs.backdrop.animation !== "none"
        ? `Backdrop: ${prefs.backdrop.animation}`
        : "Backdrop: static",
    );
  }
  if (prefs.look) {
    tags.push(`Radius: ${prefs.look.radius}`);
  }
  if (typeof prefs.zoom === "number" && Number.isFinite(prefs.zoom)) {
    tags.push(`Zoom: ${Math.round(prefs.zoom * 100)}%`);
  }
  return tags;
}
