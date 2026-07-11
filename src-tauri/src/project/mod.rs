use serde::{Deserialize, Serialize};
use chrono::Utc;
use uuid::Uuid;

/// 工程设置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSettings {
    pub default_model: String,
    pub default_width: u32,
    pub default_height: u32,
}

/// SRT 字幕条目
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrtEntry {
    pub index: u32,
    pub start: String,
    pub end: String,
    pub text: String,
}

/// 工程中的图片
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectImage {
    pub id: String,
    pub prompt: String,
    pub model: String,
    pub url: String,
    pub local_path: Option<String>,
    pub created_at: String,
}

/// 单个工程
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub settings: ProjectSettings,
    pub images: Vec<ProjectImage>,
    pub project_dir: Option<String>,
    pub original_text: Option<String>,
    pub subtitle_srt: Option<String>,
    pub subtitle_formatted: Option<Vec<SrtEntry>>,
}

impl Project {
    pub fn new(name: String, project_dir: String) -> Self {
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
            project_dir: Some(project_dir),
            original_text: None,
            subtitle_srt: None,
            subtitle_formatted: None,
        }
    }

    pub fn save_to_file(&self) -> Result<(), String> {
        if let Some(dir) = &self.project_dir {
            let path = std::path::Path::new(dir).join("project.json");
            let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
            std::fs::write(&path, json).map_err(|e| e.to_string())?;
            Ok(())
        } else {
            Err("工程目录未设置".into())
        }
    }

    pub fn load_from_file(dir: &str) -> Result<Self, String> {
        let path = std::path::Path::new(dir).join("project.json");
        let content = std::fs::read_to_string(&path).map_err(|e| format!("读取工程文件失败: {}", e))?;
        serde_json::from_str(&content).map_err(|e| e.to_string())
    }
}
