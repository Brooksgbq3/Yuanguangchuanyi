use serde::{Deserialize, Serialize};
use chrono::Utc;

/// 故事模式
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum StoryMode {
    Novel,
    FirstPerson,
    ThirdPerson,
}

impl StoryMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            StoryMode::Novel => "完整小说",
            StoryMode::FirstPerson => "第一人称漫剧",
            StoryMode::ThirdPerson => "第三人称动画",
        }
    }
}

/// 角色
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Character {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub voice: Option<String>,
    pub image_path: Option<String>,
    pub color: Option<String>,
    pub created_at: String,
}

/// AI 提取的角色
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtractedCharacter {
    pub name: String,
    pub description: String,
    pub role: String,
    pub confidence: f32,
}

/// 故事
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Story {
    pub id: String,
    pub title: String,
    pub author: Option<String>,
    pub mode: StoryMode,
    pub content: String,
    pub characters: Vec<Character>,
    pub first_person_self: Option<String>,
    pub scenes: Vec<Scene>,
    pub cover_image: Option<String>,
    pub style_preset: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Story {
    pub fn new(title: String, author: Option<String>, content: String, mode: StoryMode) -> Self {
        let now = Utc::now().to_rfc3339();
        Self {
            id: uuid::Uuid::new_v4().to_string(), title, author, mode, content,
            characters: Vec::new(), first_person_self: None, scenes: Vec::new(),
            cover_image: None, style_preset: None,
            created_at: now.clone(), updated_at: now,
        }
    }
}

/// 分镜场景
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Scene {
    pub id: String,
    pub scene_number: u32,
    pub chapter: u32,
    pub title: Option<String>,
    pub content: String,
    pub prompt: String,
    pub original_prompt: String,
    pub characters: Vec<String>,
    pub narrator_text: Option<String>,
    pub dialogue: Vec<DialogueLine>,
    pub style: Option<String>,
    pub image_path: Option<String>,
    pub subtitles: Option<String>,
    pub subtitles_formatted: Option<String>,
    pub status: SceneStatus,
}

/// 对白
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DialogueLine {
    pub character_name: String,
    pub text: String,
    pub emotion: Option<String>,
    pub voice_over: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SceneStatus {
    Pending,
    Generating,
    Done,
    Failed(String),
}

/// 风格预设
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StylePreset {
    pub name: String,
    pub description: Option<String>,
    pub model: String,
    pub version: String,
    pub style_prompt: String,
    pub mj_command: String,
    pub preview_image: Option<String>,
    pub max_concurrent: u32,
    pub fetch_interval: u32,
}

/// 回收站
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashItem {
    pub id: String,
    pub original_id: String,
    pub name: String,
    pub item_type: String,
    pub deleted_at: String,
    pub expires_at: String,
    pub data: String,
}

impl TrashItem {
    pub fn new(original_id: String, name: String, item_type: String, data: String) -> Self {
        let now = Utc::now();
        Self {
            id: uuid::Uuid::new_v4().to_string(), original_id, name, item_type,
            deleted_at: now.to_rfc3339(),
            expires_at: (now + chrono::Duration::days(7)).to_rfc3339(),
            data,
        }
    }
}

// ─── 风格预设加载 ───

const MJ_SUFFIXES_JSON: &str = include_str!("../../assets/mj_suffixes.json");

pub fn load_style_presets() -> Vec<StylePreset> {
    let raw: serde_json::Value = serde_json::from_str(MJ_SUFFIXES_JSON).unwrap_or_default();
    let suffixes = raw.get("suffixes").and_then(|s| s.as_object()).cloned().unwrap_or_default();
    let default_model = raw.get("current_model").and_then(|m| m.as_str()).unwrap_or("midjourney");

    let mut presets = Vec::new();
    for (name, data) in suffixes {
        let obj = match data.as_object() {
            Some(o) => o, None => continue,
        };
        if name.starts_with("last_") { continue; }
        let model = obj.get("绘图模型").and_then(|m| m.as_str()).unwrap_or(default_model);
        presets.push(StylePreset {
            name: name.clone(),
            description: Some(format!("{} · {}", model, obj.get("版本").and_then(|v| v.as_str()).unwrap_or(""))),
            model: model.to_string(),
            version: obj.get("版本").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            style_prompt: obj.get("风格提示词").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            mj_command: obj.get("MJ指令").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            preview_image: obj.get("图片路径").and_then(|s| s.as_str()).map(String::from),
            max_concurrent: obj.get("最大任务并行数").and_then(|n| n.as_u64()).unwrap_or(3) as u32,
            fetch_interval: obj.get("抓取频率").and_then(|n| n.as_u64()).unwrap_or(20) as u32,
        });
    }
    presets
}
