pub mod api;
pub mod project;
pub mod data;
pub mod commands;
pub mod logger;

use tauri::Manager;
use std::sync::Mutex;
use std::path::PathBuf;

pub struct AppState {
    pub data_dir: PathBuf,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::new().build())
        .setup(|app| {
            let app_dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            std::fs::create_dir_all(&app_dir).ok();
            app.manage(AppState { data_dir: app_dir.clone() });
            logger::log(&app_dir, logger::LogLevel::Info, "system", "愿光传意 AI 漫剧启动");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::generate_image,
            commands::poll_task,
            commands::batch_generate_storyboard,
            commands::list_projects,
            commands::create_project,
            commands::get_project,
            commands::save_project,
            commands::delete_project,
            commands::list_stories,
            commands::create_story,
            commands::get_story,
            commands::save_story,
            commands::delete_story,
            commands::import_novel,
            commands::list_characters,
            commands::save_character,
            commands::delete_character,
            commands::list_style_presets,
            commands::list_api_keys,
            commands::save_api_key,
            commands::delete_api_key,
            commands::list_trash,
            commands::restore_from_trash,
            commands::permanent_delete,
            commands::clean_expired_trash,
            commands::tts_preview,
            commands::get_setting,
            commands::save_setting,
            commands::get_story_scenes,
            commands::save_story_scenes,
            commands::update_scene,
            commands::export_storyboard,
            commands::smart_storyboard,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
