use crate::{pill, shutdown_app, AppState};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

pub(crate) fn setup_tray(app: &tauri::App, pill_enabled: bool) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Luremo", true, None::<&str>)?;
    let toggle_pill_item = CheckMenuItem::with_id(
        app,
        "toggle_pill",
        "Show Desktop Pill",
        true,
        pill_enabled,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &toggle_pill_item, &sep, &quit_item])?;

    app.state::<pill::PillRuntime>()
        .set_tray_toggle_item(toggle_pill_item);

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Luremo")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                let _ = pill::focus_main_window(app, None);
            }
            "toggle_pill" => {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    let storage = app_clone.state::<AppState>().storage.clone();
                    let updated = tauri::async_runtime::spawn_blocking(move || {
                        storage
                            .update_pill_config(|cfg| {
                                cfg.enabled = !cfg.enabled;
                                true
                            })
                            .ok()
                            .flatten()
                    })
                    .await
                    .ok()
                    .flatten();
                    if let Some(saved) = updated {
                        let _ = pill::apply_pill_config(&app_clone, &saved);
                        let _ = app_clone.emit("pill-config-updated", &saved);
                    }
                });
            }
            "quit" => {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                    let _ = main.emit("rbox-close-save-request", ());
                } else {
                    shutdown_app(app);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = pill::focus_main_window(tray.app_handle(), None);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = builder.build(app)?;
    Ok(())
}
