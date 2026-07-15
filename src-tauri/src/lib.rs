pub mod api;
pub mod project;
pub mod data;
pub mod commands;
pub mod logger;
pub mod server;
pub mod discovery;
pub mod cosyvoice;
pub mod monitor;
pub mod fingerprint;
pub mod db;

use tauri::{Manager, WindowEvent};
use tauri::LogicalPosition;
use tauri::LogicalSize;
use std::path::PathBuf;
use std::sync::Mutex;
use crate::cosyvoice::CosyVoiceProcess;
use crate::data::AppData;
use crate::server::ServerProcess;
use crate::db::Database;

pub struct AppState {
    pub data_dir: PathBuf,
}

pub struct DbState(pub Mutex<Database>);

fn load_window_geometry(app: &tauri::AppHandle) -> Option<(f64, f64, f64, f64)> {
    let app_dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    let path = app_dir.join("app_data.json");
    let data: AppData = std::fs::read_to_string(&path).ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let x = data.settings.get("window_x")?.parse::<f64>().ok()?;
    let y = data.settings.get("window_y")?.parse::<f64>().ok()?;
    let w = data.settings.get("window_width")?.parse::<f64>().ok()?;
    let h = data.settings.get("window_height")?.parse::<f64>().ok()?;
    Some((x, y, w, h))
}

