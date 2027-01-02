import { projectIndex } from "./projectIndex";
import { invoke } from "@tauri-apps/api/core";
import type { PortSnapshot } from "./preferences";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl as openerOpenUrl } from "@tauri-apps/plugin-opener";
import type {
  ApiSendRequest,
  ApiSendResponse,
  ApiWorkspace,
  AppBackgroundImage,
  AppSettings,
  DesktopPreferences,
  ArchiveCreateRequest,
  ArchiveExtractRequest,
  ArchiveInspectResult,
  ArchiveOperationResult,
  AudioExtractRequest,
  AudioRuntimeStatus,
  ClipboardEntry,
  ConflictItem,
  ConflictResolution,
  ContextMenuStatus,
  CursorPixelSample,
  DeviceCodeStart,
  DevicePollResult,
  EnvComparison,
  ExtractPaletteRequest,
  ExtractedSwatch,
  GifBatchResult,
  GifConvertRequest,
  GifItemResult,
  GifMediaInfo,
  GifVideoSessionStartRequest,
  GitBranchInfo,
  GitCommitInfo,
  GitHubRepo,
  GitHubUser,
  ImageConvertRequest,
  ImageEditorExportRequest,
  ImageEditorExportResult,
  ImageEditorSource,
  ImageMetadataReport,
  ImageOptimizeBatchRequest,
  ImageOptimizePreviewRequest,
  ImageOptimizePreviewResult,
  OptimizerBatchResult,
  VaultDecryptRequest,
  VaultEncryptRequest,
  VaultFileInfo,
  MediaBatchResult,
  MediaFileInfo,
  MediaKind,
  CommitSettingsPreview,
  NoteDocument,
  NoteSearchRequest,
  NoteSearchResult,
  PdfCompressRequest,
  PdfDecryptRequest,
  PdfEncryptRequest,
  PdfExportPagesRequest,
  PdfFileInfo,
  PdfImagesRequest,
  PdfMergeRequest,
  PdfMetadataRequest,
  PdfOperationResult,
  PdfOrganizeRequest,
  PdfSaveTextRequest,
  PdfSplitRequest,
  PdfStampRequest,
  PillAiUsageSummary,
  PillConfig,
  PillNoticeEvent,
  ProjectFileEntry,
  ProjectFilePreview,
  GitBranchEntry,
  GitChangedFile,
  GitCommitEntry,
  GitCommitFile,
  GitFileDiff,
  GitFileStatus,
  GitImageDiff,
  GitRepoOverview,
  GitRepoSummary,
  GitStashEntry,
  GitUndoResult,
  GitWorkspaceSnapshot,
  ProjectGitBlameLine,
  ProjectGlobalSearchRequest,
  ProjectGlobalSearchResult,
  ProjectMediaPreview,
  ProjectTextMatch,
  QrBatchRequest,
  QrBatchResult,
  QrDecodedItem,
  QrGenerateRequest,
  QrGenerateResult,
  RecordingFileResult,
  RecordingStartRequest,
  RecordingStartResponse,
  ActiveRecorderSessionInfo,
  ScreenRecordFormat,
  ScreenRecorderSettings,
  ScreenRecordingItem,
  HotkeyStatus,
  PinnedScreenshotPayload,
  ScreenshotCaptureResult,
  ScreenshotConfig,
  ScreenshotFormat,
  ScreenshotHistoryItem,
  ScreenshotMode,
  ScreenshotToastPayload,
  SyncRepoTarget,
  SyncReport,
  SyncStatusSummary,
  UpdateCheckResult,
  UpdaterInfo,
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
  getVaultDir: () => invoke<string>("get_vault_dir"),
  getVaultTree: () => invoke<VaultEntry[]>("get_vault_tree"),
  readNote: (path: string) => invoke<NoteDocument>("read_note", { path }),
  saveNote: (path: string, content: string, expectedVersion?: string) =>
    invoke<NoteDocument>("save_note", { path, content, expectedVersion }),
  syncNoteDraft: (path: string, content: string, baseVersion: string, dirty: boolean) =>
    invoke<import("../types").NoteDraftEvent>("sync_note_draft", {
      path,
      content,
      baseVersion,
      dirty,
    }),
  getLiveNoteDraft: (path: string) =>
    invoke<import("../types").NoteDraftEvent | null>("get_live_note_draft", { path }),
  markNoteDirty: (path: string, dirty: boolean) => {
    void invoke("note_dirty", { path, dirty }).catch(console.error);
  },
  createNote: (path: string, content?: string) =>
    invoke<NoteDocument>("create_note", { path, content: content ?? null }),
  createNoteFolder: (path: string) => invoke<string>("create_note_folder", { path }),
  renameNoteEntry: (oldPath: string, newPath: string) =>
    invoke<string>("rename_note_entry", { oldPath, newPath }),
  deleteNoteEntry: (path: string) => invoke<void>("delete_note_entry", { path }),
  searchNotes: (request: NoteSearchRequest) =>
    invoke<NoteSearchResult[]>("search_notes", { request }),
  revealNoteInOs: (path: string) => invoke<void>("reveal_note_in_os", { path }),
  exportNotePdf: (html: string, outputPath: string) =>
    invoke<string>("export_note_pdf", { request: { html, outputPath } }),
  exportNoteTxt: (text: string, outputPath: string) =>
    invoke<string>("export_note_txt", { request: { text, outputPath } }),
  exportNoteDocx: (title: string, markdown: string, outputPath: string) =>
    invoke<string>("export_note_docx", { request: { title, markdown, outputPath } }),
  openNoteWindow: (path: string, x?: number, y?: number) =>
    invoke<void>("open_note_window", { path, x: x ?? null, y: y ?? null }),
  openCodeEditorWindow: (root: string) => invoke<void>("open_code_editor_window", { root }),
  openMainTerminalForRoot: (root: string) => invoke<void>("open_main_terminal_for_root", { root }),
  consumePendingTerminalFocus: () => invoke<string | null>("consume_pending_terminal_focus"),
  getContextMenuStatus: () => invoke<ContextMenuStatus>("get_context_menu_status"),
  setClassicContextMenu: (enabled: boolean) =>
    invoke<ContextMenuStatus>("set_classic_context_menu", { enabled }),
  setFileContextMenu: (enabled: boolean) =>
    invoke<ContextMenuStatus>("set_file_context_menu", { enabled }),
  registerModernContextMenu: () => invoke<ContextMenuStatus>("register_modern_context_menu"),
  unregisterModernContextMenu: () => invoke<ContextMenuStatus>("unregister_modern_context_menu"),
  confirmExitApp: () => invoke<void>("confirm_exit_app"),

  // Settings & Synced Terminal Profiles (local directories stay excluded)
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) => invoke<AppSettings>("save_settings", { settings }),
  getDesktopPreferences: () => invoke<DesktopPreferences>("get_desktop_preferences"),
  saveDesktopPreferences: (preferences: DesktopPreferences) =>
    invoke<DesktopPreferences>("save_desktop_preferences", { preferences }),
  getTerminalProfiles: () => invoke<unknown[] | null>("get_terminal_profiles"),
  saveTerminalProfiles: (profiles: unknown[]) =>
    invoke<unknown[]>("save_terminal_profiles", { profiles }),
  getBookmarks: () => invoke<unknown[] | null>("get_bookmarks"),
  saveBookmarks: (bookmarks: unknown[]) => invoke<unknown[]>("save_bookmarks", { bookmarks }),
  fetchBookmarkTitle: (url: string) => invoke<string>("fetch_bookmark_title", { url }),

  // Startup & Desktop Pill
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<boolean>("set_autostart", { enabled }),
  getPillConfig: () => invoke<PillConfig>("get_pill_config"),
  savePillConfig: (config: PillConfig) => invoke<PillConfig>("save_pill_config", { config }),
  setPillShowTopApps: (showTopApps: boolean) =>
    invoke<PillConfig>("set_pill_show_top_apps", { showTopApps }),
  resetPillPosition: () => invoke<PillConfig>("reset_pill_position"),
  snapPillPosition: (dock: import("../types").PillDockPreset) =>
    invoke<PillConfig>("snap_pill_position", { dock }),
  setPillPanelVisible: (visible: boolean, vertical: boolean) =>
    invoke<void>("set_pill_panel_visible", { visible, vertical }),
  resizePillWindow: (width: number, height: number) =>
    invoke<void>("resize_pill_window", { width, height }),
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
  getPillMedia: () => invoke<import("../types").PillMediaSnapshot>("get_pill_media"),
  pillMediaControl: (action: import("../types").PillMediaControlAction) =>
    invoke<import("../types").PillMediaSnapshot>("pill_media_control", { action }),
  pillMediaSeek: (positionMs: number) =>
    invoke<import("../types").PillMediaSnapshot>("pill_media_seek", { positionMs }),
  pillOutputVolume: ({ level, muted }: { level?: number; muted?: boolean }) =>
    invoke<[number, boolean]>("pill_output_volume", { level: level ?? null, muted: muted ?? null }),
  publishAiUsageSummary: (summary: PillAiUsageSummary | null) =>
    invoke<void>("publish_ai_usage_summary", { summary }),
  getAiUsageSummary: () => invoke<PillAiUsageSummary | null>("get_ai_usage_summary"),
  getPillPanelSnapshot: (pinnedNotes: Record<string, string[]>) =>
    invoke<import("../types").PillPanelSnapshot>("get_pill_panel_snapshot", { pinnedNotes }),
  emitPillNotice: (notice: PillNoticeEvent) => invoke<void>("emit_pill_notice", { notice }),
  sendOsNotification: (title: string, body: string) =>
    invoke<void>("send_os_notification", { title, body }),
  openMainWindow: (view?: string) => invoke<void>("open_main_window", { view: view ?? null }),
  showPillContextMenu: () => invoke<void>("show_pill_context_menu"),
  setWindowZoom: (scaleFactor: number) => invoke<void>("set_window_zoom", { scaleFactor }),
  getAppBackgroundImage: () => invoke<AppBackgroundImage | null>("get_app_background_image"),
  saveAppBackgroundImageFromPath: (path: string) =>
    invoke<AppBackgroundImage>("save_app_background_image_from_path", { path }),
  saveAppBackgroundImageBytes: (fileName: string, dataBase64: string) =>
    invoke<AppBackgroundImage>("save_app_background_image_bytes", { fileName, dataBase64 }),
  clearAppBackgroundImage: () => invoke<void>("clear_app_background_image"),
  setWindowGlass: (enabled: boolean) => invoke<void>("set_window_glass", { enabled }),
  setWindowRadius: (radius: string, glass: boolean) =>
    invoke<void>("set_window_radius", { radius, glass }),

  // Read-only Project File Browser & .env Diff
  listProjectDir: (root: string, relDir: string, includeIgnored = false) =>
    invoke<ProjectFileEntry[]>("list_project_dir", { root, relDir, includeIgnored }),
  listProjectFilesIndex: (root: string) => invoke<string[]>("list_project_files_index", { root }),
  readProjectFilePreview: (root: string, relPath: string) =>
    invoke<ProjectFilePreview>("read_project_file_preview", { root, relPath }),
  readProjectMediaPreview: (root: string, relPath: string) =>
    invoke<ProjectMediaPreview>("read_project_media_preview", { root, relPath }),
  revealProjectEntryInOs: (root: string, relPath: string) =>
    invoke<void>("reveal_project_entry_in_os", { root, relPath }),
  deleteProjectEntry: (root: string, relPath: string) =>
    invoke<void>("delete_project_entry", { root, relPath }),
  compareEnvFiles: (root: string, envRel: string, exampleRel: string) =>
    invoke<EnvComparison>("compare_env_files", { root, envRel, exampleRel }),
  searchProjectText: (root: string, query: string, matchCase = false, maxResults = 200) =>
    invoke<ProjectTextMatch[]>("search_project_text", { root, query, matchCase, maxResults }),
  searchProjectGlobal: (request: ProjectGlobalSearchRequest) =>
    invoke<ProjectGlobalSearchResult>("search_project_global", { request }),
  getProjectGitBlameLine: (root: string, relPath: string, line: number) =>
    invoke<ProjectGitBlameLine | null>("get_project_git_blame_line", { root, relPath, line }),

  // Dedicated Git Pane (GitHub Desktop-style)
  openGitWindow: (root: string, roots?: string[]) =>
    invoke<void>("open_git_window", { root, roots: roots ?? null }),
  gitInitRepo: (root: string) => invoke<void>("git_init_repo", { root }),
  gitInspectRepos: (roots: string[]) => invoke<GitRepoSummary[]>("git_inspect_repos", { roots }),
  gitWorkspaceSnapshot: (root: string, historyLimit = 50) =>
    invoke<GitWorkspaceSnapshot>("git_workspace_snapshot", { root, historyLimit }),
  gitRepoOverview: (root: string) => invoke<GitRepoOverview>("git_repo_overview", { root }),
  gitStatus: (root: string) => invoke<GitChangedFile[]>("git_status", { root }),
  gitWorkingDiff: (root: string, relPath: string, ignoreWhitespace = false) =>
    invoke<GitFileDiff>("git_working_diff", { root, relPath, ignoreWhitespace }),
  gitImageDiff: (
    root: string,
    relPath: string,
    commitSha?: string | null,
    oldPath?: string | null,
  ) =>
    invoke<GitImageDiff>("git_image_diff", {
      root,
      relPath,
      commitSha: commitSha ?? null,
      oldPath: oldPath ?? null,
    }),
  gitSetFilesStaged: (root: string, paths: string[], staged: boolean) =>
    invoke<void>("git_set_files_staged", { root, paths, staged }),
  gitApplyPatch: (root: string, patch: string, cached: boolean, reverse: boolean) =>
    invoke<void>("git_apply_patch", { root, patch, cached, reverse }),
  gitDiscardFiles: (root: string, paths: string[]) =>
    invoke<void>("git_discard_files", { root, paths }),
  gitIgnorePattern: (root: string, pattern: string) =>
    invoke<void>("git_ignore_pattern", { root, pattern }),
  gitCommit: (root: string, summary: string, description: string, amend = false) =>
    invoke<string>("git_commit", { root, summary, description, amend }),
  gitUndoLastCommit: (root: string) => invoke<GitUndoResult>("git_undo_last_commit", { root }),
  gitHistory: (root: string, limit = 50, skip = 0) =>
    invoke<GitCommitEntry[]>("git_history", { root, limit, skip }),
  gitCommitFiles: (root: string, sha: string) =>
    invoke<GitCommitFile[]>("git_commit_files", { root, sha }),
  gitCommitFileDiff: (
    root: string,
    sha: string,
    relPath: string,
    ignoreWhitespace = false,
    status?: GitFileStatus | null,
    oldPath?: string | null,
  ) =>
    invoke<GitFileDiff>("git_commit_file_diff", {
      root,
      sha,
      relPath,
      ignoreWhitespace,
      status: status ?? null,
      oldPath: oldPath ?? null,
    }),
  gitListBranches: (root: string) => invoke<GitBranchEntry[]>("git_list_branches", { root }),
  gitCheckoutBranch: (root: string, name: string, isRemote = false) =>
    invoke<void>("git_checkout_branch", { root, name, isRemote }),
  gitCreateBranch: (root: string, name: string, fromRef?: string | null) =>
    invoke<void>("git_create_branch", { root, name, fromRef: fromRef ?? null }),
  gitDeleteBranch: (root: string, name: string, force = false) =>
    invoke<void>("git_delete_branch", { root, name, force }),
  gitFetch: (root: string) => invoke<string>("git_fetch", { root }),
  gitPull: (root: string) => invoke<string>("git_pull", { root }),
  gitPush: (root: string, setUpstream = false) =>
    invoke<string>("git_push", { root, setUpstream }),
  gitStashList: (root: string) => invoke<GitStashEntry[]>("git_stash_list", { root }),
  gitStashPush: (root: string, message?: string | null, includeUntracked = true) =>
    invoke<void>("git_stash_push", {
      root,
      message: message ?? null,
      includeUntracked,
    }),
  gitStashApply: (root: string, index: number, pop = false) =>
    invoke<void>("git_stash_apply", { root, index, pop }),
  gitStashDrop: (root: string, index: number) =>
    invoke<void>("git_stash_drop", { root, index }),

  // Local-only Clipboard History
  getClipboardHistory: () => invoke<ClipboardEntry[]>("get_clipboard_history"),
  getClipboardPaused: () => invoke<boolean>("get_clipboard_paused"),
  setClipboardPaused: (paused: boolean) => invoke<boolean>("set_clipboard_paused", { paused }),
  setClipboardSecretMode: (mode: "skip" | "mask") =>
    invoke<string>("set_clipboard_secret_mode", { mode }),
  pinClipboardEntry: (id: string, pinned: boolean) =>
    invoke<void>("pin_clipboard_entry", { id, pinned }),
  deleteClipboardEntry: (id: string) => invoke<void>("delete_clipboard_entry", { id }),
  clearClipboardHistory: (keepPinned: boolean) =>
    invoke<void>("clear_clipboard_history", { keepPinned }),
  copyClipboardEntry: (id: string) => invoke<void>("copy_clipboard_entry", { id }),

  // Global Scratchpad
  toggleScratchpadWindow: () => invoke<boolean>("toggle_scratchpad_window"),
  readScratchpad: () => invoke<string>("read_scratchpad"),
  saveScratchpad: (content: string) => invoke<void>("save_scratchpad", { content }),
  setScratchpadPin: (pinned: boolean) => invoke<void>("set_scratchpad_pin", { pinned }),
  sendScratchpadToVault: (title: string, content: string) =>
    invoke<NoteDocument>("send_scratchpad_to_vault", { title, content }),
  getScratchpadShortcutStatus: () =>
    invoke<[string | null, string | null]>("get_scratchpad_shortcut_status"),
  setScratchpadShortcut: (shortcut: string) =>
    invoke<string>("set_scratchpad_shortcut", { shortcut }),

  // Multimedia (Rust runtime)
  probeMediaFiles: (paths: string[], kind: MediaKind) =>
    invoke<MediaFileInfo[]>("probe_media_files", {
      paths,
      kind,
    }),
  getDefaultMediaOutputDir: () => invoke<string | null>("get_default_media_output_dir"),
  checkAudioRuntime: () => invoke<AudioRuntimeStatus>("check_audio_runtime"),
  convertImages: (request: ImageConvertRequest) =>
    invoke<MediaBatchResult>("convert_images", { request }),
  extractAudio: (request: AudioExtractRequest) =>
    invoke<MediaBatchResult>("extract_audio", { request }),
  cancelMediaJob: (jobId: string) => invoke<boolean>("cancel_media_job", { jobId }),
  startRecordingFile: (request: RecordingStartRequest) =>
    invoke<RecordingStartResponse>("start_recording_file", { request }),
  appendRecordingChunk: (id: string, dataBase64: string) =>
    invoke<number>("append_recording_chunk", { id, dataBase64 }),
  finishRecordingFile: (id: string, headerBase64?: string | null) =>
    invoke<RecordingFileResult>("finish_recording_file", {
      id,
      headerBase64: headerBase64 ?? null,
    }),
  discardRecordingFile: (id: string) => invoke<void>("discard_recording_file", { id }),
  revealMediaInOs: (path: string) => invoke<void>("reveal_media_in_os", { path }),

  // GIF Studio (pure Rust + WebView2 video frame stream)
  probeGifMedia: (paths: string[]) => invoke<GifMediaInfo[]>("probe_gif_media", { paths }),
  convertMediaToGif: (request: GifConvertRequest) =>
    invoke<GifBatchResult>("convert_media_to_gif", { request }),
  readMediaVideoBytes: (path: string) => invoke<ArrayBuffer>("read_media_video_bytes", { path }),
  readGifPreviewBytes: (path: string) => invoke<ArrayBuffer>("read_gif_preview_bytes", { path }),
  gifVideoSessionStart: (request: GifVideoSessionStartRequest) =>
    invoke<string>("gif_video_session_start", { request }),
  gifVideoSessionPushFrame: (
    sessionId: string,
    delayMs: number,
    width: number,
    height: number,
    rgba: Uint8Array,
  ) =>
    invoke<number>("gif_video_session_push_frame", rgba, {
      headers: {
        "x-session-id": sessionId,
        "x-delay-ms": String(Math.round(delayMs)),
        "x-width": String(width),
        "x-height": String(height),
      },
    }),
  gifVideoSessionFinish: (sessionId: string, sourcePath: string) =>
    invoke<GifItemResult>("gif_video_session_finish", { sessionId, sourcePath }),
  gifVideoSessionCancel: (sessionId: string) =>
    invoke<boolean>("gif_video_session_cancel", { sessionId }),
  cancelGifJob: (jobId: string) => invoke<boolean>("cancel_gif_job", { jobId }),

  // Fast Image Editor (Rust runtime)
  loadImageEditorSource: (path: string) =>
    invoke<ImageEditorSource>("load_image_editor_source", { path }),
  loadImageEditorClipboard: () => invoke<ImageEditorSource>("load_image_editor_clipboard"),
  cleanupImageEditorTemp: (path: string) => invoke<void>("cleanup_image_editor_temp", { path }),
  exportEditedImage: (request: ImageEditorExportRequest) =>
    invoke<ImageEditorExportResult>("export_edited_image", { request }),

  // PDF Studio (Rust lopdf runtime)
  probePdfFiles: (paths: string[]) => invoke<PdfFileInfo[]>("probe_pdf_files", { paths }),
  readPdfForPreview: async (path: string) =>
    new Uint8Array(await invoke<ArrayBuffer>("read_pdf_for_preview", { path })),
  mergePdfs: (request: PdfMergeRequest) => invoke<PdfOperationResult>("merge_pdfs", { request }),
  splitPdf: (request: PdfSplitRequest) => invoke<PdfOperationResult>("split_pdf", { request }),
  organizePdf: (request: PdfOrganizeRequest) =>
    invoke<PdfOperationResult>("organize_pdf", { request }),
  imagesToPdf: (request: PdfImagesRequest) =>
    invoke<PdfOperationResult>("images_to_pdf", { request }),
  updatePdfMetadata: (request: PdfMetadataRequest) =>
    invoke<PdfOperationResult>("update_pdf_metadata", { request }),
  savePdfExportedPages: (request: PdfExportPagesRequest) =>
    invoke<PdfOperationResult>("save_pdf_exported_pages", { request }),
  savePdfExtractedText: (request: PdfSaveTextRequest) =>
    invoke<PdfOperationResult>("save_pdf_extracted_text", { request }),
  stampPdf: (request: PdfStampRequest) => invoke<PdfOperationResult>("stamp_pdf", { request }),
  compressPdfImages: (request: PdfCompressRequest) =>
    invoke<PdfOperationResult>("compress_pdf_images", { request }),
  encryptPdf: (request: PdfEncryptRequest) =>
    invoke<PdfOperationResult>("encrypt_pdf", { request }),
  decryptPdf: (request: PdfDecryptRequest) =>
    invoke<PdfOperationResult>("decrypt_pdf", { request }),
  cancelPdfJob: (jobId: string) => invoke<boolean>("cancel_pdf_job", { jobId }),

  // QR Studio (Rust qrcode + rqrr runtime)
  generateQrCode: (request: QrGenerateRequest) =>
    invoke<QrGenerateResult>("generate_qr_code", { request }),
  saveQrBatch: (request: QrBatchRequest) => invoke<QrBatchResult>("save_qr_batch", { request }),
  decodeQrFromFile: (path: string) => invoke<QrDecodedItem[]>("decode_qr_from_file", { path }),
  decodeQrFromBytes: (imageBase64: string) =>
    invoke<QrDecodedItem[]>("decode_qr_from_bytes", { imageBase64 }),
  decodeQrFromClipboard: () => invoke<QrDecodedItem[]>("decode_qr_from_clipboard"),

  // Color Studio
  getCursorPixel: () => invoke<CursorPixelSample>("get_cursor_pixel"),
  extractImagePalette: (request: ExtractPaletteRequest) =>
    invoke<ExtractedSwatch[]>("extract_image_palette", { request }),

  // Image Optimizer & EXIF Scrubber
  inspectImageMetadata: (path: string) =>
    invoke<ImageMetadataReport>("inspect_image_metadata", { path }),
  previewOptimizedImage: (request: ImageOptimizePreviewRequest) =>
    invoke<ImageOptimizePreviewResult>("preview_optimized_image", { request }),
  optimizeImagesBatch: (request: ImageOptimizeBatchRequest) =>
    invoke<OptimizerBatchResult>("optimize_images_batch", { request }),
  cancelImageOptimizerJob: (jobId: string) =>
    invoke<boolean>("cancel_image_optimizer_job", { jobId }),

  // Archive Studio & .lenc Encryptor
  inspectArchive: (path: string) => invoke<ArchiveInspectResult>("inspect_archive", { path }),
  extractArchive: (request: ArchiveExtractRequest) =>
    invoke<ArchiveOperationResult>("extract_archive", { request }),
  createArchive: (request: ArchiveCreateRequest) =>
    invoke<ArchiveOperationResult>("create_archive", { request }),
  inspectVaultFile: (path: string) => invoke<VaultFileInfo>("inspect_vault_file", { path }),
  encryptFileVault: (request: VaultEncryptRequest) =>
    invoke<ArchiveOperationResult>("encrypt_file_vault", { request }),
  decryptFileVault: (request: VaultDecryptRequest) =>
    invoke<ArchiveOperationResult>("decrypt_file_vault", { request }),
  cancelArchiveJob: (jobId: string) => invoke<boolean>("cancel_archive_job", { jobId }),

  // Local API Client
  apiClientLoadWorkspace: () => invoke<ApiWorkspace>("api_client_load_workspace"),
  apiClientSaveWorkspace: (workspace: ApiWorkspace) =>
    invoke<void>("api_client_save_workspace", { workspace }),
  apiClientSetEnvSecret: (envId: string, varId: string, value: string | null) =>
    invoke<void>("api_client_set_env_secret", { envId, varId, value }),
  apiClientListEnvSecretIds: (envId: string, varIds: string[]) =>
    invoke<string[]>("api_client_list_env_secret_ids", { envId, varIds }),
  apiClientSend: (request: ApiSendRequest) =>
    invoke<ApiSendResponse>("api_client_send", { request }),
  apiClientCancel: (requestId: string) => invoke<boolean>("api_client_cancel", { requestId }),
  apiClientSaveResponse: (outputPath: string, content: string) =>
    invoke<void>("api_client_save_response", { outputPath, content }),

  // Screenshots (ShareX-style local capture)
  getScreenshotConfig: () => invoke<ScreenshotConfig>("get_screenshot_config"),
  saveScreenshotConfig: (config: ScreenshotConfig) =>
    invoke<ScreenshotConfig>("save_screenshot_config", { config }),
  getDefaultScreenshotDir: () => invoke<string>("get_default_screenshot_dir"),
  getScreenshotHistory: () => invoke<ScreenshotHistoryItem[]>("get_screenshot_history"),
  getScreenshotThumbnail: (id: string) => invoke<string | null>("get_screenshot_thumbnail", { id }),
  getScreenshotPreview: (id: string) => invoke<string>("get_screenshot_preview", { id }),
  deleteScreenshotEntry: (id: string, deleteFile = false) =>
    invoke<void>("delete_screenshot_entry", { id, deleteFile }),
  clearScreenshotHistory: (deleteFiles = false, ids?: string[], keepPinned = false) =>
    invoke<string[]>("clear_screenshot_history", { deleteFiles, ids, keepPinned }),
  toggleScreenshotPin: (id: string, pinned: boolean) =>
    invoke<void>("toggle_screenshot_pin", { id, pinned }),
  setScreenshotsPinned: (ids: string[], pinned: boolean) =>
    invoke<string[]>("set_screenshots_pinned", { ids, pinned }),
  renameScreenshotEntry: (id: string, newStem: string) =>
    invoke<ScreenshotHistoryItem>("rename_screenshot_entry", { id, newStem }),
  scanScreenshotQr: (id: string) => invoke<QrDecodedItem[]>("scan_screenshot_qr", { id }),
  copyScreenshotText: (text: string) => invoke<void>("copy_screenshot_text", { text }),
  copyScreenshotImage: (id: string) => invoke<void>("copy_screenshot_image", { id }),
  copyScreenshotBeautified: (id: string) => invoke<void>("copy_screenshot_beautified", { id }),
  copyScreenshotPath: (id: string, format?: ScreenshotFormat) =>
    invoke<void>("copy_screenshot_path", { id, format: format ?? null }),
  revealScreenshotInOs: (id: string, format?: ScreenshotFormat) =>
    invoke<void>("reveal_screenshot_in_os", { id, format: format ?? null }),
  openScreenshotDir: () => invoke<void>("open_screenshot_dir"),
  triggerScreenshotCapture: (
    mode: ScreenshotMode,
    delayOverrideSecs?: number | null,
    fromMainUi = true,
  ) =>
    invoke<ScreenshotCaptureResult | null>("trigger_screenshot_capture", {
      mode,
      delayOverrideSecs: delayOverrideSecs ?? null,
      fromMainUi,
    }),
  getScreenshotHotkeyStatuses: () => invoke<HotkeyStatus[]>("get_screenshot_hotkey_statuses"),
  setScreenshotHotkey: (actionId: string, enabled: boolean, shortcut: string) =>
    invoke<HotkeyStatus>("set_screenshot_hotkey", { actionId, enabled, shortcut }),
  pinScreenshotEntry: (id: string) => invoke<string>("pin_screenshot_entry", { id }),
  getPinnedScreenshot: (pinId: string) =>
    invoke<PinnedScreenshotPayload>("get_pinned_screenshot", { pinId }),
  copyPinnedScreenshot: (pinId: string) => invoke<void>("copy_pinned_screenshot", { pinId }),
  copyPinnedScreenshotBeautified: (pinId: string) =>
    invoke<void>("copy_pinned_screenshot_beautified", { pinId }),
  savePinnedScreenshotAs: (pinId: string, destPath: string) =>
    invoke<void>("save_pinned_screenshot_as", { pinId, destPath }),
  resizePinnedWindow: (width: number, height: number) =>
    invoke<void>("resize_pinned_window", { width, height }),
  editPinnedScreenshot: (pinId: string) => invoke<void>("edit_pinned_screenshot", { pinId }),
  getLatestScreenshotToast: () =>
    invoke<ScreenshotToastPayload | null>("get_latest_screenshot_toast"),
  hideScreenshotToast: () => invoke<void>("hide_screenshot_toast"),
  openScreenshotInEditor: (id: string) => invoke<void>("open_screenshot_in_editor", { id }),
  openScreenshotInHistory: (id: string) => invoke<void>("open_screenshot_in_history", { id }),

  // Quick Region Screen Recorder (GIF / MP4 / WebM)
  getScreenRecorderSettings: () =>
    invoke<ScreenRecorderSettings>("get_screen_recorder_settings"),
  saveScreenRecorderSettings: (settings: ScreenRecorderSettings) =>
    invoke<ScreenRecorderSettings>("save_screen_recorder_settings", { settings }),
  startScreenRecording: (
    formatOverride?: ScreenRecordFormat | null,
    fpsOverride?: number | null,
    useLastRegion = false,
  ) =>
    invoke<ActiveRecorderSessionInfo | null>("start_screen_recording", {
      formatOverride: formatOverride ?? null,
      fpsOverride: fpsOverride ?? null,
      useLastRegion,
    }),
  getActiveScreenRecording: () =>
    invoke<ActiveRecorderSessionInfo | null>("get_active_screen_recording"),
  togglePauseScreenRecording: () =>
    invoke<ActiveRecorderSessionInfo>("toggle_pause_screen_recording"),
  recorderTakeLatestFrame: (sessionId: string, afterSeq: number) =>
    invoke<ArrayBuffer>("recorder_take_latest_frame", { sessionId, afterSeq }),
  recorderAppendChunk: (sessionId: string, chunk: ArrayBuffer) =>
    invoke<number>("recorder_append_chunk", chunk, {
      headers: { "x-session-id": sessionId },
    }),
  finishScreenRecording: (
    sessionId: string,
    durationMs?: number | null,
    frameCount?: number | null,
  ) =>
    invoke<ScreenRecordingItem>("finish_screen_recording", {
      sessionId,
      durationMs: durationMs ?? null,
      frameCount: frameCount ?? null,
    }),
  cancelScreenRecording: () => invoke<void>("cancel_screen_recording"),
  getScreenRecordingsHistory: () =>
    invoke<ScreenRecordingItem[]>("get_screen_recordings_history"),
  deleteScreenRecording: (id: string, deleteFile = false) =>
    invoke<void>("delete_screen_recording", { id, deleteFile }),
  readScreenRecordingBytes: (id: string) =>
    invoke<ArrayBuffer>("read_screen_recording_bytes", { id }),
  revealScreenRecordingInOs: (id: string) =>
    invoke<void>("reveal_screen_recording_in_os", { id }),
  copyScreenRecordingPath: (id: string) =>
    invoke<void>("copy_screen_recording_path", { id }),

  // File Manager & Code IDEs
  openFolderInExplorer: (path: string) => invoke<void>("open_folder_in_explorer", { path }),
  detectInstalledIdes: () => invoke<{ name: string; command: string }[]>("detect_installed_ides"),
  openFolderInIde: (folder: string, command: string, args?: string) =>
    invoke<void>("open_folder_in_ide", {
      folder,
      command,
      args: args?.trim() ? args : null,
    }),
  openProjectFileInIde: (root: string, relPath: string, command: string, args?: string) =>
    invoke<void>("open_project_file_in_ide", {
      root,
      relPath,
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
  pickFolders: async (title = "Select Folders"): Promise<string[]> => {
    const selected = await openDialog({
      directory: true,
      multiple: true,
      title,
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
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
  pickMediaImages: async (): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple: true,
      title: "Select Images to Convert",
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "bmp", "tif", "tiff", "gif", "webp", "ico"],
        },
      ],
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
  },
  pickGifMedia: async (): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple: true,
      title: "Select Images, GIFs, or Videos",
      filters: [
        {
          name: "Images & Videos",
          extensions: [
            "png",
            "jpg",
            "jpeg",
            "webp",
            "bmp",
            "tif",
            "tiff",
            "gif",
            "ico",
            "mp4",
            "mov",
            "webm",
            "mkv",
            "m4v",
            "avi",
            "ogv",
          ],
        },
        {
          name: "Videos",
          extensions: ["mp4", "mov", "webm", "mkv", "m4v", "avi", "ogv"],
        },
        {
          name: "Images & GIF",
          extensions: ["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico"],
        },
      ],
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
  },
  pickSingleImage: async (title = "Select Image"): Promise<string | null> => {
    const selected = await openDialog({
      directory: false,
      multiple: false,
      title,
      filters: [
        {
          name: "Images",
          extensions: ["png", "jpg", "jpeg", "bmp", "tif", "tiff", "gif", "webp", "ico"],
        },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },
  pickPdfFiles: async (multiple = true, title = "Select PDF Files"): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple,
      title,
      filters: [{ name: "PDF Documents", extensions: ["pdf"] }],
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
  },
  pickArchiveFiles: async (multiple = false, title = "Select Archive"): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple,
      title,
      filters: [{ name: "Archives", extensions: ["zip", "tar", "tgz", "gz", "lenc"] }],
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
  },
  pickAnyFiles: async (multiple = true, title = "Select Files"): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple,
      title,
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
  },
  pickSaveFile: async (
    title: string,
    defaultPath?: string,
    filters?: { name: string; extensions: string[] }[],
  ): Promise<string | null> => {
    const selected = await saveDialog({
      title,
      defaultPath,
      filters,
    });
    return typeof selected === "string" ? selected : null;
  },
  pickMediaAudioVideo: async (): Promise<string[]> => {
    const selected = await openDialog({
      directory: false,
      multiple: true,
      title: "Select Videos or Audio Files",
      filters: [
        {
          name: "Video & Audio",
          extensions: ["mp4", "mov", "webm", "mkv", "mp3", "wav", "ogg", "flac"],
        },
      ],
    });
    if (Array.isArray(selected)) return selected;
    return typeof selected === "string" ? [selected] : [];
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
  githubLoginWithToken: (token: string) => invoke<GitHubUser>("github_login_with_token", { token }),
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
  resolveSyncConflict: (item: ConflictItem, resolution: ConflictResolution) =>
    invoke<void>("resolve_sync_conflict", {
      repoPath: item.repoPath,
      resolution,
      localHash: item.localHash,
      remoteHash: item.remoteHash,
    }),
  getSyncStatus: () => invoke<SyncStatusSummary>("get_sync_status"),

  // App Updater (check-only via GitHub Releases)
  getUpdaterInfo: () => invoke<UpdaterInfo>("get_updater_info"),
  checkAppUpdate: () => invoke<UpdateCheckResult>("check_app_update"),

  // Local Listening Ports (System Monitor)
  machineListeningPorts: (includeUdp = false) =>
    invoke<PortSnapshot>("machine_listening_ports", { includeUdp }),
  terminateLocalProcess: (pid: number, force = false) =>
    invoke<void>("terminate_local_process", { pid, force }),
  revealProcessExecutable: (path: string) =>
    invoke<void>("reveal_process_executable", { path }),
};

export const pendingProjectIndex = projectIndex(api.listProjectFilesIndex);
