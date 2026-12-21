#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    eprintln!(
        "DEBUG WEBVIEW2_BROWSER_EXECUTABLE_FOLDER={:?}",
        std::env::var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER")
    );
    dev_rbox_lib::run()
}
