# 愿光传意 — 代码审计报告

> 分析日期: 2026-07-12
> 分析人员: 潮汐 🌊

---

## 0. 文档和 Agent Skill

愿光传意项目有完善的文档体系：
- `AI_README.md` — 供 AI Agent 阅读的项目概述（架构、数据流、模块依赖、测试策略、已知问题）
- `README.md` — 供人类阅读
- `plan.md` — 历史开发计划
- `docs/` 目录含架构文档和 API 文档

对应的 Hermes Skill：
- `luoshui-mac-port` — 完整愿光传意指南（项目结构、技术栈、测试策略、所有已知 Bug 与修复）
- `ygcy-lan-distributed-architecture` — 局域网分布式架构
- `tauri-lan-server-discovery` — UDP 发现细节

结论：Agent 相关文档完备，但 Skill 中某些问题描述已落后于最新代码。

---

## 1. 严重问题 (CRITICAL)

### 1.1 [CRITICAL] call_sd_via_tcp 使用 `std::net::TcpStream` 同步阻塞 — UI 冻结

**位置**: `commands.rs:643-762`, `generate_local_sd` (第615行)
**问题**: `generate_local_sd` 是 `#[tauri::command]` 同步 fn，内部 `call_sd_via_tcp` 使用 `std::net::TcpStream::connect_timeout` 和 `std::io::Read::read_to_end` 同步调用 SD 服务器。
- `connect_timeout` 阻塞 10 秒
- `read_to_end` 可能有 30 秒读写超时

**影响**: 当生成图片时整个 UI 冻结。Tauri 同步命令在 tokio 线程上运行吗？不，同步命令直接在 IPC 线程上运行，冻结 UI。

**证据**: 日志显示 `reqwest::blocking` 大量使用（服务端日志 318 行全是 blocking trace）。

### 1.2 [CRITICAL] `sd_server_status` 和 `get_full_server_status` — 同时调用同步和异步 HTTP 给同一个 Python 服务器

**位置**: `commands.rs:988-1012` 和 `1910-2068`
**问题**: 
- `sd_server_status` 调用 `send_get_json_async` 请求 Python `/v1/status` 端。
- 但 sd_server.py 的 HTTP 服务是**单线程** `HTTPServer`（非 uvicorn），它一次只能处理一个请求！
- 如果某个请求卡住了（比如生图中），其他所有请求都会排队等待。

**影响**: 前端快速轮询导致所有请求排队，最终全部超时。

### 1.3 [CRITICAL] `generate_local_sd` — 同步命令内部使用 `std::process::Command` 调用 Python psutil

**位置**: `commands.rs:1993-2065`
**问题**: `get_full_server_status` 是 async fn，但它内部通过 `std::process::Command::new("python3")` 同步启动 Python 子进程获取系统指标（`psutil`）。
- 同步 `std::process::Command::output()` 在 async 上下文中会阻塞 tokio 工作线程。
- 如果 Python 环境有问题，可能卡住数秒。

---

## 2. 逻辑错误

### 2.1 [HIGH] `generate_local_sd` TCP 连接直接传 socket addr 但 sd_server.py 是 HTTP 服务器

**位置**: `commands.rs:682-688`
**问题**: `host_port.parse::<std::net::SocketAddr>()` — 把 HTTP URL 如 `127.0.0.1:17860` 解析为 SocketAddr。
- 但这是在 **纯 TCP 层** 发送原始 HTTP 请求字符串。
- 如果用户设置的 `sd_path` 带有 http:// 前缀（如 `http://192.168.1.100:17860`），`.trim_start_matches("http://")` 后 `host_port` 可能是 `192.168.1.100:17860`，但 `SocketAddr` 解析器不支持域名！
- 如果用户设置的 IP 是 127.0.0.1 就没问题，但局域网发现的 IP **不是** 127.0.0.1。

**影响**: 局域网 SD 服务端永远无法生成图片。

### 2.2 [HIGH] `smart_storyboard` 硬编码 DeepSeek API URL

**位置**: `commands.rs:797`
**问题**: `https://api.deepseek.com/v1/chat/completions` 是硬编码的 DeepSeek API。
- API key 直接从参数传入而非从存储读取。
- 用户无法在使用其他 API 提供商时使用智能分镜功能。

**对比**: 其他生图 API 已经通过 `providers::dispatch` 抽象了，但智能分镜没有。

### 2.3 [MEDIUM] `cosyvoice_status` 在 async 命令中使用同步 TCP 连接

**位置**: `commands.rs:1840-1843`
```rust
let alive = std::net::TcpStream::connect_timeout(
    &"127.0.0.1:17861".parse().unwrap(),
    std::time::Duration::from_secs(2),
).is_ok();
```
**问题**: 这是同步命令（`#[tauri::command]` 无 async），而 `cosyvoice_start_server` 也是同步。如果 CosyVoice 正在启动中，同步 TCP 连接会阻塞 IPC 线程 2 秒。

### 2.4 [MEDIUM] `batch_generate_from_file` 串行生成无错误隔离

**位置**: `commands.rs:1688-1716`
**问题**: for 循环顺序 await 每个 prompt。如果第 5 个 prompt 失败（比如 SD 服务器繁忙），整个命令返回错误，之前 4 个成功的结果丢失。
- 应当改为收集部分结果，而不是立即 return Err。

---

## 3. UI 逻辑问题

### 3.1 [HIGH] `App.tsx` `__showToast` 空函数

**位置**: `App.tsx:35`
```typescript
(window as any).__showToast = (msg: string) => {};
```
**问题**: 这个预留的全局函数从未被实现。如果前端代码调用 `window.__showToast()`，没有任何反馈。

