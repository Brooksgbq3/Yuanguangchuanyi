use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;
use serde::{Serialize, Deserialize};
use crate::AppState;
use crate::data::AppData;
use crate::server::{ServerState, ServerMetrics, SystemMetrics, FullServerStatus, ModelInfo, ModelList, GenParams, ServerProcess};
use crate::cosyvoice::{CosyVoiceState, CosyVoiceCheckResult, CosyVoiceProcess};
use crate::api::{GenerateRequest, GenerateResponse, StoryboardFrame, providers};
use crate::api::storyboard::{Character, Story, StoryMode, Scene, StylePreset, TrashItem};
use crate::project::{Project, SrtEntry};
use sysinfo::{System, ProcessRefreshKind, RefreshKind};

fn load(state: &AppState) -> AppData {
    let path = state.data_dir.join("app_data.json");
    std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save(state: &AppState, data: &AppData) {
    let path = state.data_dir.join("app_data.json");
    if let Ok(json) = serde_json::to_string_pretty(data) { let _ = std::fs::write(&path, json); }
}

// ============================================================
// Inner versions of commands for testing (without Tauri State)
// ============================================================
pub fn list_projects_inner(state: &AppState) -> Result<Vec<Project>, String> { Ok(load(state).projects) }

pub fn create_project_inner(state: &AppState, name: String) -> Result<Project, String> {
    let d = load(state);
    let base = d.settings.get("projects_dir").ok_or("请先在设置中设置工程管理目录")?;
    let id = uuid::Uuid::new_v4().to_string();
    let dir_name = format!("{}_{}", name, &id[..8]);
    let project_dir = std::path::Path::new(&base).join(&dir_name);
    std::fs::create_dir_all(&project_dir.join("images")).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&project_dir.join("audio")).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&project_dir.join("export")).map_err(|e| e.to_string())?;
    let mut p = Project::new(name, project_dir.to_string_lossy().to_string());
    p.id = id;
    p.save_to_file()?;
    let mut d = load(state);
    d.projects.push(p.clone());
    save(state, &d);
    Ok(p)
}

pub fn get_project_inner(state: &AppState, id: String) -> Result<Project, String> {
    let d = load(state); d.projects.iter().find(|p| p.id == id).cloned().ok_or_else(|| "not found".into())
}

pub fn save_project_inner(state: &AppState, project: Project) -> Result<(), String> {
    let mut d = load(state); if let Some(p) = d.projects.iter_mut().find(|p| p.id == project.id) { *p = project; } save(state, &d); Ok(())
}

pub fn delete_project_inner(state: &AppState, id: String) -> Result<(), String> {
    let mut d = load(state); if let Some(idx) = d.projects.iter().position(|p| p.id == id) {
        let p = d.projects.remove(idx); let data = serde_json::to_string(&p).unwrap_or_default(); d.trash.push(TrashItem::new(id, p.name.clone(), "project".into(), data));
    } save(state, &d); Ok(())
}

pub fn list_stories_inner(state: &AppState) -> Result<Vec<Story>, String> { Ok(load(state).stories) }

pub fn create_story_inner(state: &AppState, title: String, author: Option<String>, content: String, mode: String) -> Result<Story, String> {
    let mut d = load(state);
    let m = match mode.as_str() { "first_person" => StoryMode::FirstPerson, "third_person" => StoryMode::ThirdPerson, _ => StoryMode::Novel };
    let mut s = Story::new(title, author, content, m);
    d.stories.push(s.clone()); save(state, &d); Ok(s)
}

pub fn get_story_inner(state: &AppState, id: String) -> Result<Story, String> {
    let d = load(state); d.stories.iter().find(|s| s.id == id).cloned().ok_or_else(|| "not found".into())
}

pub fn save_story_inner(state: &AppState, story: Story) -> Result<(), String> {
    let mut d = load(state); if let Some(s) = d.stories.iter_mut().find(|s| s.id == story.id) { *s = story; } save(state, &d); Ok(())
}

pub fn delete_story_inner(state: &AppState, id: String) -> Result<(), String> {
    let mut d = load(state); if let Some(idx) = d.stories.iter().position(|s| s.id == id) {
        let s = d.stories.remove(idx); let data = serde_json::to_string(&s).unwrap_or_default(); d.trash.push(TrashItem::new(id, s.title.clone(), "story".into(), data));
    } save(state, &d); Ok(())
}

pub fn get_setting_inner(state: &AppState, key: String) -> Result<String, String> { Ok(load(state).settings.get(&key).cloned().unwrap_or_default()) }

pub fn save_setting_inner(state: &AppState, key: String, value: String) -> Result<(), String> {
    let mut d = load(state); d.settings.insert(key, value); save(state, &d); Ok(())
}

pub fn list_api_keys_inner(state: &AppState) -> Result<Vec<(String, String)>, String> { Ok(load(state).api_keys) }

pub fn save_api_key_inner(state: &AppState, provider: String, key: String) -> Result<(), String> {
    let mut d = load(state); if let Some(k) = d.api_keys.iter_mut().find(|(p, _)| p == &provider) { k.1 = key; } else { d.api_keys.push((provider, key)); } save(state, &d); Ok(())
}

pub fn delete_api_key_inner(state: &AppState, provider: String) -> Result<(), String> {
    let mut d = load(state); d.api_keys.retain(|(p, _)| p != &provider); save(state, &d); Ok(())
}

pub fn list_trash_inner(state: &AppState) -> Result<Vec<TrashItem>, String> {
    let mut d = load(state); let before = d.trash.len(); d.trash.retain(|t| t.expires_at > chrono::Utc::now().to_rfc3339());
    if before != d.trash.len() { save(state, &d); } Ok(d.trash)
}

pub fn restore_from_trash_inner(state: &AppState, id: String) -> Result<(), String> {
    let mut d = load(state); if let Some(idx) = d.trash.iter().position(|t| t.id == id) {
        let item = d.trash.remove(idx);
        match item.item_type.as_str() {
            "project" => {
                if let Ok(p) = serde_json::from_str::<Project>(&item.data) {
                    if let Some(dir) = &p.project_dir {
                        let _ = std::fs::create_dir_all(std::path::Path::new(dir).join("images"));
                    }
                    d.projects.push(p);
                }
            }
            "story" => { if let Ok(s) = serde_json::from_str::<Story>(&item.data) { d.stories.push(s); } }
            _ => {}
        }
    } save(state, &d); Ok(())
}

/// Exported for testing SRT parsing
pub fn parse_srt_for_test(content: &str) -> Vec<SrtEntry> {
    parse_srt(content)
}

// === 项目管理 ===

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> Result<Vec<Project>, String> { Ok(load(&state).projects) }

#[tauri::command]
pub fn get_projects_dir(state: State<'_, AppState>) -> Result<String, String> {
    Ok(load(&state).settings.get("projects_dir").cloned().unwrap_or_default())
}

#[tauri::command]
pub fn set_projects_dir(state: State<'_, AppState>, dir: String) -> Result<(), String> {
    let mut d = load(&state);
    let expanded = dir.clone(); // 假设前端已经展开了 ~
    std::fs::create_dir_all(&expanded).map_err(|e| format!("创建目录失败: {}", e))?;
    d.settings.insert("projects_dir".into(), expanded);
    save(&state, &d);
    Ok(())
}

#[tauri::command]
pub fn create_project(state: State<'_, AppState>, name: String) -> Result<Project, String> {
    let d = load(&state);
    let base = d.settings.get("projects_dir").ok_or("请先在设置中设置工程管理目录")?;
    let id = uuid::Uuid::new_v4().to_string();
    let dir_name = format!("{}_{}", name, &id[..8]);
    let project_dir = std::path::Path::new(&base).join(&dir_name);
    std::fs::create_dir_all(&project_dir.join("images")).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&project_dir.join("audio")).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&project_dir.join("export")).map_err(|e| e.to_string())?;

    let mut p = Project::new(name, project_dir.to_string_lossy().to_string());
    p.id = id;
    p.save_to_file()?;

    let mut d = load(&state);
    d.projects.push(p.clone());
    save(&state, &d);
    Ok(p)
}

#[tauri::command]
pub fn get_project(state: State<'_, AppState>, id: String) -> Result<Project, String> {
    let d = load(&state); d.projects.iter().find(|p| p.id == id).cloned().ok_or_else(|| "not found".into())
}

#[tauri::command]
pub fn save_project(state: State<'_, AppState>, project: Project) -> Result<(), String> {
    let mut d = load(&state); if let Some(p) = d.projects.iter_mut().find(|p| p.id == project.id) { *p = project; } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn delete_project(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state); if let Some(idx) = d.projects.iter().position(|p| p.id == id) {
        let p = d.projects.remove(idx); let data = serde_json::to_string(&p).unwrap_or_default(); d.trash.push(TrashItem::new(id, p.name.clone(), "project".into(), data));
    } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn copy_project(state: State<'_, AppState>, id: String, new_name: Option<String>) -> Result<Project, String> {
    let d = load(&state);
    let original = d.projects.iter().find(|p| p.id == id).cloned().ok_or("项目未找到")?;

    let new_id = uuid::Uuid::new_v4().to_string();
    let name = new_name.unwrap_or_else(|| format!("{}(副本)", original.name));
    let now = chrono::Utc::now().to_rfc3339();

    let mut copy = original.clone();
    copy.id = new_id.clone();
    copy.name = name.clone();
    copy.created_at = now.clone();
    copy.updated_at = now;

    // 复制 project_dir（如果存在）
    if let Some(ref src_dir) = original.project_dir {
        let base = std::path::Path::new(src_dir).parent().unwrap_or(std::path::Path::new("."));
        let dir_name = format!("{}_{}", &name, &new_id[..8]);
        let dst_dir = base.join(&dir_name);
        let src_path = std::path::Path::new(src_dir);
        if src_path.exists() {
            copy_dir(src_path, &dst_dir).map_err(|e| format!("复制目录失败: {}", e))?;
        } else {
            std::fs::create_dir_all(&dst_dir.join("images")).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&dst_dir.join("audio")).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&dst_dir.join("export")).map_err(|e| e.to_string())?;
        }
        copy.project_dir = Some(dst_dir.to_string_lossy().to_string());
        copy.save_to_file()?;
    }

    let mut d = load(&state);
    d.projects.push(copy.clone());
    save(&state, &d);
    Ok(copy)
}

#[tauri::command]
pub fn rename_project(state: State<'_, AppState>, id: String, new_name: String) -> Result<Project, String> {
    let mut d = load(&state);
    let project = d.projects.iter_mut().find(|p| p.id == id).ok_or("项目未找到")?;

    project.name = new_name.clone();
    project.updated_at = chrono::Utc::now().to_rfc3339();

    // 重命名文件系统目录（如果存在）
    if let Some(ref dir) = project.project_dir.clone() {
        let old_path = std::path::Path::new(dir);
        if old_path.exists() {
            let parent = old_path.parent().unwrap_or(std::path::Path::new("."));
            let new_dir_name = format!("{}_{}", &new_name, &project.id[..8]);
            let new_path = parent.join(&new_dir_name);
            if old_path != new_path {
                std::fs::rename(old_path, &new_path).map_err(|e| format!("重命名目录失败: {}", e))?;
            }
            project.project_dir = Some(new_path.to_string_lossy().to_string());
            // 更新 project.json 中的路径
            project.save_to_file()?;
        }
    }

    let result = project.clone();
    save(&state, &d);
    Ok(result)
}

#[tauri::command]
pub fn export_project(state: State<'_, AppState>, id: String, export_path: String) -> Result<String, String> {
    let d = load(&state);
    let project = d.projects.iter().find(|p| p.id == id).cloned().ok_or("项目未找到")?;

    // 将项目序列化为 JSON
    let json = serde_json::to_string_pretty(&project).map_err(|e| format!("序列化失败: {}", e))?;
    std::fs::write(&export_path, &json).map_err(|e| format!("写入文件失败: {}", e))?;

    Ok(format!("项目已导出到: {}", export_path))
}

