# 愿光传意 AI 漫剧 — 全面改造实施计划

> **计划版本:** v1.0
> **适用对象:** Hermes Agent / 子代理
> **实现方式:** 按 Task 顺序执行，每个 Task 完成后验证再下一步

## 整体架构变更

```
当前架构:
  AppState.data_dir/app_data.json (所有数据混在一起)
  前端直接加载/保存全部数据

新架构:
  设置 → 工程管理目录 (e.g. ~/Documents/愿光传意)
  每个工程独立文件夹:
    ~/Documents/愿光传意/工程名_UUID/
      project.json      (工程数据: 原文, 字幕SRT, 分镜, 角色)
      images/            (提示词生成的图片)
      audio/             (配音音频文件)
      export/            (导出剪映草稿)
  全局设置: (存 AppState.data_dir/app_data.json)
    工程管理目录路径
    API Keys
    通用设置
```

## 改造任务分解 (按执行顺序)

---

### Task 1: Rust — 新增工程目录 & 工程文件管理命令

**目标:** 实现工程目录机制的核心后端逻辑

**文件:**
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/data.rs`
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/project/mod.rs`

#### 1.1 修改 Project 结构 (project/mod.rs)

添加工程文件路径字段：

```rust
use serde::{Deserialize, Serialize};
use chrono::Utc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub settings: ProjectSettings,
    pub images: Vec<ProjectImage>,
    // === 新增字段 ===
    pub project_dir: Option<String>,        // 工程文件夹绝对路径
    pub original_text: Option<String>,      // 导入的原文
    pub subtitle_srt: Option<String>,       // 导入的 SRT 字幕内容(原始)
    pub subtitle_formatted: Option<Vec<SrtEntry>>, // 解析后的字幕条目
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrtEntry {
    pub index: u32,
    pub start: String,    // "00:00:01,000"
    pub end: String,      // "00:00:04,000"
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSettings {
    pub default_model: String,
    pub default_width: u32,
    pub default_height: u32,
}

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

    /// 保存工程 JSON 到工程文件夹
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

    /// 从工程文件夹加载
    pub fn load_from_file(dir: &str) -> Result<Self, String> {
        let path = std::path::Path::new(dir).join("project.json");
        let content = std::fs::read_to_string(&path).map_err(|e| format!("读取工程文件失败: {}", e))?;
        serde_json::from_str(&content).map_err(|e| e.to_string())
    }
}
```

#### 1.2 修改 AppData (data.rs)

添加工程目录设置字段：

```rust
use std::collections::HashMap;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppData {
    pub projects: Vec<super::project::Project>,
    pub api_keys: Vec<(String, String)>,
    pub stories: Vec<super::api::storyboard::Story>,
    pub characters: Vec<super::api::storyboard::Character>,
    pub trash: Vec<super::api::storyboard::TrashItem>,
    pub settings: HashMap<String, String>,
    // DEPRECATED: 不再使用 stories/characters 在全局数据中
    // 它们将迁移到各自工程的 project.json 中
}
```

#### 1.3 新增命令 (commands.rs)

