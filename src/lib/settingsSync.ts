import type {
  AppSettings,
  CloseBehavior,
  EditorMode,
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
    label: "Minimize to tray",
    description: "Keeps Dev-RBox running in the system tray for instant reopen.",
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

export type SettingsRestoreGroup = "appearance" | "bookmarks" | "workspace" | "syncOptions";

export interface SettingsRestoreSelection {
  appearance: boolean;
  bookmarks: boolean;
  workspace: boolean;
  syncOptions: boolean;
}

export const SETTINGS_RESTORE_GROUPS: readonly {
  id: SettingsRestoreGroup;
  label: string;
  description: string;
}[] = [
  { id: "appearance", label: "Appearance", description: "Theme, editor mode, font size" },
  { id: "bookmarks", label: "Folder Bookmarks", description: "Pinned cross-OS folders" },
  { id: "workspace", label: "Workspace", description: "Default editor command & tray behavior" },
  { id: "syncOptions", label: "Sync Options", description: "Auto-sync & OAuth Client ID" },
] as const;

export function defaultRestoreSelection(): SettingsRestoreSelection {
  return {
    appearance: true,
    bookmarks: true,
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

  if (selection.bookmarks) {
    next.bookmarks = incoming.bookmarks;
  }

  if (selection.workspace) {
    next.defaultEditor = incoming.defaultEditor;
    next.minimizeToTray = incoming.minimizeToTray;
    next.closeBehavior = resolveCloseBehavior(incoming);
  }

  if (selection.syncOptions) {
    next.autoSyncOnStart = incoming.autoSyncOnStart;
    next.autoSyncIntervalSecs = incoming.autoSyncIntervalSecs;
    next.syncConflictStrategy = resolveSyncStrategy(incoming);
    if (incoming.githubClientId.trim()) {
      next.githubClientId = incoming.githubClientId;
    }
  }

  // Always preserve machine-local vault path
  next.vaultPath = current.vaultPath;
  return next;
}

const VALID_THEMES = new Set<string>(["dark", "light", "ocean", "forest", "paper"]);
const VALID_MODES = new Set<string>(["edit", "split", "preview"]);

export function parseImportedSettings(raw: string): AppSettings | null {
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const theme: ThemeMode =
      typeof parsed.theme === "string" && VALID_THEMES.has(parsed.theme)
        ? (parsed.theme as ThemeMode)
        : "dark";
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
      defaultEditor:
        typeof parsed.defaultEditor === "string" && parsed.defaultEditor.trim()
          ? parsed.defaultEditor.trim()
          : "code",
      vaultPath: null,
      minimizeToTray: Boolean(parsed.minimizeToTray),
      closeBehavior: resolveCloseBehavior({
        closeBehavior: parsed.closeBehavior,
        minimizeToTray: Boolean(parsed.minimizeToTray),
      }),
      autoSyncOnStart: Boolean(parsed.autoSyncOnStart),
      autoSyncIntervalSecs:
        typeof parsed.autoSyncIntervalSecs === "number" && parsed.autoSyncIntervalSecs >= 0
          ? parsed.autoSyncIntervalSecs
          : 0,
      syncConflictStrategy: resolveSyncStrategy({
        syncConflictStrategy: parsed.syncConflictStrategy,
      }),
      githubClientId: typeof parsed.githubClientId === "string" ? parsed.githubClientId : "",
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
    };
  } catch {
    return null;
  }
}

export function serializeExportableSettings(settings: AppSettings): string {
  return JSON.stringify({ ...settings, vaultPath: null }, null, 2);
}
