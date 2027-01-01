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

#[cfg(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
type PdfResultSlot = std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>;

#[cfg(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn finish_pdf_slot(slot: &PdfResultSlot, res: Result<(), String>) {
    if let Ok(mut guard) = slot.lock() {
        if let Some(sender) = guard.take() {
            let _ = sender.send(res);
        }
    }
}

#[cfg(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
async fn render_html_to_pdf(
    app: &AppHandle,
    html: &str,
    output_path: &Path,
) -> Result<(), String> {
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

    const PDF_EXPORT_CSP: &str = r#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none';">"#;
    let safe_html = {
        let lower = html.to_ascii_lowercase();
        if let Some(pos) = lower.find("<head>") {
            let insert_at = pos + "<head>".len();
            format!("{}{PDF_EXPORT_CSP}{}", &html[..insert_at], &html[insert_at..])
        } else {
            format!("<!doctype html><html><head>{PDF_EXPORT_CSP}</head><body>{html}</body></html>")
        }
    };

    let mut temp_file = tempfile::Builder::new()
        .prefix("luremo-note-pdf-")
        .suffix(".html")
        .tempfile()
        .map_err(|e| format!("Failed to prepare temporary HTML for PDF export: {e}"))?;
    temp_file
        .write_all(safe_html.as_bytes())
        .and_then(|()| temp_file.flush())
        .map_err(|e| format!("Failed to prepare temporary HTML for PDF export: {e}"))?;
    let temp_path = temp_file.into_temp_path();

    let file_url = Url::from_file_path(&temp_path)
        .map_err(|_| "Failed to construct file URL for PDF export.".to_string())?;
    let allowed_url = file_url.clone();

    let parent_dir = output_path
        .parent()
        .ok_or_else(|| "Output path has no parent directory.".to_string())?;
    let staged_pdf = tempfile::Builder::new()
        .prefix(".luremo-pdf-export-")
        .suffix(".pdf")
        .tempfile_in(parent_dir)
        .map_err(|e| format!("Failed to stage PDF output: {e}"))?
        .into_temp_path();
    let staged_path_buf = staged_pdf.to_path_buf();

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let tx: PdfResultSlot = Arc::new(Mutex::new(Some(tx)));
    let started = Arc::new(AtomicBool::new(false));
    let label = format!("pdf-export-{}", uuid::Uuid::new_v4().simple());

    let tx_load = Arc::clone(&tx);
    let started_load = Arc::clone(&started);
    let out_path_load = staged_path_buf;

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(file_url))
        .title("Export Note PDF")
        .inner_size(794.0, 1123.0)
        .visible(false)
        .skip_taskbar(true)
        .decorations(false)
        .on_navigation(move |url| *url == allowed_url)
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
                trigger_platform_pdf_export(platform_webview, out_wv, tx_wv);
            });

            if let Err(err) = dispatch_res {
                finish_pdf_slot(
                    &tx_load,
                    Err(format!("Failed to access export webview: {err}")),
                );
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
        Ok(Ok(Ok(()))) => {
            crate::vault_guard::commit().ensure_saved(output_path)?;
            staged_pdf
                .persist(output_path)
                .map_err(|e| format!("Failed to finalize exported PDF: {e}"))?;
            Ok(())
        }
        Ok(Ok(Err(err))) => Err(err),
        Ok(Err(_)) => Err("PDF export was interrupted.".to_string()),
        Err(_) => {
            finish_pdf_slot(&tx, Err("PDF export timed out.".to_string()));
            Err("PDF export timed out.".to_string())
        }
    }
}

/// Windows implementation using WebView2 `ICoreWebView2_7::PrintToPdf`.
#[cfg(target_os = "windows")]
fn trigger_platform_pdf_export(
    platform_webview: tauri::webview::PlatformWebview,
    output_path: PathBuf,
    tx_wv: PdfResultSlot,
) {
    use std::sync::Arc;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, PCWSTR};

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

        let out_str = output_path.to_string_lossy();
        let mut wide_path: Vec<u16> = out_str.encode_utf16().collect();
        wide_path.push(0);

        let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, is_ok| {
            let outcome = match hr {
                Ok(()) if is_ok => Ok(()),
                Ok(()) => Err("WebView2 did not complete PDF export.".to_string()),
                Err(err) => Err(format!("WebView2 PrintToPdf failed: {err}")),
            };
            finish_pdf_slot(&tx_cb, outcome);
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
        finish_pdf_slot(&tx_wv, Err(err));
    }
}

