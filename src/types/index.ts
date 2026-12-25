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
  | "sand";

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
  path: string;
  name: string;
  content: string;
  modifiedAt: string;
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

export interface CommitSettingsPreview {
  sha: string;
  hasSettings: boolean;
  settingsJson: string | null;
  settings: AppSettings | null;
  noteCount: number;
}

export interface OpenTab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  saveFailed?: boolean;
  modifiedAt: string;
}

export interface ToastMessage {
  id: string;
  kind: "info" | "success" | "error";
  text: string;
}

export type PillStyle =
  | "cosmic"
  | "dark"
  | "light"
  | "sky"
  | "ocean"
  | "sunset"
  | "forest"
  | "aurora"
  | "cyberpunk"
  | "sakura"
  | "glass"
  | "terminal"
  | "ember"
  | "lavender"
  | "minimal"
  | "theme";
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
export type PillPanelPlacement = "above" | "below" | "left" | "right";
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
export type TempUnit = "C" | "F";

export type PillItemId =
  | "clock"
  | "weather"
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

export interface PillLyricLine {
  timeMs: number;
  text: string;
}

export interface PillLyricsResult {
  trackKey: string;
  synced: PillLyricLine[];
  plain: string | null;
  error: string | null;
}

export interface PillConfig {
  enabled: boolean;
  items: PillItems;
  itemOrder: PillItemId[];
  use24Hour: boolean;
  weatherCity: string;
  tempUnit: TempUnit;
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
  panelSections: PillPanelSectionId[];
  mediaLyricsEnabled: boolean;
  islandLyricsEnabled: boolean;
  lyricsOnlineLookup: boolean;
  locked: boolean;
  x: number | null;
  y: number | null;
}

export interface PillPanelNoteSummary {
  path: string;
  title: string;
  modifiedAt: string;
}

export interface PillPanelBookmarkSummary {
  id: string;
  title: string;
  host: string;
  url: string;
  pinned: boolean;
}

export interface PillPanelSnapshot {
  noteCount: number;
  recentNotes: PillPanelNoteSummary[];
  bookmarkCount: number;
  bookmarks: PillPanelBookmarkSummary[];
  terminalProfileCount: number;
  terminalProfiles: string[];
  syncConnected: boolean;
  syncRepo: string | null;
  syncBranch: string | null;
  lastSyncedAt: string | null;
}

export interface PillWeatherSnapshot {
  tempC: number;
  weatherCode: number;
  isDay: boolean;
  location: string;
  fetchedAt: string;
  error: string | null;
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
