use crate::desktop::Monitor;
use crate::models::{
    PillAiUsageSummary, PillConfig, PillDockPreset, PillGlassEffect, PillMediaSnapshot,
    PillNoticeEvent, PillOrientation, PillPanelBookmarkSummary, PillPanelSectionId,
    PillPanelSnapshot, PillShape,
};
use crate::now_playing::NowPlayingState;
use crate::AppState;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tokio::sync::Notify;

pub const PILL_LABEL: &str = "pill";
const DEFAULT_PILL_WIDTH: f64 = 380.0;
const DEFAULT_PILL_HEIGHT: f64 = 44.0;
const MIN_PILL_WIDTH: f64 = 72.0;
const MAX_PILL_WIDTH: f64 = 1080.0;
const MIN_PILL_HEIGHT: f64 = 30.0;
const MAX_PILL_HEIGHT: f64 = 760.0;

#[derive(Debug, Clone, Default)]
struct PillLoopFlags {
    enabled: bool,
    needs_stats: bool,
    needs_media: bool,
}

impl PillLoopFlags {
    fn from_config(config: &PillConfig) -> Self {
        Self {
            enabled: config.enabled,
            needs_stats: needs_stats(config),
            needs_media: needs_media(config),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PillGlassState {
    effect: PillGlassEffect,
    shape: PillShape,
    orientation: PillOrientation,
}

impl Default for PillGlassState {
    fn default() -> Self {
        Self {
            effect: PillGlassEffect::None,
            shape: PillShape::Capsule,
            orientation: PillOrientation::Horizontal,
        }
    }
}

impl PillGlassState {
    fn from_config(config: &PillConfig) -> Self {
        Self {
            effect: config.glass_effect,
            shape: config.shape,
            orientation: config.orientation,
        }
    }
}

#[derive(Default)]
pub struct PillRuntime {
    loop_gen: AtomicU64,
    panel_watch_gen: AtomicU64,
    move_seq: AtomicU64,
    opening: AtomicBool,
    wake_loops: Arc<Notify>,
    loop_flags: Mutex<PillLoopFlags>,
    glass_state: Mutex<PillGlassState>,
    usage_summary: Mutex<Option<PillAiUsageSummary>>,
    tray_toggle_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    anchored_dock: Mutex<Option<PillDockPreset>>,
    suppress_move_until: Mutex<Option<Instant>>,
    is_dragging: AtomicBool,
    is_locked: AtomicBool,
}

impl PillRuntime {
    pub fn set_tray_toggle_item(&self, item: CheckMenuItem<tauri::Wry>) {
        if let Ok(mut guard) = self.tray_toggle_item.lock() {
            *guard = Some(item);
        }
    }

    pub fn sync_tray_checkbox(&self, enabled: bool) {
        if let Ok(guard) = self.tray_toggle_item.lock() {
            if let Some(ref item) = *guard {
                let _ = item.set_checked(enabled);
            }
        }
    }

    fn suppress_move_events(&self, duration: Duration) {
        if let Ok(mut guard) = self.suppress_move_until.lock() {
            *guard = Some(Instant::now() + duration);
        }
    }

    fn is_move_suppressed(&self) -> bool {
        if let Ok(guard) = self.suppress_move_until.lock() {
            if let Some(until) = *guard {
                return Instant::now() < until;
            }
        }
        false
    }

    fn set_anchored_dock(&self, dock: Option<PillDockPreset>) {
        if let Ok(mut guard) = self.anchored_dock.lock() {
            *guard = dock;
        }
    }

    fn anchored_dock(&self) -> Option<PillDockPreset> {
        self.anchored_dock.lock().ok().and_then(|g| *g)
    }

    fn set_locked(&self, locked: bool) {
        self.is_locked.store(locked, Ordering::SeqCst);
    }

    fn is_locked(&self) -> bool {
        self.is_locked.load(Ordering::SeqCst)
    }

    fn set_loop_flags(&self, config: &PillConfig) {
        if let Ok(mut guard) = self.loop_flags.lock() {
            *guard = PillLoopFlags::from_config(config);
        }
    }

    fn set_glass_state(&self, config: &PillConfig) {
        if let Ok(mut guard) = self.glass_state.lock() {
            *guard = PillGlassState::from_config(config);
        }
    }

    pub(crate) fn glass_effect(&self) -> PillGlassEffect {
        self.glass_state
            .lock()
            .map(|g| g.effect)
            .unwrap_or(PillGlassEffect::None)
    }

    fn glass_state(&self) -> PillGlassState {
        self.glass_state.lock().map(|g| *g).unwrap_or_default()
    }

    fn loop_flags(&self) -> PillLoopFlags {
        self.loop_flags
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn stop_all(&self) {
        self.loop_gen.fetch_add(1, Ordering::SeqCst);
        self.panel_watch_gen.fetch_add(1, Ordering::SeqCst);
        self.wake_loops.notify_waiters();
    }
}

fn needs_media(config: &PillConfig) -> bool {
    config.enabled
        && (config.items.media || config.panel_sections.contains(&PillPanelSectionId::Media))
}

pub fn apply_pill_config(app: &AppHandle, config: &PillConfig) -> Result<(), String> {
    let runtime = app.state::<PillRuntime>();
    runtime.sync_tray_checkbox(config.enabled);
    runtime.set_locked(config.locked);
    runtime.set_loop_flags(config);
    runtime.set_glass_state(config);
    runtime.wake_loops.notify_waiters();

    if config.enabled {
        open_pill_window(app, config)?;
        if let Some(win) = app.get_webview_window(PILL_LABEL) {
            apply_pill_glass(app, &win, config.glass_effect, config.shape, config.orientation);
        }
        if let Some(panel_win) = app.get_webview_window(panel::LABEL) {
            apply_panel_glass(app, &panel_win, config.glass_effect);
        }
    } else {
        close_pill_window(app);
    }
    Ok(())
}

/// Logical corner radius matching `.desktop-pill-shell[data-pill-shape]` in `pill.css`.
/// Returns `None` for non-rounded or detached shapes (chamfer, split) where a rectangular
/// native OS blur region would leak beyond the rendered surface.
fn logical_glass_corner_radius(
    shape: PillShape,
    orientation: PillOrientation,
    inner_h: f64,
) -> Option<f64> {
    match shape {
        PillShape::Capsule => match orientation {
            PillOrientation::Vertical => Some(26.0),
            PillOrientation::Horizontal => Some((inner_h / 2.0).max(1.0)),
        },
        PillShape::Rounded => Some(11.0),
        PillShape::Squircle => Some(16.0),
        PillShape::Sharp => Some(4.0),
        PillShape::Chamfer | PillShape::Split => None,
    }
}

#[cfg(windows)]
fn apply_window_round_region(
    app: &AppHandle,
    win: &WebviewWindow,
    inset_logical: f64,
    radius_logical: Option<f64>,
) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};

    let Ok(raw_hwnd) = win.hwnd() else {
        return;
    };
    let hwnd_val = raw_hwnd.0 as usize;
    let size = match win.outer_size() {
        Ok(s) => s,
        Err(_) => return,
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let _ = app.run_on_main_thread(move || {
        let hwnd = hwnd_val as HWND;
        unsafe {
            match radius_logical {
                Some(r) if size.width > 0 && size.height > 0 => {
                    let inset = (inset_logical * scale).round() as i32;
                    let left = inset.max(0);
                    let top = inset.max(0);
                    let right = (size.width as i32 - inset + 1).max(left + 1);
                    let bottom = (size.height as i32 - inset + 1).max(top + 1);
                    let diameter = ((r * 2.0 * scale).round() as i32).max(0);
                    let hrgn = CreateRoundRectRgn(left, top, right, bottom, diameter, diameter);
                    if !hrgn.is_null() && SetWindowRgn(hwnd, hrgn, 1) == 0 {
                        DeleteObject(hrgn);
                    }
                }
                _ => {
                    SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
                }
            }
        }
    });
}

#[cfg(windows)]
fn windows_glass_tint(effect: PillGlassEffect) -> tauri::window::Color {
    use tauri::window::Color;
    match effect {
        PillGlassEffect::None => Color(0, 0, 0, 0),
        PillGlassEffect::Frosted => Color(28, 34, 48, 22),
        PillGlassEffect::Liquid => Color(240, 248, 255, 10),
        PillGlassEffect::Clear => Color(255, 255, 255, 2),
        PillGlassEffect::Tinted => Color(42, 58, 92, 30),
        PillGlassEffect::Smoked => Color(10, 12, 18, 60),
    }
}

#[cfg(target_os = "macos")]
fn macos_glass_effects(effect: PillGlassEffect) -> Vec<tauri::window::Effect> {
    use tauri::window::Effect;
    match effect {
        PillGlassEffect::None => vec![],
        PillGlassEffect::Frosted => vec![Effect::HudWindow],
        PillGlassEffect::Liquid => vec![Effect::LiquidGlassRegular, Effect::Popover],
        PillGlassEffect::Clear => vec![Effect::LiquidGlassClear, Effect::Tooltip],
        PillGlassEffect::Tinted => vec![Effect::Sidebar],
        PillGlassEffect::Smoked => vec![Effect::UnderWindowBackground],
    }
}

fn apply_native_glass(
    app: &AppHandle,
    win: &WebviewWindow,
    effect: PillGlassEffect,
    inset_logical: f64,
    radius_logical: Option<f64>,
) {
    #[cfg(windows)]
    {
        use tauri::window::{Effect, EffectsBuilder};
        if effect != PillGlassEffect::None {
            if let Some(radius) = radius_logical {
                let cfg = EffectsBuilder::new()
                    .effect(Effect::Acrylic)
                    .color(windows_glass_tint(effect))
                    .build();
                let _ = win.set_effects(Some(cfg));
                apply_window_round_region(app, win, inset_logical, Some(radius));
                return;
            }
        }
        let _ = win.set_effects(None);
        apply_window_round_region(app, win, inset_logical, None);
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (app, inset_logical);
        use tauri::window::{EffectState, EffectsBuilder};
        if effect != PillGlassEffect::None {
            if let Some(radius) = radius_logical {
                let cfg = EffectsBuilder::new()
                    .effects(macos_glass_effects(effect))
                    .state(EffectState::Active)
                    .radius(radius)
                    .build();
                let _ = win.set_effects(Some(cfg));
                return;
            }
        }
        let _ = win.set_effects(None);
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (app, win, effect, inset_logical, radius_logical);
    }
}

pub fn apply_pill_glass(
    app: &AppHandle,
    win: &WebviewWindow,
    effect: PillGlassEffect,
    shape: PillShape,
    orientation: PillOrientation,
) {
    const STAGE_PAD: f64 = 8.0;
    let radius = if effect == PillGlassEffect::None {
        None
    } else {
        let scale = win.scale_factor().unwrap_or(1.0);
        let inner_h = win
            .outer_size()
            .map(|s| (s.height as f64 / scale - STAGE_PAD * 2.0).max(1.0))
            .unwrap_or(36.0);
        logical_glass_corner_radius(shape, orientation, inner_h)
    };
    apply_native_glass(app, win, effect, STAGE_PAD, radius);
}

pub fn apply_panel_glass(app: &AppHandle, panel: &WebviewWindow, effect: PillGlassEffect) {
    const STAGE_PAD: f64 = 8.0;
    const PANEL_RADIUS: f64 = 8.0;
    let radius = if effect == PillGlassEffect::None {
        None
    } else {
        Some(PANEL_RADIUS)
    };
    apply_native_glass(app, panel, effect, STAGE_PAD, radius);
}

fn needs_stats(config: &PillConfig) -> bool {
    let items = &config.items;
    items.cpu
        || items.gpu
        || items.memory
        || items.network_up
        || items.network_down
        || items.storage
        || items.uptime
        || config.panel_sections.contains(&PillPanelSectionId::Monitor)
}

pub mod panel;

fn create_window(
    app: &AppHandle,
    label: &str,
    width: f64,
    height: f64,
) -> Result<WebviewWindow, String> {
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(if label == PILL_LABEL {
            "Luremo Pill"
        } else {
            "Luremo Pill Panel"
        })
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .focused(false)
        .visible(false)
        .initialization_script(format!(r#"window.__RBOX_WINDOW__ = "{label}";"#));

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create desktop pill window: {e}"))?;

    #[cfg(windows)]
    apply_tool_window_styles(app, &win);

    Ok(win)
}

pub fn open_pill_window(app: &AppHandle, config: &PillConfig) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(PILL_LABEL) {
        let _ = win.show();
        return Ok(());
    }

    let runtime = app.state::<PillRuntime>();
    if runtime
        .opening
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    struct OpenGuard<'a>(&'a AtomicBool);
    impl Drop for OpenGuard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _open_guard = OpenGuard(&runtime.opening);

    let win = create_window(app, PILL_LABEL, DEFAULT_PILL_WIDTH, DEFAULT_PILL_HEIGHT)?;
    if let Err(err) = create_window(app, panel::LABEL, panel::SIZE, panel::SIZE) {
        let _ = win.destroy();
        return Err(err);
    }

    runtime.set_locked(config.locked);
    runtime.set_glass_state(config);
    runtime.suppress_move_events(Duration::from_millis(600));
    position_pill_window(app, &win, config);
    apply_pill_glass(app, &win, config.glass_effect, config.shape, config.orientation);
    if let Some(panel_win) = app.get_webview_window(panel::LABEL) {
        apply_panel_glass(app, &panel_win, config.glass_effect);
    }

    let _ = win.show();
    #[cfg(windows)]
    ensure_win_topmost(app, &win);

    // Start background emitter loops scoped to this pill lifetime
    runtime.set_loop_flags(config);
    let gen = runtime.loop_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let wake = Arc::clone(&runtime.wake_loops);
    wake.notify_waiters();

    let app_for_stats = app.clone();
    let wake_for_stats = Arc::clone(&wake);
    tauri::async_runtime::spawn(async move {
        // Send an early sample once the webview finishes attaching listeners
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(350)) => {}
            _ = wake_for_stats.notified() => {}
        }
        loop {
            let rt = app_for_stats.state::<PillRuntime>();
            if rt.loop_gen.load(Ordering::SeqCst) != gen {
                break;
            }
            if app_for_stats.get_webview_window(PILL_LABEL).is_none() {
                break;
            }
            let flags = rt.loop_flags();
            if flags.enabled && flags.needs_stats {
                let monitor = app_for_stats.state::<Monitor>().inner().clone();
                let sampled =
                    tauri::async_runtime::spawn_blocking(move || monitor.sample_stats().ok())
                        .await
                        .ok()
                        .flatten();
                if let Some(stats) = sampled {
                    let _ = app_for_stats.emit_to(PILL_LABEL, "pill-stats", stats);
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                _ = wake_for_stats.notified() => {}
            }
        }
    });

    let app_for_media = app.clone();
    let wake_for_media = Arc::clone(&wake);
    tauri::async_runtime::spawn(async move {
        let mut last_sent: Option<PillMediaSnapshot> = None;
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(400)) => {}
            _ = wake_for_media.notified() => {}
        }
        loop {
            let rt = app_for_media.state::<PillRuntime>();
            if rt.loop_gen.load(Ordering::SeqCst) != gen {
                break;
            }
            if app_for_media.get_webview_window(PILL_LABEL).is_none() {
                break;
            }
            let flags = rt.loop_flags();
            if flags.enabled && flags.needs_media {
                let app_clone = app_for_media.clone();
                let snap = tauri::async_runtime::spawn_blocking(move || {
                    app_clone.state::<NowPlayingState>().sample_media()
                })
                .await
                .ok();
                if let Some(current) = snap {
                    let changed = match last_sent.as_ref() {
                        None => true,
                        Some(prev) => {
                            prev.active != current.active
                                || prev.title != current.title
                                || prev.artist != current.artist
                                || prev.is_playing != current.is_playing
                                || prev.duration_ms != current.duration_ms
                                || prev.thumbnail_data_url != current.thumbnail_data_url
                                || prev.position_ms.abs_diff(current.position_ms) > 1800
                        }
                    };
                    if changed {
                        let _ = app_for_media.emit_to(PILL_LABEL, "pill-media", &current);
                        last_sent = Some(current);
                    }
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
                _ = wake_for_media.notified() => {}
            }
        }
    });

    #[cfg(windows)]
    {
        let app_for_z = app.clone();
        let wake_for_z = Arc::clone(&wake);
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_millis(1500)) => {}
                    _ = wake_for_z.notified() => {}
                }
                if app_for_z
                    .state::<PillRuntime>()
                    .loop_gen
                    .load(Ordering::SeqCst)
                    != gen
                {
                    break;
                }
                if let Some(w) = app_for_z.get_webview_window(PILL_LABEL) {
                    ensure_win_topmost(&app_for_z, &w);
                } else {
                    break;
                }
            }
        });
    }

    Ok(())
}