### 3.2 [MEDIUM] StoryView 导航到分镜后未正确加载场景

**位置**: `StoryView.tsx` 的相关逻辑
**问题**: 当项目管理页点击故事卡片跳转到分镜时，通过 `window.__navigateToStoryboard` 设置 `pending_storyboard`。但 StoryboardView 在 `load()` 中只检查一次 `pending_storyboard`（初始加载时），如果用户在两个页面间切换，`pending_storyboard` 已经被消费掉，不会再触发加载。

### 3.3 [MEDIUM] 占位 PNG 生成在同步命令中 — 256x256 双层循环

**位置**: `commands.rs:765-787`
**问题**: `generate_placeholder_png` 使用 Rust `image` crate 生成 256x256 像素图。虽然只有 65K 像素，但在同步命令中执行仍然会短暂阻塞 UI。

---

## 4. 性能问题

### 4.1 [HIGH] 多个命令重复加载 `app_data.json` 文件

**位置**: 几乎每个命令开头都调用 `load(&state)` 或 `load_raw(&state)`
**问题**: `load` 函数每次都从磁盘读文件并 JSON 反序列化。例如 `sd_generate` 中：
1. 读 app_data.json 获取端口
2. 读 mj_suffixes.json 获取风格
3. 发送 HTTP 请求

每个操作都有文件 IO 开销。在高频操作（如监控轮询 2 秒一次）下，磁盘 IO 成为瓶颈。

### 4.2 [MEDIUM] `scan_model_files_with_custom` 同步遍历整个目录树

**位置**: `commands.rs:1234-1317`
**问题**: `walk_dir_rec` 会遍历 `~/.cache/huggingface/hub/` 整个目录树（可能包含数千个文件）。此函数是同步的，如果在 Tauri 同步命令中调用，UI 会卡住几秒。

### 4.3 [MEDIUM] `get_full_server_status` 同时开了太多 HTTP 连接

每次调用：
1. GET `/v1/status` → SD 服务器
2. GET `/v1/status` → CosyVoice 服务器
3. TCP connect → 两次 TCP ping
4. 启动子进程调用 Python psutil

每个请求都创建新的 `reqwest::Client`（有 builder 开销），每个调用耗时 1-5 秒。

### 4.4 [LOW] `image::RgbImage::new(256, 256)` 每次生成都分配新缓冲区

每次占位图生成都分配 ~200KB 缓冲区。虽然不大，但频繁调用会产生 GC 压力。

---

## 5. 安全问题

### 5.1 [HIGH] API Key 明文存储在 `app_data.json`

**位置**: `data.rs:11`
```rust
pub api_keys: Vec<(String, String)>,
```
**问题**: 所有 AI API 的密钥以明文 `Vec<(provider, key)>` 形式存储在 app_data.json 中。没有加密、没有系统钥匙串集成。

### 5.2 [MEDIUM] 路径遍历风险

**位置**: `commands.rs:1659-1669` `read_image_as_base64`
**问题**: `read_image_as_base64(path)` 直接使用用户传入的路径读取文件。如果恶意构造 `../../etc/passwd` 路径，可能读取系统文件。

---

## 6. 服务端日志问题

### 6.1 [INFO] 日志中大量 `reqwest::blocking` trace

服务端日志（`愿光传意 服务端.log`）第1-91行全是 `reqwest::blocking` 的 debug trace 日志。

**原因**: `tauri_plugin_log` 的 trace 级别被启用，输出了大量底层 HTTP 库的内部 trace。

**影响**: 日志文件迅速膨胀，每天可能增长数 GB。

---

## 7. 测试覆盖问题

**现有测试**:
- Rust: 17个测试（含序列化、CRUD、SRT解析）
- 前端: 3个测试文件（App、Sidebar、SkeletonLoader）

**未覆盖**:
- 没有 SD 服务连接的测试（mock HTTP）
- 没有 TCP fallback 路径的测试
- 没有 UI 组件逻辑测试（StoryView, StoryboardView）
- 没有并发/竞态条件测试

---

## 8. 优先级修复建议

```
P0 (已修复):
  1.1 call_sd_via_tcp 同步阻塞 → 已改为 async reqwest，支持局域网域名/IPv6
  1.3 get_full_server_status 同步子进程 → 已用 spawn_blocking 包装
  2.1 generate_local_sd 不支持局域网 IP → 已使用 reqwest HTTP 客户端

P0 (待修):
  - 无

P1 (已修复):
  2.2 smart_storyboard 硬编码 DeepSeek → 改为从存储读取 API key + 支持自定义 api_base/model
  3.1 __showToast 空函数 → 已实现为 Message.info
  5.1 API 密钥 → 已添加 crypto 混淆模块，save_api_key/list_api_keys 自动加解密，4个API Key消费者已改用 load_with_keys

P1 (待修):
  - 无

P2 (已修复):
  6.1 日志级别过高 → tauri_plugin_log 改为 Info 级别
  2.3 cosyvoice_status 同步 TCP → 改为 async tokio TCP ping
  2.4 batch_generate_from_file 错误隔离 → 每个 prompt 独立记录成功/失败
  4.1 app_data.json 频繁 IO → 200ms TTL 内存缓存层（OnceLock + Mutex）
  4.2 model scan 同步阻塞 → spawn_blocking 异步执行

P2 (待修):
  - 4.1 app_data.json 频繁读 → 内存缓存层
  - 4.2 model scan 同步阻塞 → 异步
```

---

