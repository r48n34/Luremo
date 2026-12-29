use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const LABEL: &str = "pill-panel";
// 340px carousel with 8px of transparent padding on each edge.
pub const SIZE: f64 = 356.0;
const WATCH_POLL_INTERVAL: Duration = Duration::from_millis(120);
const OUTSIDE_HIDE_DELAY: Duration = Duration::from_millis(320);
const HOVER_MARGIN_LOGICAL: f64 = 10.0;

#[derive(Clone, Copy, Debug)]
struct Rect {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

fn point_in_any_expanded_rect(cursor: (f64, f64), rects: &[Rect], margin: f64) -> bool {
    let (cx, cy) = cursor;
    rects.iter().any(|r| {
        cx >= r.left - margin
            && cx <= r.right + margin
            && cy >= r.top - margin
            && cy <= r.bottom + margin
    })
}

pub fn stop_watch(app: &AppHandle) {
    app.state::<super::PillRuntime>()
        .panel_watch_gen
        .fetch_add(1, Ordering::SeqCst);
}

#[cfg(target_os = "macos")]
fn cursor_and_rects(
    app: &AppHandle,
    pill: &WebviewWindow,
    panel: &WebviewWindow,
) -> Option<((f64, f64), [Rect; 2], f64)> {
    // On macOS, tao's cursor_position() uses primary_monitor().scale_factor(),
    // while each window's outer_position()/outer_size() uses that window's backingScaleFactor.
    // Convert both into Cocoa logical points so mixed-DPI monitors stay aligned.
    let primary_scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .filter(|s| s.is_finite() && *s > 0.0)
        .unwrap_or(1.0);
    let cursor = app.cursor_position().ok()?;
    let cursor_logical = (cursor.x / primary_scale, cursor.y / primary_scale);
    let logical_rect = |w: &WebviewWindow| -> Option<Rect> {
        let scale = w
            .scale_factor()
            .ok()
            .filter(|s| s.is_finite() && *s > 0.0)?;
        let pos = w.outer_position().ok()?;
        let size = w.outer_size().ok()?;
        let left = pos.x as f64 / scale;
        let top = pos.y as f64 / scale;
        Some(Rect {
            left,
            top,
            right: left + size.width as f64 / scale,
            bottom: top + size.height as f64 / scale,
        })
    };
    Some((
        cursor_logical,
        [logical_rect(pill)?, logical_rect(panel)?],
        HOVER_MARGIN_LOGICAL,
    ))
}

#[cfg(not(target_os = "macos"))]
fn cursor_and_rects(
    app: &AppHandle,
    pill: &WebviewWindow,
    panel: &WebviewWindow,
) -> Option<((f64, f64), [Rect; 2], f64)> {
    let cursor = app.cursor_position().ok()?;
    let physical_rect = |w: &WebviewWindow| -> Option<Rect> {
        let pos = w.outer_position().ok()?;
        let size = w.outer_size().ok()?;
        let left = pos.x as f64;
        let top = pos.y as f64;
        Some(Rect {
            left,
            top,
            right: left + size.width as f64,
            bottom: top + size.height as f64,
        })
    };
    let scale = panel
        .scale_factor()
        .ok()
        .filter(|s| s.is_finite() && *s > 0.0)
        .unwrap_or(1.0);
    Some((
        (cursor.x, cursor.y),
        [physical_rect(pill)?, physical_rect(panel)?],
        HOVER_MARGIN_LOGICAL * scale,
    ))
}

// Fallback for unfocused WKWebView windows on macOS where mouseleave can be dropped
// when the cursor leaves directly to the desktop or another application.
fn start_watch(app: AppHandle) {
    let watch_gen = app
        .state::<super::PillRuntime>()
        .panel_watch_gen
        .fetch_add(1, Ordering::SeqCst)
        + 1;
    tauri::async_runtime::spawn(async move {
        let mut outside_since: Option<Instant> = None;
        loop {
            tokio::time::sleep(WATCH_POLL_INTERVAL).await;
            if app
                .state::<super::PillRuntime>()
                .panel_watch_gen
                .load(Ordering::SeqCst)
                != watch_gen
            {
                break;
            }
            let Some(pill) = app.get_webview_window(super::PILL_LABEL) else {
                break;
            };
            let Some(panel) = app.get_webview_window(LABEL) else {
                break;
            };
            if !panel.is_visible().unwrap_or(false) {
                break;
            }
            let Some((cursor, rects, margin)) = cursor_and_rects(&app, &pill, &panel) else {
                continue;
            };
            if point_in_any_expanded_rect(cursor, &rects, margin) {
                outside_since = None;
            } else {
                let since = *outside_since.get_or_insert_with(Instant::now);
                if since.elapsed() >= OUTSIDE_HIDE_DELAY {
                    if app
                        .state::<super::PillRuntime>()
                        .panel_watch_gen
                        .load(Ordering::SeqCst)
                        == watch_gen
                    {
                        app.state::<super::PillRuntime>().set_panel_visible(false);
                        let _ = panel.hide();
                        let _ = app.emit_to(super::PILL_LABEL, "pill-panel-closed", ());
                    }
                    break;
                }
            }
        }
    });
}

// Only move the panel. Resizing the transparent pill itself can blank its WebView.
#[tauri::command]
pub fn set_pill_panel_visible(
    window: WebviewWindow,
    visible: bool,
    vertical: bool,
) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let app = window.app_handle();
    let panel = window
        .get_webview_window(LABEL)
        .ok_or("Pill panel unavailable")?;
    if !visible {
        app.state::<super::PillRuntime>().set_panel_visible(false);
        stop_watch(app);
        return panel.hide().map_err(|e| e.to_string());
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("No pill monitor")?;
    let side = (SIZE * monitor.scale_factor()).round() as i32;
    let pos = position(
        window.outer_position().map_err(|e| e.to_string())?,
        window.outer_size().map_err(|e| e.to_string())?,
        *monitor.position(),
        *monitor.size(),
        side,
        vertical,
    );
    panel.set_position(pos).map_err(|e| e.to_string())?;
    let size = PhysicalSize::new(side as u32, side as u32);
    if panel.outer_size().ok() != Some(size) {
        panel.set_size(size).map_err(|e| e.to_string())?;
    }
    panel.show().map_err(|e| e.to_string())?;
    app.state::<super::PillRuntime>().set_panel_visible(true);
    start_watch(app.clone());
    Ok(())
}

fn position(
    pill: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    origin: PhysicalPosition<i32>,
    screen: PhysicalSize<u32>,
    side: i32,
    vertical: bool,
) -> PhysicalPosition<i32> {
    let axis = |start: i32, length: u32, min: i32, span: u32, adjacent: bool| {
        let end = start + length as i32;
        let max = min + span as i32;
        let before = start - min;
        let after = max - end;
        let pos = if adjacent {
            if before >= side || before >= after {
                start - side
            } else {
                end
            }
        } else if before >= after {
            end - side
        } else {
            start
        };
        pos.clamp(min, (max - side).max(min))
    };
    PhysicalPosition::new(
        axis(pill.x, size.width, origin.x, screen.width, vertical),
        axis(pill.y, size.height, origin.y, screen.height, !vertical),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn panel_touches_the_compact_window_without_covering_it() {
        let screen = PhysicalSize::new(1920, 1080);
        let origin = PhysicalPosition::new(0, 0);
        let compact = PhysicalSize::new(248, 52);
        for (x, y, expected) in [
            (0, 0, (0, 52)),
            (1600, 0, (1492, 52)),
            (0, 1028, (0, 672)),
            (1600, 1028, (1492, 672)),
        ] {
            let pos = position(
                PhysicalPosition::new(x, y),
                compact,
                origin,
                screen,
                356,
                false,
            );
            assert_eq!((pos.x, pos.y), expected);
        }
    }

    #[test]
    fn vertical_panel_handles_a_scaled_monitor_left_of_primary() {
        for (x, expected) in [(-1920, -1842), (-78, -612)] {
            let pos = position(
                PhysicalPosition::new(x, 0),
                PhysicalSize::new(78, 372),
                PhysicalPosition::new(-1920, 0),
                PhysicalSize::new(1920, 1080),
                534,
                true,
            );
            assert_eq!((pos.x, pos.y), (expected, 0));
        }
    }

    #[test]
    fn cursor_hit_test_covers_pill_and_panel_with_margin() {
        let pill = Rect {
            left: 100.0,
            top: 400.0,
            right: 348.0,
            bottom: 452.0,
        };
        let panel = Rect {
            left: 100.0,
            top: 44.0,
            right: 456.0,
            bottom: 400.0,
        };
        assert!(point_in_any_expanded_rect(
            (120.0, 420.0),
            &[pill, panel],
            10.0
        ));
        assert!(point_in_any_expanded_rect(
            (300.0, 200.0),
            &[pill, panel],
            10.0
        ));
        assert!(point_in_any_expanded_rect(
            (464.0, 200.0),
            &[pill, panel],
            10.0
        ));
        assert!(!point_in_any_expanded_rect(
            (470.0, 200.0),
            &[pill, panel],
            10.0
        ));
        assert!(!point_in_any_expanded_rect(
            (10.0, 10.0),
            &[pill, panel],
            10.0
        ));
    }
}
