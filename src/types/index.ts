export type OsKind = "windows" | "macos" | "linux";
export type ThemeMode =
  | "dark"
  | "light"
  | "ocean"
  | "forest"
  | "paper"
  | "midnight"
  | "nord"
  | "dracula"
  | "sunset"
  | "rose"
  | "sakura"
  | "sage"
  | "tokyo-night"
  | "catppuccin"
  | "gruvbox"
  | "monokai"
  | "solarized-dark"
  | "obsidian-gold"
  | "solarized-light"
  | "latte"
  | "sky"
  | "sand"
  | "everforest"
  | "kanagawa"
  | "one-dark"
  | "ayu-mirage"
  | "cyberpunk"
  | "espresso"
  | "graphite"
  | "crimson"
  | "matcha"
  | "lavender"
  | "peach"
  | "mint"
  | "alabaster"
  | "rose-dawn";

export interface AppBackgroundImage {
  dataUrl: string;
  fileName: string;
  width: number;
  height: number;
  sizeBytes: number;
}
export type EditorMode = "edit" | "split" | "preview";
export type CloseBehavior = "tray" | "saveAndClose" | "closeWithoutSaving";
export type SyncConflictStrategy = "ask" | "preferLocal" | "preferRemote";
export type MainView = import("../lib/workbench").Tool | "notes" | "sync" | "settings";

export interface VaultEntry {
  path: string;
  name: string;
  isDir: boolean;
  modifiedAt: string;
  size: number;
  children: VaultEntry[];
}

export interface NoteDocument {
  version: string;
  path: string;
  name: string;
  content: string;
  modifiedAt: string;
}

export interface NoteDraftEvent {
  path: string;
  name: string;
  content: string;
  baseVersion: string;
  dirty: boolean;
  rev: number;
  sourceWindow: string;
}

export interface NoteUpdatedEvent {
  doc: NoteDocument;
  rev: number;
  sourceWindow: string;
}

export interface NoteSearchRequest {
  query: string;
  matchCase?: boolean;
  scopeFolders?: string[];
  scopeFiles?: string[];
  maxResults?: number;
  maxMatchesPerNote?: number;
}

export interface NoteSearchLineMatch {
  line: number;
  text: string;
}

export interface NoteSearchResult {
  path: string;
  name: string;
  parentDir: string;
  titleMatched: boolean;
  matchCount: number;
  matches: NoteSearchLineMatch[];
}

export interface NoteJumpRequest {
  id: number;
  path: string;
  line: number;
  query: string;
  matchCase: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  editorMode: EditorMode;
  fontSize: number;
  vaultPath: string | null;
  minimizeToTray: boolean;
  closeBehavior?: CloseBehavior;
  restoreNoteTabs?: boolean;
  autoSyncOnStart: boolean;
  autoSyncIntervalSecs: number;
  syncConflictStrategy?: SyncConflictStrategy;
  githubClientId: string;
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  private: boolean;
  defaultBranch: string;
  htmlUrl: string;
  updatedAt: string | null;
}

export interface DeviceCodeStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

export interface DevicePollResult {
  status: "pending" | "slow_down" | "authorized" | "expired" | "denied" | "error";
  user: GitHubUser | null;
  message: string | null;
  interval: number | null;
}

export interface SyncRepoTarget {
  owner: string;
  repo: string;
  branch: string;
  private: boolean;
  htmlUrl: string;
}

export interface SyncHistoryEntry {
  id: string;
  timestamp: string;
  status: string;
  summary: string;
  pushedCount: number;
  pulledCount: number;
  commitSha: string | null;
}

export interface SyncStep {
  label: string;
  status: "done" | "active" | "error" | "skipped";
  detail: string | null;
}

export interface ConflictItem {
  repoPath: string;
  displayName: string;
  localContent: string;
  remoteContent: string;
  localHash: string;
  remoteHash: string;
}

export type ConflictResolution = "keepLocal" | "keepRemote" | "keepBoth";

export interface SyncReport {
  deferred: string[];
  changedPaths: string[];
  status: "synced" | "conflicts" | "error" | "up_to_date";
  message: string;
  pushedCount: number;
  pulledCount: number;
  deletedLocalCount: number;
  deletedRemoteCount: number;
  commitSha: string | null;
  steps: SyncStep[];
  conflicts: ConflictItem[];
  syncedAt: string;
}

