use std::collections::HashMap;
use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::server::ServerState;

/// 全部持久化数据
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppData {
    pub projects: Vec<super::project::Project>,
    pub api_keys: Vec<(String, String)>,
    pub stories: Vec<super::api::storyboard::Story>,
    pub characters: Vec<super::api::storyboard::Character>,
    pub trash: Vec<super::api::storyboard::TrashItem>,
    pub settings: HashMap<String, String>,
    pub server_state: Option<ServerState>,
}

/// Load app data from a data directory (used outside of Tauri State)
pub fn load_data(data_dir: &Path) -> AppData {
    let path = data_dir.join("app_data.json");
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Save app data to a data directory (used outside of Tauri State)
pub fn save_data(data_dir: &Path, data: &AppData) {
    let path = data_dir.join("app_data.json");
    if let Ok(json) = serde_json::to_string_pretty(data) {
        let _ = std::fs::write(&path, json);
    }
}