pub fn close_pill_window(app: &AppHandle) {
    let runtime = app.state::<PillRuntime>();
    runtime.stop_all();
    runtime.set_anchored_dock(None);
    if let Some(panel) = app.get_webview_window(panel::LABEL) {
        let _ = panel.destroy();
    }
    if let Some(win) = app.get_webview_window(PILL_LABEL) {
        let _ = win.destroy();
    }
}

pub fn position_pill_window(app: &AppHandle, win: &WebviewWindow, config: &PillConfig) {
    let scale = win.scale_factor().unwrap_or(1.0);
    let size = win.outer_size().unwrap_or(PhysicalSize::new(
        (DEFAULT_PILL_WIDTH * scale).round() as u32,
        (DEFAULT_PILL_HEIGHT * scale).round() as u32,
    ));
    let w = size.width as i32;
    let h = size.height as i32;
    let runtime = app.state::<PillRuntime>();

    if let (Some(x), Some(y)) = (config.x, config.y) {
        if is_position_on_any_monitor(app, x, y, w, h) {
            runtime.set_anchored_dock(None);
            let _ = win.set_position(PhysicalPosition::new(x, y));
            return;
        }
    }

    if let Some((x, y)) = dock_pill_position(app, config.dock, w, h) {
        runtime.set_anchored_dock(Some(config.dock));
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
}

fn is_position_on_any_monitor(app: &AppHandle, x: i32, y: i32, w: i32, h: i32) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let min_visible = 24;
    monitors.iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        let m_right = mp.x + ms.width as i32;
        let m_bottom = mp.y + ms.height as i32;
        x + w >= mp.x + min_visible
            && x <= m_right - min_visible
            && y + h >= mp.y + min_visible
            && y <= m_bottom - min_visible
    })
}

