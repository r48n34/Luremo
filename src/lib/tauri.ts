import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl as openerOpenUrl } from "@tauri-apps/plugin-opener";
import type {
  AppSettings,
  ConflictResolution,
  DeviceCodeStart,
  DevicePollResult,
  GitBranchInfo,
  GitCommitInfo,
  GitHubRepo,
  GitHubUser,
  CommitSettingsPreview,
  NoteDocument,
  NoteSearchRequest,
  NoteSearchResult,
  PillAiUsageSummary,
  PillConfig,
  PillWeatherSnapshot,
  SyncRepoTarget,
  SyncReport,
  SyncStatusSummary,
  VaultEntry,
} from "../types";

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export const api = {
  // Vault & Notes
  getVaultTree: () => invoke<VaultEntry[]>("get_vault_tree"),
  readNote: (path: string) => invoke<NoteDocument>("read_note", { path }),
  saveNote: (path: string, content: string) =>
    invoke<NoteDocument>("save_note", { path, content }),
  createNote: (path: string, content?: string) =>
    invoke<NoteDocument>("create_note", { path, content: content ?? null }),
  createNoteFolder: (path: string) => invoke<string>("create_note_folder", { path }),
  renameNoteEntry: (oldPath: string, newPath: string) =>
    invoke<string>("rename_note_entry", { oldPath, newPath }),
  deleteNoteEntry: (path: string) => invoke<void>("delete_note_entry", { path }),
  searchNotes: (request: NoteSearchRequest) =>
    invoke<NoteSearchResult[]>("search_notes", { request }),
  revealNoteInOs: (path: string) => invoke<void>("reveal_note_in_os", { path }),
  openNoteWindow: (path: string, x?: number, y?: number) =>
    invoke<void>("open_note_window", { path, x: x ?? null, y: y ?? null }),
  confirmExitApp: () => invoke<void>("confirm_exit_app"),

  // Settings & Synced Terminal Profiles (local directories stay excluded)
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    invoke<AppSettings>("save_settings", { settings }),
  getTerminalProfiles: () => invoke<unknown[] | null>("get_terminal_profiles"),
  saveTerminalProfiles: (profiles: unknown[]) =>
    invoke<unknown[]>("save_terminal_profiles", { profiles }),

  // Startup & Desktop Pill
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<boolean>("set_autostart", { enabled }),
  getPillConfig: () => invoke<PillConfig>("get_pill_config"),
  savePillConfig: (config: PillConfig) => invoke<PillConfig>("save_pill_config", { config }),
  resetPillPosition: () => invoke<PillConfig>("reset_pill_position"),
  getPillPanelPlacement: (panelHeight: number) =>
    invoke<"above" | "below">("get_pill_panel_placement", { panelHeight }),
  resizePillWindow: (width: number, height: number, anchor: "top" | "bottom" | "center" = "center") =>
    invoke<void>("resize_pill_window", { width, height, anchor }),
  dragPillWindow: (offsetX: number, offsetY: number, width?: number, height?: number) =>
    invoke<void>("drag_pill_window", {
      offsetX,
      offsetY,
      width: width ?? null,
      height: height ?? null,
    }),
  endPillDrag: (offsetX?: number, offsetY?: number) =>
    invoke<void>("end_pill_drag", {
      offsetX: offsetX ?? null,
      offsetY: offsetY ?? null,
    }),
  getPillWeather: () => invoke<PillWeatherSnapshot>("get_pill_weather"),
  refreshPillWeather: () => invoke<PillWeatherSnapshot>("refresh_pill_weather"),
  publishAiUsageSummary: (summary: PillAiUsageSummary | null) =>
    invoke<void>("publish_ai_usage_summary", { summary }),
  getAiUsageSummary: () => invoke<PillAiUsageSummary | null>("get_ai_usage_summary"),
  openMainWindow: (view?: string) => invoke<void>("open_main_window", { view: view ?? null }),
  showPillContextMenu: () => invoke<void>("show_pill_context_menu"),
  setWindowZoom: (scaleFactor: number) => invoke<void>("set_window_zoom", { scaleFactor }),

  // File Manager & Code IDEs
  openFolderInExplorer: (path: string) =>
    invoke<void>("open_folder_in_explorer", { path }),
  detectInstalledIdes: () =>
    invoke<{ name: string; command: string }[]>("detect_installed_ides"),
  openFolderInIde: (folder: string, command: string, args?: string) =>
    invoke<void>("open_folder_in_ide", {
      folder,
      command,
      args: args?.trim() ? args : null,
    }),
  openExternalTerminal: (path: string, shell?: string) =>
    invoke<void>("open_external_terminal", {
      path,
      shell: shell?.trim() ? shell : null,
    }),

  // Native Dialog & External URLs
  pickFolder: async (title = "Select Folder"): Promise<string | null> => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },
  pickExecutable: async (title = "Select IDE Executable"): Promise<string | null> => {
    const selected = await openDialog({
      directory: false,
      multiple: false,
      title,
      filters: [
        { name: "Applications", extensions: ["exe", "cmd", "bat", "app"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },
  openExternalUrl: async (url: string) => {
    if (!isSafeHttpUrl(url)) {
      throw new Error("Blocked non-HTTP(S) URL.");
    }
    return openerOpenUrl(url.trim());
  },

  // GitHub Auth & Sync
  githubDeviceFlowStart: (clientId: string) =>
    invoke<DeviceCodeStart>("github_device_flow_start", { clientId }),
  githubDeviceFlowPoll: (clientId: string, deviceCode: string) =>
    invoke<DevicePollResult>("github_device_flow_poll", { clientId, deviceCode }),
  githubLoginWithToken: (token: string) =>
    invoke<GitHubUser>("github_login_with_token", { token }),
  githubLogout: () => invoke<void>("github_logout"),
  githubListRepos: () => invoke<GitHubRepo[]>("github_list_repos"),
  githubCreateSyncRepo: (name: string, isPrivate: boolean, description?: string) =>
    invoke<SyncRepoTarget>("github_create_sync_repo", {
      name,
      isPrivate,
      description: description ?? null,
    }),
  githubSelectSyncRepo: (target: SyncRepoTarget) =>
    invoke<SyncRepoTarget>("github_select_sync_repo", { target }),
  githubListBranches: () => invoke<GitBranchInfo[]>("github_list_branches"),
  githubListCommits: (branch?: string) =>
    invoke<GitCommitInfo[]>("github_list_commits", { branch: branch ?? null }),
  githubPreviewCommitSettings: (commitSha: string) =>
    invoke<CommitSettingsPreview>("github_preview_commit_settings", { commitSha }),
  githubPushSettingsNow: () => invoke<string>("github_push_settings_now"),
  syncNow: () => invoke<SyncReport>("sync_now"),
  resolveSyncConflict: (
    repoPath: string,
    resolution: ConflictResolution,
    remoteContent: string
  ) =>
    invoke<void>("resolve_sync_conflict", {
      repoPath,
      resolution,
      remoteContent,
    }),
  getSyncStatus: () => invoke<SyncStatusSummary>("get_sync_status"),
};
