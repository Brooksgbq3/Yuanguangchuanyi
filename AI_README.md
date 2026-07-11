# AI_README — 愿光传意 (Yuanguang Chuanyi)

## 项目宗旨

愿光传意（Yuanguang Chuanyi）是一款 AI 驱动的漫剧创作桌面应用。用户导入小说文本后，AI 自动分析角色、拆分场景、生成分镜提示词，并通过本地或云端模型生成配图，最终导出为剪映草稿格式用于视频编辑。项目旨在降低漫剧/动画制作的门槛，让创作者专注于故事本身。

## 技术栈概览

```
┌─────────────────────────────────────────────────────┐
│                   Frontend (React 19)               │
│  Arco Design UI · GSAP 动画 · Three.js 粒子背景    │
│  @tauri-apps/api 调用 Rust 命令                     │
├─────────────────────────────────────────────────────┤
│              Tauri 2 Bridge (IPC 通道)               │
├─────────────────────────────────────────────────────┤
│              Rust Backend (Tauri 2.11)               │
│  commands.rs → Tauri Commands                       │
│  data.rs → JSON 持久化 (app_data.json)              │
│  monitor.rs → sysinfo 系统监控                      │
│  discovery.rs → UDP 局域网广播发现                  │
│  server.rs → SD 服务器状态管理                      │
│  cosyvoice.rs → CosyVoice TTS 状态管理              │
│  project/mod.rs → 工程管理                          │
│  api/mod.rs → AI 生图 API 适配层                    │
│  api/storyboard.rs → 分镜数据结构                   │
│  logger.rs → 文件日志                               │
├─────────────────────────────────────────────────────┤
│         Python Sidecar Processes (subprocess)       │
│  sd_server.py (port 17860) · cosyvoice_server.py (17861)│
└─────────────────────────────────────────────────────┘
```

**关键依赖：**
- Tauri 2.11 + Rust 1.77
- React 19 + TypeScript + Vite 6
- Arco Design Web React (字节跳动 UI 库)
- reqwest (Rust HTTP 客户端)
- sysinfo (系统监控)
- diffusers (SD 生图 Python)
- CosyVoice 2 (TTS Python)

## 核心架构（文字描述）

```
用户操作 → React 组件 → @tauri-apps/api invoke()
    ↓
Tauri IPC (JSON-RPC over WebSocket)
    ↓
Rust Command Handler (commands.rs)
    ├─→ 本地文件操作 (std::fs)
    ├─→ HTTP 请求 → Python SD Server (17860)
    ├─→ HTTP 请求 → CosyVoice TTS (17861)
    ├─→ HTTP 请求 → 云端 AI API (即梦/MJ/Flux/DALL-E/豆包)
    ├─→ 系统监控 (sysinfo)
    └─→ UDP 广播 (局域网发现)
    ↓
JSON 响应 → React 组件渲染
```

## 关键设计决策

1. **为什么用 Tauri 而不是 Electron？**
   - 安装包体积：Tauri ~5MB vs Electron ~150MB+
   - 内存占用：Tauri 常驻 ~50MB vs Electron ~200MB+
   - Rust 性能：适合图像处理、系统监控等 CPU 密集型任务
   - macOS 原生体验：通过 wry/webkit 渲染，支持透明标题栏
   - 安全性：CSP 默认保护，无 Node.js 注入风险

2. **Python sidecar 而非纯 Rust 推理：**
   - AI/ML 生态 Python 远超 Rust（diffusers, transformers）
   - 使用 subprocess + HTTP 通信，进程隔离，崩溃不影响前端
   - 支持用户自定义 Python 环境

3. **JSON 文件持久化而非数据库：**
   - 数据量小（文本 + 配置），无需 SQLite/IndexedDB 开销
   - 直接可读，便于调试和版本控制
   - app_data.json 单文件存储全部数据

4. **SPA 状态机替代 React Router：**
   - 桌面应用无 URL 导航需求
   - 减少依赖，更轻量
   - 通过 `window.__navigateToStoryboard()` 实现跨组件跳转

## 功能清单

| # | 功能 | 描述 | 状态 |
|---|------|------|------|
| 1 | 项目管理 | 创建/编辑/复制/重命名/导入/导出工程 | 完成 |
| 2 | 故事管理 | 创建/导入小说、第一人称/第三人称/小说模式 | 完成 |
| 3 | 角色管理 | 添加/编辑/删除角色、设置配音音色 | 完成 |
| 4 | AI 分镜拆分 | 调用 DeepSeek API 智能拆分故事为场景 | 完成 |
| 5 | 多模型生图 | 即梦/Midjourney/Flux/SD/DALL-E/豆包 API 适配 | 完成 |
| 6 | 本地 SD 生图 | Python diffusers 服务 + TCP 直连 | 完成 |
| 7 | 风格预设 | Midjourney 风格预设管理（mj_suffixes.json） | 完成 |
| 8 | CosyVoice TTS | 离线语音合成，7 种音色 | 完成 |
| 9 | Azure Edge TTS | 在线语音预览（SSML） | 完成 |
| 10 | 批量生图 | 从文件逐行读 prompt 批量生成 | 完成 |
| 11 | 视频分割 | ffmpeg 场景检测 + 按片段分割 | 完成 |
| 12 | 导出到剪映 | 生成剪映草稿（draft_content.json） | 完成 |
| 13 | 局域网发现 | UDP 广播发现其他 YGCY 服务端 | 完成 |
| 14 | 系统监控 | CPU/内存/磁盘/网络/GPU 实时监控 | 完成 |
| 15 | 服务监控 | SD + CosyVoice 进程状态、生成统计 | 完成 |
| 16 | 回收站 | 7 天自动过期、恢复/永久删除 | 完成 |
| 17 | 窗口状态记忆 | 自动保存和恢复窗口位置/大小 | 完成 |
| 18 | 日志系统 | 按日期归档的模块化日志 | 完成 |
| 19 | 任务队列 | 前端任务队列面板，显示运行中/排队任务 | 完成 |
| 20 | 占位图回退 | SD 不可用时自动生成带颜色渐变的占位 PNG | 完成 |

