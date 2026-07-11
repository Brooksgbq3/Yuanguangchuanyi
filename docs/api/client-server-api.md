# 愿光传意 AI 漫剧 — 客户端-服务端 API 文档

## 一、Tauri 命令列表

所有命令在 `src-tauri/src/commands.rs` 中定义，通过 `tauri::generate_handler!` 在 `src-tauri/src/lib.rs` 中注册。

### 项目管理

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_projects` | 无 | `Result<Vec<Project>, String>` | 列出所有工程 |
| `get_projects_dir` | 无 | `Result<String, String>` | 获取工程管理目录 |
| `set_projects_dir` | `dir: String` | `Result<(), String>` | 设置工程管理目录 |
| `create_project` | `name: String` | `Result<Project, String>` | 创建工程（含 images/audio/export 子目录） |
| `get_project` | `id: String` | `Result<Project, String>` | 获取单个工程 |
| `save_project` | `project: Project` | `Result<(), String>` | 保存工程 |
| `delete_project` | `id: String` | `Result<(), String>` | 删除工程（移入回收站） |
| `copy_project` | `id: String, new_name: Option<String>` | `Result<Project, String>` | 复制工程（含文件系统目录） |
| `rename_project` | `id: String, new_name: String` | `Result<Project, String>` | 重命名工程（含文件系统目录） |
| `export_project` | `id: String, export_path: String` | `Result<String, String>` | 导出工程为 JSON 文件 |
| `import_project` | `file_path: String` | `Result<Project, String>` | 从 JSON 文件导入工程 |

### 故事管理

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_stories` | 无 | `Result<Vec<Story>, String>` | 列出所有故事 |
| `create_story` | `title, author?, content, mode` | `Result<Story, String>` | 创建故事（mode: novel/first_person/third_person） |
| `get_story` | `id: String` | `Result<Story, String>` | 获取单个故事 |
| `save_story` | `story: Story` | `Result<(), String>` | 保存故事 |
| `delete_story` | `id: String` | `Result<(), String>` | 删除故事（移入回收站） |
| `import_novel` | `title, author?, content` | `Result<Story, String>` | 导入小说（自动创建默认主角） |
| `get_story_scenes` | `story_id: String` | `Result<Vec<Scene>, String>` | 获取故事的所有分镜场景 |
| `save_story_scenes` | `story_id, scenes: Vec<Scene>` | `Result<(), String>` | 保存故事的所有分镜场景 |
| `update_scene` | `story_id, scene: Scene` | `Result<(), String>` | 更新单个分镜场景 |

### 角色管理

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_characters` | 无 | `Result<Vec<Character>, String>` | 列出所有角色 |
| `save_character` | `character: Character` | `Result<(), String>` | 新增或更新角色 |
| `delete_character` | `id: String` | `Result<(), String>` | 删除角色（移入回收站） |

### 风格预设

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_style_presets` | 无 | `Result<Vec<StylePreset>, String>` | 从 mj_suffixes.json 加载风格预设列表 |
| `save_style_preset` | `name, preset_json` | `Result<(), String>` | 保存/更新风格预设到 mj_suffixes.json |
| `delete_style_preset` | `name: String` | `Result<(), String>` | 从 mj_suffixes.json 删除风格预设 |