export interface SyncStatusSummary {
  pendingReviews: number;
  scanFailed: boolean;
  connected: boolean;
  user: GitHubUser | null;
  repo: SyncRepoTarget | null;
  lastSyncedAt: string | null;
  pendingLocalChanges: number;
  history: SyncHistoryEntry[];
  currentOs: OsKind;
  currentOsLabel: string;
  vaultDir: string;
}

export interface GitBranchInfo {
  name: string;
  sha: string;
  isCurrent: boolean;
}

export interface GitCommitInfo {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  htmlUrl: string;
}

export interface BackdropPreferences {
  imageEnabled: boolean;
  imageFit: "cover" | "contain" | "tile";
  imageOpacity: number;
  imageBlur: number;
  animation:
    | "none"
    | "aurora"
    | "ambient-glow"
    | "light-beams"
    | "starlight"
    | "mesh-wave"
    | "spotlight"
    | "horizon-pulse"
    | "nebula-swirl"
    | "water-caustics"
    | "corner-wash"
    | "grid-shimmer"
    | "fireflies"
    | "prism-arc"
    | "sunset-curtain";
  animationSpeed: "slow" | "normal" | "fast";
  animationIntensity: number;
}

export interface LookPreferences {
  font: "Default" | "Mono" | "Book" | "System" | "Modern";
  leading: number;
  width: number;
  density: "compact" | "normal";
  radius: "sharp" | "subtle" | "default" | "rounded";
}

export interface DesktopPreferences {
  pill?: PillConfig;
  opacity?: number;
  backdrop?: BackdropPreferences;
  look?: LookPreferences;
  zoom?: number;
}

export interface CommitSettingsPreview {
  sha: string;
  hasSettings: boolean;
  settingsJson: string | null;
  settings: AppSettings | null;
  hasDesktopPreferences?: boolean;
  desktopPreferencesJson?: string | null;
  desktopPreferences?: DesktopPreferences | null;
  noteCount: number;
}

export interface OpenTab {
  unloaded?: boolean;
  version: string;
  path: string;
  name: string;
  content: string;
  savedContent: string;
  dirtySource?: "local" | "remote";
  saveFailed?: boolean;
  modifiedAt: string;
}

export interface ToastMessage {
  id: string;
  kind: "info" | "success" | "error";
  text: string;
}

export type PillStyle = "obsidian" | "liquid-glass" | "adaptive-minimal";
export type PillShape = "capsule" | "rounded" | "squircle" | "sharp" | "chamfer" | "split";
export type PillOrientation = "horizontal" | "vertical";
export type PillDockPreset =
  | "taskbar"
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";
export type PillSize = "compact" | "comfortable" | "large";
export type PillAnimation =
  | "none"
  | "aurora"
  | "shimmer"
  | "breathe"
  | "border-beam"
  | "starlight"
  | "pulse-sync";
export type PillAnimationSpeed = "slow" | "normal" | "fast";
export type PillBorderStyle = "subtle" | "glow" | "accent" | "none";
export type PillFontStyle = "sans" | "mono" | "display";
export type PillPanelSectionId =
  | "monitor"
  | "media"
  | "usage"
  | "notes"
  | "bookmarks"
  | "terminal"
  | "apps"
  | "jobs"
  | "tools"
  | "sync";

export type PillItemId =
  | "clock"
  | "cpu"
  | "gpu"
  | "memory"
  | "networkUp"
  | "networkDown"
  | "storage"
  | "uptime"
  | "aiUsage"
  | "media";

export type PillItems = Record<PillItemId, boolean>;

export type PillMediaControlAction = "toggle" | "next" | "previous";

export interface PillMediaSnapshot {
  active: boolean;
  title: string;
  artist: string;
  album: string;
  sourceApp: string;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  lastUpdatedMs: number;
  thumbnailDataUrl: string | null;
  canSeek: boolean;
  canSkipNext: boolean;
  canSkipPrev: boolean;
}

export interface PillConfig {
  enabled: boolean;
  items: PillItems;
  itemOrder: PillItemId[];
  use24Hour: boolean;
  style: PillStyle;
  shape: PillShape;
  orientation: PillOrientation;
  dock: PillDockPreset;
  size: PillSize;
  animation: PillAnimation;
  animationSpeed: PillAnimationSpeed;
  borderStyle: PillBorderStyle;
  fontStyle: PillFontStyle;
  opacity: number;
  showDividers: boolean;
  showMiniBars: boolean;
  showTopApps: boolean;
  panelSections: PillPanelSectionId[];
  locked: boolean;
  x: number | null;
  y: number | null;
}

