import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl as openerOpenUrl } from "@tauri-apps/plugin-opener";
import type {
  AppSettings,
  ConflictResolution,
  DeviceCodeStart,
  DevicePollResult,
  FolderBookmark,
  FolderBookmarkStatus,
  GitHubRepo,
  GitHubUser,
  NoteDocument,
  SyncRepoTarget,
  SyncReport,
  SyncStatusSummary,
  VaultEntry,
} from "../types";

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
  revealNoteInOs: (path: string) => invoke<void>("reveal_note_in_os", { path }),

  // Settings
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    invoke<AppSettings>("save_settings", { settings }),

  // OS Folder Navigation
  openFolderInExplorer: (path: string) =>
    invoke<void>("open_folder_in_explorer", { path }),
  openFolderInTerminal: (path: string) =>
    invoke<void>("open_folder_in_terminal", { path }),
  openFolderInEditor: (path: string, editorCmd: string) =>
    invoke<void>("open_folder_in_editor", { path, editorCmd }),
  checkBookmarkPaths: (bookmarks: FolderBookmark[]) =>
    invoke<FolderBookmarkStatus[]>("check_bookmark_paths", { bookmarks }),

  // Native Dialog & External URLs
  pickFolder: async (title = "Select Folder"): Promise<string | null> => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title,
    });
    return typeof selected === "string" ? selected : null;
  },
  openExternalUrl: (url: string) => openerOpenUrl(url),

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
