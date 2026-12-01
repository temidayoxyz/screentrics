mod capture;
mod commands;
mod export;
mod project;
mod record;
mod studio;

pub use studio::run as run_studio;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};

fn toggle_widget(app: &tauri::AppHandle) {
    if let Some(widget) = app.get_webview_window("widget") {
        let visible = widget.is_visible().unwrap_or(false);
        if visible {
            let _ = widget.hide();
        } else {
            let _ = widget.show();
            let _ = widget.set_focus();
        }
    }
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(commands::RecorderManager::new())
        .setup(|app| {
            let toggle_item =
                MenuItem::with_id(app, "toggle-widget", "Desktop Widget", true, None::<&str>)?;
            let open_item =
                MenuItem::with_id(app, "open-studio", "Open Screentrics", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle_item, &open_item, &quit_item])?;

            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Screentrics — Click for Desktop Widget")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle-widget" => toggle_widget(app),
                    "open-studio" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_widget(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let WindowEvent::CloseRequested { api, .. } = event
            {
                api.prevent_close();
                let _ = window.hide();
                if let Some(widget) = window.app_handle().get_webview_window("widget") {
                    let _ = widget.show();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            capture::list_sources,
            capture::primary_bounds,
            capture::capture_monitor,
            capture::capture_window,
            capture::capture_region,
            capture::load_library,
            capture::save_library,
            capture::load_image,
            capture::pick_save_path,
            capture::write_export,
            commands::list_source_previews,
            commands::start_recording,
            commands::recording_status,
            commands::pause_recording,
            commands::resume_recording,
            commands::stop_recording,
            commands::cancel_recording,
            commands::list_projects,
            commands::load_project,
            commands::save_project,
            commands::delete_project,
            commands::load_project_frame,
            commands::load_project_studio,
            commands::save_project_studio,
            commands::export_project_gif,
            commands::export_project_avi,
            commands::reveal_in_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Screentrics");
}