export interface PillPanelBookmarkSummary {
  id: string;
  title: string;
  host: string;
  url: string;
  pinned: boolean;
}

export interface PillPanelSnapshot {
  pinnedNotes: string[];
  bookmarks: PillPanelBookmarkSummary[];
  syncConnected: boolean;
  syncRepo: string | null;
  syncBranch: string | null;
  lastSyncedAt: string | null;
}

export interface PillAiUsageSummary {
  providerId: string;
  providerLabel: string;
  text: string;
  title: string;
  hasError: boolean;
  alertLevel?: "none" | "warning" | "critical";
  peakPercent?: number | null;
}

export interface PillNoticeEvent {
  id: string;
  kind: "quota-warning" | "quota-critical" | "quota-reset" | "terminal-done" | "terminal-failed";
  title: string;
  detail?: string;
  durationMs: number;
}

export interface ProjectFileEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
  ext: string;
}

export interface ProjectFilePreview {
  relPath: string;
  content: string;
  size: number;
  lineCount: number;
  truncated: boolean;
  isBinary: boolean;
  language: string;
}

export interface ProjectMediaPreview {
  relPath: string;
  kind: "image" | "pdf";
  mimeType: string;
  size: number;
  dataBase64: string;
}

export interface EnvKeyDiff {
  key: string;
  inEnv: boolean;
  inExample: boolean;
  isEmptyInEnv: boolean;
  exampleHint: string | null;
  maskedValue: string | null;
}

export interface EnvComparison {
  envRel: string;
  exampleRel: string;
  envExists: boolean;
  exampleExists: boolean;
  keys: EnvKeyDiff[];
}

export interface ProjectTextMatch {
  relPath: string;
  line: number;
  col?: number;
  matchLen?: number;
  text: string;
}

export interface ProjectGlobalSearchRequest {
  root: string;
  query: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  includeIgnored?: boolean;
  includePattern?: string;
  excludePattern?: string;
  maxResults?: number;
  maxFileResults?: number;
}

export interface ProjectGlobalSearchResult {
  fileMatches: string[];
  contentMatches: ProjectTextMatch[];
  totalFilesScanned: number;
  truncated: boolean;
}

export interface ProjectGitBlameLine {
  author: string;
  date: string;
  summary: string;
  commitSha: string;
}

export type GitMergeState = "none" | "merging" | "rebasing" | "cherryPicking";
export type GitFileStatus =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "conflicted";
export type GitStageState = "all" | "partial" | "none";
export type GitDiffLineKind = "context" | "add" | "del";

export interface GitLastCommitInfo {
  sha: string;
  shortSha: string;
  summary: string;
  body: string;
  unpushed: boolean;
}

export interface GitRepoOverview {
  isGitRepo: boolean;
  gitAvailable: boolean;
  repoRoot: string;
  branch: string;
  detachedHead: boolean;
  unbornHead: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  hasOrigin: boolean;
  mergeState: GitMergeState;
  stashCount: number;
  lastCommit: GitLastCommitInfo | null;
}

export interface GitChangedFile {
  path: string;
  oldPath: string | null;
  status: GitFileStatus;
  staged: GitStageState;
  indexCode: string;
  worktreeCode: string;
  isBinaryHint: boolean;
}

export interface GitDiffLine {
  kind: GitDiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  content: string;
  staged: boolean;
}

export interface GitDiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: GitDiffLine[];
  staged: GitStageState;
}

export interface GitFileDiff {
  path: string;
  oldPath: string | null;
  status: GitFileStatus;
  isBinary: boolean;
  isImage: boolean;
  isTooLarge: boolean;
  additions: number;
  deletions: number;
  hunks: GitDiffHunk[];
}

export interface GitImageDiff {
  path: string;
  mimeType: string;
  beforeBase64: string | null;
  afterBase64: string | null;
}

export interface GitCommitEntry {
  sha: string;
  shortSha: string;
  summary: string;
  body: string;
  author: string;
  email: string;
  timestamp: number;
  unpushed: boolean;
}