### API Keys

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_api_keys` | 无 | `Result<Vec<(String, String)>, String>` | 列出所有 API Key (provider, key) 对 |
| `save_api_key` | `provider, key` | `Result<(), String>` | 保存/更新 API Key |
| `delete_api_key` | `provider: String` | `Result<(), String>` | 删除 API Key |

### AI 图片生成

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `generate_image` | `prompt, negative_prompt?, model, style?, width?, height?, count?, reference_image?, extra_params?` | `Result<GenerateResponse, String>` | 通过远程 API 生成图片 |
| `poll_task` | `model, task_id` | `Result<GenerateResponse, String>` | 轮询异步图片生成任务 |
| `batch_generate_storyboard` | `frames: Vec<StoryboardFrame>, model` | `Result<Vec<GenerateResponse>, String>` | 批量生成分镜图片 |
| `generate_local_sd` | `prompt, story_id, scene_number` | `Result<String, String>` | 本地 SD 生图（TCP 直连，失败回退占位图） |
| `smart_storyboard` | `api_key, content` | `Result<String, String>` | 调用 DeepSeek API 智能拆分故事为分镜场景 |

### SD 服务器管理

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `sd_server_start` | 无 (state) | `Result<ServerState, String>` | 启动 Python SD 服务器进程 |
| `sd_server_wait_ready` | 无 (state) | `Result<String, String>` | 异步轮询等待 SD 服务器就绪（最多 120s） |
| `sd_server_stop` | 无 (state) | `Result<String, String>` | 停止 SD 服务器进程 |
| `sd_server_pause` | 无 (state) | `Result<String, String>` | 暂停 SD 服务器 |
| `sd_server_resume` | 无 (state) | `Result<String, String>` | 恢复 SD 服务器 |
| `sd_server_status` | 无 (state) | `Result<ServerState, String>` | 获取完整 SD 服务器状态（从 Python API 拉取） |
| `sd_server_status_quick` | 无 (state) | `Result<ServerState, String>` | 快速获取缓存的服务状态（不连 Python） |
| `sd_scan_models` | 无 (state) | `Result<ModelList, String>` | 扫描本地文件系统中的 SD 模型 |
| `sd_load_model` | `model_path: String` | `Result<String, String>` | 加载指定模型 |
| `sd_unload_model` | 无 (state) | `Result<String, String>` | 卸载当前模型 |
| `sd_get_params` | 无 (state) | `Result<GenParams, String>` | 获取当前生成参数 |
| `sd_set_params` | `params: GenParams` | `Result<String, String>` | 设置生成参数 |
| `sd_generate` | `prompt, negative_prompt?, steps?, width?, height?, cfg_scale?, seed?, async_mode?` | `Result<String, String>` | 通过本地 SD 服务器生成图片 |
| `sd_queue_status` | 无 (state) | `Result<String, String>` | 获取 SD 服务器队列状态 |
| `sd_add_model_path` | `path: String` | `Result<String, String>` | 添加模型路径到持久化设置 |

### CosyVoice TTS

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `cosyvoice_check` | 无 (state) | `Result<CosyVoiceCheckResult, String>` | 检查 cosyvoice pip 包是否安装 |
| `cosyvoice_start_server` | 无 (state) | `Result<CosyVoiceState, String>` | 启动 CosyVoice TTS 服务器 |
| `cosyvoice_stop_server` | 无 (state) | `Result<String, String>` | 停止 CosyVoice 服务器 |
| `cosyvoice_status` | 无 (state) | `Result<CosyVoiceState, String>` | 获取 CosyVoice 服务器状态 |
| `cosyvoice_synthesize` | `text, voice?, speed?, output_path?` | `Result<String, String>` | 文本转语音（返回 base64 音频） |
| `tts_preview` | `voice, text, speed?, pitch?` | `Result<String, String>` | 通过 Azure Edge TTS 预览语音（SSML） |

### 导入导出

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `import_original_text` | `project_id, text` | `Result<Project, String>` | 导入原文到工程 |
| `import_srt` | `project_id, srt_content` | `Result<Project, String>` | 导入 SRT 字幕文件 |
| `export_storyboard` | `story_id, scenes: Vec<Scene>` | `Result<String, String>` | 导出分镜到剪映草稿格式 |
| `read_text_file` | `path: String` | `Result<String, String>` | 读取文本文件内容 |

### 批量处理

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `batch_generate_from_file` | `path, model?` | `Result<Vec<String>, String>` | 从文件逐行读取 prompt 批量生图 |
| `batch_list_results` | 无 | `Result<Vec<String>, String>` | 列出批量结果目录 |

### 视频分割

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `video_splitter_list` | 无 | `Result<FfmpegInfo, String>` | 扫描系统中的 ffmpeg |
| `video_splitter_split` | `input_path, output_dir, segments` | `Result<Vec<VideoSplitSegment>, String>` | 按片段分割视频 |
| `video_splitter_detect_scene` | `input_path, threshold?` | `Result<Vec<Value>, String>` | ffmpeg 场景检测 |

### 局域网发现

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `lan_start_discovery` | 无 (manager) | `Result<String, String>` | 启动 UDP 广播监听 |
| `lan_get_servers` | 无 (manager) | `Result<Vec<LanServerInfo>, String>` | 获取发现的服务器列表 |
| `lan_discovery_status` | 无 (manager) | `Result<bool, String>` | 获取发现状态 |
| `lan_stop_discovery` | 无 (manager) | `Result<String, String>` | 停止监听 |
| `lan_broadcast_self` | `ip, port, name, version` | `Result<String, String>` | 广播自身到局域网 |
| `lan_ping` | `host, port` | `Result<String, String>` | TCP 测试 IP 连通性 |

### 工具命令

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `read_image_as_base64` | `path: String` | `Result<String, String>` | 读取图片文件为 data: URI base64 |
| `save_base64_file` | `path, data` | `Result<String, String>` | 保存 base64 数据到本地文件 |

### 设置

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `get_setting` | `key: String` | `Result<String, String>` | 获取设置值 |
| `save_setting` | `key, value` | `Result<(), String>` | 保存设置值 |

### 回收站

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `list_trash` | 无 (state) | `Result<Vec<TrashItem>, String>` | 列出回收站（自动清理过期项） |
| `restore_from_trash` | `id: String` | `Result<(), String>` | 从回收站恢复 |
| `permanent_delete` | `id: String` | `Result<(), String>` | 永久删除 |
| `clean_expired_trash` | 无 (state) | `Result<u32, String>` | 清理过期回收站项，返回清理数量 |

### 监控

| 命令 | 参数 | 返回 | 用途 |
|------|------|------|------|
| `get_full_server_status` | 无 (state) | `Result<FullServerStatus, String>` | 获取 SD + CosyVoice + 系统完整状态 |
| `get_system_monitor` | 无 | `Result<SystemMonitorData, String>` | 获取系统监控数据（CPU/内存/磁盘/网络/GPU） |

---

## 二、Rust 数据结构定义

### 核心数据结构 (`src-tauri/src/data.rs`)

```rust
pub struct AppData {
    pub projects: Vec<Project>,
    pub api_keys: Vec<(String, String)>,
    pub stories: Vec<Story>,
    pub characters: Vec<Character>,
    pub trash: Vec<TrashItem>,
    pub settings: HashMap<String, String>,
    pub server_state: Option<ServerState>,
}
```

### 工程 (`src-tauri/src/project/mod.rs`)

```rust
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