#[tauri::command]
pub fn import_project(state: State<'_, AppState>, file_path: String) -> Result<Project, String> {
    let content = std::fs::read_to_string(&file_path).map_err(|e| format!("读取文件失败: {}", e))?;
    let mut project: Project = serde_json::from_str(&content).map_err(|e| format!("解析项目文件失败: {}", e))?;

    // 为新导入的项目生成新 ID
    let new_id = uuid::Uuid::new_v4().to_string();
    project.id = new_id.clone();
    project.updated_at = chrono::Utc::now().to_rfc3339();

    // 如果原有 project_dir 不再有效，尝试重建
    if let Some(ref dir) = project.project_dir.clone() {
        let dir_path = std::path::Path::new(dir);
        if !dir_path.exists() {
            // 加载现有数据以获取 projects_dir 设置
            let base = {
                let d = load(&state);
                d.settings.get("projects_dir").cloned().unwrap_or_else(|| {
                    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
                    format!("{}/Desktop/yuanguang-chuanyi_projects", home)
                })
            };
            let dir_name = format!("{}_{}", &project.name, &new_id[..8]);
            let new_dir = std::path::Path::new(&base).join(&dir_name);
            std::fs::create_dir_all(&new_dir.join("images")).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&new_dir.join("audio")).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&new_dir.join("export")).map_err(|e| e.to_string())?;
            project.project_dir = Some(new_dir.to_string_lossy().to_string());
        }
    }

    let mut d = load(&state);
    // 检查是否已存在同名项目
    if d.projects.iter().any(|p| p.name == project.name) {
        project.name = format!("{}(导入)", project.name);
    }
    d.projects.push(project.clone());
    save(&state, &d);
    Ok(project)
}

// === 故事 ===

#[tauri::command]
pub fn list_stories(state: State<'_, AppState>) -> Result<Vec<Story>, String> { Ok(load(&state).stories) }

#[tauri::command]
pub fn create_story(state: State<'_, AppState>, title: String, author: Option<String>, content: String, mode: String) -> Result<Story, String> {
    let mut d = load(&state);
    let m = match mode.as_str() { "first_person" => StoryMode::FirstPerson, "third_person" => StoryMode::ThirdPerson, _ => StoryMode::Novel };
    let mut s = Story::new(title, author, content, m);
    if let StoryMode::FirstPerson = s.mode {
        s.first_person_self = Some("我".into());
        s.characters.push(Character { id: uuid::Uuid::new_v4().to_string(), name: "我".into(), description: "第一人称主角".into(), category: "主角".into(), voice: Some("zh-CN-YunyangNeural".into()), image_path: None, color: Some("#0078d7".into()), created_at: chrono::Utc::now().to_rfc3339() });
    }
    d.stories.push(s.clone()); save(&state, &d); Ok(s)
}

#[tauri::command]
pub fn get_story(state: State<'_, AppState>, id: String) -> Result<Story, String> {
    let d = load(&state); d.stories.iter().find(|s| s.id == id).cloned().ok_or_else(|| "not found".into())
}

#[tauri::command]
pub fn save_story(state: State<'_, AppState>, story: Story) -> Result<(), String> {
    let mut d = load(&state); if let Some(s) = d.stories.iter_mut().find(|s| s.id == story.id) { *s = story; } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn delete_story(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state); if let Some(idx) = d.stories.iter().position(|s| s.id == id) {
        let s = d.stories.remove(idx); let data = serde_json::to_string(&s).unwrap_or_default(); d.trash.push(TrashItem::new(id, s.title.clone(), "story".into(), data));
    } save(&state, &d); Ok(())
}

#[tauri::command]
pub async fn import_novel(state: State<'_, AppState>, title: String, author: Option<String>, content: String) -> Result<Story, String> {
    let mut d = load(&state);
    let mut s = Story::new(title, author, content, StoryMode::Novel);
    s.characters.push(Character { id: uuid::Uuid::new_v4().to_string(), name: "主角".into(), description: "故事主人公".into(), category: "主角".into(), voice: None, image_path: None, color: None, created_at: chrono::Utc::now().to_rfc3339() });
    d.stories.push(s.clone()); save(&state, &d); Ok(s)
}

// === 角色 ===

#[tauri::command]
pub fn list_characters(state: State<'_, AppState>) -> Result<Vec<Character>, String> { Ok(load(&state).characters) }

#[tauri::command]
pub fn save_character(state: State<'_, AppState>, character: Character) -> Result<(), String> {
    let mut d = load(&state);
    if let Some(c) = d.characters.iter_mut().find(|c| c.id == character.id) { *c = character; } else { d.characters.push(character); }
    save(&state, &d); Ok(())
}

#[tauri::command]
pub fn delete_character(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state); if let Some(idx) = d.characters.iter().position(|c| c.id == id) {
        let c = d.characters.remove(idx); let data = serde_json::to_string(&c).unwrap_or_default(); d.trash.push(TrashItem::new(id, c.name.clone(), "character".into(), data));
    } save(&state, &d); Ok(())
}

// === API Key ===

#[tauri::command]
pub fn list_api_keys(state: State<'_, AppState>) -> Result<Vec<(String, String)>, String> { Ok(load(&state).api_keys) }

#[tauri::command]
pub fn save_api_key(state: State<'_, AppState>, provider: String, key: String) -> Result<(), String> {
    let mut d = load(&state); if let Some(k) = d.api_keys.iter_mut().find(|(p, _)| p == &provider) { k.1 = key; } else { d.api_keys.push((provider, key)); } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn delete_api_key(state: State<'_, AppState>, provider: String) -> Result<(), String> {
    let mut d = load(&state); d.api_keys.retain(|(p, _)| p != &provider); save(&state, &d); Ok(())
}

// === 回收站 ===

#[tauri::command]
pub fn list_trash(state: State<'_, AppState>) -> Result<Vec<TrashItem>, String> {
    let mut d = load(&state); let before = d.trash.len(); d.trash.retain(|t| t.expires_at > chrono::Utc::now().to_rfc3339());
    if before != d.trash.len() { save(&state, &d); } Ok(d.trash)
}

#[tauri::command]
pub fn restore_from_trash(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state); if let Some(idx) = d.trash.iter().position(|t| t.id == id) {
        let item = d.trash.remove(idx);
        match item.item_type.as_str() {
            "project" => {
                if let Ok(p) = serde_json::from_str::<Project>(&item.data) {
                    // 重建工程文件夹
                    if let Some(dir) = &p.project_dir {
                        let _ = std::fs::create_dir_all(std::path::Path::new(dir).join("images"));
                    }
                    d.projects.push(p);
                }
            }
            "story" => { if let Ok(s) = serde_json::from_str::<Story>(&item.data) { d.stories.push(s); } }
            _ => {}
        }
    } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn permanent_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state); d.trash.retain(|t| t.id != id); save(&state, &d); Ok(())
}

#[tauri::command]
pub fn clean_expired_trash(state: State<'_, AppState>) -> Result<u32, String> {
    let mut d = load(&state); let before = d.trash.len(); d.trash.retain(|t| t.expires_at > chrono::Utc::now().to_rfc3339());
    save(&state, &d); Ok((before - d.trash.len()) as u32)
}

// === 导入原文和 SRT ===

#[tauri::command]
pub fn import_original_text(state: State<'_, AppState>, project_id: String, text: String) -> Result<Project, String> {
    let mut d = load(&state);
    if let Some(p) = d.projects.iter_mut().find(|p| p.id == project_id) {
        p.original_text = Some(text);
        p.updated_at = chrono::Utc::now().to_rfc3339();
        let clone = p.clone();
        p.save_to_file()?;
        save(&state, &d);
        Ok(clone)
    } else {
        Err("not found".into())
    }
}

#[tauri::command]
pub fn import_srt(state: State<'_, AppState>, project_id: String, srt_content: String) -> Result<Project, String> {
    let mut d = load(&state);
    if let Some(p) = d.projects.iter_mut().find(|p| p.id == project_id) {
        p.subtitle_srt = Some(srt_content.clone());
        p.subtitle_formatted = Some(parse_srt(&srt_content));
        p.updated_at = chrono::Utc::now().to_rfc3339();
        let clone = p.clone();
        p.save_to_file()?;
        save(&state, &d);
        Ok(clone)
    } else {
        Err("not found".into())
    }
}

fn parse_srt(content: &str) -> Vec<SrtEntry> {
    let mut entries = Vec::new();
    for block in content.trim().split("\n\n") {
        let lines: Vec<&str> = block.trim().lines().collect();
        if lines.len() >= 3 {
            let index = lines[0].trim().parse::<u32>().unwrap_or(0);
            if !lines[1].contains("-->") { continue; }
            let time_parts: Vec<&str> = lines[1].split("-->").collect();
            let start = time_parts[0].trim().to_string();
            let end = time_parts.get(1).unwrap_or(&"").trim().to_string();
            let text = lines[2..].join("\n");
            if !text.trim().is_empty() {
                entries.push(SrtEntry { index, start, end, text: text.trim().to_string() });
            }
        }
    }
    entries
}

// === 设置 ===

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> Result<String, String> { Ok(load(&state).settings.get(&key).cloned().unwrap_or_default()) }

#[tauri::command]
pub fn save_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let mut d = load(&state); d.settings.insert(key, value); save(&state, &d); Ok(())
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("读取文件失败: {}", e))
}

// === 风格预设 ===

#[tauri::command]
pub fn list_style_presets() -> Result<Vec<StylePreset>, String> { Ok(crate::api::storyboard::load_style_presets()) }

#[tauri::command]
pub fn save_style_preset(_state: State<'_, AppState>, name: String, preset_json: String) -> Result<(), String> {
    use std::io::Write;
    let assets_dir = std::path::Path::new("src-tauri/assets");
    let mj_path = assets_dir.join("mj_suffixes.json");
    // Try the Dev path, then fallback to relative CWD
    let mj_path = if mj_path.exists() { mj_path } else { std::path::Path::new("src-tauri/assets/mj_suffixes.json").to_path_buf() };
    let mj_path = if mj_path.exists() { mj_path } else {
        // Try from the executable directory
        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())).unwrap_or_default();
        exe_dir.join("assets/mj_suffixes.json")
    };

    let content = std::fs::read_to_string(&mj_path).map_err(|e| format!("读取 mj_suffixes.json 失败: {}", e))?;
    let mut root: serde_json::Value = serde_json::from_str(&content).map_err(|e| format!("解析失败: {}", e))?;

    let suffixes = root.get_mut("suffixes").and_then(|s| s.as_object_mut()).ok_or("找不到 suffixes 字段")?;
    let parsed: serde_json::Value = serde_json::from_str(&preset_json).map_err(|e| format!("预设 JSON 解析失败: {}", e))?;
    suffixes.insert(name, parsed);

    let new_content = serde_json::to_string_pretty(&root).map_err(|e| format!("序列化失败: {}", e))?;
    let mut file = std::fs::File::create(&mj_path).map_err(|e| format!("写入失败: {}", e))?;
    file.write_all(new_content.as_bytes()).map_err(|e| format!("写入失败: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn delete_style_preset(_state: State<'_, AppState>, name: String) -> Result<(), String> {
    use std::io::Write;
    let assets_dir = std::path::Path::new("src-tauri/assets");
    let mj_path = assets_dir.join("mj_suffixes.json");
    let mj_path = if mj_path.exists() { mj_path } else { std::path::Path::new("src-tauri/assets/mj_suffixes.json").to_path_buf() };
    let mj_path = if mj_path.exists() { mj_path } else {
        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())).unwrap_or_default();
        exe_dir.join("assets/mj_suffixes.json")
    };

    let content = std::fs::read_to_string(&mj_path).map_err(|e| format!("读取 mj_suffixes.json 失败: {}", e))?;
    let mut root: serde_json::Value = serde_json::from_str(&content).map_err(|e| format!("解析失败: {}", e))?;

    let suffixes = root.get_mut("suffixes").and_then(|s| s.as_object_mut()).ok_or("找不到 suffixes 字段")?;
    suffixes.remove(&name);

    let new_content = serde_json::to_string_pretty(&root).map_err(|e| format!("序列化失败: {}", e))?;
    let mut file = std::fs::File::create(&mj_path).map_err(|e| format!("写入失败: {}", e))?;
    file.write_all(new_content.as_bytes()).map_err(|e| format!("写入失败: {}", e))?;
    Ok(())
}