fn save_window_geometry(app: &tauri::AppHandle) {
    let app_dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    let path = app_dir.join("app_data.json");
    let mut data: AppData = std::fs::read_to_string(&path).ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => return,
    };

    if let Ok(pos) = window.outer_position() {
        data.settings.insert("window_x".into(), pos.x.to_string());
        data.settings.insert("window_y".into(), pos.y.to_string());
    }
    if let Ok(size) = window.outer_size() {
        data.settings.insert("window_width".into(), size.width.to_string());
        data.settings.insert("window_height".into(), size.height.to_string());
    }

    if let Ok(json) = serde_json::to_string_pretty(&data) {
        let _ = std::fs::write(&path, json);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 设置 panic hook：捕获因 macOS 回调导致的不可能 unwind 的 panic
    // 避免 [NSWindow becomeKeyWindow] 等 Objective-C 回调中的 abort
    std::panic::set_hook(Box::new(|info| {
        eprintln!("[panicked] (caught by hook): {}", info);
    }));

    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_log::Builder::new().build())
        .setup(|app| {
            let app_dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            std::fs::create_dir_all(&app_dir).ok();
            app.manage(AppState { data_dir: app_dir.clone() });
            app.manage(DbState(Mutex::new(
                Database::open(&app_dir).expect("Failed to open database")
            )));
            crate::monitor::init_data_dir(app_dir.clone());
            app.manage(server::ServerProcess::new());
            app.manage(discovery::DiscoveryManager::new());
            app.manage(CosyVoiceProcess::new());

            // 恢复窗口位置和大小
            let app_handle = app.handle().clone();
            if let Some((x, y, w, h)) = load_window_geometry(&app_handle) {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_position(LogicalPosition::new(x, y));
                    let _ = window.set_size(LogicalSize::new(w, h));
                }
            }

            // 监听窗口关闭事件：保存窗口几何数据
            if let Some(window) = app.get_webview_window("main") {
                let app_handle2 = app.handle().clone();
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { .. } = event {
                        save_window_geometry(&app_handle2);
                    }
                });
            }

            logger::log_live(&app_dir, logger::LogLevel::Info, "system", "愿光传意 AI 漫剧启动");

            // 自动启动 SD 服务器（后台异步等待就绪）
            let app_handle_clone = app.handle().clone();
            let app_dir_clone = app_dir.clone();
            tauri::async_runtime::spawn(async move {
                // Check if server was already running
                let app_state = app_handle_clone.state::<AppState>();
                let server_proc = app_handle_clone.state::<ServerProcess>();

                let already_running = server_proc.child.lock().unwrap().is_some();
                if !already_running {
                    logger::log_live(&app_dir_clone, logger::LogLevel::Info, "sd_server", "自动启动 SD 服务器...");
                    let script_path = format!("{}/Desktop/yuanguang-chuanyi/sd_server.py",
                        std::env::var("HOME").unwrap_or_default());
                    let port = "17860";

                    match std::process::Command::new("python3")
                        .arg(&script_path)
                        .arg(port)
                        .stdout(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::piped())
                        .spawn()
                    {
                        Ok(child) => {
                            *server_proc.child.lock().unwrap() = Some(child);
                            let mut d = crate::data::load_data(&app_dir_clone);
                            let mut st = d.server_state.clone().unwrap_or_default();
                            st.status = "starting".into();
                            st.port = 17860;
                            d.server_state = Some(st);
                            crate::data::save_data(&app_dir_clone, &d);
                            logger::log_live(&app_dir_clone, logger::LogLevel::Info, "sd_server", "SD 服务器进程已启动，等待就绪...");

                            // 异步轮询等待就绪（最多 60 秒）
                            let addr = "127.0.0.1:17860";
                            let start = std::time::Instant::now();
                            let max_wait = std::time::Duration::from_secs(60);
                            loop {
                                if start.elapsed() > max_wait {
                                    logger::log_live(&app_dir_clone, logger::LogLevel::Warn, "sd_server", "自动启动 SD 服务器超时");
                                    break;
                                }
                                match tokio::time::timeout(
                                    std::time::Duration::from_secs(2),
                                    tokio::net::TcpStream::connect(addr),
                                ).await {
                                    Ok(Ok(_)) => {
                                        let mut d = crate::data::load_data(&app_dir_clone);
                                        if let Some(ref mut st) = d.server_state {
                                            st.status = "running".into();
                                        }
                                        crate::data::save_data(&app_dir_clone, &d);
                                        logger::log_live(&app_dir_clone, logger::LogLevel::Info, "sd_server", "SD 服务器就绪");
                                        break;
                                    }
                                    _ => {
                                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                                    }
                                }
                            }
                        }
                        Err(e) => {
                            logger::log_live(&app_dir_clone, logger::LogLevel::Error, "sd_server",
                                &format!("自动启动 SD 服务器失败: {}", e));
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::generate_image,
            commands::poll_task,
            commands::batch_generate_storyboard,
            commands::list_projects,
            commands::get_projects_dir,
            commands::set_projects_dir,
            commands::create_project,
            commands::get_project,
            commands::save_project,
            commands::delete_project,
            commands::copy_project,
            commands::rename_project,
            commands::export_project,
            commands::import_project,
            commands::import_original_text,
            commands::import_srt,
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
            commands::save_style_preset,
            commands::delete_style_preset,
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
            commands::read_text_file,
            commands::get_story_scenes,
            commands::save_story_scenes,
            commands::update_scene,
            commands::export_storyboard,
            commands::smart_storyboard,
            commands::generate_local_sd,
            commands::sd_server_start,
            commands::sd_server_wait_ready,
            commands::sd_server_stop,
            commands::sd_server_pause,
            commands::sd_server_resume,
            commands::sd_server_status,
            commands::sd_server_status_quick,
            commands::sd_scan_models,
            commands::sd_load_model,
            commands::sd_unload_model,
            commands::sd_get_params,
            commands::sd_set_params,
            commands::sd_generate,
            commands::sd_queue_status,
            commands::sd_add_model_path,
            // 局域网发现
            commands::lan_start_discovery,
            commands::lan_get_servers,
            commands::lan_discovery_status,
            commands::lan_stop_discovery,
            commands::lan_broadcast_self,
            commands::lan_ping,
            // 工具命令
            commands::read_image_as_base64,
            commands::save_base64_file,
            // 日志
            logger::get_live_logs,
            // 视频分割器
            commands::video_splitter_list,
            commands::video_splitter_split,
            commands::video_splitter_detect_scene,
            // CosyVoice TTS
            commands::cosyvoice_check,
            commands::cosyvoice_start_server,
            commands::cosyvoice_stop_server,
            commands::cosyvoice_status,
            commands::cosyvoice_synthesize,
            // 批量处理
            commands::batch_generate_from_file,
            commands::batch_list_results,
            // 服务监控
            commands::get_full_server_status,
            commands::get_system_monitor,
            commands::get_process_list,
            // SQLite 数据库 — 任务队列 & 图片持久化
            commands::create_generation_task,
            commands::update_generation_task,
            commands::list_generation_tasks,
            commands::get_generation_task,
            commands::delete_generation_task,
            commands::clean_generation_tasks,
            commands::get_generation_task_stats,
            commands::save_generated_image,
            commands::list_saved_images,
            // 本地 SD 图生图
            commands::sd_img2img,
            // 图片管理（image_results 表）
            commands::list_image_results,
            commands::delete_image,
            commands::read_saved_image_as_base64,
            commands::get_image_filename,
            commands::batch_delete_images,
            commands::search_image_results,
            // 二进制生图 & 服务端信息
            commands::sd_generate_binary,
            commands::fetch_server_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
