mod api_client;
mod app_icons;
mod appearance;
mod archive_tools;
mod audio_engine;
mod auth;
mod bookmarks;
mod clipboard;
mod color_tools;
mod context_menu;
mod desktop;
mod editor;
mod fs_util;
mod gif_tools;
mod github_sync;
mod hotkeys;
mod http;
mod image_editor;
mod image_optimizer;
mod media;
mod models;
mod note_broker;
mod note_export;
mod note_pdf;
mod now_playing;
mod os_nav;
mod pdf_tools;
mod pill;
mod ports;
mod proc_util;
mod project_fs;
mod project_git;
mod qr_tools;
mod scratchpad;
mod screen_recorder;
mod screenshot;
mod storage;
mod terminal;
mod updater;
mod usage;
mod vault_guard;

use crate::models::GitHubUser;
use crate::storage::StorageManager;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};

static EXIT_CONFIRMED: AtomicBool = AtomicBool::new(false);
static MAIN_EVER_SHOWN: AtomicBool = AtomicBool::new(false);

pub(crate) fn mark_main_shown() {
    MAIN_EVER_SHOWN.store(true, Ordering::SeqCst);
}

pub(crate) struct AppState {
    pub(crate) storage: StorageManager,
    cached_user: Mutex<Option<GitHubUser>>,
    auth_gen: AtomicU64,
    sync_lock: tokio::sync::Mutex<()>,
    pending_terminal_focus: Mutex<Option<String>>,
}

