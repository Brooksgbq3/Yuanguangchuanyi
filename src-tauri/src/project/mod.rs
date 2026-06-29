use serde::{Deserialize, Serialize};
use chrono::{DateTime, Utc};
use uuid::Uuid;

/// 单个项目
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub settings: ProjectSettings,
    pub images: Vec<ProjectImage>,
}

/// 项目设置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSettings {
    pub default_model: String,
    pub default_width: u32,
    pub default_height: u32,
}

/// 项目中的图片
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectImage {
    pub id: String,
    pub prompt: String,
    pub model: String,
    pub url: String,
    pub local_path: Option<String>,
    pub created_at: String,
}

impl Project {
    pub fn new(name: String) -> Self {
        let now = Utc::now().to_rfc3339();
        Self {
            id: Uuid::new_v4().to_string(),
            name,
            created_at: now.clone(),
            updated_at: now,
            settings: ProjectSettings {
                default_model: "midjourney".to_string(),
                default_width: 1024,
                default_height: 1024,
            },
            images: Vec::new(),
        }
    }
}
