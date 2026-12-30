use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OsKind {
    Windows,
    Macos,
    Linux,
}

impl OsKind {
    pub fn current() -> Self {
        #[cfg(target_os = "windows")]
        {
            Self::Windows
        }
        #[cfg(target_os = "macos")]
        {
            Self::Macos
        }
        #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
        {
            Self::Linux
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Windows => "Windows",
            Self::Macos => "macOS",
            Self::Linux => "Linux",
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Windows => "windows",
            Self::Macos => "macos",
            Self::Linux => "linux",
        }
    }

    pub fn desktop_preferences_repo_path(self) -> &'static str {
        match self {
            Self::Windows => "settings/desktop-preferences.windows.json",
            Self::Macos => "settings/desktop-preferences.macos.json",
            Self::Linux => "settings/desktop-preferences.linux.json",
        }
    }

    pub fn from_desktop_preferences_repo_path(path: &str) -> Option<Self> {
        match path {
            "settings/desktop-preferences.windows.json" => Some(Self::Windows),
            "settings/desktop-preferences.macos.json" => Some(Self::Macos),
            "settings/desktop-preferences.linux.json" => Some(Self::Linux),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub modified_at: String,
    pub size: u64,
    #[serde(default)]
    pub children: Vec<VaultEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDocument {
    pub version: String,
    pub path: String,
    pub name: String,
    pub content: String,
    pub modified_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchRequest {
    pub query: String,
    #[serde(default)]
    pub match_case: bool,
    #[serde(default)]
    pub scope_folders: Vec<String>,
    #[serde(default)]
    pub scope_files: Vec<String>,
    #[serde(default)]
    pub max_results: Option<usize>,
    #[serde(default)]
    pub max_matches_per_note: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchLineMatch {
    pub line: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchResult {
    pub path: String,
    pub name: String,
    pub parent_dir: String,
    pub title_matched: bool,
    pub match_count: usize,
    pub matches: Vec<NoteSearchLineMatch>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_editor_mode")]
    pub editor_mode: String,
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    #[serde(default)]
    pub vault_path: Option<String>,
    #[serde(default)]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub close_behavior: Option<String>,
    #[serde(default = "default_restore_note_tabs")]
    pub restore_note_tabs: bool,
    #[serde(default)]
    pub auto_sync_on_start: bool,
    #[serde(default = "default_auto_sync_interval")]
    pub auto_sync_interval_secs: u64,
    #[serde(default)]
    pub sync_conflict_strategy: Option<String>,
    #[serde(default)]
    pub github_client_id: String,
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_editor_mode() -> String {
    "split".to_string()
}

fn default_font_size() -> u16 {
    15
}

fn default_auto_sync_interval() -> u64 {
    0
}

fn default_restore_note_tabs() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            editor_mode: default_editor_mode(),
            font_size: default_font_size(),
            vault_path: None,
            minimize_to_tray: false,
            close_behavior: None,
            restore_note_tabs: default_restore_note_tabs(),
            auto_sync_on_start: false,
            auto_sync_interval_secs: default_auto_sync_interval(),
            sync_conflict_strategy: None,
            github_client_id: option_env!("RBOX_GITHUB_CLIENT_ID")
                .unwrap_or("")
                .to_string(),
        }
    }
}

impl AppSettings {
    pub fn effective_close_behavior(&self) -> &str {
        match self.close_behavior.as_deref() {
            Some("tray") => "tray",
            Some("closeWithoutSaving") => "closeWithoutSaving",
            Some("saveAndClose") => "saveAndClose",
            _ if self.minimize_to_tray => "tray",
            _ => "saveAndClose",
        }
    }

    pub fn effective_sync_strategy(&self) -> &str {
        match self.sync_conflict_strategy.as_deref() {
            Some("preferLocal") => "preferLocal",
            Some("preferRemote") => "preferRemote",
            _ => "ask",
        }
    }

    /// Returns true if all syncable fields still match a brand-new install's defaults.
    /// Machine-local fields (`vault_path`, `github_client_id`) are ignored.
    pub fn is_default_syncable_settings(&self) -> bool {
        let defaults = Self::default();
        self.theme == defaults.theme
            && self.editor_mode == defaults.editor_mode
            && self.font_size == defaults.font_size
            && self.minimize_to_tray == defaults.minimize_to_tray
            && self.effective_close_behavior() == defaults.effective_close_behavior()
            && self.restore_note_tabs == defaults.restore_note_tabs
            && self.auto_sync_on_start == defaults.auto_sync_on_start
            && self.auto_sync_interval_secs == defaults.auto_sync_interval_secs
            && self.effective_sync_strategy() == defaults.effective_sync_strategy()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepo {
    pub id: u64,
    pub name: String,
    pub full_name: String,
    pub owner_login: String,
    pub private: bool,
    pub default_branch: String,
    pub html_url: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollResult {
    pub status: String,
    pub user: Option<GitHubUser>,
    pub message: Option<String>,
    pub interval: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRepoTarget {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub private: bool,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncHistoryEntry {
    pub id: String,
    pub timestamp: String,
    pub status: String,
    pub summary: String,
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    #[serde(default)]
    pub pending_reviews: std::collections::BTreeSet<String>,
    #[serde(default)]
    pub vault_dir: Option<String>,
    pub repo: Option<SyncRepoTarget>,
    pub last_commit_sha: Option<String>,
    pub last_synced_at: Option<String>,
    #[serde(default)]
    pub synced_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pub synced_remote_shas: BTreeMap<String, String>,
    #[serde(default)]
    pub history: Vec<SyncHistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStep {
    pub label: String,
    pub status: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
    pub repo_path: String,
    pub display_name: String,
    pub local_content: String,
    pub remote_content: String,
    pub local_hash: String,
    pub remote_hash: String,
}

#[allow(clippy::enum_variant_names)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictResolution {
    KeepLocal,
    KeepRemote,
    KeepBoth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub deferred: Vec<String>,
    pub changed_paths: Vec<String>,
    pub status: String,
    pub message: String,
    pub pushed_count: usize,
    pub pulled_count: usize,
    pub deleted_local_count: usize,
    pub deleted_remote_count: usize,
    pub commit_sha: Option<String>,
    pub steps: Vec<SyncStep>,
    pub conflicts: Vec<ConflictItem>,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusSummary {
    pub pending_reviews: usize,
    pub scan_failed: bool,
    pub connected: bool,
    pub user: Option<GitHubUser>,
    pub repo: Option<SyncRepoTarget>,
    pub last_synced_at: Option<String>,
    pub pending_local_changes: usize,
    pub history: Vec<SyncHistoryEntry>,
    pub current_os: OsKind,
    pub current_os_label: String,
    pub vault_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub sha: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub date: String,
    pub html_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSettingsPreview {
    pub sha: String,
    pub has_settings: bool,
    pub settings_json: Option<String>,
    pub settings: Option<AppSettings>,
    #[serde(default)]
    pub has_desktop_preferences: bool,
    #[serde(default)]
    pub desktop_preferences_json: Option<String>,
    #[serde(default)]
    pub desktop_preferences: Option<DesktopPreferences>,
    pub note_count: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropPreferences {
    #[serde(default = "default_true")]
    pub image_enabled: bool,
    #[serde(default = "default_backdrop_fit")]
    pub image_fit: String,
    #[serde(default = "default_backdrop_image_opacity")]
    pub image_opacity: f64,
    #[serde(default)]
    pub image_blur: u32,
    #[serde(default = "default_backdrop_animation")]
    pub animation: String,
    #[serde(default = "default_backdrop_animation_speed")]
    pub animation_speed: String,
    #[serde(default = "default_backdrop_animation_intensity")]
    pub animation_intensity: f64,
}

fn default_backdrop_fit() -> String {
    "cover".to_string()
}

fn default_backdrop_image_opacity() -> f64 {
    0.45
}

fn default_backdrop_animation() -> String {
    "none".to_string()
}

fn default_backdrop_animation_speed() -> String {
    "normal".to_string()
}

fn default_backdrop_animation_intensity() -> f64 {
    0.65
}

impl Default for BackdropPreferences {
    fn default() -> Self {
        Self {
            image_enabled: true,
            image_fit: default_backdrop_fit(),
            image_opacity: default_backdrop_image_opacity(),
            image_blur: 0,
            animation: default_backdrop_animation(),
            animation_speed: default_backdrop_animation_speed(),
            animation_intensity: default_backdrop_animation_intensity(),
        }
    }
}

impl BackdropPreferences {
    pub fn normalized(mut self) -> Self {
        if !matches!(self.image_fit.as_str(), "cover" | "contain" | "tile") {
            self.image_fit = default_backdrop_fit();
        }
        self.image_opacity = if self.image_opacity.is_finite() {
            (self.image_opacity * 100.0).round() / 100.0
        } else {
            default_backdrop_image_opacity()
        }
        .clamp(0.1, 1.0);
        self.image_blur = self.image_blur.min(24);
        if !matches!(
            self.animation.as_str(),
            "none"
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
                | "sunset-curtain"
        ) {
            self.animation = default_backdrop_animation();
        }
        if !matches!(self.animation_speed.as_str(), "slow" | "normal" | "fast") {
            self.animation_speed = default_backdrop_animation_speed();
        }
        self.animation_intensity = if self.animation_intensity.is_finite() {
            (self.animation_intensity * 100.0).round() / 100.0
        } else {
            default_backdrop_animation_intensity()
        }
        .clamp(0.1, 1.0);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookPreferences {
    #[serde(default = "default_look_font")]
    pub font: String,
    #[serde(default = "default_look_leading")]
    pub leading: f64,
    #[serde(default = "default_look_width")]
    pub width: u32,
    #[serde(default = "default_look_density")]
    pub density: String,
    #[serde(default = "default_look_radius")]
    pub radius: String,
}

fn default_look_font() -> String {
    "Default".to_string()
}

fn default_look_leading() -> f64 {
    1.72
}

fn default_look_width() -> u32 {
    74
}

fn default_look_density() -> String {
    "normal".to_string()
}

fn default_look_radius() -> String {
    "default".to_string()
}

impl Default for LookPreferences {
    fn default() -> Self {
        Self {
            font: default_look_font(),
            leading: default_look_leading(),
            width: default_look_width(),
            density: default_look_density(),
            radius: default_look_radius(),
        }
    }
}

impl LookPreferences {
    pub fn normalized(mut self) -> Self {
        if !matches!(
            self.font.as_str(),
            "Default" | "Mono" | "Book" | "System" | "Modern"
        ) {
            self.font = default_look_font();
        }
        self.leading = if self.leading.is_finite() {
            (self.leading * 100.0).round() / 100.0
        } else {
            default_look_leading()
        }
        .clamp(1.1, 2.6);
        self.width = self.width.clamp(40, 140);
        if !matches!(self.density.as_str(), "compact" | "normal") {
            self.density = default_look_density();
        }
        if !matches!(
            self.radius.as_str(),
            "sharp" | "subtle" | "default" | "rounded"
        ) {
            self.radius = default_look_radius();
        }
        self
    }
}

/// OS-specific desktop preferences synced separately for Windows, macOS, and Linux.
/// Fields are optional so legacy/partial payloads safely merge without clobbering local values.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopPreferences {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pill: Option<PillConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backdrop: Option<BackdropPreferences>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look: Option<LookPreferences>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zoom: Option<f64>,
}

impl DesktopPreferences {
    pub fn normalized(mut self) -> Self {
        if let Some(ref mut pill) = self.pill {
            pill.opacity = pill.opacity.clamp(55, 100);
        }
        self.opacity = self.opacity.filter(|v| v.is_finite()).map(|v| {
            let rounded = (v * 100.0).round() / 100.0;
            rounded.clamp(0.45, 1.0)
        });
        self.backdrop = self.backdrop.map(BackdropPreferences::normalized);
        self.look = self.look.map(LookPreferences::normalized);
        self.zoom = self.zoom.filter(|v| v.is_finite()).map(|v| {
            let rounded = (v * 100.0).round() / 100.0;
            rounded.clamp(0.5, 2.0)
        });
        self
    }

    pub fn strip_machine_local(mut self) -> Self {
        if let Some(ref mut pill) = self.pill {
            pill.x = None;
            pill.y = None;
        }
        self
    }

    pub fn is_default_syncable(&self) -> bool {
        let pill_default = match &self.pill {
            None => true,
            Some(p) => {
                let mut normalized = p.clone();
                normalized.x = None;
                normalized.y = None;
                normalized == PillConfig::default()
            }
        };
        let opacity_default = self
            .opacity
            .map(|v| (v - 1.0).abs() < f64::EPSILON)
            .unwrap_or(true);
        let backdrop_default = self
            .backdrop
            .as_ref()
            .map(|b| *b == BackdropPreferences::default())
            .unwrap_or(true);
        let look_default = self
            .look
            .as_ref()
            .map(|l| *l == LookPreferences::default())
            .unwrap_or(true);
        let zoom_default = self
            .zoom
            .map(|v| (v - 1.0).abs() < f64::EPSILON)
            .unwrap_or(true);
        pill_default && opacity_default && backdrop_default && look_default && zoom_default
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PillStyle {
    Obsidian,
    LiquidGlass,
    AdaptiveMinimal,
}

impl<'de> Deserialize<'de> for PillStyle {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let raw = String::deserialize(deserializer)?;
        Ok(match raw.as_str() {
            "obsidian" => PillStyle::Obsidian,
            "liquid-glass" | "liquidGlass" | "glass" => PillStyle::LiquidGlass,
            "adaptive-minimal" | "adaptiveMinimal" | "minimal" | "light" | "theme" => {
                PillStyle::AdaptiveMinimal
            }
            _ => PillStyle::Obsidian,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillShape {
    Capsule,
    Rounded,
    Squircle,
    Sharp,
    Chamfer,
    Split,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillOrientation {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PillDockPreset {
    Taskbar,
    TopLeft,
    TopCenter,
    TopRight,
    MiddleLeft,
    MiddleRight,
    BottomLeft,
    BottomCenter,
    BottomRight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillSize {
    Compact,
    Comfortable,
    Large,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PillAnimation {
    None,
    Aurora,
    Shimmer,
    Breathe,
    BorderBeam,
    Starlight,
    PulseSync,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillAnimationSpeed {
    Slow,
    Normal,
    Fast,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillBorderStyle {
    Subtle,
    Glow,
    Accent,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillFontStyle {
    Sans,
    Mono,
    Display,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillPanelSectionId {
    Monitor,
    Media,
    Usage,
    Notes,
    Bookmarks,
    Terminal,
    Apps,
    Jobs,
    Tools,
    Sync,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PillItemId {
    Clock,
    Cpu,
    Gpu,
    Memory,
    NetworkUp,
    NetworkDown,
    Storage,
    Uptime,
    AiUsage,
    Media,
}

fn default_true() -> bool {
    true
}

fn default_pill_style() -> PillStyle {
    PillStyle::Obsidian
}

fn default_pill_shape() -> PillShape {
    PillShape::Capsule
}

fn default_pill_orientation() -> PillOrientation {
    PillOrientation::Horizontal
}

fn default_pill_dock() -> PillDockPreset {
    PillDockPreset::Taskbar
}

fn default_pill_size() -> PillSize {
    PillSize::Comfortable
}

fn default_pill_animation() -> PillAnimation {
    PillAnimation::None
}

fn default_pill_animation_speed() -> PillAnimationSpeed {
    PillAnimationSpeed::Normal
}

fn default_pill_border_style() -> PillBorderStyle {
    PillBorderStyle::Subtle
}

fn default_pill_font_style() -> PillFontStyle {
    PillFontStyle::Sans
}

fn default_pill_opacity() -> u8 {
    100
}

fn default_pill_panel_sections() -> Vec<PillPanelSectionId> {
    let mut sections = vec![PillPanelSectionId::Monitor, PillPanelSectionId::Media];
    if crate::usage::AI_USAGE_ENABLED {
        sections.push(PillPanelSectionId::Usage);
    }
    sections.push(PillPanelSectionId::Notes);
    sections
}

// Older configurations can include retired items in an otherwise valid order.
fn deserialize_pill_item_order<'de, D>(deserializer: D) -> Result<Vec<PillItemId>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let ids = Vec::<String>::deserialize(deserializer)?;
    Ok(ids
        .into_iter()
        .filter_map(|id| serde_json::from_value(serde_json::Value::String(id)).ok())
        .collect())
}

fn default_pill_item_order() -> Vec<PillItemId> {
    let mut order = vec![
        PillItemId::Clock,
        PillItemId::Cpu,
        PillItemId::Gpu,
        PillItemId::Memory,
        PillItemId::NetworkUp,
        PillItemId::NetworkDown,
        PillItemId::Storage,
        PillItemId::Uptime,
    ];
    if crate::usage::AI_USAGE_ENABLED {
        order.push(PillItemId::AiUsage);
    }
    order.push(PillItemId::Media);
    order
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillItems {
    #[serde(default)]
    pub clock: bool,
    #[serde(default = "default_true")]
    pub cpu: bool,
    #[serde(default = "default_true")]
    pub gpu: bool,
    #[serde(default = "default_true")]
    pub memory: bool,
    #[serde(default = "default_true")]
    pub network_up: bool,
    #[serde(default = "default_true")]
    pub network_down: bool,
    #[serde(default)]
    pub storage: bool,
    #[serde(default)]
    pub uptime: bool,
    #[serde(default)]
    pub ai_usage: bool,
    #[serde(default)]
    pub media: bool,
}

impl Default for PillItems {
    fn default() -> Self {
        Self {
            clock: false,
            cpu: true,
            gpu: true,
            memory: true,
            network_up: true,
            network_down: true,
            storage: false,
            uptime: false,
            ai_usage: false,
            media: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub items: PillItems,
    #[serde(
        default = "default_pill_item_order",
        deserialize_with = "deserialize_pill_item_order"
    )]
    pub item_order: Vec<PillItemId>,
    #[serde(default = "default_true")]
    pub use_24_hour: bool,
    #[serde(default = "default_pill_style")]
    pub style: PillStyle,
    #[serde(default = "default_pill_shape")]
    pub shape: PillShape,
    #[serde(default = "default_pill_orientation")]
    pub orientation: PillOrientation,
    #[serde(default = "default_pill_dock")]
    pub dock: PillDockPreset,
    #[serde(default = "default_pill_size")]
    pub size: PillSize,
    #[serde(default = "default_pill_animation")]
    pub animation: PillAnimation,
    #[serde(default = "default_pill_animation_speed")]
    pub animation_speed: PillAnimationSpeed,
    #[serde(default = "default_pill_border_style")]
    pub border_style: PillBorderStyle,
    #[serde(default = "default_pill_font_style")]
    pub font_style: PillFontStyle,
    #[serde(default = "default_pill_opacity")]
    pub opacity: u8,
    #[serde(default)]
    pub show_dividers: bool,
    #[serde(default)]
    pub show_mini_bars: bool,
    #[serde(default = "default_true")]
    pub show_top_apps: bool,
    #[serde(default = "default_pill_panel_sections")]
    pub panel_sections: Vec<PillPanelSectionId>,
    #[serde(default)]
    pub locked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<i32>,
}

impl Default for PillConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            items: PillItems::default(),
            item_order: default_pill_item_order(),
            use_24_hour: true,
            style: default_pill_style(),
            shape: default_pill_shape(),
            orientation: default_pill_orientation(),
            dock: default_pill_dock(),
            size: default_pill_size(),
            animation: default_pill_animation(),
            animation_speed: default_pill_animation_speed(),
            border_style: default_pill_border_style(),
            font_style: default_pill_font_style(),
            opacity: default_pill_opacity(),
            show_dividers: false,
            show_mini_bars: false,
            show_top_apps: true,
            panel_sections: default_pill_panel_sections(),
            locked: false,
            x: None,
            y: None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillMediaSnapshot {
    pub active: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub source_app: String,
    pub is_playing: bool,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub last_updated_ms: u64,
    pub thumbnail_data_url: Option<String>,
    pub can_seek: bool,
    pub can_skip_next: bool,
    pub can_skip_prev: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillPanelBookmarkSummary {
    pub id: String,
    pub title: String,
    pub host: String,
    pub url: String,
    pub pinned: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillPanelSnapshot {
    pub pinned_notes: Vec<String>,
    pub bookmarks: Vec<PillPanelBookmarkSummary>,
    pub sync_connected: bool,
    pub sync_repo: Option<String>,
    pub sync_branch: Option<String>,
    pub last_synced_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillAiUsageSummary {
    pub provider_id: String,
    pub provider_label: String,
    pub text: String,
    pub title: String,
    pub has_error: bool,
    #[serde(default)]
    pub alert_level: Option<String>,
    #[serde(default)]
    pub peak_percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PillNoticeEvent {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub ext: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFilePreview {
    pub rel_path: String,
    pub content: String,
    pub size: u64,
    pub line_count: usize,
    pub truncated: bool,
    pub is_binary: bool,
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvKeyDiff {
    pub key: String,
    pub in_env: bool,
    pub in_example: bool,
    pub is_empty_in_env: bool,
    pub example_hint: Option<String>,
    pub masked_value: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvComparison {
    pub env_rel: String,
    pub example_rel: String,
    pub env_exists: bool,
    pub example_exists: bool,
    pub keys: Vec<EnvKeyDiff>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTextMatch {
    pub rel_path: String,
    pub line: usize,
    #[serde(default)]
    pub col: usize,
    #[serde(default)]
    pub match_len: usize,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGlobalSearchRequest {
    pub root: String,
    pub query: String,
    #[serde(default)]
    pub match_case: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub include_ignored: bool,
    #[serde(default)]
    pub include_pattern: String,
    #[serde(default)]
    pub exclude_pattern: String,
    #[serde(default)]
    pub max_results: Option<usize>,
    #[serde(default)]
    pub max_file_results: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGlobalSearchResult {
    pub file_matches: Vec<String>,
    pub content_matches: Vec<ProjectTextMatch>,
    pub total_files_scanned: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGitBlameLine {
    pub author: String,
    pub date: String,
    pub summary: String,
    pub commit_sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: String,
    pub text: String,
    pub preview: String,
    pub created_at: String,
    pub pinned: bool,
    pub redacted: bool,
    pub char_count: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_settings_are_valid() {
        let settings = AppSettings::default();
        assert_eq!(settings.theme, "dark");
        assert_eq!(settings.editor_mode, "split");
        assert!(settings.restore_note_tabs);
        assert!(settings.is_default_syncable_settings());

        // Legacy settings JSON without restoreNoteTabs defaults to enabled
        let legacy: AppSettings = serde_json::from_str(r#"{"theme":"dark"}"#).unwrap();
        assert!(legacy.restore_note_tabs);

        // Machine-local fields and explicit default-equivalent options remain default
        let mut with_local = settings.clone();
        with_local.vault_path = Some("D:\\CustomVault".to_string());
        with_local.github_client_id = "local-client-id".to_string();
        with_local.close_behavior = Some("saveAndClose".to_string());
        with_local.sync_conflict_strategy = Some("ask".to_string());
        assert!(with_local.is_default_syncable_settings());

        // Changing a syncable preference marks settings as customized
        let mut customized = settings.clone();
        customized.theme = "ocean".to_string();
        assert!(!customized.is_default_syncable_settings());

        let mut tabs_off = settings;
        tabs_off.restore_note_tabs = false;
        assert!(!tabs_off.is_default_syncable_settings());
    }
}