// === 分镜 ===

#[tauri::command]
pub fn get_story_scenes(state: State<'_, AppState>, story_id: String) -> Result<Vec<Scene>, String> {
    let d = load(&state); let story = d.stories.iter().find(|s: &&Story| s.id == story_id).ok_or_else(|| -> String { "not found".into() })?; Ok(story.scenes.clone())
}

#[tauri::command]
pub fn save_story_scenes(state: State<'_, AppState>, story_id: String, scenes: Vec<Scene>) -> Result<(), String> {
    let mut d = load(&state); if let Some(s) = d.stories.iter_mut().find(|s| s.id == story_id) { s.scenes = scenes; } save(&state, &d); Ok(())
}

#[tauri::command]
pub fn update_scene(state: State<'_, AppState>, story_id: String, scene: Scene) -> Result<(), String> {
    let mut d = load(&state); if let Some(s) = d.stories.iter_mut().find(|s| s.id == story_id) {
        if let Some(sc) = s.scenes.iter_mut().find(|sc| sc.id == scene.id) { *sc = scene; }
    } save(&state, &d); Ok(())
}

// === AI 生成 ===

#[tauri::command]
pub async fn generate_image(state: State<'_, AppState>, prompt: String, negative_prompt: Option<String>, model: String, style: Option<String>, width: Option<u32>, height: Option<u32>, count: Option<u32>, reference_image: Option<String>, extra_params: Option<HashMap<String, String>>) -> Result<GenerateResponse, String> {
    let d = load(&state); let key = d.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    let req = GenerateRequest { prompt, negative_prompt, model: model.clone(), style, width, height, count, reference_image, extra_params };
    providers::dispatch(&model, &key, &req, None).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn poll_task(state: State<'_, AppState>, model: String, task_id: String) -> Result<GenerateResponse, String> {
    let d = load(&state); let key = d.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    providers::poll(&model, &key, &task_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn batch_generate_storyboard(state: State<'_, AppState>, frames: Vec<StoryboardFrame>, model: String) -> Result<Vec<GenerateResponse>, String> {
    let d = load(&state); let key = d.api_keys.iter().find(|(p, _)| p == &model).map(|(_, k)| k.clone()).unwrap_or_default();
    let mut r = Vec::new();
    for f in frames {
        let req = GenerateRequest { prompt: f.prompt, negative_prompt: None, model: model.clone(), style: f.style, width: f.width, height: f.height, count: Some(1), reference_image: None, extra_params: None };
        r.push(providers::dispatch(&model, &key, &req, None).await.map_err(|e| e.to_string())?);
    }
    Ok(r)
}

// === TTS ===

#[tauri::command]
pub async fn tts_preview(voice: String, text: String, speed: Option<f32>, pitch: Option<i32>) -> Result<String, String> {
    let rate = speed.map(|s| format!("{:+}%", ((s - 1.0) * 100.0) as i32)).unwrap_or_default();
    let p = pitch.map(|p| format!("{:+}Hz", p)).unwrap_or_default();
    let safe_text = text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let ssml = format!("<speak version='1.0' xml:lang='zh-CN'><voice name='{}'><prosody rate='{}' pitch='{}'>{}</prosody></voice></speak>", voice, rate, p, safe_text);
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| format!("client: {}", e))?;
    let token = client.post("https://edge.microsoft.com/translate/auth").send().await.map_err(|e| format!("token: {}", e))?.text().await.map_err(|e| format!("token body: {}", e))?;
    // 修正 region 提取：zh-CN-YunxiNeural → zh-CN 而不是 zh
    let parts: Vec<&str> = voice.split('-').collect();
    let region = if parts.len() >= 2 { format!("{}-{}", parts[0], parts[1]) } else { "zh-CN".to_string() };
    let resp = client.post(format!("https://{}.tts.speech.microsoft.com/cognitiveservices/v1", region))
        .header("Authorization", format!("Bearer {}", token))
        .header("Content-Type", "application/ssml+xml")
        .header("X-Microsoft-OutputFormat", "audio-16khz-32kbitrate-mono-mp3")
        .body(ssml).send().await.map_err(|e| format!("tts: {}", e))?;
    let bytes = resp.bytes().await.map_err(|e| format!("audio: {}", e))?;
    // 返回原始字节（非 base64 audio data URL），前端用 ArrayBuffer + AudioContext 播放
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(b64)
}

// === 本地 SD 生图（TCP 直连 SD 服务，失败回退占位图） ===

#[tauri::command]
pub fn generate_local_sd(state: State<'_, AppState>, prompt: String, story_id: String, scene_number: u32) -> Result<String, String> {
    let id_prefix: String = story_id.chars().take(8).collect();
    let output_dir = format!("/tmp/ygcy_images/{}", if id_prefix.len() < 2 { "default" } else { &id_prefix });
    std::fs::create_dir_all(&output_dir).map_err(|e| format!("创建目录失败: {}", e))?;
    let output_path = format!("{}/scene_{:04}.png", output_dir, scene_number);

    use base64::Engine;

    // 尝试 TCP 直连 SD 服务
    let sd_ok = call_sd_via_tcp(&prompt, &output_path, &state);
    if sd_ok {
        let data = std::fs::read(&output_path).unwrap_or_default();
        if !data.is_empty() {
            let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
            return Ok(format!("data:image/png;base64,{}", b64));
        }
    }

    eprintln!("SD 服务不可用，回退到本地占位图");

    // 回退：本地占位图
    let img_bytes = generate_placeholder_png(&prompt, 256, 256);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&img_bytes);
    std::fs::write(&output_path, &img_bytes).map_err(|e| format!("写入失败: {}", e))?;
    Ok(format!("data:image/png;base64,{}", b64))
}

/// 用 TCP 直连 SD 服务，避免 reqwest 的 tokio 依赖问题
fn call_sd_via_tcp(prompt: &str, output_path: &str, state: &AppState) -> bool {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let sd_url = load(state).settings.get("sd_path").cloned().unwrap_or_else(|| "http://127.0.0.1:17860".into());
    let host_port = sd_url
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/')
        .to_string();

    // 写追踪日志
    let log_path = "/tmp/sd_trace.log";
    let _ = std::fs::write(log_path, format!("sd_url={}, host_port={}\n", sd_url, host_port));

    let trace = |msg: String| {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_path) {
            let _ = writeln!(f, "{}", msg);
        }
    };

    let payload = serde_json::json!({
        "prompt": prompt,
        "negative_prompt": "",
        "steps": 20,
        "width": 512,
        "height": 512,
        "cfg_scale": 7,
        "sampler_name": "Euler a",
        "batch_size": 1,
        "n_iter": 1,
        "seed": -1,
    });

    let body = serde_json::to_string(&payload).unwrap_or_default();

    // 解析地址
    let addr: std::net::SocketAddr = match host_port.parse() {
        Ok(a) => a,
        Err(e) => {
            let _ = std::fs::write(log_path, format!("地址解析失败: {} ({})\n", e, host_port));
            return false;
        }
    };

    trace(format!("正在连接 {} ...", addr));

    match TcpStream::connect_timeout(&addr, Duration::from_secs(10)) {
        Ok(mut stream) => {
            trace("连接成功".into());

            stream.set_read_timeout(Some(Duration::from_secs(30))).ok();
            stream.set_write_timeout(Some(Duration::from_secs(10))).ok();

            let request = format!(
                "POST /sdapi/v1/txt2img HTTP/1.1\r\n\
                 Host: {}\r\n\
                 Content-Type: application/json\r\n\
                 Content-Length: {}\r\n\
                 Connection: close\r\n\
                 \r\n\
                 {}",
                host_port, body.len(), body
            );

            if let Err(e) = stream.write_all(request.as_bytes()) {
                trace(format!("写入失败: {}", e));
                return false;
            }
            trace("请求已发送".into());

            let mut response = Vec::new();
            if let Err(e) = stream.read_to_end(&mut response) {
                trace(format!("读取响应失败: {}", e));
                return false;
            }
            trace(format!("收到 {} 字节响应", response.len()));

            // 找空行后的 body
            if let Some(body_start) = response.windows(4).position(|w| w == b"\r\n\r\n") {
                let body_bytes = &response[body_start + 4..];
                trace(format!("HTTP body {} 字节", body_bytes.len()));

                if let Ok(result) = serde_json::from_slice::<serde_json::Value>(body_bytes) {
                    trace(format!("JSON keys: {:?}", result.as_object().map(|o| o.keys().collect::<Vec<_>>())));
                    if let Some(images) = result["images"].as_array() {
                        trace(format!("images 数组长度: {}", images.len()));
                        if let Some(first) = images.first().and_then(|v| v.as_str()) {
                            trace(format!("images[0] 前20字符: {:?}", &first[..first.len().min(20)]));
                            use base64::Engine;
                            if let Ok(img_bytes) = base64::engine::general_purpose::STANDARD.decode(first) {
                                std::fs::write(output_path, &img_bytes).ok();
                                trace(format!("成功写入 {} 字节", img_bytes.len()));
                                return true;
                            } else {
                                trace("base64 解码失败".into());
                            }
                        } else {
                            trace("images[0] 不是字符串".into());
                        }
                    } else {
                        trace("JSON 中缺少 images 数组".into());
                    }
                } else {
                    trace(format!("JSON 解析失败: {:?}", std::str::from_utf8(body_bytes).unwrap_or("非UTF8")));
                }
            } else {
                let preview = &response[..response.len().min(200)];
                trace(format!("未找到 HTTP 空行, 原始响应: {:?}", std::str::from_utf8(preview).unwrap_or("非UTF8")));
            }
            false
        }
        Err(e) => {
            trace(format!("TCP 连接失败: {}", e));
            false
        }
    }
}

/// 用 Rust 生成占位 PNG（不依赖任何外部服务）
fn generate_placeholder_png(text: &str, w: u32, h: u32) -> Vec<u8> {
    use image::{RgbImage, Rgb};
    let seed = text.bytes().fold(0u32, |acc, b| acc.wrapping_mul(31).wrapping_add(b as u32));
    let rng0 = (seed & 0xFF) as u8;
    let rng1 = ((seed >> 8) & 0xFF) as u8;
    let rng2 = ((seed >> 16) & 0xFF) as u8;

    let mut img = RgbImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let px = ((x as f32 / w as f32) * 256.0) as u8;
            let py = ((y as f32 / h as f32) * 256.0) as u8;
            let r = 30u8.wrapping_add(px.wrapping_mul(3).wrapping_add(rng0) / 8);
            let g = 30u8.wrapping_add(py.wrapping_mul(2).wrapping_add(rng1) / 8);
            let b = 50u8.wrapping_add(px.wrapping_add(py).wrapping_add(rng2) / 6);
            img.put_pixel(x, y, Rgb([r, g, b]));
        }
    }

    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Png).ok();
    buf.into_inner()
}

fn crc32(_data: &[u8]) -> u32 { // 不再使用，保留占位
    0
}

#[tauri::command]
pub async fn smart_storyboard(api_key: String, content: String) -> Result<String, String> {
    let prompt = format!("你是一个专业的漫画分镜师，请分析故事内容，按场景拆分输出JSON数组。每个元素包含 scene_number(int), subtitle(string), characters([string]), prompt(string, 英文生图提示词)。只输出JSON数组不输出其他内容。\n\n故事内容：\n{}", content);
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
    let resp = client.post("https://api.deepseek.com/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key)).header("Content-Type", "application/json")
        .json(&serde_json::json!({"model": "deepseek-chat", "messages": [{"role": "user", "content": prompt}], "temperature": 0.7, "max_tokens": 4096}))
        .send().await.map_err(|e| format!("API: {}", e))?;
    let result: serde_json::Value = resp.json().await.map_err(|e| format!("JSON: {}", e))?;
    let text = result["choices"][0]["message"]["content"].as_str().unwrap_or("");
    Ok(text.trim().trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim().to_string())
}

// === 导出 ===

fn copy_dir(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let e = entry?;
        if e.file_type()?.is_dir() { copy_dir(&e.path(), &dst.join(e.file_name()))?; }
        else { std::fs::copy(e.path(), dst.join(e.file_name()))?; }
    }
    Ok(())
}

