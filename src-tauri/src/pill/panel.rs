use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const LABEL: &str = "pill-panel";
// 340px carousel with 8px of transparent padding on each edge.
pub const SIZE: f64 = 356.0;

// Only move the panel. Resizing the transparent pill itself can blank its WebView.
#[tauri::command]
pub fn set_pill_panel_visible(
    window: WebviewWindow,
    visible: bool,
    vertical: bool,
) -> Result<(), String> {
    crate::require_pill_window(&window)?;
    let panel = window
        .get_webview_window(LABEL)
        .ok_or("Pill panel unavailable")?;
    if !visible {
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
    panel.show().map_err(|e| e.to_string())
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
}