pub struct ProjectSettings {
    pub default_model: String,
    pub default_width: u32,
    pub default_height: u32,
}

pub struct SrtEntry {
    pub index: u32,
    pub start: String,
    pub end: String,
    pub text: String,
}

pub struct ProjectImage {
    pub id: String,
    pub prompt: String,
    pub model: String,
    pub url: String,
    pub local_path: Option<String>,
    pub created_at: String,
}
```

### 故事与分镜 (`src-tauri/src/api/storyboard.rs`)

```rust
pub enum StoryMode { Novel, FirstPerson, ThirdPerson }

pub struct Character {
    pub id: String, pub name: String, pub description: String,
    pub category: String, pub voice: Option<String>,
    pub image_path: Option<String>, pub color: Option<String>,
    pub created_at: String,
}

pub struct ExtractedCharacter {
    pub name: String, pub description: String,
    pub role: String, pub confidence: f32,
}

pub struct Story {
    pub id: String, pub title: String, pub author: Option<String>,
    pub mode: StoryMode, pub content: String,
    pub characters: Vec<Character>,
    pub first_person_self: Option<String>,
    pub scenes: Vec<Scene>, pub cover_image: Option<String>,
    pub style_preset: Option<String>,
    pub created_at: String, pub updated_at: String,
}

pub struct Scene {
    pub id: String, pub scene_number: u32, pub chapter: u32,
    pub title: Option<String>, pub content: String, pub prompt: String,
    pub original_prompt: String, pub characters: Vec<String>,
    pub narrator_text: Option<String>, pub dialogue: Vec<DialogueLine>,
    pub style: Option<String>, pub image_path: Option<String>,
    pub subtitles: Option<String>, pub subtitles_formatted: Option<String>,
    pub status: SceneStatus,
}