#[tauri::command]
pub fn export_storyboard(story_id: String, scenes: Vec<Scene>) -> Result<String, String> {
    use std::io::Write;
    let base = format!("/tmp/ygcy_export_{}", &story_id[..8]);
    let draft_dir = format!("{}/draft", base);
    let images_dir = format!("{}/images", base);
    std::fs::create_dir_all(&draft_dir).ok();
    std::fs::create_dir_all(&images_dir).ok();
    let mut segments = Vec::new();
    let mut audio_segments = Vec::new();
    let mut subtitle_segments = Vec::new();
    let mut materials = serde_json::Map::new();
    let mut cur_time: f64 = 0.0;

    for (i, scene) in scenes.iter().enumerate() {
        let src = scene.image_path.as_deref().unwrap_or("");
        let ext = if src.ends_with(".png") { "png" } else { "jpg" };
        let dest = format!("{}/scene_{:04}.{}", images_dir, i + 1, ext);
        if !src.is_empty() && std::path::Path::new(src).exists() { let _ = std::fs::copy(src, &dest); }
        let dur: f64 = scene.subtitles.as_ref().map(|s| (s.len() as f64 * 0.1).max(3.0)).unwrap_or(3.0);
        let text = scene.subtitles.as_deref().unwrap_or("");

        segments.push(serde_json::json!({"id": format!("seg_{}", i+1), "material_id": format!("mat_{}", i+1),
            "target_timerange": {"duration": (dur * 1_000_000.0) as u64, "start": 0},
            "source_timerange": {"duration": (dur * 1_000_000.0) as u64, "start": 0}}));
        audio_segments.push(serde_json::json!({"id": format!("aud_{}", i+1), "material_id": format!("aud_mat_{}", i+1),
            "target_timerange": {"duration": (dur * 1_000_000.0) as u64, "start": (cur_time * 1_000_000.0) as u64},
            "source_timerange": {"duration": (dur * 1_000_000.0) as u64, "start": 0}}));
        subtitle_segments.push(serde_json::json!({"id": format!("sub_{}", i+1), "content": text,
            "timerange": {"duration": (dur * 1_000_000.0) as u64, "start": (cur_time * 1_000_000.0) as u64}}));
        materials.insert(format!("mat_{}", i+1), serde_json::json!({"id": format!("mat_{}", i+1), "type": "image",
            "path": &dest, "width": 1920, "height": 1080, "duration": (dur * 1_000_000.0) as u64}));
        cur_time += dur;
    }

    let draft = serde_json::json!({"app": "愿光传意AI漫剧", "canvas": {"width": 1920, "height": 1080},
        "tracks": [
            {"id": "video", "type": "video", "segments": segments, "transitions": [{"type": "cross_zoom", "duration": 500_000}]},
            {"id": "audio", "type": "audio", "segments": audio_segments},
            {"id": "subtitle", "type": "subtitle", "segments": subtitle_segments},
        ], "materials": materials, "duration": (cur_time * 1_000_000.0) as u64});
    let mut f = std::fs::File::create(format!("{}/draft_content.json", draft_dir)).map_err(|e| e.to_string())?;
    f.write_all(serde_json::to_string_pretty(&draft).unwrap_or_default().as_bytes()).ok(); f.flush().ok();

    let jy = std::path::PathBuf::from(std::env::var("HOME").unwrap_or_default()).join("Movies/JianyingPro/User Data/com.lemon.database");
    let _ = std::fs::create_dir_all(&jy);
    let target = jy.join(format!("ygcy_{}", &story_id[..8]));
    if target.exists() { let _ = std::fs::remove_dir_all(&target); }
    let _ = copy_dir(&std::path::Path::new(&draft_dir), &target);

    Ok(format!("导出完成，共 {} 个分镜", scenes.len()))
}

// ====================================================================
// SD Server Launcher — process management & model scanning
// ====================================================================

/// Start the Python SD server process
#[tauri::command]
pub fn sd_server_start(state: State<'_, AppState>, server_proc: State<'_, ServerProcess>) -> Result<ServerState, String> {
    if server_proc.child.lock().unwrap().is_some() {
        // already running — just return cached state (sync, don't call async status)
        let d = load(&state);
        return Ok(d.server_state.clone().unwrap_or_default());
    }

    let script_path = format!("{}/Desktop/yuanguang-chuanyi/sd_server.py", std::env::var("HOME").unwrap_or_default());
    let port = "17860";

    let child = std::process::Command::new("python3")
        .arg(&script_path)
        .arg(port)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动服务器失败: {}", e))?;

    *server_proc.child.lock().unwrap() = Some(child);

    let mut st = load(&state).server_state.clone().unwrap_or_default();
    st.status = "starting".into();
    st.port = 17860;

    // save server state
    let mut d = load(&state);
    d.server_state = Some(st.clone());
    save(&state, &d);

    Ok(st)
}