/// macOS implementation using `WKWebView::createPDFWithConfiguration:completionHandler:`.
#[cfg(target_os = "macos")]
fn trigger_platform_pdf_export(
    platform_webview: tauri::webview::PlatformWebview,
    output_path: PathBuf,
    tx_wv: PdfResultSlot,
) {
    use block2::RcBlock;
    use objc2_foundation::{NSData, NSError};
    use objc2_web_kit::WKWebView;
    use std::sync::Arc;

    let raw_ptr = platform_webview.inner();
    if raw_ptr.is_null() {
        finish_pdf_slot(&tx_wv, Err("Failed to access macOS WKWebView.".to_string()));
        return;
    }

    let tx_cb = Arc::clone(&tx_wv);
    let handler = RcBlock::new(move |pdf_data: *mut NSData, error: *mut NSError| {
        let outcome = if !error.is_null() {
            let desc = unsafe { (&*error).localizedDescription().to_string() };
            Err(format!("macOS WebKit PDF export failed: {desc}"))
        } else if !pdf_data.is_null() {
            let bytes = unsafe { (&*pdf_data).to_vec() };
            fs::write(&output_path, &bytes)
                .map_err(|e| format!("Failed to write PDF file: {e}"))
        } else {
            Err("macOS WebKit returned empty PDF data.".to_string())
        };
        finish_pdf_slot(&tx_cb, outcome);
    });

    unsafe {
        let wk_webview: &WKWebView = &*(raw_ptr.cast::<WKWebView>());
        wk_webview.createPDFWithConfiguration_completionHandler(None, &handler);
    }
}

/// Linux / BSD implementation using WebKitGTK `PrintOperation` with GTK's "Print to File" PDF backend.
#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn trigger_platform_pdf_export(
    platform_webview: tauri::webview::PlatformWebview,
    output_path: PathBuf,
    tx_wv: PdfResultSlot,
) {
    use std::sync::Arc;
    use tauri::Url;
    use webkit2gtk::{PrintOperationExt, SettingsExt, WebViewExt};

    let output_uri = match Url::from_file_path(&output_path) {
        Ok(uri) => uri,
        Err(()) => {
            finish_pdf_slot(
                &tx_wv,
                Err("Failed to build file URI for PDF export.".to_string()),
            );
            return;
        }
    };

    let webview = platform_webview.inner();
    if let Some(web_settings) = webview.settings() {
        web_settings.set_print_backgrounds(true);
    }
    let print_op = webkit2gtk::PrintOperation::new(&webview);

    let settings = gtk::PrintSettings::new();
    settings.set_printer(Some("Print to File"));
    settings.set("output-file-format", Some("pdf"));
    settings.set("output-uri", Some(output_uri.as_str()));
    print_op.set_print_settings(&settings);

    let page_setup = gtk::PageSetup::new();
    page_setup.set_paper_size(&gtk::PaperSize::new(Some("iso_a4")));
    print_op.set_page_setup(&page_setup);

    let tx_done = Arc::clone(&tx_wv);
    print_op.connect_finished(move |_| {
        finish_pdf_slot(&tx_done, Ok(()));
    });

    let tx_fail = Arc::clone(&tx_wv);
    print_op.connect_failed(move |_, err| {
        finish_pdf_slot(
            &tx_fail,
            Err(format!("WebKitGTK PDF export failed: {err}")),
        );
    });

    print_op.print();
}

#[cfg(not(any(
    target_os = "windows",
    target_os = "macos",
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
)))]
async fn render_html_to_pdf(
    _app: &AppHandle,
    _html: &str,
    _output_path: &Path,
) -> Result<(), String> {
    Err("Direct PDF export is not supported on this platform.".to_string())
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
