use super::{encode_image, PngCompression, ScreenshotFormat};
use clipboard_win::{formats::CF_DIB, raw, Clipboard};
use image::RgbaImage;
use std::time::Duration;
use tauri::{AppHandle, Manager};

// CF_DIB starts at the bitmap info header, after the BMP file header.
const BMP_FILE_HEADER_SIZE: usize = 14;

pub(super) fn copy_image(app: &AppHandle, img: &RgbaImage) -> Result<(), String> {
    // Finish encoding before taking the system-wide clipboard lock.
    let png = encode_image(img, ScreenshotFormat::Png, 100, PngCompression::Fast)?;
    let bmp = encode_image(img, ScreenshotFormat::Bmp, 100, PngCompression::Fast)?;
    let png_format = clipboard_win::register_format("PNG")
        .ok_or("Could not register the PNG clipboard format.")?;
    let owner = app
        .get_webview_window("main")
        .ok_or("Main window unavailable.")?;
    let hwnd = owner.hwnd().map_err(|e| e.to_string())?;

    retry_write(|| {
        // EmptyClipboard assigns ownership to the window passed to OpenClipboard.
        let _clipboard = Clipboard::new_for(hwnd.0)?;
        clipboard_win::empty()?;
        raw::set_without_clear(png_format.get(), &png)?;
        raw::set_without_clear(CF_DIB, &bmp[BMP_FILE_HEADER_SIZE..])
    })
    .map_err(|e| format!("Failed copying image to clipboard: {e}"))
}

fn retry_write<E>(mut write: impl FnMut() -> Result<(), E>) -> Result<(), E> {
    for delay in [5, 10, 20, 40, 80] {
        if write().is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(delay));
    }
    write()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_lost_clipboard_ownership_until_success() {
        let mut attempts = 0;
        let result = retry_write(|| {
            attempts += 1;
            if attempts == 1 {
                Err(1418)
            } else {
                Ok(())
            }
        });
        assert_eq!(result, Ok(()));
        assert_eq!(attempts, 2);
    }

    #[test]
    fn reports_last_error_after_bounded_retries() {
        let mut attempts = 0;
        let result = retry_write(|| {
            attempts += 1;
            Err(attempts)
        });
        assert_eq!(result, Err(6));
    }
}