```rust
// === 工程目录管理 ===

#[tauri::command]
pub fn get_projects_dir(state: State<'_, AppState>) -> Result<String, String> {
    let d = load(&state);
    Ok(d.settings.get("projects_dir").cloned().unwrap_or_default())
}

#[tauri::command]
pub fn set_projects_dir(state: State<'_, AppState>, dir: String) -> Result<(), String> {
    let mut d = load(&state);
    let expanded = shellexpand::tilde(&dir).to_string();
    std::fs::create_dir_all(&expanded).map_err(|e| format!("创建目录失败: {}", e))?;
    d.settings.insert("projects_dir".into(), expanded);
    save(&state, &d);
    Ok(())
}

// === 工程 CRUD (改造版) ===

#[tauri::command]
pub fn create_project(state: State<'_, AppState>, name: String) -> Result<Project, String> {
    let d = load(&state);
    let base = d.settings.get("projects_dir").ok_or("请先在设置中设置工程管理目录")?;
    
    // 创建工程文件夹: {base}/{name}_{8位ID}/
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
pub fn delete_project(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state);
    if let Some(idx) = d.projects.iter().position(|p| p.id == id) {
        let p = d.projects.remove(idx);
        // 放入回收站（保留数据副本）
        let data = serde_json::to_string(&p).unwrap_or_default();
        d.trash.push(super::api::storyboard::TrashItem::new(id, p.name.clone(), "project".into(), data));
        save(&state, &d);
    }
    Ok(())
}

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> Result<Vec<Project>, String> {
    Ok(load(&state).projects)
}

#[tauri::command]
pub fn get_project(state: State<'_, AppState>, id: String) -> Result<Project, String> {
    let d = load(&state);
    d.projects.iter().find(|p| p.id == id).cloned().ok_or_else(|| "not found".into())
}

#[tauri::command]
pub fn save_project_to_file(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let d = load(&state);
    let p = d.projects.iter().find(|p| p.id == id).ok_or("not found")?;
    p.save_to_file()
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
        // 解析 SRT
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
    let blocks: Vec<&str> = content.trim().split("\n\n").collect();
    for block in blocks {
        let lines: Vec<&str> = block.trim().lines().collect();
        if lines.len() >= 3 {
            let index = lines[0].trim().parse::<u32>().unwrap_or(0);
            // 时间戳格式: 00:00:01,000 --> 00:00:04,000
            let time_parts: Vec<&str> = if lines[1].contains("-->") {
                lines[1].split("-->").collect()
            } else {
                continue;
            };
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

// === 恢复与永久删除 ===

#[tauri::command]
pub fn restore_project(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut d = load(&state);
    if let Some(idx) = d.trash.iter().position(|t| t.id == id) {
        let item = d.trash.remove(idx);
        if let Ok(p) = serde_json::from_str::<Project>(&item.data) {
            // 重建工程文件夹
            if let Some(dir) = &p.project_dir {
                let _ = std::fs::create_dir_all(std::path::Path::new(dir).join("images"));
            }
            d.projects.push(p);
        }
        save(&state, &d);
    }
    Ok(())
}
```

---

### Task 2: Rust — 导出剪映草稿升级 (group + transition)

**目标:** 导出时支持分镜组 + 批量转场

**文件:**
- Modify: `src-tauri/src/commands.rs`

在 `export_storyboard` 中增强逻辑：

```rust
#[tauri::command]
pub fn export_storyboard(
    project_id: String,
    scenes: Vec<Scene>,
    group_config: Option<String>,  // JSON: {groups: [{name, scene_indices, transition}], default_transition: "cross_zoom"}
) -> Result<String, String> {
    // ... 原有导出逻辑增强 ...
    // 如果提供了 group_config, 按组设置转场
    // 每个组之间的过渡用指定的转场动画
    
    // 剪映支持的免费转场:
    // cross_zoom - 缩放交叉
    // cross_blur - 模糊交叉
    // fade - 淡入淡出
    // slide_up - 上滑
    // slide_down - 下滑
    // slide_left - 左滑
    // slide_right - 右滑
    // zoom_in - 放大
    // zoom_out - 缩小
    // rotate - 旋转
    // shake - 抖动
    // lens - 镜头光晕
    // // 更多可以日后扩展
    
    // 输出到工程目录的 export/ 下
    // 同时复制到剪映草稿目录
}
```

同时在 `lib.rs` 注册新命令。

---

### Task 3: 前端 — 设置页增加工程管理目录配置

**文件:**
- Modify: `src/pages/SettingsView.tsx`

在设置页面新增"工程管理"卡片：

- 路径选择输入框（文本输入 + "选择文件夹"按钮）
- 保存后创建目录
- 显示当前路径
- 如果路径为空，在其他页面向导提示

---

### Task 4: 前端 — 重构项目管理页