## 已知问题

1. **macOS Release 版崩溃 (macOS release crash)**
   - 症状：在 macOS 上 Release build 启动时 crashed in `NSWindow becomeKeyWindow` ObjC callback
   - 原因：Tauri wry webview GL context 初始化时序问题，某些 macOS 版本下 panic 不可 unwind
   - 当前缓解：`lib.rs` 中设置 panic hook 捕获并打印，避免 abort
   - 根本原因：可能涉及 Tauri 2.x 的 wry/webkit 兼容性问题，需关注上游修复
   - 临时解决方案：使用 debug build 或设置环境变量 `WEBKIT_DISABLE_COMPOSITING_MODE=1`

2. **SD 首次加载慢**
   - Python diffusers 首次加载需要下载模型，耗时较长

3. **CosyVoice 依赖问题**
   - 需要用户手动安装 cosyvoice pip 包
   - 模型约 1.5GB，首次启动需要下载

## 开发指南

### 前置要求
- Node.js 18+
- Rust 1.77+ (rustup)
- Python 3.10+ (推荐 conda 环境)
- macOS: Xcode Command Line Tools

### 启动开发环境
```bash
# 1. 安装前端依赖
cd ~/Desktop/yuanguang-chuanyi
npm install

# 2. 启动 Tauri 开发模式
npm run tauri dev

# 3. 单独启动 Python 服务（可选）
python3 sd_server.py 17860
python3 cosyvoice_server.py 17861
```

### 构建
```bash
npm run tauri build
# 产物在 src-tauri/target/release/bundle/
```

### 测试
```bash
# 前端测试
npm test

# Rust 测试
cd src-tauri && cargo test
```

### 代码结构
```
src/                          # React 前端
  pages/                      # 视图页面
  components/                 # 可复用组件
  hooks/                      # 自定义 hooks
  styles/                     # 全局样式
src-tauri/src/                # Rust 后端
  main.rs                     # 入口
  lib.rs                      # Tauri 应用配置、命令注册
  commands.rs                 # 所有 Tauri 命令实现 (~2075 行)
  data.rs                     # 数据持久化
  server.rs                   # SD 服务器数据结构
  cosyvoice.rs                # CosyVoice 数据结构
  monitor.rs                  # 系统监控收集器
  discovery.rs                # 局域网发现
  api/mod.rs                  # AI 生图 API 适配层
  api/storyboard.rs           # 分镜/故事/角色数据结构
  project/mod.rs              # 工程数据结构
  logger.rs                   # 日志系统
```

## 数据流图

```
┌──────────┐    invoke()     ┌───────────┐
│  React   │◄───────────────►│  Rust     │
│  Frontend│  JSON 响应      │  Commands │
└──────────┘                 └─────┬─────┘
                                   │
                    ┌──────────────┼──────────────┐
                    ▼              ▼              ▼
            ┌──────────┐  ┌───────────┐  ┌──────────────┐
            │app_data  │  │Python SD  │  │CosyVoice TTS │
            │.json     │  │Server     │  │Server        │
            │(文件系统)│  │(17860)    │  │(17861)       │
            └──────────┘  └───────────┘  └──────────────┘
                                  │
                                  ▼
                          ┌──────────────┐
                          │Cloud AI APIs │
                          │(即梦/MJ/Flux)│
                          └──────────────┘
```

**写路径：** React → invoke → Rust commands → 文件系统 / Python HTTP / 云端 API
**读路径：** 文件系统 / Python HTTP → Rust → JSON → React 状态更新

## 异步优先原则

- 所有 I/O 密集型命令使用 `async fn`（reqwest HTTP 请求）
- CPU 密集型任务（系统监控）使用 `tokio::task::spawn_blocking` 避免阻塞事件循环
- SD 服务器就绪检查使用 `tokio::time::timeout` + 轮询模式
- `lib.rs` 中 SD 自动启动使用 `tauri::async_runtime::spawn` 后台运行
- 前端使用 `@tauri-apps/api` 的异步 invoke 调用

## 模块依赖关系

```
lib.rs
  ├── api/ (mod.rs → storyboard.rs)
  │     └── storyboard.rs: Story, Character, Scene, StylePreset, TrashItem
  ├── project/: Project, SrtEntry
  ├── data.rs: AppData (聚合所有持久化数据)
  ├── commands.rs: 所有 Tauri 命令
  │     └── 依赖: AppState, server::*, cosyvoice::*, api::*, project::*
  ├── server.rs: ServerState, ServerMetrics, SystemMetrics, GenParams
  ├── cosyvoice.rs: CosyVoiceState, CosyVoiceProcess
  ├── monitor.rs: SystemMonitorData 收集器
  ├── discovery.rs: LAN 发现管理器
  └── logger.rs: 文件日志
```

注意：`commands.rs` 约 2075 行，是最大的文件，包含 SD 服务器管理、CosyVoice、视频分割、局域网发现、批量处理、监控等所有命令实现。未来可考虑按功能拆分为多个模块。
