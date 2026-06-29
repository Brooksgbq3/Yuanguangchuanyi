use serde::{Deserialize, Serialize};
use chrono::Utc;

/// 故事模式
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum StoryMode {
    Novel,           // 完整小说模式
    FirstPerson,     // 第一人称静态漫剧
    ThirdPerson,     // 第三人称动画剧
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

/// 角色（增强版 — 支持配音）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Character {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,         // 主角 / 配角 / 反派 ...
    pub voice: Option<String>,    // 配音角色名（用于 TTS）
    pub image_path: Option<String>,
    pub color: Option<String>,    // 角色主题色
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
    pub mode: StoryMode,           // 故事模式
    pub content: String,
    pub characters: Vec<Character>,
    pub first_person_self: Option<String>,  // 第一人称中"我"对应的角色名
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
            id: uuid::Uuid::new_v4().to_string(),
            title,
            author,
            mode,
            content,
            characters: Vec::new(),
            first_person_self: None,
            scenes: Vec::new(),
            cover_image: None,
            style_preset: None,
            created_at: now.clone(),
            updated_at: now,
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
    pub content: String,              // 原文段落
    pub prompt: String,               // 生图提示词（英文）
    pub original_prompt: String,      // 原中文提示词
    pub characters: Vec<String>,      // 本场景涉及的角色名
    pub narrator_text: Option<String>, // 旁白/解说文本
    pub dialogue: Vec<DialogueLine>,  // 对白
    pub style: Option<String>,        // 风格预设
    pub image_path: Option<String>,   // 生成的图片路径
    pub subtitles: Option<String>,
    pub subtitles_formatted: Option<String>,
    pub status: SceneStatus,
}

/// 对白行
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DialogueLine {
    pub character_name: String,
    pub text: String,
    pub emotion: Option<String>,      // 情绪提示
    pub voice_over: bool,             // 是否配音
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
    pub prompt_suffix: String,
    pub style_prompt: String,
    pub preview_image: Option<String>,
}

/// 回收站项目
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
        let deleted = now.to_rfc3339();
        let expires = (now + chrono::Duration::days(7)).to_rfc3339();
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            original_id,
            name,
            item_type,
            deleted_at: deleted,
            expires_at: expires,
            data,
        }
    }
}
