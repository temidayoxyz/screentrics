mod capture;
mod commands;
mod export;
mod project;
mod record;
mod studio;

pub use studio::run as run_studio;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(commands::RecorderManager::new())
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