export interface GitCommitFile {
  path: string;
  oldPath: string | null;
  status: GitFileStatus;
  additions: number | null;
  deletions: number | null;
}

export interface GitBranchEntry {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream: string | null;
  lastCommitDate: number | null;
}

export interface GitStashEntry {
  index: number;
  reference: string;
  message: string;
  branch: string | null;
  timestamp: number;
}

export interface GitUndoResult {
  summary: string;
  description: string;
}

export interface GitWorkspaceSnapshot {
  overview: GitRepoOverview;
  files: GitChangedFile[];
  branches: GitBranchEntry[];
  stashes: GitStashEntry[];
  commits: GitCommitEntry[];
}

export interface GitRepoSummary {
  path: string;
  name: string;
  isGitRepo: boolean;
  owner: string | null;
  hasRemote: boolean;
  hasChanges: boolean;
}

export interface ClipboardEntry {
  id: string;
  text: string;
  preview: string;
  createdAt: string;
  pinned: boolean;
  redacted: boolean;
  charCount: number;
}

export type MediaKind = "image" | "audioVideo";
export type ImageOutputFormat = "jpeg" | "webp" | "png" | "bmp" | "gif" | "tiff" | "ico";
export type AudioOutputFormat = "mp3" | "m4a" | "wav" | "ogg" | "flac";

export interface MediaFileInfo {
  path: string;
  name: string;
  ext: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSecs: number | null;
  error: string | null;
}

export interface ImageConvertRequest {
  jobId: string;
  paths: string[];
  format: ImageOutputFormat;
  quality: number;
  scale: number;
  targetWidth?: number | null;
  targetHeight?: number | null;
  keepAspect?: boolean;
  stripMetadata?: boolean;
  outputDir: string | null;
  overwrite: boolean;
}

export interface AudioExtractRequest {
  jobId: string;
  paths: string[];
  format: AudioOutputFormat;
  bitrateKbps: number;
  outputDir: string | null;
  overwrite: boolean;
}

export interface AudioRuntimeStatus {
  available: boolean;
  engine: string;
  version: string | null;
  error: string | null;
}

export interface MediaJobProgressEvent {
  jobId: string;
  path: string;
  status: "running" | "done" | "error" | "cancelled";
  progress: number;
  outputPath: string | null;
  outputSize: number | null;
  error: string | null;
}

export interface MediaItemResult {
  path: string;
  ok: boolean;
  cancelled: boolean;
  outputPath: string | null;
  outputSize: number | null;
  error: string | null;
}

export interface MediaBatchResult {
  jobId: string;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  items: MediaItemResult[];
}

export type RecordingFormat = "wav" | "webm" | "ogg" | "m4a";
export type RecordingSampleRate = 16000 | 44100 | 48000;
export type RecordingChannels = 1 | 2;

export interface RecordingStartRequest {
  id: string;
  fileName: string;
  ext: RecordingFormat;
  outputDir: string | null;
}

export interface RecordingStartResponse {
  id: string;
  path: string;
}

export interface RecordingFileResult {
  path: string;
  sizeBytes: number;
}

export type ScreenshotMode = "region" | "lastRegion";

export type ScreenshotFormat = "png" | "jpeg" | "webp" | "bmp" | "gif" | "tiff";

export type PngCompression = "fast" | "balanced" | "best";

export type SubfolderPattern = "none" | "yearMonth" | "yearSlashMonth" | "yearMonthDay";

export type DuplicateAction = "appendNumber" | "overwrite";

export interface SavedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HotkeyBinding {
  enabled: boolean;
  shortcut: string;
}

export interface ScreenshotHotkeys {
  region: HotkeyBinding;
  lastRegion: HotkeyBinding;
  recordRegion: HotkeyBinding;
}

export type ScreenRecordFormat = "mp4" | "webm" | "gif";

export interface ScreenRecorderSettings {
  format: ScreenRecordFormat;
  fps: number;
  includeCursor: boolean;
  maxDurationSecs: number;
  filenamePattern: string;
}

export interface ScreenRecordingItem {
  id: string;
  filePath: string;
  fileName: string;
  format: ScreenRecordFormat;
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  sizeBytes: number;
  createdAt: string;
  fileExists: boolean;
}

export interface ActiveRecorderSessionInfo {
  sessionId: string;
  format: ScreenRecordFormat;
  x: number;
  y: number;
  width: number;
  height: number;
  fps: number;
  maxDurationSecs: number;
  paused: boolean;
  startedAtMs: number;
  elapsedMs: number;
  frameCount: number;
  encoding: boolean;
}