pub struct DialogueLine {
    pub character_name: String, pub text: String,
    pub emotion: Option<String>, pub voice_over: bool,
}

pub enum SceneStatus { Pending, Generating, Done, Failed(String) }

pub struct StylePreset {
    pub name: String, pub description: Option<String>,
    pub model: String, pub version: String, pub style_prompt: String,
    pub mj_command: String, pub preview_image: Option<String>,
    pub max_concurrent: u32, pub fetch_interval: u32,
}

pub struct TrashItem {
    pub id: String, pub original_id: String, pub name: String,
    pub item_type: String, pub deleted_at: String,
    pub expires_at: String, pub data: String,
}
```

### API 请求/响应 (`src-tauri/src/api/mod.rs`)

```rust
pub struct GenerateRequest {
    pub prompt: String, pub negative_prompt: Option<String>,
    pub model: String, pub style: Option<String>,
    pub width: Option<u32>, pub height: Option<u32>,
    pub count: Option<u32>, pub reference_image: Option<String>,
    pub extra_params: Option<HashMap<String, String>>,
}

pub struct GenerateResponse {
    pub success: bool, pub images: Vec<String>,
    pub task_id: Option<String>, pub error: Option<String>,
}

pub struct StoryboardFrame {
    pub id: String, pub prompt: String, pub original_prompt: String,
    pub character_refs: Vec<String>, pub style: Option<String>,
    pub width: Option<u32>, pub height: Option<u32>,
    pub image_path: Option<String>, pub status: String,
}
```

### SD 服务器状态 (`src-tauri/src/server.rs`)

```rust
pub struct ServerState {
    pub status: String,        // "stopped" | "starting" | "running" | "paused" | "error"
    pub model_loaded: bool,
    pub current_model: String,
    pub pid: Option<u32>,
    pub port: u16,
    pub uptime_seconds: f64,
    pub generation_count: u32,
    pub avg_generation_time: f64,
}

