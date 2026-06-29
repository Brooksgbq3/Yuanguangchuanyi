use std::collections::HashMap;
use std::sync::Mutex;
use std::path::PathBuf;
use tauri::State;
use crate::AppState;
use crate::data::AppData;
use crate::api::{GenerateRequest, GenerateResponse, StoryboardFrame, providers};
use crate::api::storyboard::{Character, ExtractedCharacter, Story, StoryMode, Scene, DialogueLine, StylePreset, TrashItem};
use crate::project::Project;

fn load_state(state: &AppState) -> AppData {
    let path = state.data_dir.join("app_data.json");
    std::fs::read_to_string(&path).ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_state(state: &AppState, data: &AppData) {
    let path = state.data_dir.join("app_data.json");
    if let Ok(json) = serde_json::to_string_pretty(data) {
        let _ = std::fs::write(&path, json);
    }
}

// ─── 项目管理 ───

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> Result<Vec<Project>, String> {
    Ok(load_state(&state).projects)
}

#[tauri::command]
pub fn create_project(state: State<'_, AppState>, name: String) -> Result<Project, String> {
    let mut data = load_state(&state);
    let project = Project::new(name);
    data.projects.push(project.clone());
    save_state(&state, &data);
    Ok(project)
}

#[tauri::command]
pub fn get_project(state: State<'_, AppState>, id: String) -> Result<Project, String> {
    let data = load_state(&state);
    data.projects.iter().find(|p| p.id == id).cloned().ok_or_else(|| "项目不存在".to_string())
}

#[tauri::command]
pub fn save_project(state: State<'_, AppState>, project: Project) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(p) = data.projects.iter_mut().find(|p| p.id == project.id) { *p = project; }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn delete_project(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(idx) = data.projects.iter().position(|p| p.id == id) {
        let project = data.projects.remove(idx);
        let json = serde_json::to_string(&project).unwrap_or_default();
        data.trash.push(TrashItem::new(id, project.name, "project".to_string(), json));
    }
    save_state(&state, &data);
    Ok(())
}

// ─── 故事创作 ───

#[tauri::command]
pub fn list_stories(state: State<'_, AppState>) -> Result<Vec<Story>, String> {
    Ok(load_state(&state).stories)
}

#[tauri::command]
pub fn create_story(state: State<'_, AppState>, title: String, author: Option<String>, content: String, mode: String) -> Result<Story, String> {
    let mut data = load_state(&state);
    let story_mode = match mode.as_str() { "first_person" => StoryMode::FirstPerson, "third_person" => StoryMode::ThirdPerson, _ => StoryMode::Novel };
    let mut story = Story::new(title, author, content, story_mode);
    if let StoryMode::FirstPerson = story.mode {
        story.first_person_self = Some("我".to_string());
        story.characters.push(Character {
            id: uuid::Uuid::new_v4().to_string(), name: "我".to_string(), description: "第一人称视角的主角".to_string(),
            category: "主角".to_string(), voice: Some("zh-CN-YunyangNeural".to_string()),
            image_path: None, color: Some("#0078d7".to_string()), created_at: chrono::Utc::now().to_rfc3339(),
        });
    }
    data.stories.push(story.clone());
    save_state(&state, &data);
    Ok(story)
}

#[tauri::command]
pub fn get_story(state: State<'_, AppState>, id: String) -> Result<Story, String> {
    let data = load_state(&state);
    data.stories.iter().find(|s| s.id == id).cloned().ok_or_else(|| "故事不存在".to_string())
}

#[tauri::command]
pub fn save_story(state: State<'_, AppState>, story: Story) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(s) = data.stories.iter_mut().find(|s| s.id == story.id) { *s = story; }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn delete_story(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(idx) = data.stories.iter().position(|s| s.id == id) {
        let story = data.stories.remove(idx);
        let json = serde_json::to_string(&story).unwrap_or_default();
        data.trash.push(TrashItem::new(id, story.title, "story".to_string(), json));
    }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub async fn import_novel(state: State<'_, AppState>, title: String, author: Option<String>, content: String) -> Result<Story, String> {
    let mut data = load_state(&state);
    let mut story = Story::new(title, author, content, StoryMode::Novel);
    story.characters = vec![
        Character { id: uuid::Uuid::new_v4().to_string(), name: "主角".to_string(), description: "故事的主人公".to_string(), category: "主角".to_string(), voice: None, image_path: None, color: None, created_at: chrono::Utc::now().to_rfc3339() },
        Character { id: uuid::Uuid::new_v4().to_string(), name: "配角".to_string(), description: "AI 自动识别的重要角色".to_string(), category: "配角".to_string(), voice: None, image_path: None, color: None, created_at: chrono::Utc::now().to_rfc3339() },
    ];
    data.stories.push(story.clone());
    save_state(&state, &data);
    Ok(story)
}