export interface ScreenshotBeautifyConfig {
  presetId: string;
  padding: number;
  radius: number;
  shadow: boolean;
  background: string;
  gradientEnd: string | null;
}

export interface ScreenshotConfig {
  copyImageToClipboard: boolean;
  saveToFile: boolean;
  copyFilePathToClipboard: boolean;
  showNotification: boolean;
  hideMainWindow: boolean;
  includeCursor: boolean;
  delaySecs: number;
  regionShowCrosshair: boolean;
  regionShowMagnifier: boolean;
  regionDimBackground: boolean;
  regionWindowSnap: boolean;
  regionConfirmSelection: boolean;
  showPreviewPopup: boolean;
  previewPopupDurationSecs: number;
  openInEditorAfterCapture: boolean;
  saveDir: string | null;
  subfolderPattern: SubfolderPattern;
  filenamePattern: string;
  format: ScreenshotFormat;
  pngCompression: PngCompression;
  jpegQuality: number;
  multiFormatEnabled: boolean;
  additionalFormats: ScreenshotFormat[];
  duplicateAction: DuplicateAction;
  beautify: ScreenshotBeautifyConfig;
  lastRegion: SavedRegion | null;
  hotkeys: ScreenshotHotkeys;
}

export interface ScreenshotSavedFile {
  filePath: string;
  fileName: string;
  format: ScreenshotFormat;
  sizeBytes: number;
  fileExists: boolean;
}

export interface ScreenshotHistoryItem {
  id: string;
  filePath: string | null;
  fileName: string;
  mode: ScreenshotMode;
  width: number;
  height: number;
  sizeBytes: number;
  format: ScreenshotFormat;
  createdAt: string;
  copiedToClipboard: boolean;
  hasThumbnail: boolean;
  fileExists: boolean;
  pinned?: boolean;
  extraFiles?: ScreenshotSavedFile[];
}

export interface ScreenshotCaptureResult {
  item: ScreenshotHistoryItem;
  warning: string | null;
  removedIds: string[];
  lastRegion: SavedRegion | null;
  qrCodes?: QrDecodedItem[];
  thumbnailDataUrl?: string | null;
}

export interface PinnedScreenshotPayload {
  pinId: string;
  dataUrl: string;
  width: number;
  height: number;
  initialWidth: number;
  initialHeight: number;
  title: string;
  screenshotId: string | null;
  filePath: string | null;
}

export interface ScreenshotToastPayload {
  seq: number;
  item: ScreenshotHistoryItem;
  thumbnailDataUrl: string | null;
  qrCodes: QrDecodedItem[];
  warning: string | null;
  durationMs: number;
}

export interface HotkeyStatus {
  actionId: string;
  shortcut: string | null;
  active: boolean;
  error: string | null;
}

export interface ContextMenuStatus {
  supported: boolean;
  classicRegistered: boolean;
  fileRegistered: boolean;
  directoryRegistered: boolean;
  modernRegistered: boolean;
  modernPackageAvailable: boolean;
  exePath: string;
}

// Fast Image Editor
export interface ImageEditorSource {
  path: string;
  name: string;
  width: number;
  height: number;
  sizeBytes: number;
  previewDataUrl: string;
  isTemp: boolean;
}

export interface EditorCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EditorRedaction {
  x: number;
  y: number;
  width: number;
  height: number;
  kind: "pixelate" | "blur" | "solid";
  strength: number;
  color?: string | null;
}

export interface EditorAdjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
  grayscale: boolean;
  sepia: boolean;
  invert: boolean;
}

export interface EditorFrameOptions {
  enabled: boolean;
  padding: number;
  radius: number;
  shadow: boolean;
  background: string;
  gradientEnd: string | null;
}

export interface ImageEditorExportRequest {
  sourcePath: string;
  crop: EditorCropRect | null;
  rotateDeg: number;
  flipH: boolean;
  flipV: boolean;
  targetWidth?: number | null;
  targetHeight?: number | null;
  adjustments: EditorAdjustments;
  redactions: EditorRedaction[];
  overlayPngBase64?: string | null;
  frame?: EditorFrameOptions | null;
  format: ImageOutputFormat;
  quality: number;
  outputPath?: string | null;
  copyToClipboard: boolean;
}

