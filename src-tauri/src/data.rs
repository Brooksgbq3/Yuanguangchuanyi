use std::collections::HashMap;
use serde::{Deserialize, Serialize};

/// 全部持久化数据
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppData {
    pub projects: Vec<super::project::Project>,
    pub api_keys: Vec<(String, String)>,
    pub stories: Vec<super::api::storyboard::Story>,
    pub characters: Vec<super::api::storyboard::Character>,
    pub trash: Vec<super::api::storyboard::TrashItem>,
    pub settings: HashMap<String, String>,
}
