#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SnapWindow {
    /// Window rectangle `(x, y, width, height)` in virtual-desktop client coordinates `[0..vw, 0..vh]`.
    pub rect: (i32, i32, i32, i32),
}

/// Returns the first window rectangle in Z-order containing `(x, y)`.
pub fn hit_test_snap_window(
    windows: &[SnapWindow],
    x: i32,
    y: i32,
) -> Option<(i32, i32, i32, i32)> {
    windows
        .iter()
        .find(|win| {
            let (rx, ry, rw, rh) = win.rect;
            x >= rx && x < rx.saturating_add(rw) && y >= ry && y < ry.saturating_add(rh)
        })
        .map(|win| win.rect)
}

#[cfg(target_os = "windows")]
pub fn enumerate_snap_windows(
    vx: i32,
    vy: i32,
    vw: i32,
    vh: i32,
    exclude_pid: Option<u32>,
) -> Vec<SnapWindow> {
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    };

    struct EnumCtx {
        vx: i32,
        vy: i32,
        vw: i32,
        vh: i32,
        exclude_pid: Option<u32>,
        out: Vec<SnapWindow>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut EnumCtx);
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if (ex_style & WS_EX_LAYERED.0 as i32) != 0 && (ex_style & WS_EX_TRANSPARENT.0 as i32) != 0
        {
            return BOOL(1);
        }
        if let Some(ex_pid) = ctx.exclude_pid {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == ex_pid {
                return BOOL(1);
            }
        }
        let mut cloaked: u32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            size_of::<u32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return BOOL(1);
        }
        let mut cls_buf = [0u16; 128];
        let cls_len = GetClassNameW(hwnd, &mut cls_buf);
        if cls_len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
            if matches!(
                cls.as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            ) {
                return BOOL(1);
            }
        }
        let mut rect = RECT::default();
        let got_bounds = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut c_void,
            size_of::<RECT>() as u32,
        )
        .is_ok()
            || GetWindowRect(hwnd, &mut rect).is_ok();
        if !got_bounds {
            return BOOL(1);
        }
        let left = (rect.left - ctx.vx).clamp(0, ctx.vw);
        let top = (rect.top - ctx.vy).clamp(0, ctx.vh);
        let right = (rect.right - ctx.vx).clamp(0, ctx.vw);
        let bottom = (rect.bottom - ctx.vy).clamp(0, ctx.vh);
        let width = right - left;
        let height = bottom - top;
        if width < 24 || height < 24 || (width >= ctx.vw && height >= ctx.vh) {
            return BOOL(1);
        }
        // Ignore full-screen CoreWindow hosts sitting behind normal windows.
        if cls_len > 0 {
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
            if cls == "Windows.UI.Core.CoreWindow" && width >= ctx.vw - 2 && height >= ctx.vh - 2 {
                return BOOL(1);
            }
        }
        ctx.out.push(SnapWindow {
            rect: (left, top, width, height),
        });
        BOOL(1)
    }

    let mut ctx = EnumCtx {
        vx,
        vy,
        vw,
        vh,
        exclude_pid,
        out: Vec::with_capacity(64),
    };
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut EnumCtx as isize));
    }
    ctx.out
}

#[cfg(not(target_os = "windows"))]
#[allow(dead_code)]
pub fn enumerate_snap_windows(
    _vx: i32,
    _vy: i32,
    _vw: i32,
    _vh: i32,
    _exclude_pid: Option<u32>,
) -> Vec<SnapWindow> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hit_test_respects_z_order_and_half_open_bounds() {
        let windows = vec![
            SnapWindow {
                rect: (100, 100, 200, 150),
            },
            SnapWindow {
                rect: (50, 50, 400, 300),
            },
            SnapWindow {
                rect: (600, 100, 100, 100),
            },
        ];

        // Point inside overlapping top window picks the first (topmost) window.
        assert_eq!(
            hit_test_snap_window(&windows, 150, 150),
            Some((100, 100, 200, 150))
        );
        // Point outside top window but inside second window picks second window.
        assert_eq!(
            hit_test_snap_window(&windows, 75, 75),
            Some((50, 50, 400, 300))
        );
        // Inclusive left/top edge.
        assert_eq!(
            hit_test_snap_window(&windows, 600, 100),
            Some((600, 100, 100, 100))
        );
        // Exclusive right/bottom edge.
        assert_eq!(hit_test_snap_window(&windows, 700, 100), None);
        assert_eq!(hit_test_snap_window(&windows, 600, 200), None);
        // Outside all windows.
        assert_eq!(hit_test_snap_window(&windows, 10, 10), None);
    }
}