export interface ImageEditorExportResult {
  outputPath: string | null;
  sizeBytes: number;
  width: number;
  height: number;
  copiedToClipboard: boolean;
}

// PDF Studio
export interface PdfProgressEvent {
  jobId: string;
  progress: number;
  message: string;
}

export interface PdfFileInfo {
  path: string;
  name: string;
  sizeBytes: number;
  pageCount: number;
  pdfVersion: string;
  title: string | null;
  author: string | null;
  subject: string | null;
  keywords: string | null;
  encrypted: boolean;
  error: string | null;
}

export interface PdfMergeInput {
  path: string;
  pageRange?: string | null;
}

export interface PdfMergeRequest {
  jobId: string;
  inputs: PdfMergeInput[];
  outputPath: string;
  addBookmarks: boolean;
}

export interface PdfSplitRequest {
  jobId: string;
  path: string;
  outputDir: string;
  mode: "eachPage" | "everyN" | "ranges";
  everyN?: number | null;
  ranges?: string | null;
  prefix?: string | null;
}

export interface PdfPageSpec {
  sourcePage: number | null;
  rotateDeg: number;
}

export interface PdfOrganizeRequest {
  jobId: string;
  path: string;
  pages: PdfPageSpec[];
  outputPath: string;
}

export interface PdfImagesRequest {
  jobId: string;
  paths: string[];
  outputPath: string;
  pageSize: "a4" | "letter" | "fit";
  orientation: "auto" | "portrait" | "landscape";
  marginPt: number;
}

export interface PdfMetadataRequest {
  jobId: string;
  path: string;
  outputPath: string;
  title?: string | null;
  author?: string | null;
  subject?: string | null;
  keywords?: string | null;
  compress: boolean;
}

export interface PdfOperationResult {
  outputPaths: string[];
  pageCount: number;
  inputSizeBytes: number;
  outputSizeBytes: number;
  cancelled: boolean;
}

export interface PdfExportPageImage {
  pageNumber: number;
  imageBase64: string;
}

export interface PdfExportPagesRequest {
  jobId: string;
  outputDir: string;
  prefix: string;
  format: "png" | "jpeg" | "webp";
  pages: PdfExportPageImage[];
  overwrite: boolean;
}

export interface PdfSaveTextRequest {
  outputPath: string;
  text: string;
}

export interface PdfImageStampSpec {
  imageBase64: string;
  pageNumber: number;
  xRatio: number;
  yRatio: number;
  widthRatio: number;
  heightRatio: number;
  opacity: number;
}

export interface PdfTextWatermarkSpec {
  text: string;
  opacity: number;
  angleDeg: number;
  fontSize: number;
  colorHex: string;
  position: "diagonal" | "header" | "footer";
}

export interface PdfPageNumbersSpec {
  format: string;
  position: "bottom-right" | "bottom-center" | "top-right";
  fontSize: number;
  opacity: number;
  colorHex: string;
}

export interface PdfStampRequest {
  jobId: string;
  path: string;
  outputPath: string;
  pageRange: string;
  imageStamp?: PdfImageStampSpec | null;
  textWatermark?: PdfTextWatermarkSpec | null;
  pageNumbers?: PdfPageNumbersSpec | null;
}

export interface PdfCompressRequest {
  jobId: string;
  path: string;
  outputPath: string;
  preset: "stream" | "light" | "balanced" | "compact" | "custom";
  maxImageEdge?: number | null;
  jpegQuality?: number | null;
  stripMetadata: boolean;
}

export interface PdfEncryptRequest {
  jobId: string;
  path: string;
  outputPath: string;
  userPassword: string;
  ownerPassword?: string | null;
  algorithm: "aes256" | "aes128";
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
}

export interface PdfDecryptRequest {
  jobId: string;
  path: string;
  outputPath: string;
  password: string;
}

// QR Studio
export type QrEcLevel = "L" | "M" | "Q" | "H";

export interface QrGenerateRequest {
  content: string;
  ecLevel: QrEcLevel;
  size: number;
  margin: number;
  fgColor: string;
  bgColor: string;
  logoPath?: string | null;
}

export interface QrGenerateResult {
  svg: string;
  pngDataUrl: string;
  pngBase64: string;
  ecLevel: string;
  moduleCount: number;
}

