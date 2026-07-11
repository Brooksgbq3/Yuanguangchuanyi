# 愿光传意 AI 漫剧

> AI-powered manga/comic creation studio — 从小说到漫剧，AI 生成一切。

![Screenshot placeholder](docs/images/screenshot.png)

**愿光传意** 是一款 AI 驱动的漫剧创作桌面应用。导入小说后，AI 自动分析角色、拆分场景、生成分镜提示词，并通过本地或云端模型生成配图，最终导出为剪映草稿。

---

## 截图

<!-- TODO: 添加功能截图 -->

| 主页 | 分镜编辑 | 服务监控 |
|------|---------|---------|
| ![Home](docs/images/screenshot-home.png) | ![Storyboard](docs/images/screenshot-storyboard.png) | ![Monitor](docs/images/screenshot-monitor.png) |

---

## 快速开始

### 前置要求

- **系统**: macOS (Apple Silicon 推荐) / Windows / Linux
- **Node.js** 18+
- **Rust** 1.77+
- **Python** 3.10+ (如需本地 SD 生图或 CosyVoice TTS)
- **ffmpeg** (如需视频分割功能)

### 安装与运行

```bash
# 1. 克隆项目
git clone <repo-url>
cd yuanguang-chuanyi

# 2. 安装前端依赖
npm install

# 3. 启动开发模式
npm run tauri dev
```

### 可选：启动 Python 服务

```bash
# SD 生图服务（需要 diffusers + torch）
pip install diffusers torch transformers
python3 sd_server.py 17860

# CosyVoice TTS 服务
pip install cosyvoice
python3 cosyvoice_server.py 17861
```

> 注意：Python 服务会在 Tauri 启动时自动尝试启动，无需手动操作。

### 构建发布版

```bash
npm run tauri build
# 产物在 src-tauri/target/release/bundle/
```

---

## 功能列表

- **项目管理** — 创建、复制、重命名、导入/导出项目
- **故事创作** — 支持小说、第一人称漫剧、第三人称动画三种模式
- **AI 分镜** — 调用 DeepSeek API 智能拆分故事为场景
- **多模型生图** — 即梦、Midjourney、Flux、Stable Diffusion、DALL-E、豆包
- **本地 SD 生图** — Python diffusers 服务，支持 Anything V5 等模型
- **风格预设** — Midjourney 风格预设管理
- **语音合成** — CosyVoice 离线 TTS（7 种音色）+ Azure Edge 在线预览
- **视频分割** — ffmpeg 场景检测 + 片段分割
- **导出到剪映** — 生成剪映专业版草稿
- **批量处理** — 从文件逐行读取 prompt 批量生图
- **系统监控** — CPU、内存、磁盘、网络、GPU 实时监控
- **服务监控** — SD + CosyVoice 进程状态与统计
- **局域网发现** — UDP 广播发现其他 YGCY 服务端
- **回收站** — 7 天自动过期保护

---

## 技术栈

| 层 | 技术 |
|----|------|
| **桌面框架** | [Tauri 2](https://v2.tauri.app/) |
| **前端** | React 19 + TypeScript + Vite 6 |
| **UI 组件库** | Arco Design Web React |
| **动画** | GSAP 3 + Three.js 粒子背景 |
| **后端语言** | Rust (1.77+) |
| **图片生成** | Python diffusers (SD) / 云端 API |
| **语音合成** | CosyVoice 2 / Azure Edge TTS |
| **系统监控** | sysinfo crate / psutil |
| **测试** | Vitest + Testing Library (前端), Cargo test (Rust) |

---

## 贡献指南

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/my-feature`)
3. 提交更改 (`git commit -am 'Add my feature'`)
4. 推送分支 (`git push origin feature/my-feature`)
5. 创建 Pull Request

### 开发约定

- Rust 代码使用 `cargo fmt` 格式化
- 前端代码使用 TypeScript 严格模式
- 新增 Tauri 命令需在 `lib.rs` 的 `invoke_handler` 中注册
- Python 服务遵循 `http.server` 标准接口

---

## 许可证

MIT

---

## 作者

郭博全 · 莫文灿