/// Wait for the SD server to be ready on port 17860 (async polling, non-blocking)
/// Polls every 2 seconds, max 120 seconds. Returns once TCP connect succeeds.
#[tauri::command]
pub async fn sd_server_wait_ready(state: State<'_, AppState>) -> Result<String, String> {
    let port = {
        let d = load(&state);
        d.server_state.as_ref().map(|s| s.port).unwrap_or(17860)
    };
    let addr = format!("127.0.0.1:{}", port);

    let start = std::time::Instant::now();
    let max_wait = std::time::Duration::from_secs(120);

    loop {
        if start.elapsed() > max_wait {
            return Err(format!("等待服务器就绪超时 ({}s)", max_wait.as_secs()));
        }
        match tokio::time::timeout(
            std::time::Duration::from_secs(2),
            tokio::net::TcpStream::connect(&addr),
        )
        .await
        {
            Ok(Ok(_)) => {
                // Connected! Update state to "running"
                let mut d = load(&state);
                if let Some(ref mut st) = d.server_state {
                    st.status = "running".into();
                }
                save(&state, &d);
                return Ok("服务器就绪".into());
            }
            _ => {
                // Not ready yet, wait 2 seconds before retry
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
    }
}

/// Stop the Python SD server process
#[tauri::command]
pub fn sd_server_stop(state: State<'_, AppState>, server_proc: State<'_, ServerProcess>) -> Result<String, String> {
    if let Some(mut child) = server_proc.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let mut d = load(&state);
    let mut st = d.server_state.clone().unwrap_or_default();
    st.status = "stopped".into();
    st.pid = None;
    d.server_state = Some(st);
    save(&state, &d);
    Ok("服务器已停止".into())
}

/// Pause the Python SD server (POST to its API)
#[tauri::command]
pub async fn sd_server_pause(state: State<'_, AppState>) -> Result<String, String> {
    send_post_async(&state, "/v1/pause", "{}").await
}

/// Resume the Python SD server
#[tauri::command]
pub async fn sd_server_resume(state: State<'_, AppState>) -> Result<String, String> {
    send_post_async(&state, "/v1/resume", "{}").await
}

/// Get current server status from both Tauri-level tracking and the Python API
/// Quick status — reads cached state only, does NOT connect to Python.
/// Use for periodic polling to avoid blocking when Python is busy generating.
#[tauri::command]
pub fn sd_server_status_quick(state: State<'_, AppState>) -> Result<ServerState, String> {
    let d = load(&state);
    Ok(d.server_state.clone().unwrap_or_default())
}

/// Full status — tries to fetch live data from Python server (may block during generation)
#[tauri::command]
pub async fn sd_server_status(state: State<'_, AppState>) -> Result<ServerState, String> {
    let d = load(&state);
    let mut st = d.server_state.clone().unwrap_or_default();

    // Try to fetch live status from the Python server (async, non-blocking)
    let status_json = send_get_json_async(&state, "/v1/status").await;
    if let Ok(json) = status_json {
        st.status = json["status"].as_str().unwrap_or("running").to_string();
        st.model_loaded = json["model_loaded"].as_bool().unwrap_or(false);
        st.current_model = json["current_model"].as_str().unwrap_or("").to_string();
        st.uptime_seconds = json["uptime_seconds"].as_f64().unwrap_or(0.0);
        st.generation_count = json["generation_count"].as_u64().unwrap_or(0) as u32;
        st.avg_generation_time = json["avg_generation_time"].as_f64().unwrap_or(0.0);
    } else {
        // Server not responding — check if child process is alive
        if let Some(ref child_state) = d.server_state {
            st = child_state.clone();
            if st.status == "running" || st.status == "starting" {
                st.status = "error".into(); // process might have died
            }
        }
    }

    Ok(st)
}

/// Scan local filesystem for downloadable SD models
#[tauri::command]
pub fn sd_scan_models(state: State<'_, AppState>) -> Result<ModelList, String> {
    let d = load(&state);
    let saved_paths = d.settings.get("ygcy_model_paths").cloned().unwrap_or_default();
    let models = scan_model_files_with_custom(&saved_paths);
    Ok(ModelList {
        count: models.len(),
        models,
        current_model: String::new(),
    })
}

/// Load a model on the Python server
#[tauri::command]
pub async fn sd_load_model(state: State<'_, AppState>, model_path: String) -> Result<String, String> {
    let body = serde_json::json!({"path": model_path}).to_string();
    send_post_async(&state, "/v1/models/load", &body).await
}

/// Unload current model
#[tauri::command]
pub async fn sd_unload_model(state: State<'_, AppState>) -> Result<String, String> {
    send_post_async(&state, "/v1/models/unload", "{}").await
}

/// Get current generation params from Python server
#[tauri::command]
pub async fn sd_get_params(state: State<'_, AppState>) -> Result<GenParams, String> {
    let json = send_get_json_async(&state, "/v1/params").await?;
    let gp = &json["generation_params"];
    let sc = &json["server_config"];
    Ok(GenParams {
        steps: gp["steps"].as_u64().unwrap_or(20) as u32,
        width: gp["width"].as_u64().unwrap_or(512) as u32,
        height: gp["height"].as_u64().unwrap_or(512) as u32,
        cfg_scale: gp["cfg_scale"].as_f64().unwrap_or(7.0),
        negative_prompt: gp["negative_prompt"].as_str().unwrap_or("").to_string(),
        max_concurrent: sc["max_concurrent"].as_u64().unwrap_or(1) as u32,
        max_response_time: sc["max_response_time"].as_u64().unwrap_or(300) as u32,
    })
}

/// Update generation and server params on the Python server
#[tauri::command]
pub async fn sd_set_params(state: State<'_, AppState>, params: GenParams) -> Result<String, String> {
    let body = serde_json::json!({
        "steps": params.steps,
        "width": params.width,
        "height": params.height,
        "cfg_scale": params.cfg_scale,
        "negative_prompt": params.negative_prompt,
        "max_concurrent": params.max_concurrent,
        "max_response_time": params.max_response_time,
    }).to_string();
    send_post_async(&state, "/v1/params", &body).await
}

/// Async generation via the Python server (non-blocking)
/// Supports both sync (wait for result) and async (task_id + poll) modes
/// Also supports style_name to apply preset style prompts
#[tauri::command]
pub async fn sd_generate(
    state: State<'_, AppState>,
    prompt: String,
    negative_prompt: Option<String>,
    steps: Option<u32>,
    width: Option<u32>,
    height: Option<u32>,
    cfg_scale: Option<f64>,
    seed: Option<i64>,
    async_mode: Option<bool>,
    style_name: Option<String>,
) -> Result<String, String> {
    // 过滤 emoji（SD 模型不识别 emoji，会导致 500 错误）
    fn strip_emoji(s: &str) -> String {
        s.chars().filter(|&c| !(
            (c as u32) >= 0x1F300 && (c as u32) <= 0x1F9FF ||
            (c as u32) >= 0x2600 && (c as u32) <= 0x27BF ||
            (c as u32) >= 0xFE00 && (c as u32) <= 0xFE0F ||
            (c as u32) >= 0x200D
        )).collect()
    }

    let mut final_prompt = strip_emoji(&prompt);
    let mut final_neg = negative_prompt.clone().unwrap_or_default();

    // 如果指定了风格，从 mj_suffixes.json 读取 SD 适配的提示词
    if let Some(ref style) = style_name {
        let home = std::env::var("HOME").unwrap_or_default();
        let path = format!("{}/Desktop/yuanguang-chuanyi/src-tauri/assets/mj_suffixes.json", home);
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(suffixes) = json["suffixes"].as_object() {
                    if let Some(style_data) = suffixes.get(style) {
                        if let Some(prefix) = style_data["sd_prompt_prefix"].as_str() {
                            if !prefix.is_empty() {
                                final_prompt = format!("{} {}", prefix, prompt);
                            }
                        }
                        if let Some(sd_neg) = style_data["sd_negative_prompt"].as_str() {
                            if !sd_neg.is_empty() {
                                if !final_neg.is_empty() {
                                    final_neg = format!("{}, {}", final_neg, sd_neg);
                                } else {
                                    final_neg = sd_neg.to_string();
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Sanity: 前端可能传 null，给合理默认值防止 OOM (1920x1080)
    let safe_steps = steps.unwrap_or(20);
    let safe_width = width.unwrap_or(512);
    let safe_height = height.unwrap_or(512);

    let body = serde_json::json!({
        "prompt": final_prompt,
        "negative_prompt": if final_neg.is_empty() { None } else { Some(final_neg) },
        "steps": safe_steps,
        "width": safe_width,
        "height": safe_height,
        "cfg_scale": cfg_scale,
        "seed": seed.unwrap_or(-1),
        "async_mode": async_mode.unwrap_or(false),
    }).to_string();

    sd_api_post(&state, "/sdapi/v1/txt2img", &body).await.map(|text| {
        // 确保返回的是 JSON，否则包装成错误
        if text.trim().starts_with('{') || text.trim().starts_with('[') {
            text
        } else {
            serde_json::json!({
                "error": format!("SD 服务返回异常: {}", text.chars().take(120).collect::<String>()),
                "images": []
            }).to_string()
        }
    })
}

// Get queue status from Python server
#[tauri::command]
pub async fn sd_queue_status(state: State<'_, AppState>) -> Result<String, String> {
    let url = format!("{}/v1/queue", get_sd_url(&state));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;
    let resp = client.get(&url).send().await.map_err(|e| format!("请求失败: {}", e))?;
    resp.text().await.map_err(|e| format!("读取响应失败: {}", e))
}

/// Add a model path to persistent settings (merged into YGCY_MODEL_PATHS style)
#[tauri::command]
pub fn sd_add_model_path(state: State<'_, AppState>, path: String) -> Result<String, String> {
    if !std::path::Path::new(&path).exists() {
        return Err(format!("路径不存在: {}", path));
    }
    let mut d = load(&state);
    let key = "ygcy_model_paths".to_string();
    let existing = d.settings.get(&key).cloned().unwrap_or_default();
    let mut paths: Vec<String> = existing.split(';').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    if !paths.contains(&path) {
        paths.push(path.clone());
        d.settings.insert(key, paths.join(";"));
        save(&state, &d);
    }
    Ok(format!("已添加模型路径: {}", path))
}

// ====================================================================
// HTTP helper functions for communicating with the Python SD server
// ====================================================================

fn get_sd_url(state: &AppState) -> String {
    let d = load_raw(state);
    let port = d.server_state.as_ref().and_then(|s| Some(s.port)).unwrap_or(17860);
    format!("http://127.0.0.1:{}", port)
}

/// Async POST to the local Python SD server
async fn send_post_async(state: &AppState, endpoint: &str, body: &str) -> Result<String, String> {
    let url = format!("{}{}", get_sd_url(state), endpoint);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;
    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("请求失败: {}", e))?;
    let text = resp.text().await.map_err(|e| format!("读取响应失败: {}", e))?;
    Ok(text)
}

/// Async GET JSON
async fn send_get_json_async(state: &AppState, endpoint: &str) -> Result<serde_json::Value, String> {
    let url = format!("{}{}", get_sd_url(state), endpoint);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("请求失败: {}", e))?;
    let json: serde_json::Value = resp.json().await.map_err(|e| format!("JSON解析失败: {}", e))?;
    Ok(json)
}

/// Async GET JSON — non-blocking, preferred for Tauri commands
/// Async POST for generation (non-blocking)
async fn sd_api_post(state: &AppState, endpoint: &str, body: &str) -> Result<String, String> {
    let url = format!("{}{}", get_sd_url(state), endpoint);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600)) // generation can be slow
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;
    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("请求失败: {}", e))?;
    let text = resp.text().await.map_err(|e| format!("读取响应失败: {}", e))?;
    Ok(text)
}

/// Helper to load data
fn load_raw(state: &AppState) -> AppData {
    let path = state.data_dir.join("app_data.json");
    std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Scan filesystem for SD models
/// Priority: 1) YGCY_MODEL_PATHS env var  2) saved custom paths (from settings)  3) default cache dirs
fn scan_model_files_with_custom(saved_paths: &str) -> Vec<ModelInfo> {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut dirs: Vec<String> = Vec::new();

    // 1) 环境变量 YGCY_MODEL_PATHS — 最高优先级
    if let Ok(env_paths) = std::env::var("YGCY_MODEL_PATHS") {
        for p in env_paths.split(';') {
            let trimmed = p.trim().to_string();
            if !trimmed.is_empty() { dirs.push(trimmed); }
        }
    }

    // 2) 持久化添加的路径（手动添加模型时写入 settings.ygcy_model_paths）
    for p in saved_paths.split(';') {
        let trimmed = p.trim().to_string();
        if !trimmed.is_empty() && !dirs.contains(&trimmed) {
            dirs.push(trimmed);
        }
    }

    // 2) 默认缓存目录
    dirs.push(format!("{}/.cache/huggingface/hub", home));
    dirs.push(format!("{}/.cache/modelscope/hub", home));
    dirs.push(format!("{}/潮汐/models", home));
    dirs.push("/tmp".into());

    let mut found = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let min_size: u64 = 50 * 1024 * 1024; // at least 50MB

    for base in &dirs {
        let base_path = std::path::Path::new(base);
        if !base_path.exists() { continue; }
        if base_path.is_file() {
            // 环境变量里也可以是具体文件路径
            let fp = base_path.to_string_lossy().to_string();
            if let Some(ext) = base_path.extension() {
                if (ext == "safetensors" || ext == "ckpt") && seen.insert(fp.clone()) {
                    if let Ok(meta) = std::fs::metadata(base_path) {
                        if meta.len() >= min_size {
                            let name = base_path.file_stem()
                                .map(|n| n.to_string_lossy().to_string())
                                .unwrap_or_else(|| "unknown".into());
                            let size_mb = (meta.len() as f64) / (1024.0 * 1024.0);
                            let short_path = fp.replace(&home, "~");
                            found.push(ModelInfo { path: fp, name, size_mb: (size_mb * 10.0).round() / 10.0, short_path });
                        }
                    }
                }
            }
            continue;
        }
        // 目录：递归扫描
        if let Ok(entries) = walk_dir(base_path, 3) {
            for entry in entries {
                let path = entry.path();
                if let Some(ext) = path.extension() {
                    if ext == "safetensors" || ext == "ckpt" {
                        let parent_name = path.parent()
                            .and_then(|p| p.file_name())
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_default();
                        if parent_name == "safety_checker" || parent_name == "text_encoder" || parent_name == "unet" || parent_name == "vae" {
                            continue;
                        }
                        if let Ok(meta) = std::fs::metadata(&path) {
                            if meta.len() < min_size { continue; }
                            let fp = path.to_string_lossy().to_string();
                            if seen.insert(fp.clone()) {
                                let name = path.file_stem()
                                    .map(|n| n.to_string_lossy().to_string())
                                    .unwrap_or_else(|| "unknown".into());
                                let size_mb = (meta.len() as f64) / (1024.0 * 1024.0);
                                let short_path = fp.replace(&home, "~");
                                found.push(ModelInfo { path: fp, name, size_mb: (size_mb * 10.0).round() / 10.0, short_path });
                            }
                        }
                    }
                }
            }
        }
    }
    found
}

fn walk_dir(path: &std::path::Path, max_depth: u32) -> std::io::Result<Vec<std::fs::DirEntry>> {
    let mut results = Vec::new();
    walk_dir_rec(path, 0, max_depth, &mut results)?;
    Ok(results)
}

fn walk_dir_rec(path: &std::path::Path, depth: u32, max_depth: u32, results: &mut Vec<std::fs::DirEntry>) -> std::io::Result<()> {
    if depth > max_depth { return Ok(()); }
    // Skip .cache subdirs known to be huge with irrelevant model pieces
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if depth >= 2 && (name == "safety_checker" || name == "text_encoder" || name == "unet" || name == "vae" || name == "tokenizer" || name == "feature_extractor") {
            return Ok(());
        }
    }
    for entry in std::fs::read_dir(path)? {
        let entry = entry?;
        let ft = entry.file_type()?;
        let path = entry.path();
        // Follow symlinks: check if symlink, then resolve to find real target
        let is_symlink = ft.is_symlink();
        if is_symlink {
            // Check what the symlink points to
            if let Ok(target_type) = path.metadata().and_then(|m| Ok(m.is_dir())) {
                if target_type {
                    walk_dir_rec(&path, depth + 1, max_depth, results)?;
                } else {
                    results.push(entry);
                }
            } else {
                // broken symlink, skip
                continue;
            }
        } else if ft.is_dir() {
            walk_dir_rec(&entry.path(), depth + 1, max_depth, results)?;
        } else {
            results.push(entry);
        }
    }
    Ok(())
}

// ====================================================================
// 视频分割器 — ffmpeg 视频分割
// ====================================================================

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct FfmpegInfo {
    pub installed: bool,
    pub version: String,
    pub path: String,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
pub struct VideoSplitSegment {
    pub index: u32,
    pub start_time: String,
    pub duration: String,
    pub output_path: String,
}

/// 扫描系统 ffmpeg
#[tauri::command]
pub fn video_splitter_list() -> Result<FfmpegInfo, String> {
    let ffmpeg_paths = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"];
    for p in &ffmpeg_paths {
        if std::path::Path::new(p).exists() {
            if let Ok(output) = std::process::Command::new(p)
                .args(["-version"])
                .output()
            {
                let version = String::from_utf8_lossy(&output.stdout)
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                return Ok(FfmpegInfo {
                    installed: true,
                    version,
                    path: p.to_string(),
                });
            }
        }
    }
    // fallback: try `which ffmpeg`
    if let Ok(output) = std::process::Command::new("which").arg("ffmpeg").output() {
        let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !path.is_empty() && std::path::Path::new(&path).exists() {
            if let Ok(out) = std::process::Command::new(&path).args(["-version"]).output() {
                let version = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                return Ok(FfmpegInfo {
                    installed: true,
                    version,
                    path,
                });
            }
        }
    }
    Ok(FfmpegInfo {
        installed: false,
        version: String::new(),
        path: String::new(),
    })
}

/// 按时间片段分割视频
#[tauri::command]
pub fn video_splitter_split(
    input_path: String,
    output_dir: String,
    segments: Vec<serde_json::Value>,
) -> Result<Vec<VideoSplitSegment>, String> {
    // find ffmpeg
    let ffmpeg = find_ffmpeg()?;
    std::fs::create_dir_all(&output_dir).map_err(|e| format!("创建输出目录失败: {}", e))?;

    let mut results = Vec::new();

    for (i, seg) in segments.iter().enumerate() {
        let start = seg["start"].as_str().unwrap_or("0");
        let duration = seg["duration"].as_str().unwrap_or("10");
        let index = seg["index"].as_u64().unwrap_or(i as u64) as u32;

        let output_filename = format!("segment_{:04}.mp4", index);
        let output_path = std::path::Path::new(&output_dir).join(&output_filename);

        let ffmpeg_path = std::path::Path::new(&ffmpeg);
        let status = std::process::Command::new(ffmpeg_path)
            .args([
                "-ss", start,
                "-i", &input_path,
                "-t", duration,
                "-c", "copy",
                "-y",
                output_path.to_str().unwrap_or("/dev/null"),
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| format!("ffmpeg 执行失败: {}", e))?;

        if !status.success() {
            return Err(format!("分割片段 {} 失败", index));
        }

        results.push(VideoSplitSegment {
            index,
            start_time: start.to_string(),
            duration: duration.to_string(),
            output_path: output_path.to_string_lossy().to_string(),
        });
    }

    Ok(results)
}

/// 场景检测 — 使用 ffmpeg scene detection
#[tauri::command]
pub fn video_splitter_detect_scene(
    input_path: String,
    threshold: Option<f64>,
) -> Result<Vec<serde_json::Value>, String> {
    let ffmpeg = find_ffmpeg()?;
    let threshold = threshold.unwrap_or(0.3);

    // Use ffmpeg's scene detect filter to find scene changes
    let filter = format!("select='gt(scene,{})',showinfo", threshold);
    let output = std::process::Command::new(&ffmpeg)
        .args([
            "-i", &input_path,
            "-vf", &filter,
            "-f", "null",
            "-",
        ])
        .output()
        .map_err(|e| format!("ffmpeg 场景检测失败: {}", e))?;

    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut scenes = Vec::new();
    let mut last_time: f64 = 0.0;
    let mut scene_index = 0u32;

    for line in stderr.lines() {
        if let Some(pos) = line.find("pts_time:") {
            let after = &line[pos + 9..];
            if let Some(end) = after.find(char::is_whitespace) {
                let time_str = &after[..end];
                if let Ok(time) = time_str.parse::<f64>() {
                    let duration = time - last_time;
                    scenes.push(serde_json::json!({
                        "index": scene_index,
                        "start": format_duration_ffmpeg(last_time),
                        "duration": format_duration_ffmpeg(duration),
                        "end": format_duration_ffmpeg(time),
                        "start_seconds": last_time,
                        "duration_seconds": duration,
                    }));
                    last_time = time;
                    scene_index += 1;
                }
            }
        }
    }

    // If no scenes detected, return the whole video as one segment
    if scenes.is_empty() {
        // Get video duration
        let duration = get_video_duration(&ffmpeg, &input_path)?;
        scenes.push(serde_json::json!({
            "index": 0,
            "start": "00:00:00",
            "duration": duration,
            "end": duration,
            "start_seconds": 0.0,
            "duration_seconds": parse_duration_to_seconds(&duration),
        }));
    }

    Ok(scenes)
}

fn find_ffmpeg() -> Result<String, String> {
    let paths = [
        "/opt/homebrew/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "/usr/bin/ffmpeg",
    ];
    for p in &paths {
        if std::path::Path::new(p).exists() {
            return Ok(p.to_string());
        }
    }
    // try which
    if let Ok(output) = std::process::Command::new("which").arg("ffmpeg").output() {
        let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !path.is_empty() && std::path::Path::new(&path).exists() {
            return Ok(path);
        }
    }
    Err("未找到 ffmpeg，请先安装 ffmpeg".into())
}

fn get_video_duration(ffmpeg: &str, input: &str) -> Result<String, String> {
    let output = std::process::Command::new(ffmpeg)
        .args(["-i", input, "-f", "null", "-"])
        .output()
        .map_err(|e| format!("获取视频时长失败: {}", e))?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    for line in stderr.lines() {
        if line.contains("Duration:") {
            if let Some(pos) = line.find("Duration:") {
                let after = &line[pos + 9..];
                if let Some(end) = after.find(',') {
                    return Ok(after[..end].trim().to_string());
                }
            }
        }
    }
    Ok("00:00:00.00".into())
}

fn format_duration_ffmpeg(seconds: f64) -> String {
    let h = (seconds / 3600.0) as u32;
    let m = ((seconds % 3600.0) / 60.0) as u32;
    let s = seconds % 60.0;
    format!("{:02}:{:02}:{:06.3}", h, m, s)
}

fn parse_duration_to_seconds(dur: &str) -> f64 {
    let parts: Vec<&str> = dur.split(':').collect();
    if parts.len() == 3 {
        let h: f64 = parts[0].parse().unwrap_or(0.0);
        let m: f64 = parts[1].parse().unwrap_or(0.0);
        let s: f64 = parts[2].parse().unwrap_or(0.0);
        h * 3600.0 + m * 60.0 + s
    } else {
        0.0
    }
}

// ====================================================================
// 局域网发现 — UDP 广播检测 + 手动 IP
// ====================================================================

/// 启动局域网发现监听（客户端用）
#[tauri::command]
pub fn lan_start_discovery(manager: tauri::State<'_, crate::discovery::DiscoveryManager>) -> Result<String, String> {
    crate::discovery::start_listener(&manager);
    Ok("发现已启动".into())
}

/// 获取发现的服务器列表
#[tauri::command]
pub fn lan_get_servers(manager: tauri::State<'_, crate::discovery::DiscoveryManager>) -> Result<Vec<crate::discovery::LanServerInfo>, String> {
    let state = manager.state.lock().map_err(|e| e.to_string())?;
    Ok(state.found_servers.clone())
}

/// 获取发现状态
#[tauri::command]
pub fn lan_discovery_status(manager: tauri::State<'_, crate::discovery::DiscoveryManager>) -> Result<bool, String> {
    let state = manager.state.lock().map_err(|e| e.to_string())?;
    Ok(state.running)
}

/// 停止监听
#[tauri::command]
pub fn lan_stop_discovery(manager: tauri::State<'_, crate::discovery::DiscoveryManager>) -> Result<String, String> {
    crate::discovery::stop_listener(&manager);
    Ok("发现已停止".into())
}

/// 广播自身（服务端用）
#[tauri::command]
pub fn lan_broadcast_self(ip: String, port: u16, name: String, version: String) -> Result<String, String> {
    crate::discovery::broadcast_self(&ip, port, &name, &version)?;
    Ok(format!("已广播: {}:{}", ip, port))
}

/// 测试手动输入的 IP 是否能连通
#[tauri::command]
pub async fn lan_ping(host: String, port: u16) -> Result<String, String> {
    use tokio::net::TcpStream;
    use tokio::time::timeout;

    let addr = format!("{}:{}", host, port);
    match timeout(std::time::Duration::from_secs(5), TcpStream::connect(&addr)).await {
        Ok(Ok(_)) => Ok(format!("✅ {}:{} 可达", host, port)),
        Ok(Err(e)) => Err(format!("连接失败: {}", e)),
        Err(_) => Err(format!("连接超时 (5s): {}:{}", host, port)),
    }
}

// ====================================================================
// 工具命令 — 读图片为 base64（供图生图使用）
// ====================================================================

#[tauri::command]
pub fn read_image_as_base64(path: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = std::fs::read(&path).map_err(|e| format!("读取文件失败: {}", e))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let mime = if path.ends_with(".png") { "image/png" }
               else if path.ends_with(".jpg") || path.ends_with(".jpeg") { "image/jpeg" }
               else if path.ends_with(".webp") { "image/webp" }
               else { "image/png" };
    Ok(format!("data:{};base64,{}", mime, b64))
}

/// 保存 base64 数据到本地文件（供下载图片使用）
#[tauri::command]
pub fn save_base64_file(path: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data)
        .map_err(|e| format!("base64 解码失败: {}", e))?;
    std::fs::write(&path, &bytes).map_err(|e| format!("写入文件失败: {}", e))?;
    Ok(path)
}

// ====================================================================
// 批量处理命令
// ====================================================================

/// 从文件逐行读取 prompt 批量生图
#[tauri::command]
pub async fn batch_generate_from_file(
    state: State<'_, AppState>,
    path: String,
    model: Option<String>,
) -> Result<Vec<String>, String> {
    let content = std::fs::read_to_string(&path).map_err(|e| format!("读取文件失败: {}", e))?;
    let prompts: Vec<&str> = content.lines().filter(|l| !l.trim().is_empty()).collect();
    if prompts.is_empty() {
        return Err("文件中没有有效的 prompt".into());
    }

    let mut results = Vec::new();
    for prompt in prompts {
        let body = serde_json::json!({
            "prompt": prompt.trim(),
            "negative_prompt": serde_json::Value::Null,
            "steps": serde_json::Value::Null,
            "width": serde_json::Value::Null,
            "height": serde_json::Value::Null,
            "cfg_scale": serde_json::Value::Null,
            "seed": -1,
            "async_mode": false,
        }).to_string();

        let result = sd_api_post(&state, "/sdapi/v1/txt2img", &body).await?;
        results.push(result);
    }
    Ok(results)
}

/// 列出批量结果目录
#[tauri::command]
pub fn batch_list_results() -> Result<Vec<String>, String> {
    let output_dir = std::path::Path::new("/tmp/ygcy_batch");
    if !output_dir.exists() {
        return Ok(Vec::new());
    }
    let mut entries: Vec<String> = Vec::new();
    let mut dirs: Vec<_> = std::fs::read_dir(output_dir)
        .map_err(|e| format!("读取目录失败: {}", e))?
        .filter_map(|e| e.ok())
        .collect();
    dirs.sort_by_key(|e| e.path());
    for entry in dirs {
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            entries.push(entry.file_name().to_string_lossy().to_string());
        }
    }
    Ok(entries)
}

// ====================================================================
// CosyVoice TTS
// ====================================================================

/// Check if cosyvoice pip package is installed
#[tauri::command]
pub fn cosyvoice_check(state: State<'_, AppState>, cosyvoice_proc: State<'_, CosyVoiceProcess>) -> Result<CosyVoiceCheckResult, String> {
    // Try importing cosyvoice via python3 -c
    let output = std::process::Command::new("python3")
        .args(["-c", "import cosyvoice; print(getattr(cosyvoice, '__version__', 'unknown'))"])
        .output()
        .map_err(|e| format!("无法执行 python3: {}", e))?;

    if output.status.success() {
        let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(CosyVoiceCheckResult { installed: true, version })
    } else {
        // Try pip show as fallback
        let pip_output = std::process::Command::new("python3")
            .args(["-m", "pip", "show", "cosyvoice"])
            .output()
            .map_err(|_| ());

        let installed = pip_output.as_ref().map(|o| o.status.success()).unwrap_or(false);
        Ok(CosyVoiceCheckResult {
            installed,
            version: if installed { "installed".into() } else { "".into() },
        })
    }
}

/// Start CosyVoice inference server
#[tauri::command]
pub fn cosyvoice_start_server(
    state: State<'_, AppState>,
    cosyvoice_proc: State<'_, CosyVoiceProcess>,
) -> Result<CosyVoiceState, String> {
    if cosyvoice_proc.child.lock().unwrap().is_some() {
        // already running — return status
        return cosyvoice_status(state);
    }

    let script_path = format!("{}/Desktop/yuanguang-chuanyi/cosyvoice_server.py", std::env::var("HOME").unwrap_or_default());
    let port = "17861";

    let child = std::process::Command::new("python3")
        .arg(&script_path)
        .arg(port)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动 CosyVoice 服务器失败: {}", e))?;

    *cosyvoice_proc.child.lock().unwrap() = Some(child);

    let st = CosyVoiceState {
        status: "starting".into(),
        pid: None,
        port: 17861,
    };

    // Save state
    let mut d = load(&state);
    let mut server_st = d.server_state.clone().unwrap_or_default();
    server_st.status = "cosyvoice_starting".into();
    d.server_state = Some(server_st);
    save(&state, &d);

    Ok(st)
}

/// Stop CosyVoice server
#[tauri::command]
pub fn cosyvoice_stop_server(
    state: State<'_, AppState>,
    cosyvoice_proc: State<'_, CosyVoiceProcess>,
) -> Result<String, String> {
    if let Some(mut child) = cosyvoice_proc.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }

    let mut d = load(&state);
    let mut st = d.server_state.clone().unwrap_or_default();
    st.status = "stopped".into();
    st.pid = None;
    d.server_state = Some(st);
    save(&state, &d);

    Ok("CosyVoice 服务器已停止".into())
}

/// Get CosyVoice server status
#[tauri::command]
pub fn cosyvoice_status(
    state: State<'_, AppState>,
) -> Result<CosyVoiceState, String> {
    let d = load(&state);
    let server_st = d.server_state.clone().unwrap_or_default();

    // Try to ping the cosyvoice server
    let alive = std::net::TcpStream::connect_timeout(
        &"127.0.0.1:17861".parse().unwrap(),
        std::time::Duration::from_secs(2),
    ).is_ok();

    let status = if alive {
        "running".into()
    } else if server_st.status.contains("cosyvoice") || server_st.status == "starting" {
        "error".into()
    } else {
        "stopped".into()
    };

    Ok(CosyVoiceState {
        status,
        pid: None,
        port: 17861,
    })
}

/// Synthesize speech via CosyVoice (text → audio file)
#[tauri::command]
pub async fn cosyvoice_synthesize(
    text: String,
    voice: Option<String>,
    speed: Option<f32>,
    output_path: Option<String>,
) -> Result<String, String> {
    let voice = voice.unwrap_or_else(|| "中文女".into());
    let speed = speed.unwrap_or(1.0);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;

    let payload = serde_json::json!({
        "text": text,
        "voice": voice,
        "speed": speed,
        "output_path": output_path.unwrap_or_default(),
    });

    let resp = client
        .post("http://127.0.0.1:17861/v1/synthesize")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("CosyVoice 请求失败: {}", e))?;

    let result: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析响应失败: {}", e))?;

    if let Some(audio_b64) = result["audio"].as_str() {
        Ok(audio_b64.to_string())
    } else if let Some(err) = result["error"].as_str() {
        Err(format!("CosyVoice 错误: {}", err))
    } else {
        Err("未知响应".into())
    }
}

// ====================================================================
// Full Server Status (GetFullServerStatus) — MonitorView
// ====================================================================

/// Get full server status combining SD, CosyVoice, and system metrics
#[tauri::command]
pub async fn get_full_server_status(state: State<'_, AppState>) -> Result<FullServerStatus, String> {
    use tokio::net::TcpStream;
    use std::time::Duration;

    let d = load(&state);

    // --- SD Server Metrics ---
    let mut sd = ServerMetrics::default();
    let sd_st = d.server_state.clone().unwrap_or_default();
    sd.port = sd_st.port;
    sd.model_loaded = sd_st.model_loaded;
    sd.current_model = sd_st.current_model.clone();
    sd.uptime_seconds = sd_st.uptime_seconds;
    sd.generation_count = sd_st.generation_count;
    sd.avg_generation_time = sd_st.avg_generation_time;

    // Try to get live SD metrics from Python API (async, non-blocking)
    let sd_json_result = send_get_json_async(&state, "/v1/status").await;
    if let Ok(json) = sd_json_result {
        sd.model_loaded = json["model_loaded"].as_bool().unwrap_or(false);
        sd.current_model = json["current_model"].as_str().unwrap_or("").to_string();
        sd.uptime_seconds = json["uptime_seconds"].as_f64().unwrap_or(0.0);
        sd.generation_count = json["generation_count"].as_u64().unwrap_or(0) as u32;
        sd.avg_generation_time = json["avg_generation_time"].as_f64().unwrap_or(0.0);
        sd.last_generation_time = json["last_generation_time"].as_f64().unwrap_or(0.0);
        sd.queue_length = json["queue_length"].as_u64().unwrap_or(0) as u32;
        sd.success_rate = json["success_rate"].as_f64().unwrap_or(1.0);
        sd.error_count = json["error_count"].as_u64().unwrap_or(0) as u32;
        sd.model_size_mb = json["model_size_mb"].as_f64().unwrap_or(0.0);
        sd.gpu_name = json["gpu_name"].as_str().unwrap_or("").to_string();
        sd.gpu_memory_mb = json["gpu_memory_mb"].as_f64().unwrap_or(0.0);
        sd.cpu_percent = json["cpu_percent"].as_f64().unwrap_or(0.0);
        sd.memory_mb = json["memory_mb"].as_f64().unwrap_or(0.0);
        sd.memory_percent = json["memory_percent"].as_f64().unwrap_or(0.0);
        sd.disk_usage_mb = json["disk_usage_mb"].as_f64().unwrap_or(0.0);
    } else {
        // SD server not reachable — try async TCP ping instead of blocking
        let addr = format!("127.0.0.1:{}", sd.port);
        let is_alive = match tokio::time::timeout(Duration::from_secs(1), TcpStream::connect(&addr)).await {
            Ok(Ok(_)) => true,
            _ => false,
        };
        if is_alive {
            sd.model_loaded = sd_st.model_loaded;
        }
    }

    // --- CosyVoice Server Metrics ---
    let mut cosyvoice = ServerMetrics::default();
    cosyvoice.port = 17861;
    let cv_addr = "127.0.0.1:17861";
    let cv_alive = match tokio::time::timeout(Duration::from_secs(2), TcpStream::connect(cv_addr)).await {
        Ok(Ok(_)) => true,
        _ => false,
    };
    if cv_alive {
        cosyvoice.model_loaded = true;
        // Try to get CosyVoice metrics via async HTTP
        let cv_url = "http://127.0.0.1:17861/v1/status";
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| format!("HTTP client: {}", e))?;
        if let Ok(resp) = client.get(cv_url).send().await {
            if let Ok(cv_json) = resp.json::<serde_json::Value>().await {
                cosyvoice.cpu_percent = cv_json["cpu_percent"].as_f64().unwrap_or(0.0);
                cosyvoice.memory_mb = cv_json["memory_mb"].as_f64().unwrap_or(0.0);
                cosyvoice.memory_percent = cv_json["memory_percent"].as_f64().unwrap_or(0.0);
                cosyvoice.generation_count = cv_json["generation_count"].as_u64().unwrap_or(0) as u32;
                cosyvoice.avg_generation_time = cv_json["avg_generation_time"].as_f64().unwrap_or(0.0);
                cosyvoice.uptime_seconds = cv_json["uptime_seconds"].as_f64().unwrap_or(0.0);
                cosyvoice.gpu_name = cv_json["gpu_name"].as_str().unwrap_or("").to_string();
            }
        }
    }

    // --- System Metrics ---
    let mut sys = SystemMetrics::default();
    sys.hostname = get_hostname();
    sys.os_version = get_os_version();
    sys.launch_time = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S UTC").to_string();

    // Get system metrics via Python psutil
    let py_script = r#"
import sys, json
try:
    import psutil
    import platform
    mem = psutil.virtual_memory()
    swap = psutil.swap_memory()
    disk = psutil.disk_usage('/')
    cpu_percent = psutil.cpu_percent(interval=0.5)
    cpu_count = psutil.cpu_count()
    procs = len(psutil.pids())
    try:
        temps = psutil.sensors_temperatures()
        temp = temps.get('coretemp', [{}])[0].current if temps.get('coretemp') else 0.0
    except:
        temp = 0.0
    py_ver = platform.python_version()
    # Check torch version
    torch_ver = ""
    try:
        import torch
        torch_ver = torch.__version__
    except:
        pass
    print(json.dumps({
        "total_memory_mb": mem.total / 1024 / 1024,
        "used_memory_mb": mem.used / 1024 / 1024,
        "free_memory_mb": mem.available / 1024 / 1024,
        "memory_percent": mem.percent,
        "total_swap_mb": swap.total / 1024 / 1024,
        "used_swap_mb": swap.used / 1024 / 1024,
        "cpu_usage_percent": cpu_percent,
        "cpu_count": cpu_count,
        "disk_free_mb": disk.free / 1024 / 1024,
        "disk_total_mb": disk.total / 1024 / 1024,
        "process_count": procs,
        "temperature": temp,
        "python_version": py_ver,
        "torch_version": torch_ver,
    }))
except ImportError:
    print(json.dumps({"error": "psutil not available"}))
except Exception as e:
    print(json.dumps({"error": str(e)}))
"#;

    let py_output = std::process::Command::new("python3")
        .args(["-c", py_script])
        .output();

    if let Ok(output) = py_output {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if let Ok(sys_json) = serde_json::from_str::<serde_json::Value>(&stdout) {
                if sys_json.get("error").is_none() {
                    sys.total_memory_mb = sys_json["total_memory_mb"].as_f64().unwrap_or(0.0);
                    sys.used_memory_mb = sys_json["used_memory_mb"].as_f64().unwrap_or(0.0);
                    sys.free_memory_mb = sys_json["free_memory_mb"].as_f64().unwrap_or(0.0);
                    sys.memory_percent = sys_json["memory_percent"].as_f64().unwrap_or(0.0);
                    sys.total_swap_mb = sys_json["total_swap_mb"].as_f64().unwrap_or(0.0);
                    sys.used_swap_mb = sys_json["used_swap_mb"].as_f64().unwrap_or(0.0);
                    sys.cpu_usage_percent = sys_json["cpu_usage_percent"].as_f64().unwrap_or(0.0);
                    sys.cpu_count = sys_json["cpu_count"].as_u64().unwrap_or(0) as u32;
                    sys.disk_free_mb = sys_json["disk_free_mb"].as_f64().unwrap_or(0.0);
                    sys.disk_total_mb = sys_json["disk_total_mb"].as_f64().unwrap_or(0.0);
                    sys.process_count = sys_json["process_count"].as_u64().unwrap_or(0) as u32;
                    sys.temperature = sys_json["temperature"].as_f64().unwrap_or(0.0);
                    sys.python_version = sys_json["python_version"].as_str().unwrap_or("").to_string();
                    sys.torch_version = sys_json["torch_version"].as_str().unwrap_or("").to_string();
                }
            }
        }
    }

    Ok(FullServerStatus { sd, cosyvoice, system: sys })
}