export interface QrBatchItem {
  label: string;
  content: string;
}

export interface QrBatchRequest {
  items: QrBatchItem[];
  outputDir: string;
  format: "png" | "svg";
  ecLevel: QrEcLevel;
  size: number;
  margin: number;
  fgColor: string;
  bgColor: string;
  logoPath?: string | null;
}

export interface QrBatchResult {
  saved: number;
  outputPaths: string[];
}

export interface QrDecodedItem {
  text: string;
  version: number;
  ecLevel: number;
}

export interface UpdaterInfo {
  currentVersion: string;
  releasesUrl: string;
}

export type UpdateCheckState = "upToDate" | "available" | "noReleases";

export interface UpdateCheckResult {
  state: UpdateCheckState;
  currentVersion: string;
  latestVersion: string | null;
  body: string | null;
  publishedAt: string | null;
  releaseUrl: string;
  releasesUrl: string;
  source: "manifest" | "api" | null;
}

// Color Studio
export interface CursorPixelSample {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  hex: string;
  patchSize: number;
  patchRgba: number[];
}

export interface ExtractedSwatch {
  hex: string;
  r: number;
  g: number;
  b: number;
  percent: number;
}

export interface ExtractPaletteRequest {
  path?: string | null;
  imageBase64?: string | null;
  count?: number | null;
}

// Image Optimizer & EXIF Scrubber
export interface ImageMetadataEntry {
  key: string;
  value: string;
  source: string;
  privacyRisk: "high" | "medium" | "low";
}

export interface ImageMetadataReport {
  path: string;
  fileName: string;
  width: number;
  height: number;
  format: string;
  sizeBytes: number;
  hasGps: boolean;
  hasExif: boolean;
  metadataCount: number;
  entries: ImageMetadataEntry[];
}

export interface ImageOptimizeOptions {
  mode: "smart" | "target" | "scrub";
  pngLossy: boolean;
  pngColors: number;
  oxipngLevel: number;
  jpegQuality: number;
  stripMetadata: boolean;
  targetKb: number;
  allowDownscale: boolean;
}

export interface ImageOptimizePreviewRequest {
  path: string;
  options: ImageOptimizeOptions;
}

export interface ImageOptimizePreviewResult {
  originalSize: number;
  optimizedSize: number;
  savingsPct: number;
  appliedSummary: string;
  originalDataUrl: string;
  optimizedDataUrl: string;
  outputFormat: string;
}

export interface ImageOptimizeBatchRequest {
  jobId: string;
  paths: string[];
  outputDir: string;
  overwrite: boolean;
  options: ImageOptimizeOptions;
}

export interface OptimizerItemResult {
  path: string;
  ok: boolean;
  cancelled: boolean;
  outputPath: string | null;
  outputSize: number | null;
  error: string | null;
}

export interface OptimizerBatchResult {
  items: OptimizerItemResult[];
}

// Archive Studio & .lenc Encryptor
export interface ArchiveEntryInfo {
  path: string;
  isDir: boolean;
  sizeBytes: number;
  compressedBytes: number;
  encrypted: boolean;
  modified: string | null;
}

export interface ArchiveInspectResult {
  path: string;
  name: string;
  format: string;
  totalFiles: number;
  totalUncompressed: number;
  totalCompressed: number;
  hasEncryptedEntries: boolean;
  entries: ArchiveEntryInfo[];
}

export interface ArchiveExtractRequest {
  jobId: string;
  path: string;
  outputDir: string;
  selectedEntries?: string[] | null;
  password?: string | null;
  overwrite: boolean;
}

export interface ArchiveCreateRequest {
  jobId: string;
  inputs: string[];
  outputPath: string;
  format: "zip" | "tar.gz";
  compressionLevel: "store" | "fast" | "balanced" | "best";
  password?: string | null;
}

export interface ArchiveOperationResult {
  outputPath: string;
  itemCount: number;
  outputSizeBytes: number;
  cancelled: boolean;
}

export interface VaultFileInfo {
  path: string;
  name: string;
  fileSizeBytes: number;
  validLenc: boolean;
  version: number;
  kdfMemKib: number;
  kdfIterations: number;
}

export interface VaultEncryptRequest {
  jobId: string;
  path: string;
  outputPath: string;
  password: string;
}

export interface VaultDecryptRequest {
  jobId: string;
  path: string;
  outputDir: string;
  password: string;
  overwrite: boolean;
}