#[path = "windows/mod.rs"]
mod app_windows;
mod commands;
mod tray;
mod window_guard;
use app_windows::*;
use commands::{notes, settings, sync};
use tray::setup_tray;
use window_guard::*;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default().manage(editor::Editors::default());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(root) = parse_open_editor_arg(argv.iter().skip(1)) {
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = open_or_focus_code_editor(&app_handle, &root) {
                        eprintln!("Failed to open code editor from CLI args: {err}");
                    }
                });
                return;
            }
            if argv.iter().any(|a| a == "--autostart") {
                return;
            }
            let _ = pill::focus_main_window(app, None);
        }));
    }

    builder = builder
        .manage(project_fs::Searches::default())
        .manage(terminal::Sessions::default())
        .manage(desktop::Monitor::default())
        .manage(pill::PillRuntime::default())
        .manage(now_playing::NowPlayingState::default())
        .manage(clipboard::ClipboardState::default())
        .manage(hotkeys::HotkeyRegistry::default())
        .manage(scratchpad::ScratchpadRuntime)
        .manage(screenshot::ScreenshotRuntime::default())
        .manage(screenshot::pin::PinnedShots::default())
        .manage(screenshot::toast::ToastState::default())
        .manage(screen_recorder::ScreenRecorderState::default())
        .manage(ports::PortsState::default())
        .manage(media::MediaState::default())
        .manage(gif_tools::GifState::default())
        .manage(pdf_tools::PdfState::default())
        .manage(image_optimizer::ImageOptimizerState::default())
        .manage(archive_tools::ArchiveState::default())
        .manage(api_client::ApiClientState::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(
                tauri_plugin_autostart::Builder::new()
                    .args(["--autostart"])
                    .build(),
            )
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .plugin(tauri_plugin_notification::init());
    }

    builder
        .on_menu_event(|app, event| {
            pill::handle_menu_event(app, event.id.as_ref());
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve application data directory");
            let storage =
                StorageManager::new(data_dir).expect("failed to initialize Luremo local storage");
            let cleanup = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                screen_recorder::cleanup_stale_outputs(&cleanup)
            });
            let pill_cfg = storage.get_pill_config().unwrap_or_default();

            app.manage(AppState {
                storage,
                cached_user: Mutex::new(None),
                auth_gen: AtomicU64::new(0),
                sync_lock: tokio::sync::Mutex::new(()),
                pending_terminal_focus: Mutex::new(None),
            });

            if let Err(err) = setup_tray(app, pill_cfg.enabled) {
                eprintln!("Failed to initialize system tray: {err}");
            }

            app.state::<clipboard::ClipboardState>().start_watcher();

            #[cfg(desktop)]
            {
                // The main webview registers the user's locally saved Scratchpad binding.
                screenshot::register_configured_hotkeys(app.handle());
            }

            let open_editor_root = parse_open_editor_arg(std::env::args().skip(1));
            let launched_at_login = std::env::args().any(|a| a == "--autostart");
            if let Some(root) = open_editor_root {
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = open_or_focus_code_editor(&app_handle, &root) {
                        eprintln!("Failed to open code editor from launch args: {err}");
                        let _ = pill::focus_main_window(&app_handle, None);
                    }
                });
            } else if !launched_at_login {
                mark_main_shown();
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            }

            if pill_cfg.enabled {
                let app_handle = app.handle().clone();
                let cfg_clone = pill_cfg.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = pill::open_pill_window(&app_handle, &cfg_clone) {
                        eprintln!("Failed to open desktop pill window: {err}");
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            if matches!(event, WindowEvent::Destroyed) {
                if label == "main" || label.starts_with("editor-") {
                    window.state::<terminal::Sessions>().close_for_window(label);
                }
                vault_guard::commit().forget(label);
                note_broker::forget_window(label);
                window.state::<project_fs::Searches>().cancel(label);
            }
            if label == scratchpad::SCRATCHPAD_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.emit_to(label, "scratchpad-hide", ());
                    }
                }
                return;
            }

            if label == screenshot::toast::TOAST_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                return;
            }

            if label == screen_recorder::RECORDER_LABEL {
                if let WindowEvent::Destroyed = event {
                    window
                        .state::<screen_recorder::ScreenRecorderState>()
                        .cancel_and_cleanup(window.app_handle());
                }
                return;
            }

            if label.starts_with(screenshot::pin::PIN_WINDOW_PREFIX) {
                if let WindowEvent::Destroyed = event {
                    screenshot::pin::cleanup_pinned_shot_by_label(window.app_handle(), label);
                }
                return;
            }

            if label == pill::panel::LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !EXIT_CONFIRMED.load(Ordering::SeqCst) {
                        api.prevent_close();
                        pill::panel::stop_watch(window.app_handle());
                        let _ = window.hide();
                        let _ =
                            window
                                .app_handle()
                                .emit_to(pill::PILL_LABEL, "pill-panel-closed", ());
                    }
                }
                return;
            }
            if label == pill::PILL_LABEL {
                match event {
                    WindowEvent::Moved(pos) => {
                        pill::handle_pill_moved(window.app_handle(), *pos);
                    }
                    WindowEvent::CloseRequested { api, .. }
                        if !EXIT_CONFIRMED.load(Ordering::SeqCst) =>
                    {
                        api.prevent_close();
                    }
                    _ => {}
                }
                return;
            }

            if label.starts_with("git-") {
                return;
            }

            if label.starts_with("editor-") {
                if let WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                    editor::accept_drop(window, paths);
                }
                if let WindowEvent::Destroyed = event {
                    if editor::closed(window.app_handle(), label) {
                        continue_shutdown(window.app_handle(), Some(label));
                        return;
                    }
                    if !MAIN_EVER_SHOWN.load(Ordering::SeqCst) {
                        let app_handle = window.app_handle();
                        let other_editors_open = app_handle
                            .webview_windows()
                            .keys()
                            .any(|k| k.starts_with("editor-") && k != label);
                        if !other_editors_open {
                            let state = app_handle.state::<AppState>();
                            let pill_enabled = state
                                .storage
                                .get_pill_config()
                                .map(|c| c.enabled)
                                .unwrap_or(false);
                            let close_behavior = state
                                .storage
                                .get_settings()
                                .map(|s| s.effective_close_behavior().to_string())
                                .unwrap_or_else(|_| "saveAndClose".to_string());
                            if !pill_enabled && close_behavior != "tray" {
                                continue_shutdown(app_handle, Some(label));
                            }
                        }
                    }
                }
                return;
            }

            if let WindowEvent::CloseRequested { api, .. } = event {
                if label != "main" {
                    return;
                }
                if EXIT_CONFIRMED.load(Ordering::SeqCst) {
                    return;
                }
                let state = window.state::<AppState>();
                let behavior = state
                    .storage
                    .get_settings()
                    .map(|s| s.effective_close_behavior().to_string())
                    .unwrap_or_else(|_| "saveAndClose".to_string());
                match behavior.as_str() {
                    "tray" => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    "saveAndClose" => {
                        api.prevent_close();
                        let _ = window.emit("rbox-close-save-request", ());
                    }
                    _ => {
                        // "closeWithoutSaving": exit entire app cleanly including any pill window
                        shutdown_app(window.app_handle());
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            usage::usage_keys,
            usage::set_usage_key,
            usage::read_usage,
            desktop::machine_stats,
            desktop::machine_processes,
            ports::machine_listening_ports,
            ports::terminate_local_process,
            ports::reveal_process_executable,
            desktop::installed_apps,
            desktop::launch_app,
            app_icons::app_icons,
            app_icons::clear_app_icon_cache,
            terminal::start_terminal,
            terminal::terminal_input,
            terminal::resize_terminal,
            terminal::close_terminal,
            pill::get_pill_config,
            pill::save_pill_config,
            pill::set_pill_show_top_apps,
            settings::get_desktop_preferences,
            settings::save_desktop_preferences,
            pill::reset_pill_position,
            pill::snap_pill_position,
            pill::panel::set_pill_panel_visible,
            pill::resize_pill_window,
            pill::drag_pill_window,
            pill::end_pill_drag,
            pill::get_pill_media,
            pill::pill_media_control,
            pill::pill_media_seek,
            now_playing::pill_output_volume,
            pill::publish_ai_usage_summary,
            pill::get_ai_usage_summary,
            pill::get_pill_panel_snapshot,
            pill::emit_pill_notice,
            pill::send_os_notification,
            pill::open_main_window,
            pill::show_pill_context_menu,
            project_fs::list_project_dir,
            project_fs::list_project_files_index,
            project_fs::read_project_file_preview,
            project_fs::read_project_media_preview,
            project_fs::reveal_project_entry_in_os,
            project_fs::delete_project_entry,
            project_fs::compare_env_files,
            project_fs::search_project_text,
            project_fs::cancel_project_search,
            project_fs::search_project_global,
            project_fs::get_project_git_blame_line,
            project_git::git_init_repo,
            project_git::git_inspect_repos,
            project_git::git_workspace_snapshot,
            project_git::git_repo_overview,
            project_git::git_status,
            project_git::git_working_diff,
            project_git::git_image_diff,
            project_git::git_set_files_staged,
            project_git::git_apply_patch,
            project_git::git_discard_files,
            project_git::git_ignore_pattern,
            project_git::git_commit,
            project_git::git_undo_last_commit,
            project_git::git_history,
            project_git::git_commit_files,
            project_git::git_commit_file_diff,
            project_git::git_list_branches,
            project_git::git_checkout_branch,
            project_git::git_create_branch,
            project_git::git_delete_branch,
            project_git::git_fetch,
            project_git::git_pull,
            project_git::git_push,
            project_git::git_stash_list,
            project_git::git_stash_push,
            project_git::git_stash_apply,
            project_git::git_stash_drop,
            clipboard::get_clipboard_history,
            clipboard::get_clipboard_paused,
            clipboard::set_clipboard_paused,
            clipboard::set_clipboard_secret_mode,
            clipboard::pin_clipboard_entry,
            clipboard::delete_clipboard_entry,
            clipboard::clear_clipboard_history,
            clipboard::copy_clipboard_entry,
            scratchpad::toggle_scratchpad_window,
            scratchpad::read_scratchpad,
            scratchpad::save_scratchpad,
            scratchpad::set_scratchpad_pin,
            scratchpad::send_scratchpad_to_vault,
            scratchpad::get_scratchpad_shortcut_status,
            scratchpad::set_scratchpad_shortcut,
            screenshot::get_screenshot_config,
            screenshot::save_screenshot_config,
            screenshot::get_default_screenshot_dir,
            screenshot::get_screenshot_history,
            screenshot::get_screenshot_thumbnail,
            screenshot::get_screenshot_preview,
            screenshot::delete_screenshot_entry,
            screenshot::clear_screenshot_history,
            screenshot::toggle_screenshot_pin,
            screenshot::set_screenshots_pinned,
            screenshot::rename_screenshot_entry,
            screenshot::scan_screenshot_qr,
            screenshot::copy_screenshot_text,
            screenshot::copy_screenshot_image,
            screenshot::copy_screenshot_beautified,
            screenshot::copy_screenshot_path,
            screenshot::reveal_screenshot_in_os,
            screenshot::open_screenshot_dir,
            screenshot::trigger_screenshot_capture,
            screenshot::get_screenshot_hotkey_statuses,
            screenshot::set_screenshot_hotkey,
            screenshot::pin::pin_screenshot_entry,
            screenshot::pin::get_pinned_screenshot,
            screenshot::pin::copy_pinned_screenshot,
            screenshot::pin::copy_pinned_screenshot_beautified,
            screenshot::pin::save_pinned_screenshot_as,
            screenshot::pin::resize_pinned_window,
            screenshot::pin::edit_pinned_screenshot,
            screenshot::toast::get_latest_screenshot_toast,
            screenshot::toast::hide_screenshot_toast,
            screenshot::toast::open_screenshot_in_editor,
            screenshot::toast::open_screenshot_in_history,
            screen_recorder::get_screen_recorder_settings,
            screen_recorder::save_screen_recorder_settings,
            screen_recorder::start_screen_recording,
            screen_recorder::get_active_screen_recording,
            screen_recorder::toggle_pause_screen_recording,
            screen_recorder::recorder_take_latest_frame,
            screen_recorder::recorder_append_chunk,
            screen_recorder::finish_screen_recording,
            screen_recorder::cancel_screen_recording,
            screen_recorder::get_screen_recordings_history,
            screen_recorder::delete_screen_recording,
            screen_recorder::read_screen_recording_bytes,
            screen_recorder::reveal_screen_recording_in_os,
            screen_recorder::copy_screen_recording_path,
            media::probe_media_files,
            media::get_default_media_output_dir,
            media::check_audio_runtime,
            media::convert_images,
            media::extract_audio,
            media::cancel_media_job,
            media::start_recording_file,
            media::append_recording_chunk,
            media::finish_recording_file,
            media::discard_recording_file,
            media::reveal_media_in_os,
            gif_tools::probe_gif_media,
            gif_tools::convert_media_to_gif,
            gif_tools::read_media_video_bytes,
            gif_tools::read_gif_preview_bytes,
            gif_tools::gif_video_session_start,
            gif_tools::gif_video_session_push_frame,
            gif_tools::gif_video_session_finish,
            gif_tools::gif_video_session_cancel,
            gif_tools::cancel_gif_job,
            image_editor::load_image_editor_source,
            image_editor::load_image_editor_clipboard,
            image_editor::cleanup_image_editor_temp,
            image_editor::export_edited_image,
            pdf_tools::probe_pdf_files,
            pdf_tools::read_pdf_for_preview,
            pdf_tools::merge_pdfs,
            pdf_tools::split_pdf,
            pdf_tools::organize_pdf,
            pdf_tools::images_to_pdf,
            pdf_tools::update_pdf_metadata,
            pdf_tools::save_pdf_exported_pages,
            pdf_tools::save_pdf_extracted_text,
            pdf_tools::stamp_pdf,
            pdf_tools::compress_pdf_images,
            pdf_tools::encrypt_pdf,
            pdf_tools::decrypt_pdf,
            pdf_tools::cancel_pdf_job,
            qr_tools::generate_qr_code,
            qr_tools::save_qr_batch,
            qr_tools::decode_qr_from_file,
            qr_tools::decode_qr_from_bytes,
            qr_tools::decode_qr_from_clipboard,
            color_tools::get_cursor_pixel,
            color_tools::extract_image_palette,
            image_optimizer::inspect_image_metadata,
            image_optimizer::preview_optimized_image,
            image_optimizer::optimize_images_batch,
            image_optimizer::cancel_image_optimizer_job,
            archive_tools::inspect_archive,
            archive_tools::extract_archive,
            archive_tools::create_archive,
            archive_tools::inspect_vault_file,
            archive_tools::encrypt_file_vault,
            archive_tools::decrypt_file_vault,
            archive_tools::cancel_archive_job,
            api_client::api_client_load_workspace,
            api_client::api_client_save_workspace,
            api_client::api_client_set_env_secret,
            api_client::api_client_list_env_secret_ids,
            api_client::api_client_send,
            api_client::api_client_cancel,
            api_client::api_client_save_response,
            settings::get_autostart,
            settings::set_autostart,
            app_windows::set_window_zoom,
            appearance::get_app_background_image,
            appearance::save_app_background_image_from_path,
            appearance::save_app_background_image_bytes,
            appearance::clear_app_background_image,
            appearance::set_window_glass,
            appearance::set_window_radius,
            notes::get_vault_dir,
            notes::get_vault_tree,
            notes::read_note,
            notes::note_dirty,
            notes::sync_note_draft,
            notes::get_live_note_draft,
            notes::save_note,
            notes::create_note,
            notes::create_note_folder,
            notes::rename_note_entry,
            notes::delete_note_entry,
            notes::search_notes,
            notes::reveal_note_in_os,
            note_pdf::export_note_pdf,
            note_export::export_note_txt,
            note_export::export_note_docx,
            app_windows::open_note_window,
            app_windows::open_code_editor_window,
            app_windows::open_git_window,
            editor::editor_pick_files,
            editor::editor_take_pending_files,
            editor::editor_pick_save,
            editor::read_editor_file,
            editor::save_editor_file,
            editor::editor_cancel_quit,
            editor::editor_recent_files,
            editor::editor_set_dirty,
            app_windows::open_main_terminal_for_root,
            app_windows::consume_pending_terminal_focus,
            context_menu::get_context_menu_status,
            context_menu::set_classic_context_menu,
            context_menu::set_file_context_menu,
            context_menu::register_modern_context_menu,
            context_menu::unregister_modern_context_menu,
            app_windows::confirm_exit_app,
            settings::get_settings,
            settings::save_settings,
            settings::get_terminal_profiles,
            settings::save_terminal_profiles,
            settings::get_bookmarks,
            settings::save_bookmarks,
            bookmarks::fetch_bookmark_title,
            settings::open_folder_in_explorer,
            settings::detect_installed_ides,
            settings::open_folder_in_ide,
            settings::open_project_file_in_ide,
            settings::open_external_terminal,
            sync::github_device_flow_start,
            sync::github_device_flow_poll,
            sync::github_login_with_token,
            sync::github_logout,
            sync::github_list_repos,
            sync::github_create_sync_repo,
            sync::github_select_sync_repo,
            sync::github_list_branches,
            sync::github_list_commits,
            sync::github_preview_commit_settings,
            sync::github_push_settings_now,
            sync::sync_now,
            sync::resolve_sync_conflict,
            sync::get_sync_status,
            updater::get_updater_info,
            updater::check_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Luremo");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_open_editor_arg_variants() {
        assert_eq!(parse_open_editor_arg(["--autostart"]), None);
        assert_eq!(parse_open_editor_arg(["--open-editor"]), None);
        assert_eq!(parse_open_editor_arg(["--open-editor", "  "]), None);
        assert_eq!(
            parse_open_editor_arg(["--open-editor", r"D:\Github\dev-rbox"]),
            Some(r"D:\Github\dev-rbox".to_string())
        );
        assert_eq!(
            parse_open_editor_arg(["--foo", "--open-editor", r"D:\My Folder\."]),
            Some(r"D:\My Folder\.".to_string())
        );
        assert_eq!(
            parse_open_editor_arg([r"--open-editor=C:\."]),
            Some(r"C:\.".to_string())
        );
    }

    #[test]
    fn resolve_editor_root_validates_and_normalizes() {
        assert!(resolve_editor_root("").is_err());
        assert!(resolve_editor_root("relative/path").is_err());
        assert!(resolve_editor_root(r"\\server\share\repo").is_err());

        let dir = tempfile::tempdir().expect("tempdir");
        let with_dot = dir.path().join(".");
        let (display, name) =
            resolve_editor_root(&with_dot.to_string_lossy()).expect("resolve dir/.");
        assert!(!display.ends_with('.'));
        assert!(!name.is_empty());

        let file = dir.path().join("file.txt");
        std::fs::write(&file, "x").expect("write file");
        assert!(resolve_editor_root(&file.to_string_lossy()).is_err());
    }

    #[test]
    fn resolve_editor_target_supports_files_and_dirs() {
        assert!(resolve_editor_target("").is_err());
        assert!(resolve_editor_target("relative/file.rs").is_err());
        assert!(resolve_editor_target(r"\\server\share\file.rs").is_err());

        let dir = tempfile::tempdir().expect("tempdir");
        let dir_target = resolve_editor_target(&dir.path().to_string_lossy()).expect("dir target");
        assert!(dir_target.initial_file.is_none());
        assert!(!dir_target.folder_name.is_empty());

        let file = dir.path().join("hello.md");
        std::fs::write(&file, "# hi").expect("write file");
        let file_target = resolve_editor_target(&file.to_string_lossy()).expect("file target");
        assert_eq!(file_target.display_root, dir_target.display_root);
        assert_eq!(file_target.folder_name, dir_target.folder_name);
        let initial = file_target.initial_file.expect("initial file");
        assert!(initial.ends_with("hello.md"));
    }
}