// ====================================================================
// get_system_monitor — pure Rust sysinfo-based monitoring (replaces Python psutil)
// ====================================================================

/// Get comprehensive system monitor data using sysinfo crate
#[tauri::command]
pub async fn get_system_monitor() -> Result<crate::monitor::SystemMonitorData, String> {
    let data = crate::monitor::collect_all().await;
    Ok(data)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessEntry {
    pub name: String,
    pub pid: u32,
    pub cpu_percent: f64,
    pub memory_mb: f64,
}

/// Get all processes sorted by memory usage (descending)
#[tauri::command]
pub async fn get_process_list() -> Result<Vec<ProcessEntry>, String> {
    let entries = tokio::task::spawn_blocking(|| {
        let mut system = System::new_with_specifics(
            RefreshKind::nothing().with_processes(
                ProcessRefreshKind::everything(),
            ),
        );

        let mut processes: Vec<ProcessEntry> = system
            .processes()
            .iter()
            .map(|(pid, proc)| ProcessEntry {
                name: proc.name().to_string_lossy().to_string(),
                pid: pid.as_u32(),
                cpu_percent: proc.cpu_usage() as f64,
                memory_mb: proc.memory() as f64 / 1024.0,
            })
            .collect();

        // Sort by memory descending
        processes.sort_by(|a, b| b.memory_mb.partial_cmp(&a.memory_mb).unwrap_or(std::cmp::Ordering::Equal));
        processes.truncate(200); // Return top 200 processes
        processes
    })
    .await
    .map_err(|e| format!("获取进程列表失败: {}", e))?;

    Ok(entries)
}

fn get_hostname() -> String {
    std::process::Command::new("hostname")
        .output()
        .ok()
        .and_then(|o| {
            if o.status.success() {
                Some(String::from_utf8_lossy(&o.stdout).trim().to_string())
            } else {
                None
            }
        })
        .unwrap_or_else(|| "unknown".into())
}

fn get_os_version() -> String {
    // Try macOS sw_vers first
    if let Ok(output) = std::process::Command::new("sw_vers").arg("-productVersion").output() {
        if output.status.success() {
            let ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
            return format!("macOS {}", ver);
        }
    }
    // Fallback to uname
    if let Ok(output) = std::process::Command::new("uname").args(["-a"]).output() {
        if output.status.success() {
            return String::from_utf8_lossy(&output.stdout).trim().to_string();
        }
    }
    "unknown".into()
}

// ============================================================
// 底部 use 语句 — 数据库相关
// ============================================================
use crate::DbState;
use crate::db::{GenerationTask, TaskPatch, TaskStats, ImageResult, self};
use crate::fingerprint::sha256_bytes;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

// ============================================================
// 数据库 — 任务队列
// ============================================================

#[tauri::command]
pub fn create_generation_task(
    state: tauri::State<'_, DbState>,
    task: GenerationTask,
) -> Result<GenerationTask, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::insert_task(&db, &task)?;
    Ok(task)
}