// Local API Client
export interface ApiKeyValue {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
}

export interface ApiAuthConfig {
  kind: "none" | "bearer" | "basic" | "apiKey";
  token: string;
  username: string;
  password: string;
  keyName: string;
  keyValue: string;
  addTo: "header" | "query";
}

export interface ApiBodyPart {
  id: string;
  key: string;
  value: string;
  kind: "text" | "file";
  enabled: boolean;
}

export interface ApiBodyConfig {
  mode: "none" | "json" | "text" | "form" | "multipart";
  raw: string;
  form: ApiKeyValue[];
  multipart: ApiBodyPart[];
}

export interface ApiSavedRequest {
  id: string;
  name: string;
  method: string;
  url: string;
  params: ApiKeyValue[];
  headers: ApiKeyValue[];
  auth: ApiAuthConfig;
  body: ApiBodyConfig;
  timeoutMs: number;
  followRedirects: boolean;
}

export interface ApiCollection {
  id: string;
  name: string;
  requests: ApiSavedRequest[];
}

export interface ApiEnvironment {
  id: string;
  name: string;
  variables: ApiKeyValue[];
}

export interface ApiHistoryEntry {
  id: string;
  timestamp: number;
  status: number | null;
  durationMs: number | null;
  request: ApiSavedRequest;
}

export interface ApiWorkspace {
  collections: ApiCollection[];
  environments: ApiEnvironment[];
  activeEnvId: string | null;
  history: ApiHistoryEntry[];
}

export interface ApiSendRequest {
  requestId: string;
  request: ApiSavedRequest;
  envId?: string | null;
  envVariables?: ApiKeyValue[];
}

export interface ApiResponseHeader {
  key: string;
  value: string;
}

export interface ApiSendResponse {
  status: number;
  statusText: string;
  durationMs: number;
  sizeBytes: number;
  headers: ApiResponseHeader[];
  contentType: string;
  bodyText: string;
  isBinary: boolean;
  truncated: boolean;
  resolvedUrl: string;
}

export type GifQuantizer = "fast" | "balanced" | "quality";
export type GifDither = "none" | "ordered" | "floyd";
export type GifResizeFilter = "nearest" | "bilinear" | "lanczos3";
export type GifPlayback = "forward" | "reverse" | "boomerang";
export type GifBatchMode = "batch" | "sequence";
export type GifMediaKind = "image" | "gif" | "video";

export interface GifEncodeOptions {
  maxWidth: number | null;
  fps: number;
  sequenceDelayMs?: number | null;
  speedMultiplier: number;
  maxColors: number;
  quantizer: GifQuantizer;
  encodeSpeed: number;
  dither: GifDither;
  resizeFilter: GifResizeFilter;
  deltaOptimize: boolean;
  fuzzTolerance: number;
  playback: GifPlayback;
  loopCount: number;
  trimStartSecs?: number | null;
  trimEndSecs?: number | null;
}

export interface GifMediaInfo {
  path: string;
  name: string;
  ext: string;
  kind: GifMediaKind;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  frameCount: number | null;
  durationSecs: number | null;
  error: string | null;
}

export interface GifConvertRequest {
  jobId: string;
  paths: string[];
  mode: GifBatchMode;
  outputName?: string | null;
  options: GifEncodeOptions;
  outputDir: string | null;
  overwrite: boolean;
}

export interface GifJobProgressEvent {
  jobId: string;
  path: string;
  status: "running" | "done" | "error" | "cancelled";
  progress: number;
  detail: string | null;
  outputPath: string | null;
  outputSize: number | null;
  frameCount: number | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  elapsedMs: number | null;
  error: string | null;
}

export interface GifItemResult {
  path: string;
  ok: boolean;
  cancelled: boolean;
  outputPath: string | null;
  outputSize: number | null;
  frameCount: number;
  width: number;
  height: number;
  durationMs: number;
  elapsedMs: number;
  error: string | null;
}

export interface GifBatchResult {
  jobId: string;
  succeeded: number;
  failed: number;
  cancelled: boolean;
  items: GifItemResult[];
}

export interface GifVideoSessionStartRequest {
  sessionId: string;
  sourceName: string;
  width: number;
  height: number;
  options: GifEncodeOptions;
  outputDir: string | null;
  overwrite: boolean;
}