fn primary_work_area(app: &AppHandle) -> Option<(i32, i32, i32, i32)> {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETWORKAREA};

        let mut wa = RECT::default();
        if unsafe {
            SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut wa as *mut RECT as *mut c_void, 0)
        } != 0
        {
            return Some((wa.left, wa.top, wa.right, wa.bottom));
        }
    }

    let monitor = app.primary_monitor().ok().flatten()?;
    let mp = monitor.position();
    let ms = monitor.size();
    Some((mp.x, mp.y, mp.x + ms.width as i32, mp.y + ms.height as i32))
}

fn dock_pill_position(
    app: &AppHandle,
    dock: PillDockPreset,
    width_px: i32,
    height_px: i32,
) -> Option<(i32, i32)> {
    if dock == PillDockPreset::Taskbar {
        return default_pill_position(app, width_px, height_px);
    }

    let (left, top, right, bottom) = primary_work_area(app)?;
    let margin = 12;
    let center_x = left + ((right - left) - width_px) / 2;
    let center_y = top + ((bottom - top) - height_px) / 2;

    let (x, y) = match dock {
        PillDockPreset::Taskbar => unreachable!(),
        PillDockPreset::TopLeft => (left + margin, top + margin),
        PillDockPreset::TopCenter => (center_x, top + margin),
        PillDockPreset::TopRight => (right - width_px - margin, top + margin),
        PillDockPreset::MiddleLeft => (left + margin, center_y),
        PillDockPreset::MiddleRight => (right - width_px - margin, center_y),
        PillDockPreset::BottomLeft => (left + margin, bottom - height_px - margin),
        PillDockPreset::BottomCenter => (center_x, bottom - height_px - margin),
        PillDockPreset::BottomRight => (right - width_px - margin, bottom - height_px - margin),
    };

    let clamped_x = x.max(left + 4).min((right - width_px - 4).max(left + 4));
    let clamped_y = y.max(top + 4).min((bottom - height_px - 4).max(top + 4));
    Some((clamped_x, clamped_y))
}