#[tauri::command]
pub fn update_generation_task(
    state: tauri::State<'_, DbState>,
    id: String,
    patch: TaskPatch,
) -> Result<(), String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::update_task(&db, &id, &patch)
}

#[tauri::command]
pub fn list_generation_tasks(
    state: tauri::State<'_, DbState>,
    limit: Option<i64>,
    offset: Option<i64>,
    include_deleted: Option<bool>,
) -> Result<Vec<GenerationTask>, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::list_tasks(&db, limit, offset, include_deleted)
}

#[tauri::command]
pub fn get_generation_task(
    state: tauri::State<'_, DbState>,
    id: String,
) -> Result<Option<GenerationTask>, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::get_task(&db, &id)
}

#[tauri::command]
pub fn delete_generation_task(
    state: tauri::State<'_, DbState>,
    id: String,
) -> Result<(), String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::soft_delete_task(&db, &id)
}

#[tauri::command]
pub fn clean_generation_tasks(
    state: tauri::State<'_, DbState>,
) -> Result<i64, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::soft_delete_all_completed(&db)
}

#[tauri::command]
pub fn get_generation_task_stats(
    state: tauri::State<'_, DbState>,
) -> Result<TaskStats, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::get_task_stats(&db)
}

#[tauri::command]
pub fn save_generated_image(
    state: tauri::State<'_, DbState>,
    task_id: String,
    prompt: String,
    image_data: String, // base64 encoded image data (without data:image/png;base64, prefix)
) -> Result<ImageResult, String> {
    use base64::Engine;

    // Decode base64
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&image_data)
        .map_err(|e| format!("Base64 解码失败: {}", e))?;

    // Compute SHA256 hash for filename
    let hash = sha256_bytes(&bytes);

    // Get data dir from AppState
    let app_state = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let db_path = app_state.db_path.clone();
    let images_dir = db_path.parent().unwrap_or(&db_path).join("saved_images");
    std::fs::create_dir_all(&images_dir).map_err(|e| format!("创建目录失败: {}", e))?;

    let file_name = format!("{}.png", hash);
    let file_path = images_dir.join(&file_name);

    // Only write if file doesn't already exist (same hash = same content)
    if !file_path.exists() {
        std::fs::write(&file_path, &bytes).map_err(|e| format!("写入文件失败: {}", e))?;
    }

    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
    let file_size = bytes.len() as i64;

    // Drop the lock before inserting (to avoid deadlock)
    drop(app_state);

    let record = ImageResult {
        id: 0,
        task_id: Some(task_id),
        prompt,
        params_json: None,
        file_path: file_path.to_string_lossy().to_string(),
        file_size: Some(file_size),
        created_at: now,
    };

    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let id = db::insert_image_record(&db, &record)?;

    Ok(ImageResult {
        id,
        ..record
    })
}