// ─── 角色管理 ───

#[tauri::command]
pub fn list_characters(state: State<'_, AppState>) -> Result<Vec<Character>, String> {
    Ok(load_state(&state).characters)
}

#[tauri::command]
pub fn save_character(state: State<'_, AppState>, character: Character) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(c) = data.characters.iter_mut().find(|c| c.id == character.id) { *c = character; }
    else { data.characters.push(character); }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn delete_character(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(idx) = data.characters.iter().position(|c| c.id == id) {
        let c = data.characters.remove(idx);
        let json = serde_json::to_string(&c).unwrap_or_default();
        data.trash.push(TrashItem::new(id, c.name, "character".to_string(), json));
    }
    save_state(&state, &data);
    Ok(())
}

// ─── API Key ───

#[tauri::command]
pub fn list_api_keys(state: State<'_, AppState>) -> Result<Vec<(String, String)>, String> {
    Ok(load_state(&state).api_keys)
}

#[tauri::command]
pub fn save_api_key(state: State<'_, AppState>, provider: String, key: String) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(k) = data.api_keys.iter_mut().find(|(p, _)| p == &provider) { k.1 = key; }
    else { data.api_keys.push((provider, key)); }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn delete_api_key(state: State<'_, AppState>, provider: String) -> Result<(), String> {
    let mut data = load_state(&state);
    data.api_keys.retain(|(p, _)| p != &provider);
    save_state(&state, &data);
    Ok(())
}

// ─── 回收站 ───

#[tauri::command]
pub fn list_trash(state: State<'_, AppState>) -> Result<Vec<TrashItem>, String> {
    let mut data = load_state(&state);
    let now = chrono::Utc::now().to_rfc3339();
    let before = data.trash.len();
    data.trash.retain(|t| t.expires_at > now);
    if before != data.trash.len() { save_state(&state, &data); }
    Ok(data.trash)
}

#[tauri::command]
pub fn restore_from_trash(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(idx) = data.trash.iter().position(|t| t.id == id) {
        let item = data.trash.remove(idx);
        match item.item_type.as_str() {
            "project" => { if let Ok(p) = serde_json::from_str::<Project>(&item.data) { data.projects.push(p); } }
            "story" => { if let Ok(s) = serde_json::from_str::<Story>(&item.data) { data.stories.push(s); } }
            _ => {}
        }
    }
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn permanent_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut data = load_state(&state);
    data.trash.retain(|t| t.id != id);
    save_state(&state, &data);
    Ok(())
}

#[tauri::command]
pub fn clean_expired_trash(state: State<'_, AppState>) -> Result<u32, String> {
    let mut data = load_state(&state);
    let now = chrono::Utc::now().to_rfc3339();
    let before = data.trash.len();
    data.trash.retain(|t| t.expires_at > now);
    save_state(&state, &data);
    Ok((before - data.trash.len()) as u32)
}

// ─── 风格预设 ───

#[tauri::command]
pub fn list_style_presets() -> Result<Vec<StylePreset>, String> {
    Ok(vec![
        StylePreset { name: "都市甜美".to_string(), description: Some("动漫风格，适合都市题材".to_string()), model: "midjourney".to_string(), prompt_suffix: "--sref ... --ar 4:3 --style raw".to_string(), style_prompt: "动漫风格，完美的细节".to_string(), preview_image: None },
        StylePreset { name: "日本校园".to_string(), description: Some("日本漫画风格".to_string()), model: "midjourney".to_string(), prompt_suffix: "--ar 1:1 --style raw".to_string(), style_prompt: "日本漫画风格".to_string(), preview_image: None },
        StylePreset { name: "清新校园".to_string(), description: Some("插画风格".to_string()), model: "flux".to_string(), prompt_suffix: "".to_string(), style_prompt: "插画风格".to_string(), preview_image: None },
        StylePreset { name: "可爱风格".to_string(), description: Some("Q版可爱风格".to_string()), model: "midjourney".to_string(), prompt_suffix: "--ar 4:3 --stylize 200".to_string(), style_prompt: "可爱风格".to_string(), preview_image: None },
    ])
}

// ─── AI 生成 ───

#[tauri::command]
pub async fn generate_image(
    state: State<'_, AppState>, prompt: String, negative_prompt: Option<String>,
    model: String, style: Option<String>, width: Option<u32>, height: Option<u32>,
    count: Option<u32>, reference_image: Option<String>, extra_params: Option<HashMap<String, String>>,
) -> Result<GenerateResponse, String> {
    let data = load_state(&state);
    let api_key = data.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    let req = GenerateRequest { prompt, negative_prompt, model: model.clone(), style, width, height, count, reference_image, extra_params };
    providers::dispatch(&model, &api_key, &req, None).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn poll_task(state: State<'_, AppState>, model: String, task_id: String) -> Result<GenerateResponse, String> {
    let data = load_state(&state);
    let api_key = data.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    providers::poll(&model, &api_key, &task_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn batch_generate_storyboard(state: State<'_, AppState>, frames: Vec<StoryboardFrame>, model: String) -> Result<Vec<GenerateResponse>, String> {
    let data = load_state(&state);
    let api_key = data.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    let mut results = Vec::new();
    for frame in frames {
        let req = GenerateRequest { prompt: frame.prompt, negative_prompt: None, model: model.clone(), style: frame.style, width: frame.width, height: frame.height, count: Some(1), reference_image: None, extra_params: None };
        results.push(providers::dispatch(&model, &api_key, &req, None).await.map_err(|e| e.to_string())?);
    }
    Ok(results)
}

/// TTS 试音
#[tauri::command]
pub async fn tts_preview(voice: String, text: String, speed: Option<f32>, pitch: Option<i32>) -> Result<String, String> {
    let edge_tts = match std::process::Command::new("edge-tts").arg("--list-voices").arg("--voice").arg(&voice).output() {
        Ok(_) => "edge-tts".to_string(),
        Err(_) => {
            // 尝试完整路径
            let paths = vec!["/opt/homebrew/bin/edge-tts", "/usr/local/bin/edge-tts", "/usr/bin/edge-tts"];
            let mut found = String::new();
            for p in paths {
                if std::path::Path::new(p).exists() { found = p.to_string(); break; }
            }
            if found.is_empty() { return Err("未找到 edge-tts，请执行: pip install edge-tts".to_string()); }
            found
        }
    };
    let mut cmd = std::process::Command::new(&edge_tts);
    cmd.arg("--voice").arg(&voice).arg("--text").arg(&text);
    if let Some(s) = speed { cmd.arg("--rate").arg(&format!("{:+}%", ((s - 1.0) * 100.0) as i32)); }
    if let Some(p) = pitch { cmd.arg("--pitch").arg(&format!("{:+}Hz", p)); }
    let out = format!("/tmp/tts_{}.mp3", std::time::UNIX_EPOCH.elapsed().unwrap().as_millis());
    cmd.arg("--write-media").arg(&out);
    let status = cmd.output().map_err(|e| format!("TTS 失败: {}", e))?;
    if !status.status.success() {
        let err = String::from_utf8_lossy(&status.stderr);
        return Err(format!("TTS 错误: {}", err));
    }
    std::process::Command::new("open").arg(&out).spawn().ok();
    Ok(out)
}

/// 获取设置项
#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> Result<String, String> {
    let data = load_state(&state);
    // settings 存在 data 的 settings 字段中（需要先在 AppData 中加）
    Ok(data.settings.get(&key).cloned().unwrap_or_default())
}

/// 保存设置项
#[tauri::command]
pub fn save_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let mut data = load_state(&state);
    data.settings.insert(key, value);
    save_state(&state, &data);
    Ok(())
}