fn default_pill_position(app: &AppHandle, width_px: i32, height_px: i32) -> Option<(i32, i32)> {
    #[cfg(windows)]
    {
        if let Some(pos) = windows_tray_adjacent_position(width_px, height_px) {
            return Some(pos);
        }
    }

    let monitor = app.primary_monitor().ok().flatten()?;
    let mp = monitor.position();
    let ms = monitor.size();
    let margin = 12;
    let x = mp.x + ms.width as i32 - width_px - margin;
    let y = mp.y + ms.height as i32 - height_px - margin;
    Some((x.max(mp.x), y.max(mp.y)))
}

#[cfg(windows)]
fn apply_tool_window_styles(app: &AppHandle, win: &WebviewWindow) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_ASYNCWINDOWPOS,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW,
    };

    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd_val = raw_hwnd.0 as usize;
        let _ = app.run_on_main_thread(move || {
            let hwnd = hwnd_val as HWND;
            unsafe {
                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let next = ex_style | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize;
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_FRAMECHANGED
                        | SWP_NOMOVE
                        | SWP_NOSIZE
                        | SWP_NOACTIVATE
                        | SWP_NOZORDER
                        | SWP_ASYNCWINDOWPOS,
                );
            }
        });
    }
}

#[cfg(windows)]
fn ensure_win_topmost(app: &AppHandle, win: &WebviewWindow) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOOWNERZORDER, SWP_NOSIZE,
    };

    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd_val = raw_hwnd.0 as usize;
        let _ = app.run_on_main_thread(move || {
            let hwnd = hwnd_val as HWND;
            unsafe {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE
                        | SWP_NOSIZE
                        | SWP_NOACTIVATE
                        | SWP_NOOWNERZORDER
                        | SWP_ASYNCWINDOWPOS,
                );
            }
        });
    }
}

#[cfg(windows)]
fn windows_tray_adjacent_position(width_px: i32, height_px: i32) -> Option<(i32, i32)> {
    use std::ffi::c_void;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, FindWindowW, GetWindowRect, SystemParametersInfoW, SPI_GETWORKAREA,
    };

    let taskbar_class: Vec<u16> = "Shell_TrayWnd".encode_utf16().chain([0]).collect();
    let tray_class: Vec<u16> = "TrayNotifyWnd".encode_utf16().chain([0]).collect();

    unsafe {
        let taskbar = FindWindowW(taskbar_class.as_ptr(), std::ptr::null());
        if !taskbar.is_null() {
            let mut tb_rect = RECT::default();
            if GetWindowRect(taskbar, &mut tb_rect) != 0 {
                let tray =
                    FindWindowExW(taskbar, null_mut(), tray_class.as_ptr(), std::ptr::null());
                let mut tray_rect = RECT::default();
                let gap = 8;
                let right_edge = if !tray.is_null() && GetWindowRect(tray, &mut tray_rect) != 0 {
                    tray_rect.left - gap
                } else {
                    tb_rect.right - 220
                };
                let tb_height = tb_rect.bottom - tb_rect.top;
                let x = (right_edge - width_px).max(tb_rect.left + 4);
                let y = tb_rect.top + (tb_height - height_px) / 2;
                return Some((x, y));
            }
        }

        let mut work_area = RECT::default();
        if SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            &mut work_area as *mut RECT as *mut c_void,
            0,
        ) != 0
        {
            let x = (work_area.right - width_px - 12).max(work_area.left);
            let y = (work_area.bottom - height_px - 12).max(work_area.top);
            return Some((x, y));
        }
    }

    None
}