pub struct ServerMetrics { /* CPU, memory, disk, GPU, queue, model info — 18 fields */ }
pub struct SystemMetrics { /* memory, swap, CPU, disk, processes, temperature, OS — 17 fields */ }
pub struct FullServerStatus { pub sd: ServerMetrics, pub cosyvoice: ServerMetrics, pub system: SystemMetrics }
pub struct ModelInfo { pub path: String, pub name: String, pub size_mb: f64, pub short_path: String }
pub struct ModelList { pub models: Vec<ModelInfo>, pub current_model: String, pub count: usize }
pub struct GenParams { pub steps: u32, pub width: u32, pub height: u32, pub cfg_scale: f64, pub negative_prompt: String, pub max_concurrent: u32, pub max_response_time: u32 }
```

### CosyVoice (`src-tauri/src/cosyvoice.rs`)

```rust
pub struct CosyVoiceState { pub status: String, pub pid: Option<u32>, pub port: u16 }
pub struct CosyVoiceInfo { pub id: String, pub label: String }
pub struct CosyVoiceCheckResult { pub installed: bool, pub version: String }
```

### 监控 (`src-tauri/src/monitor.rs`)

```rust
pub struct SystemMonitorData {
    pub cpu: CpuInfo, pub memory: MemoryInfo, pub disk: DiskInfo,
    pub network: NetworkInfo, pub system: SystemInfo,
    pub gpu: GpuInfo, pub sd_server: ServerProcessInfo,
    pub cosyvoice_server: ServerProcessInfo,
}
// 每个子结构包含详细的系统指标（CPU 使用率/每核、内存/交换、磁盘、网络收发、系统信息、GPU Metal、进程信息等）
```

### 局域网发现 (`src-tauri/src/discovery.rs`)

```rust
pub struct LanServerInfo { pub ip: String, pub port: u16, pub name: String, pub version: String }
pub struct DiscoveryState { pub running: bool, pub found_servers: Vec<LanServerInfo> }
```

### 视频分割 (`src-tauri/src/commands.rs`)

```rust
pub struct FfmpegInfo { pub installed: bool, pub version: String, pub path: String }
pub struct VideoSplitSegment { pub index: u32, pub start_time: String, pub duration: String, pub output_path: String }
```

---

## 三、前端视图路由

项目使用 SPA 模式，通过 `App.tsx` 中的状态机 `currentView` 控制视图切换，无 URL 路由库。

| 路由 key | 视图组件 | 功能 |
|----------|---------|------|
| `home` | `HomeView.tsx` | 首页仪表盘/概览 |
| `create` | `CreateView.tsx` | 创建故事（支持 AI 辅助） |
| `story` | `StoryView.tsx` | 故事列表与编辑 |
| `storyboard` | `StoryboardView.tsx` | 分镜场景编辑 |
| `export` | `ExportView.tsx` | 导出分镜到剪映 |
| `characters` | `CharactersView.tsx` | 角色管理 |
| `videosplit` | `VideoSplitterView.tsx` | 视频分割工具 |
| `trash` | `TrashView.tsx` | 回收站 |
| `batch` | `BatchView.tsx` | 批量生图 |
| `styles` | `StylePresetsView.tsx` | 风格预设管理 |
| `monitor` | `MonitorView.tsx` | 服务监控面板 |
| `performance` | `PerformanceView.tsx` | 性能监控 |
| `settings` | `SettingsView.tsx` | 设置页面 |
| (覆盖层) | `TaskQueueView.tsx` | 任务队列面板（侧边栏按钮触发） |

全局导航钩子：
- `window.__navigateToStoryboard(storyId)` — 跳转到分镜视图并传入 storyId

---

## 四、Python 服务端 API

### SD 服务器 (`sd_server.py`) — 端口 17860

基于 `http.server` 的轻量 Stable Diffusion 服务，使用 Anything V5 模型。

**端点：**

| 方法 | 路径 | 请求体 | 响应 | 说明 |
|------|------|--------|------|------|
| POST | `/sdapi/v1/txt2img` | `{prompt, negative_prompt?, steps?, width?, height?, cfg_scale?, seed?, batch_size?}` | `{images: [base64...], error?}` | 文生图 |
| OPTIONS | `/*` | — | CORS headers | 预检请求 |

默认参数：steps=25, width=512, height=512, cfg_scale=7.0, seed=-1

模型：`Yntec/AnythingV5` (safetensors, fp32 on MPS)

### CosyVoice 服务器 (`cosyvoice_server.py`) — 端口 17861

基于 `http.server` 的离线 TTS 推理服务，使用 CosyVoice2-0.5B 模型。

**端点：**

| 方法 | 路径 | 请求体 | 响应 | 说明 |
|------|------|--------|------|------|
| GET | `/v1/voices` | — | `{voices: [{id, label}...]}` | 获取可用音色列表 |
| GET | `/v1/status` | — | `{status, model_loaded, model_name, voices_count}` | 服务器状态 |
| POST | `/v1/synthesize` | `{text, voice?, speed?, ref_text?}` | `{audio: base64, sample_rate, duration_s}` | 文本转语音（返回 WAV base64） |
| POST | `/v1/synthesize_to_file` | `{text, voice?, output_path, ...}` | `{path, sample_rate, duration_s}` | 文本转语音（保存到文件） |
| POST | `/v1/check` | — | `{installed: bool, version}` | 检查 cosyvoice 包 |

可用音色：中文女、中文男、日语男、粤语女、英文女、英文男、韩语女 (7种)

默认采样率：22050 Hz

### 与 Tauri 通信

Tauri Rust 端通过 `reqwest` HTTP 客户端与 Python 服务器通信：
- SD 服务器端点：`http://127.0.0.1:17860/*`
- CosyVoice 端点：`http://127.0.0.1:17861/*`
- TCP 直连也支持（用于 `generate_local_sd` 命令的 fallback）

初次启动时，`lib.rs` 的 `setup` 中自动 spawn 异步任务启动 SD 服务器并轮询等待就绪。
