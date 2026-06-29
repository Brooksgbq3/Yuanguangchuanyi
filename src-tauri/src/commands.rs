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
    Ok(crate::api::storyboard::load_style_presets())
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
/// TTS 试音 — 直接 HTTP 调用微软 TTS API
#[tauri::command]
pub async fn tts_preview(voice: String, text: String, speed: Option<f32>, pitch: Option<i32>) -> Result<String, String> {
    let start = std::time::Instant::now();

    // 微软 TTS 的 SSML 格式
    let rate = speed.map(|s| format!("{:+}%", ((s - 1.0) * 100.0) as i32)).unwrap_or_default();
    let pitch_str = pitch.map(|p| format!("{:+}Hz", p)).unwrap_or_default();

    let ssml = format!(
        r#"<speak version='1.0' xml:lang='zh-CN'>
            <voice name='{}'>
                <prosody rate='{}' pitch='{}'>{}</prosody>
            </voice>
        </speak>"#,
        voice, rate, pitch_str, text
    );

    // 获取 token（简化版：使用 Edge 的免费接口）
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))?;

    // 第一步：获取 access token
    let token_resp = client
        .post("https://edge.microsoft.com/translate/auth")
        .send()
        .await
        .map_err(|e| format!("获取 token 失败: {}", e))?;
    let token = token_resp.text().await.map_err(|e| format!("读取 token 失败: {}", e))?;

    eprintln!("获取 token: {:?}", start.elapsed());

    // 第二步：调用 TTS
    let url = format!("https://{}.tts.speech.microsoft.com/cognitiveservices/v1", voice.split('-').next().unwrap_or("zh-CN"));
    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", token))
        .header("Content-Type", "application/ssml+xml")
        .header("X-Microsoft-OutputFormat", "audio-16khz-32kbitrate-mono-mp3")
        .body(ssml)
        .send()
        .await
        .map_err(|e| format!("TTS 请求失败: {}", e))?;

    eprintln!("TTS 响应: {:?}", start.elapsed());

    let audio_bytes = resp.bytes().await.map_err(|e| format!("读取音频失败: {}", e))?;

    let out = format!("/tmp/tts_{}.mp3", std::time::UNIX_EPOCH.elapsed().unwrap().as_millis());
    std::fs::write(&out, &audio_bytes).map_err(|e| format!("写入文件失败: {}", e))?;

    eprintln!("总耗时: {:?}", start.elapsed());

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

// ─── 分镜管理 ───

#[tauri::command]
pub fn get_story_scenes(state: State<'_, AppState>, story_id: String) -> Result<Vec<Scene>, String> {
    let data = load_state(&state);
    let story = data.stories.iter().find(|s| s.id == story_id).ok_or_else(|| "故事不存在".to_string())?;
    Ok(story.scenes.clone())
}

#[tauri::command]
pub fn save_story_scenes(state: State<'_, AppState>, story_id: String, scenes: Vec<Scene>) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(story) = data.stories.iter_mut().find(|s| s.id == story_id) {
        story.scenes = scenes;
        save_state(&state, &data);
    }
    Ok(())
}

#[tauri::command]
pub fn update_scene(state: State<'_, AppState>, story_id: String, scene: Scene) -> Result<(), String> {
    let mut data = load_state(&state);
    if let Some(story) = data.stories.iter_mut().find(|s| s.id == story_id) {
        if let Some(s) = story.scenes.iter_mut().find(|s| s.id == scene.id) {
            *s = scene;
        }
        save_state(&state, &data);
    }
    Ok(())
}


/// 导出分镜视频
#[tauri::command]
pub fn export_storyboard(story_id: String, scenes: Vec<Scene>) -> Result<String, String> {
    use std::io::Write;
    let output = format!("/tmp/storyboard_{}.mp4", &story_id[..8]);
    let work_dir = format!("/tmp/storyboard_{}_export", &story_id[..8]);
    std::fs::create_dir_all(&work_dir).ok();
    let mut concat_lines = Vec::new();
    for (i, scene) in scenes.iter().enumerate() {
        let img_path = scene.image_path.as_deref().unwrap_or("/tmp/placeholder.png");
        let duration = std::cmp::max(2, scene.subtitles.as_ref().map(|s| s.len() as f32 * 0.1).unwrap_or(3.0) as u32);
        let dest = format!("{}/{:04}.png", work_dir, i + 1);
        let _ = std::fs::copy(img_path, &dest);
        concat_lines.push(format!("file '{}'\nduration {}", dest, duration));
    }
    if concat_lines.is_empty() { return Err("没有已完成的分镜".to_string()); }
    let list_path = format!("{}/list.txt", work_dir);
    let mut f = std::fs::File::create(&list_path).map_err(|e| e.to_string())?;
    f.write_all(concat_lines.join("\n").as_bytes()).map_err(|e| e.to_string())?;
    f.flush().ok();
    let status = std::process::Command::new("ffmpeg")
        .args(["-y", "-f", "concat", "-safe", "0", "-i", &list_path, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "15", &output])
        .output().map_err(|e| format!("ffmpeg 失败: {}", e))?;
    if !status.status.success() {
        return Err(format!("合成失败: {}", String::from_utf8_lossy(&status.stderr)));
    }
    std::process::Command::new("open").arg(&output).spawn().ok();
    Ok(output)
}


/// 智能分镜 — 调用 DeepSeek API
#[tauri::command]
pub async fn smart_storyboard(api_key: String, content: String) -> Result<String, String> {
    let prompt = format!(
        "你是一个专业的漫画分镜师。请分析以下故事内容，按场景拆分，每个场景输出JSON格式：\n[\n  {{\"scene_number\": 1, \"subtitle\": \"场景字幕文本\", \"characters\": [\"角色名\"], \"prompt\": \"英文生图提示词\"}},\n  ...\n]\n要求：每个场景200字内，生图提示词用英文。\n只输出JSON数组。\n\n故事内容：\n{}", content
    );
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(60)).build().map_err(|e| format!("创建客户端失败: {}", e))?;
    let resp = client.post("https://api.deepseek.com/v1/chat/completions")
        .header("Authorization", format!("Bearer {}", api_key))
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({
            "model": "deepseek-chat",
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.7,
            "max_tokens": 4096,
        }))
        .send().await.map_err(|e| format!("API请求失败: {}", e))?;
    let result: serde_json::Value = resp.json().await.map_err(|e| format!("解析失败: {}", e))?;
    let text = result["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string();
    let cleaned = text.trim().trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim();
    Ok(cleaned.to_string())
}