pub fn handle_pill_moved(app: &AppHandle, pos: PhysicalPosition<i32>) {
    let runtime = app.state::<PillRuntime>();
    if runtime.is_locked()
        || runtime.is_dragging.load(Ordering::SeqCst)
        || runtime.is_move_suppressed()
    {
        return;
    }
    let seq = runtime.move_seq.fetch_add(1, Ordering::SeqCst) + 1;
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        if app_clone
            .state::<PillRuntime>()
            .move_seq
            .load(Ordering::SeqCst)
            != seq
        {
            return;
        }
        let storage = app_clone.state::<AppState>().storage.clone();
        let updated = tauri::async_runtime::spawn_blocking(move || {
            storage
                .update_pill_config(|cfg| {
                    if cfg.x == Some(pos.x) && cfg.y == Some(pos.y) {
                        return false;
                    }
                    cfg.x = Some(pos.x);
                    cfg.y = Some(pos.y);
                    true
                })
                .ok()
                .flatten()
        })
        .await
        .ok()
        .flatten();
        if let Some(cfg) = updated {
            app_clone.state::<PillRuntime>().set_anchored_dock(None);
            let _ = app_clone.emit("pill-config-updated", &cfg);
        }
    });
}

pub fn handle_menu_event(app: &AppHandle, id: &str) {
    match id {
        "pill_open_app" => {
            let _ = focus_main_window(app, None);
        }
        "pill_configure" => {
            let _ = focus_main_window(app, Some("settings".to_string()));
        }
        "pill_reset_pos" => {
            let _ = do_reset_pill_position(app);
        }
        "pill_hide" => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                let storage = app_clone.state::<AppState>().storage.clone();
                let updated = tauri::async_runtime::spawn_blocking(move || {
                    storage
                        .update_pill_config(|cfg| {
                            cfg.enabled = false;
                            true
                        })
                        .ok()
                        .flatten()
                })
                .await
                .ok()
                .flatten();
                if let Some(saved) = updated {
                    let _ = apply_pill_config(&app_clone, &saved);
                    let _ = app_clone.emit("pill-config-updated", &saved);
                }
            });
        }
        _ => {}
    }
}

pub fn focus_main_window(app: &AppHandle, view: Option<String>) -> Result<(), String> {
    let view = view.filter(|v| {
        !((v == "usage" && !crate::usage::AI_USAGE_ENABLED)
            || (v == "jobs" && !crate::usage::SCHEDULED_JOBS_ENABLED))
    });
    crate::mark_main_shown();
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(v) = view {
            let _ = win.emit("rbox-navigate", v);
        }
    } else {
        let win = crate::build_main_window(app, true)?;
        let _ = win.set_focus();
        if let Some(v) = view {
            let _ = win.emit("rbox-navigate", v);
        }
    }
    Ok(())
}

fn do_reset_pill_position(app: &AppHandle) -> Result<PillConfig, String> {
    do_snap_pill_position(app, PillDockPreset::Taskbar)
}

fn do_snap_pill_position(app: &AppHandle, dock: PillDockPreset) -> Result<PillConfig, String> {
    let state = app.state::<AppState>();
    let runtime = app.state::<PillRuntime>();
    if runtime.is_locked() {
        return Err("Pill position is locked. Unlock it in Settings first.".to_string());
    }
    let saved = state
        .storage
        .update_pill_config(|cfg| {
            if cfg.locked {
                return false;
            }
            cfg.dock = dock;
            cfg.x = None;
            cfg.y = None;
            true
        })
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| state.storage.get_pill_config().unwrap_or_default());
    if saved.locked {
        runtime.set_locked(true);
        return Err("Pill position is locked. Unlock it in Settings first.".to_string());
    }
    if let Some(win) = app.get_webview_window(PILL_LABEL) {
        runtime.suppress_move_events(Duration::from_millis(600));
        position_pill_window(app, &win, &saved);
        #[cfg(windows)]
        ensure_win_topmost(app, &win);
    }
    let _ = app.emit("pill-config-updated", &saved);
    Ok(saved)
}