#[tauri::command]
pub fn list_saved_images(
    state: tauri::State<'_, DbState>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<Vec<ImageResult>, String> {
    let lim = limit.unwrap_or(50);
    let off = offset.unwrap_or(0);
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::list_image_records(&db, lim, off)
}

#[tauri::command]
pub async fn sd_img2img(
    state: tauri::State<'_, AppState>,
    prompt: String,
    negative_prompt: Option<String>,
    init_image: String,
    strength: Option<f64>,
    steps: Option<u32>,
    width: Option<u32>,
    height: Option<u32>,
    cfg_scale: Option<f64>,
    seed: Option<i64>,
) -> Result<String, String> {
    let safe_steps = steps.unwrap_or(25);
    let safe_strength = strength.unwrap_or(0.8);

    let body = serde_json::json!({
        "prompt": prompt,
        "negative_prompt": negative_prompt,
        "init_image": init_image,
        "strength": safe_strength,
        "steps": safe_steps,
        "cfg_scale": cfg_scale.unwrap_or(7.0),
        "seed": seed.unwrap_or(-1),
        "width": width,
        "height": height,
    }).to_string();

    sd_api_post(&state, "/sdapi/v1/img2img", &body).await
}

#[tauri::command]
pub fn list_image_results(
    state: tauri::State<'_, DbState>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<Vec<ImageResult>, String> {
    let lim = limit.unwrap_or(50);
    let off = offset.unwrap_or(0);
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    db::list_image_records(&db, lim, off)
}

#[tauri::command]
pub fn delete_image(
    state: tauri::State<'_, DbState>,
    id: i64,
) -> Result<(), String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    // Get file path before deleting the record
    let file_path = db::delete_image_record(&db, id)?;
    // Delete the file from disk if it exists
    if let Some(fp) = file_path {
        let path = PathBuf::from(&fp);
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("删除文件失败: {}", e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn read_saved_image_as_base64(
    state: tauri::State<'_, DbState>,
    id: i64,
) -> Result<String, String> {
    use base64::Engine;

    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let record = db::get_image_record_by_id(&db, id)?
        .ok_or_else(|| format!("图片记录 {} 不存在", id))?;

    let path = PathBuf::from(&record.file_path);
    if !path.exists() {
        return Err(format!("文件不存在: {}", record.file_path));
    }

    let bytes = std::fs::read(&path).map_err(|e| format!("读取文件失败: {}", e))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:image/png;base64,{}", b64))
}

/// 获取已保存图片的文件名（SHA256 哈希值，不含路径）
#[tauri::command]
pub fn get_image_filename(
    state: tauri::State<'_, DbState>,
    id: i64,
) -> Result<String, String> {
    let db = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let record = db::get_image_record_by_id(&db, id)?
        .ok_or_else(|| format!("图片记录 {} 不存在", id))?;
    let path = std::path::Path::new(&record.file_path);
    let name = path.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("image.png")
        .to_string();
    Ok(name)
}

// ====================================================================
// 二进制生图 — 直接通过 HTTP 获取 PNG 二进制
// ====================================================================

/// 二进制 txt2img — 请求本地或远程 SD 服务的 /v1/txt2img_bin 端点
#[tauri::command]
pub async fn sd_generate_binary(
    state: State<'_, AppState>,
    prompt: String,
    negative_prompt: Option<String>,
    steps: Option<u32>,
    width: Option<u32>,
    height: Option<u32>,
    cfg_scale: Option<f64>,
    seed: Option<i64>,
    server_url: Option<String>,
) -> Result<String, String> {
    use sha2::{Sha256, Digest};

    let body = serde_json::json!({
        "prompt": prompt,
        "negative_prompt": negative_prompt.unwrap_or_default(),
        "steps": steps.unwrap_or(25),
        "width": width.unwrap_or(512),
        "height": height.unwrap_or(512),
        "cfg_scale": cfg_scale.unwrap_or(7.0),
        "seed": seed.unwrap_or(-1),
    }).to_string();

    let base_url = server_url.unwrap_or_else(|| "http://127.0.0.1:17860".into());
    let url = format!("{}/v1/txt2img_bin", base_url.trim_end_matches('/'));

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;

    let resp = client
        .post(&url)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("生图请求失败: {}", e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("服务端返回错误 ({}): {}", status, text));
    }

    let png_bytes = resp.bytes().await
        .map_err(|e| format!("读取响应失败: {}", e))?;

    if png_bytes.is_empty() {
        return Err("服务端返回空数据".into());
    }

    let png_slice = &png_bytes[..];

    let mut hasher = Sha256::new();
    hasher.update(&png_bytes);
    let hash = hex::encode(hasher.finalize());
    let filename = format!("{}.png", hash);

    let images_dir = state.data_dir.join("images");
    std::fs::create_dir_all(&images_dir).map_err(|e| format!("创建目录失败: {}", e))?;

    let file_path = images_dir.join(&filename);
    if !file_path.exists() {
        std::fs::write(&file_path, &png_bytes)
            .map_err(|e| format!("写入文件失败: {}", e))?;
    }

    let path_str = file_path.to_string_lossy().to_string();
    let file_size = png_bytes.len() as i64;

    Ok(serde_json::json!({
        "file_path": path_str,
        "hash": hash,
        "file_size": file_size,
        "server": base_url,
    }).to_string())
}

// ====================================================================
// 服务端信息
// ====================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteServerInfo {
    pub device_id: String,
    pub hostname: String,
    pub gpu: String,
    pub memory_gb: f64,
    pub cpu_cores: i32,
    pub avg_gen_time_ms: f64,
    pub generation_count: i32,
    pub total_uptime_seconds: f64,
    pub models_available: Vec<String>,
    pub current_model: String,
    pub model_loaded: bool,
    pub status: String,
}

#[tauri::command]
pub async fn fetch_server_info(server_url: String) -> Result<RemoteServerInfo, String> {
    let url = format!("{}/v1/info", server_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| format!("HTTP client: {}", e))?;

    let resp = client.get(&url).send().await
        .map_err(|e| format!("请求失败: {}", e))?;

    let info: RemoteServerInfo = resp.json().await
        .map_err(|e| format!("解析响应失败: {}", e))?;

    Ok(info)
}

// ====================================================================
// 图片批量管理
// ====================================================================

#[tauri::command]
pub fn batch_delete_images(
    state: tauri::State<'_, DbState>,
    ids: Vec<i64>,
) -> Result<i64, String> {
    let guard = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let mut deleted = 0i64;
    for id in ids {
        if let Ok(Some(fp)) = db::delete_image_record(&guard, id) {
            let path = std::path::Path::new(&fp);
            if path.exists() {
                let _ = std::fs::remove_file(path);
            }
            deleted += 1;
        }
    }
    Ok(deleted)
}

#[tauri::command]
pub fn search_image_results(
    state: tauri::State<'_, DbState>,
    keyword: String,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<Vec<ImageResult>, String> {
    let guard = state.0.lock().map_err(|e| format!("Lock error: {}", e))?;
    let lim = limit.unwrap_or(50);
    let off = offset.unwrap_or(0);
    let pattern = format!("%{}%", keyword);
    let conn = guard.conn.lock().map_err(|e| format!("conn lock: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, prompt, params_json, file_path, file_size, created_at
         FROM image_results WHERE prompt LIKE ?1 ORDER BY created_at DESC LIMIT ?2 OFFSET ?3"
    ).map_err(|e| format!("SQL prepare: {}", e))?;

    let rows = stmt.query_map(rusqlite::params![pattern, lim, off], |row| {
        Ok(ImageResult {
            id: row.get(0)?,
            task_id: row.get(1)?,
            prompt: row.get(2)?,
            params_json: row.get(3)?,
            file_path: row.get(4)?,
            file_size: row.get(5)?,
            created_at: row.get(6)?,
        })
    }).map_err(|e| format!("SQL query: {}", e))?;

    let mut results = Vec::new();
    for row in rows {
        results.push(row.map_err(|e| format!("row: {}", e))?);
    }
    Ok(results)
}