**文件:**
- Modify: `src/pages/StoryView.tsx` → 重命名为 `ProjectView.tsx`（或直接改造）

改造点：
1. 去掉"写故事/导入故事"独立入口，替换为统一的"导入"按钮
2. 点击"导入"弹出 Modal，包含两个区域：
   - **原文区**: TextArea 支持粘贴 + 拖拽 .txt 文件
   - **SRT 区**: TextArea 支持粘贴 + 拖拽 .srt 文件
3. 每个区域有一个预览/拖拽的虚线框
4. 导入后进入该项目详情页（分镜编辑界面）

---

### Task 5: 前端 — 改造首页 + 侧栏

**文件:**
- Modify: `src/pages/HomeView.tsx`
- Modify: `src/components/Sidebar.tsx`

HomeView: 去掉故事创作卡片，改为显示"最近项目"列表 + "新建项目"大按钮
Sidebar: 侧栏顺序不变，项目管理保持不变

---

### Task 6: 前端 — 改造导出页面（分镜组 + 转场批量设置）

**文件:**
- Modify: `src/pages/ExportView.tsx`

导出页新增：
1. 选择项目后显示分镜列表
2. 分镜分组功能（拖拽/勾选分组）
3. 每组可设置转场动画（剪映免费转场下拉列表）
4. "批量应用转场"按钮
5. 导出剪映草稿按钮

---

### Task 7: 前端 — 新增配音功能模块

**文件:**
- Create: `src/pages/DubbingView.tsx`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/App.tsx`

配音功能（类似逗哥配音效果）：
1. 侧栏新增"配音"入口（在角色和回收站之间）
2. 输入文本 → 选择配音角色（从角色管理已有的角色中选）
3. 语速/语调/情绪调节
4. 试听按钮（调用已有 tts_preview）
5. 生成并保存到工程目录的 audio/ 下
6. 支持批量配音（选中多个分镜一声生成）

---

### Task 8: 前端 — 排版统一 + 数据安全确认弹窗

**文件:**
- Modify: `src/styles/global.css`（细化统一排版）
- Modify: 所有 View 文件（加入确认弹窗）

排版统一规则：
1. 所有 View 统一用 `padding: 24px 28px`
2. 标题统一用 `<Title heading={3}>` 字号
3. Card 圆角统一 12px
4. 按钮圆角统一 8px
5. Modal 圆角 14px
6. 输入框圆角 8px
7. 所有页面使用统一间距: gap 16px

数据安全：
1. 删除项目/角色/回收站永久删除 → Modal 确认弹窗
2. 提示内容 + 确认/取消按钮
3. 确认按钮用 `status="danger"` 红色

---

### Task 9: Rust — 后端新增配音保存命令

**文件:**
- Modify: `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`

```rust
#[tauri::command]
pub async fn generate_dubbing(
    state: State<'_, AppState>,
    project_id: String,
    text: String,
    voice: String,
    speed: Option<f32>,
    pitch: Option<i32>,
    scene_number: Option<u32>,
) -> Result<String, String> {
    // 1. 调用 Edge TTS（复用 tts_preview 逻辑）
    // 2. 保存音频到 {project_dir}/audio/scene_{scene_number}_{timestamp}.mp3
    // 3. 返回文件路径
}
```

---

## 执行顺序

建议分 3 个阶段执行：

**阶段 1（基础架构）：**
Task 1 → Task 2 → Task 3

**阶段 2（核心功能）：**
Task 4 → Task 5

**阶段 3（高级功能）：**
Task 6 → Task 7 → Task 8 → Task 9

每个阶段完成后编译验证，确认无误后提交 git。

---

## 验证方式

```bash
# 前端编译检查
cd ~/Desktop/yuanguang-chuanyi && npx tsc --noEmit

# Rust 编译检查
cd ~/Desktop/yuanguang-chuanyi/src-tauri && cargo check 2>&1

# 完整 Tauri 编译 + 运行
cd ~/Desktop/yuanguang-chuanyi && cargo tauri dev
```