#[tauri::command]
pub fn get_pill_config(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<PillConfig, String> {
    crate::require_main_or_pill_window(&window)?;
    state.storage.get_pill_config().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_pill_config(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    config: PillConfig,
) -> Result<PillConfig, String> {
    crate::require_main_window(&window)?;
    let mut config = config;
    config.opacity = config.opacity.clamp(55, 100);
    let storage = state.storage.clone();
    let (prev, saved) = tauri::async_runtime::spawn_blocking(move || {
        let prev = storage.get_pill_config().unwrap_or_default();
        let saved = storage
            .save_pill_config(&config)
            .map_err(|e| e.to_string())?;
        Ok::<_, String>((prev, saved))
    })
    .await
    .map_err(|_| "Failed saving pill config".to_string())??;

    if prev.dock != saved.dock && saved.x.is_none() && saved.y.is_none() {
        if let Some(win) = app.get_webview_window(PILL_LABEL) {
            app.state::<PillRuntime>()
                .suppress_move_events(Duration::from_millis(600));
            position_pill_window(&app, &win, &saved);
        }
    }

    apply_pill_config(&app, &saved)?;
    let _ = app.emit("pill-config-updated", &saved);

    Ok(saved)
}

#[tauri::command]
pub fn reset_pill_position(
    window: tauri::WebviewWindow,
    app: AppHandle,
) -> Result<PillConfig, String> {
    crate::require_main_window(&window)?;
    do_reset_pill_position(&app)
}

#[tauri::command]
pub fn snap_pill_position(
    window: tauri::WebviewWindow,
    app: AppHandle,
    dock: PillDockPreset,
) -> Result<PillConfig, String> {
    crate::require_main_window(&window)?;
    do_snap_pill_position(&app, dock)
}

#[tauri::command]
pub fn resize_pill_window(
    window: tauri::WebviewWindow,
    app: AppHandle,
    width: f64,
    height: f64,
) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let Some(win) = app.get_webview_window(PILL_LABEL) else {
        return Ok(());
    };
    if !width.is_finite() || !height.is_finite() {
        return Ok(());
    }
    let logical_w = width.clamp(MIN_PILL_WIDTH, MAX_PILL_WIDTH).ceil();
    let logical_h = height.clamp(MIN_PILL_HEIGHT, MAX_PILL_HEIGHT).ceil();
    let scale = win.scale_factor().unwrap_or(1.0);
    let target_w = (logical_w * scale).round() as u32;
    let target_h = (logical_h * scale).round() as u32;

    let current = win.outer_size().unwrap_or(PhysicalSize::new(0, 0));
    if current.width.abs_diff(target_w) <= 1 && current.height.abs_diff(target_h) <= 1 {
        return Ok(());
    }

    let runtime = app.state::<PillRuntime>();
    if runtime.is_dragging.load(Ordering::SeqCst) {
        return Ok(());
    }
    runtime.suppress_move_events(Duration::from_millis(500));

    let anchored_dock = runtime.anchored_dock();
    let current_pos = win.outer_position().ok();

    if let Some(pos) = current_pos {
        let (mut next_x, mut next_y) = if let Some(dock) = anchored_dock {
            dock_pill_position(&app, dock, target_w as i32, target_h as i32)
                .unwrap_or((pos.x, pos.y))
        } else {
            (pos.x, pos.y + (current.height as i32 - target_h as i32) / 2)
        };

        if let Ok(monitors) = app.available_monitors() {
            let cx = pos.x + current.width as i32 / 2;
            let cy = pos.y + current.height as i32 / 2;
            if let Some(mon) = monitors.iter().find(|m| {
                let mp = m.position();
                let ms = m.size();
                cx >= mp.x
                    && cx <= mp.x + ms.width as i32
                    && cy >= mp.y
                    && cy <= mp.y + ms.height as i32
            }) {
                let mp = mon.position();
                let ms = mon.size();
                let m_right = mp.x + ms.width as i32;
                let m_bottom = mp.y + ms.height as i32;
                if next_x + target_w as i32 > m_right - 4 {
                    next_x = (m_right - 4 - target_w as i32).max(mp.x + 4);
                }
                if next_x < mp.x + 4 {
                    next_x = mp.x + 4;
                }
                if next_y < mp.y + 4 {
                    next_y = mp.y + 4;
                }
                if next_y + target_h as i32 > m_bottom {
                    next_y = (m_bottom - target_h as i32).max(mp.y + 4);
                }
            }
        }

        #[cfg(windows)]
        {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER,
            };
            if let Ok(raw_hwnd) = win.hwnd() {
                // Atomic size + position + z-order avoids an intermediate jitter frame
                unsafe {
                    SetWindowPos(
                        raw_hwnd.0 as HWND,
                        HWND_TOPMOST,
                        next_x,
                        next_y,
                        target_w as i32,
                        target_h as i32,
                        SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                    );
                }
            } else {
                let _ = win.set_size(PhysicalSize::new(target_w, target_h));
                let _ = win.set_position(PhysicalPosition::new(next_x, next_y));
            }
        }
        #[cfg(not(windows))]
        {
            let _ = win.set_size(PhysicalSize::new(target_w, target_h));
            let _ = win.set_position(PhysicalPosition::new(next_x, next_y));
        }
    } else {
        win.set_size(PhysicalSize::new(target_w, target_h))
            .map_err(|e| e.to_string())?;
        #[cfg(windows)]
        ensure_win_topmost(&app, &win);
    }

    let gs = runtime.glass_state();
    if gs.effect != PillGlassEffect::None {
        apply_pill_glass(&app, &win, gs.effect, gs.shape, gs.orientation);
    }

    Ok(())
}

#[tauri::command]
pub async fn get_pill_media(
    window: tauri::WebviewWindow,
    app: AppHandle,
) -> Result<PillMediaSnapshot, String> {
    crate::require_main_or_pill_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || app.state::<NowPlayingState>().sample_media())
        .await
        .map_err(|_| "Failed reading media state.".to_string())
}

#[tauri::command]
pub async fn pill_media_control(
    window: tauri::WebviewWindow,
    app: AppHandle,
    action: String,
) -> Result<PillMediaSnapshot, String> {
    crate::require_main_or_pill_window(&window)?;
    let app_clone = app.clone();
    let snap = tauri::async_runtime::spawn_blocking(move || {
        let state = app_clone.state::<NowPlayingState>();
        state.control(&action)?;
        std::thread::sleep(Duration::from_millis(180));
        Ok::<_, String>(state.sample_media())
    })
    .await
    .map_err(|_| "Media control failed.".to_string())??;
    let _ = app.emit_to(PILL_LABEL, "pill-media", &snap);
    Ok(snap)
}

