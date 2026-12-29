use crate::app_icons::is_unc_or_device_path;
use crate::require_main_or_note_window;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, WebviewWindow};

const MAX_NOTE_HTML_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportNotePdfRequest {
    pub html: String,
    pub output_path: String,
}

fn validate_pdf_output_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Output path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Output path must be absolute.".to_string());
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create output directory: {e}"))?;
        }
    }
    Ok(path)
}

#[tauri::command]
pub async fn export_note_pdf(
    window: WebviewWindow,
    app: AppHandle,
    request: ExportNotePdfRequest,
) -> Result<String, String> {
    require_main_or_note_window(&window)?;
    if request.html.len() > MAX_NOTE_HTML_BYTES {
        return Err("Note HTML is too large to export as PDF.".to_string());
    }
    let output_path = validate_pdf_output_path(&request.output_path)?;
    render_html_to_pdf(&app, &request.html, &output_path).await?;
    Ok(output_path.to_string_lossy().into_owned())
}

#[cfg(windows)]
async fn render_html_to_pdf(
    app: &AppHandle,
    html: &str,
    output_path: &Path,
) -> Result<(), String> {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, PCWSTR};

    let temp_html_path = std::env::temp_dir().join(format!(
        "luremo-note-pdf-{}.html",
        uuid::Uuid::new_v4().simple()
    ));
    fs::write(&temp_html_path, html)
        .map_err(|e| format!("Failed to prepare temporary HTML for PDF export: {e}"))?;

    struct TempFileGuard(PathBuf);
    impl Drop for TempFileGuard {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
    let _temp_guard = TempFileGuard(temp_html_path.clone());

    let file_url = Url::from_file_path(&temp_html_path)
        .map_err(|_| "Failed to construct file URL for PDF export.".to_string())?;

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    let started = Arc::new(AtomicBool::new(false));
    let out_path_str = output_path.to_string_lossy().into_owned();
    let label = format!("note-pdf-export-{}", uuid::Uuid::new_v4().simple());

    let send_result = |slot: &Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>,
                       res: Result<(), String>| {
        if let Ok(mut guard) = slot.lock() {
            if let Some(sender) = guard.take() {
                let _ = sender.send(res);
            }
        }
    };

    let tx_load = Arc::clone(&tx);
    let started_load = Arc::clone(&started);
    let out_path_load = out_path_str.clone();

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(file_url))
        .title("Export Note PDF")
        .inner_size(794.0, 1123.0)
        .visible(false)
        .skip_taskbar(true)
        .decorations(false)
        .on_page_load(move |win, payload| {
            if !matches!(payload.event(), PageLoadEvent::Finished) {
                return;
            }
            if started_load.swap(true, Ordering::SeqCst) {
                return;
            }

            let tx_wv = Arc::clone(&tx_load);
            let out_wv = out_path_load.clone();

            let dispatch_res = win.with_webview(move |platform_webview| {
                let tx_cb = Arc::clone(&tx_wv);
                let result = (|| -> Result<(), String> {
                    let core = unsafe {
                        platform_webview
                            .controller()
                            .CoreWebView2()
                            .map_err(|e| format!("Failed to access WebView2: {e}"))?
                    };
                    let core7: ICoreWebView2_7 = core
                        .cast()
                        .map_err(|e| format!("WebView2 PrintToPdf is unavailable: {e}"))?;

                    let print_settings = platform_webview
                        .environment()
                        .cast::<ICoreWebView2Environment6>()
                        .ok()
                        .and_then(|env6| unsafe { env6.CreatePrintSettings().ok() });

                    if let Some(ref settings) = print_settings {
                        unsafe {
                            let _ = settings.SetShouldPrintBackgrounds(true);
                            let _ = settings.SetShouldPrintHeaderAndFooter(false);
                            let _ = settings.SetScaleFactor(1.0);
                        }
                    }

                    let mut wide_path: Vec<u16> = out_wv.encode_utf16().collect();
                    wide_path.push(0);

                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, is_ok| {
                        let outcome = match hr {
                            Ok(()) if is_ok => Ok(()),
                            Ok(()) => Err("WebView2 did not complete PDF export.".to_string()),
                            Err(err) => Err(format!("WebView2 PrintToPdf failed: {err}")),
                        };
                        if let Ok(mut guard) = tx_cb.lock() {
                            if let Some(sender) = guard.take() {
                                let _ = sender.send(outcome);
                            }
                        }
                        Ok(())
                    }));

                    unsafe {
                        core7
                            .PrintToPdf(
                                PCWSTR(wide_path.as_ptr()),
                                print_settings.as_ref(),
                                &handler,
                            )
                            .map_err(|e| format!("Failed to start PDF export: {e}"))?;
                    }
                    Ok(())
                })();

                if let Err(err) = result {
                    if let Ok(mut guard) = tx_wv.lock() {
                        if let Some(sender) = guard.take() {
                            let _ = sender.send(Err(err));
                        }
                    }
                }
            });

            if let Err(err) = dispatch_res {
                if let Ok(mut guard) = tx_load.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(Err(format!("Failed to access export webview: {err}")));
                    }
                }
            }
        });

    if let Some(args) = app
        .config()
        .app
        .windows
        .first()
        .and_then(|w| w.additional_browser_args.as_deref())
    {
        builder = builder.additional_browser_args(args);
    }

    let export_win = builder
        .build()
        .map_err(|e| format!("Failed to create PDF export window: {e}"))?;

    let wait_result = tokio::time::timeout(Duration::from_secs(30), rx).await;

    // Always destroy the hidden export window before returning.
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.destroy();
    } else {
        let _ = export_win.destroy();
    }

    match wait_result {
        Ok(Ok(res)) => res,
        Ok(Err(_)) => Err("PDF export was interrupted.".to_string()),
        Err(_) => {
            send_result(&tx, Err("PDF export timed out.".to_string()));
            Err("PDF export timed out.".to_string())
        }
    }
}

#[cfg(not(windows))]
async fn render_html_to_pdf(
    _app: &AppHandle,
    _html: &str,
    _output_path: &Path,
) -> Result<(), String> {
    Err("Direct PDF export is currently supported on Windows only.".to_string())
}

#[cfg(test)]
mod tests {
    use super::validate_pdf_output_path;

    #[test]
    fn rejects_empty_and_relative_paths() {
        assert!(validate_pdf_output_path("").is_err());
        assert!(validate_pdf_output_path("   ").is_err());
        assert!(validate_pdf_output_path("notes/out.pdf").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_unc_paths() {
        assert!(validate_pdf_output_path(r"\\server\share\note.pdf").is_err());
    }
}