#[tauri::command]
pub async fn pill_media_seek(
    window: tauri::WebviewWindow,
    app: AppHandle,
    position_ms: u64,
) -> Result<PillMediaSnapshot, String> {
    crate::require_main_or_pill_window(&window)?;
    let app_clone = app.clone();
    let snap = tauri::async_runtime::spawn_blocking(move || {
        let state = app_clone.state::<NowPlayingState>();
        state.seek(position_ms)?;
        std::thread::sleep(Duration::from_millis(140));
        Ok::<_, String>(state.sample_media())
    })
    .await
    .map_err(|_| "Media seek failed.".to_string())??;
    let _ = app.emit_to(PILL_LABEL, "pill-media", &snap);
    Ok(snap)
}

#[tauri::command]
pub fn publish_ai_usage_summary(
    window: tauri::WebviewWindow,
    app: AppHandle,
    runtime: State<'_, PillRuntime>,
    summary: Option<PillAiUsageSummary>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    if !crate::usage::AI_USAGE_ENABLED {
        if let Ok(mut guard) = runtime.usage_summary.lock() {
            *guard = None;
        }
        return Ok(());
    }
    if let Ok(mut guard) = runtime.usage_summary.lock() {
        *guard = summary.clone();
    }
    let _ = app.emit_to(PILL_LABEL, "pill-ai-usage-updated", summary);
    Ok(())
}

#[tauri::command]
pub fn get_ai_usage_summary(
    window: tauri::WebviewWindow,
    runtime: State<'_, PillRuntime>,
) -> Result<Option<PillAiUsageSummary>, String> {
    crate::require_main_or_pill_window(&window)?;
    if !crate::usage::AI_USAGE_ENABLED {
        return Ok(None);
    }
    Ok(runtime.usage_summary.lock().ok().and_then(|g| g.clone()))
}

#[tauri::command]
pub fn emit_pill_notice(
    window: tauri::WebviewWindow,
    app: AppHandle,
    notice: PillNoticeEvent,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let _ = app.emit_to(PILL_LABEL, "rbox-pill-notice", notice);
    Ok(())
}

#[tauri::command]
pub fn send_os_notification(
    window: tauri::WebviewWindow,
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_notification::NotificationExt;
        let _ = app.notification().builder().title(title).body(body).show();
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, title, body);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_pill_panel_snapshot(
    pinned_notes: std::collections::HashMap<String, Vec<String>>,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<PillPanelSnapshot, String> {
    crate::require_main_or_pill_window(&window)?;
    let storage = state.storage.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut snap = PillPanelSnapshot::default();

        let vault = storage.active_vault_dir();
        if let Some(paths) = pinned_notes.get(vault.to_string_lossy().as_ref()) {
            snap.pinned_notes = paths
                .iter()
                .filter(|path| {
                    storage
                        .resolve_vault_path(path)
                        .is_ok_and(|file| file.is_file())
                })
                .cloned()
                .collect();
        }

        if let Ok(Some(serde_json::Value::Array(items))) = storage.get_bookmarks() {
            snap.bookmarks = items
                .into_iter()
                .filter(|item| item.get("pinned").and_then(|value| value.as_bool()) == Some(true))
                .filter_map(|v| {
                    let obj = v.as_object()?;
                    let id = obj.get("id")?.as_str()?.to_string();
                    let url = obj.get("url")?.as_str()?.to_string();
                    let host = reqwest::Url::parse(&url)
                        .ok()
                        .and_then(|u| u.host_str().map(|h| h.to_string()))
                        .unwrap_or_default();
                    let title = obj
                        .get("title")
                        .and_then(|t| t.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| host.clone());
                    Some(PillPanelBookmarkSummary {
                        id,
                        title,
                        host,
                        url,
                        pinned: true,
                    })
                })
                .collect();
        }

        if let Ok(sync) = storage.load_sync_state() {
            if let Some(repo) = sync.repo {
                snap.sync_connected = true;
                snap.sync_repo = Some(format!("{}/{}", repo.owner, repo.repo));
                snap.sync_branch = Some(repo.branch);
            }
            snap.last_synced_at = sync.last_synced_at;
        }

        snap
    })
    .await
    .map_err(|_| "Failed building pill panel snapshot".to_string())
}

#[tauri::command]
pub fn open_main_window(
    window: tauri::WebviewWindow,
    app: AppHandle,
    view: Option<String>,
) -> Result<(), String> {
    crate::require_main_or_pill_window(&window)?;
    focus_main_window(&app, view)
}

#[cfg(test)]
fn compute_drag_position(
    cursor_x: i32,
    cursor_y: i32,
    offset_x: f64,
    offset_y: f64,
    scale: f64,
) -> (i32, i32) {
    compute_drag_position_impl(cursor_x, cursor_y, offset_x, offset_y, scale)
}

#[cfg(any(windows, test))]
fn compute_drag_position_impl(
    cursor_x: i32,
    cursor_y: i32,
    offset_x: f64,
    offset_y: f64,
    scale: f64,
) -> (i32, i32) {
    let s = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let ox = if offset_x.is_finite() {
        (offset_x * s)
            .round()
            .clamp(i32::MIN as f64, i32::MAX as f64) as i32
    } else {
        0
    };
    let oy = if offset_y.is_finite() {
        (offset_y * s)
            .round()
            .clamp(i32::MIN as f64, i32::MAX as f64) as i32
    } else {
        0
    };
    (cursor_x.saturating_sub(ox), cursor_y.saturating_sub(oy))
}

#[cfg(windows)]
fn apply_drag_position_win(
    win: &WebviewWindow,
    offset_x: f64,
    offset_y: f64,
    width: Option<f64>,
    height: Option<f64>,
) -> Option<PhysicalPosition<i32>> {
    use windows_sys::Win32::Foundation::{HWND, POINT};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SWP_NOSIZE,
    };

    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) } == 0 {
        return None;
    }
    let scale = win.scale_factor().unwrap_or(1.0);
    let (next_x, next_y) = compute_drag_position_impl(pt.x, pt.y, offset_x, offset_y, scale);

    if let Ok(raw_hwnd) = win.hwnd() {
        let hwnd = raw_hwnd.0 as HWND;
        match (width, height) {
            (Some(w), Some(h)) if w.is_finite() && h.is_finite() => {
                let target_w =
                    (w.clamp(MIN_PILL_WIDTH, MAX_PILL_WIDTH).ceil() * scale).round() as i32;
                let target_h =
                    (h.clamp(MIN_PILL_HEIGHT, MAX_PILL_HEIGHT).ceil() * scale).round() as i32;
                unsafe {
                    SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        next_x,
                        next_y,
                        target_w,
                        target_h,
                        SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                    );
                }
            }
            _ => unsafe {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    next_x,
                    next_y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
                );
            },
        }
        return Some(PhysicalPosition::new(next_x, next_y));
    }
    None
}

#[tauri::command]
pub fn drag_pill_window(
    window: tauri::WebviewWindow,
    app: AppHandle,
    offset_x: f64,
    offset_y: f64,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let Some(win) = app.get_webview_window(PILL_LABEL) else {
        return Ok(());
    };
    let runtime = app.state::<PillRuntime>();
    if runtime.is_locked() {
        return Ok(());
    }
    runtime.is_dragging.store(true, Ordering::SeqCst);
    runtime.set_anchored_dock(None);
    runtime.suppress_move_events(Duration::from_millis(500));

    #[cfg(windows)]
    {
        let _ = apply_drag_position_win(&win, offset_x, offset_y, width, height);
    }
    #[cfg(not(windows))]
    {
        let _ = (win, offset_x, offset_y, width, height);
    }
    Ok(())
}

#[tauri::command]
pub fn end_pill_drag(
    window: tauri::WebviewWindow,
    app: AppHandle,
    offset_x: Option<f64>,
    offset_y: Option<f64>,
) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let runtime = app.state::<PillRuntime>();
    if runtime.is_locked() {
        runtime.is_dragging.store(false, Ordering::SeqCst);
        return Ok(());
    }
    runtime.set_anchored_dock(None);
    runtime.suppress_move_events(Duration::from_millis(250));

    let final_pos = if let Some(win) = app.get_webview_window(PILL_LABEL) {
        #[cfg(windows)]
        {
            if let (Some(ox), Some(oy)) = (offset_x, offset_y) {
                apply_drag_position_win(&win, ox, oy, None, None)
                    .or_else(|| win.outer_position().ok())
            } else {
                win.outer_position().ok()
            }
        }
        #[cfg(not(windows))]
        {
            let _ = (offset_x, offset_y);
            win.outer_position().ok()
        }
    } else {
        None
    };

    runtime.is_dragging.store(false, Ordering::SeqCst);
    // Cancel any queued debounced move save so this final position wins cleanly
    runtime.move_seq.fetch_add(1, Ordering::SeqCst);

    if let Some(pos) = final_pos {
        let state = app.state::<AppState>();
        if let Ok(Some(cfg)) = state.storage.update_pill_config(|cfg| {
            if cfg.x == Some(pos.x) && cfg.y == Some(pos.y) {
                return false;
            }
            cfg.x = Some(pos.x);
            cfg.y = Some(pos.y);
            true
        }) {
            let _ = app.emit("pill-config-updated", &cfg);
        }
    }
    Ok(())
}

#[tauri::command]
pub fn show_pill_context_menu(window: tauri::WebviewWindow, app: AppHandle) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let Some(win) = app.get_webview_window(PILL_LABEL) else {
        return Ok(());
    };
    let open_item = MenuItem::with_id(&app, "pill_open_app", "Open Luremo", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let config_item = MenuItem::with_id(
        &app,
        "pill_configure",
        "Configure Pill Items…",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let is_locked = app.state::<PillRuntime>().is_locked();
    let reset_label = if is_locked {
        "Reset Position (Locked in Settings)"
    } else {
        "Reset Position"
    };
    let reset_item = MenuItem::with_id(
        &app,
        "pill_reset_pos",
        reset_label,
        !is_locked,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(&app).map_err(|e| e.to_string())?;
    let hide_item = MenuItem::with_id(&app, "pill_hide", "Hide Pill", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        &app,
        &[&open_item, &config_item, &reset_item, &sep, &hide_item],
    )
    .map_err(|e| e.to_string())?;
    win.popup_menu(&menu).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drag_position_keeps_cursor_anchored_across_dpi_and_monitors() {
        assert_eq!(
            compute_drag_position(1000, 500, 120.0, 20.0, 1.0),
            (880, 480)
        );
        assert_eq!(
            compute_drag_position(1000, 500, 120.0, 20.0, 1.5),
            (820, 470)
        );
        assert_eq!(
            compute_drag_position(1000, 500, 120.0, 20.0, 2.0),
            (760, 460)
        );
        // Negative secondary monitor coordinates
        assert_eq!(
            compute_drag_position(-400, 100, 50.0, 18.0, 1.25),
            (-463, 77)
        );
        // Invalid scale/offset fall back cleanly
        assert_eq!(
            compute_drag_position(300, 200, f64::NAN, 10.0, 0.0),
            (300, 190)
        );
    }

    #[test]
    fn glass_corner_radius_matches_pill_shapes() {
        assert_eq!(
            logical_glass_corner_radius(PillShape::Capsule, PillOrientation::Horizontal, 36.0),
            Some(18.0)
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Capsule, PillOrientation::Vertical, 180.0),
            Some(26.0)
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Rounded, PillOrientation::Horizontal, 36.0),
            Some(11.0)
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Squircle, PillOrientation::Horizontal, 36.0),
            Some(16.0)
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Sharp, PillOrientation::Horizontal, 36.0),
            Some(4.0)
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Chamfer, PillOrientation::Horizontal, 36.0),
            None
        );
        assert_eq!(
            logical_glass_corner_radius(PillShape::Split, PillOrientation::Horizontal, 36.0),
            None
        );
    }
}
