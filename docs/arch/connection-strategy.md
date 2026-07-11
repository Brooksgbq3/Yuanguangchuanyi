# 服务端连接方案调研

## 概述

当前项目（愿光传意 AI 漫剧）采用 Tauri 2 桌面框架，需要与本地或远程的 AI 绘图服务端（如 Stable Diffusion、ComfyUI、Midjourney 中转）通信。本文档评估了主流的通信方案并给出推荐。

## 备选方案对比

### 1. WebSocket（推荐 - 实时双向）

| 特性 | 说明 |
|------|------|
| 协议 | ws:// / wss://，全双工 |
| 延迟 | 低，连接建立后无需握手 |
| 适用场景 | 实时进度推送、服务器状态更新、任务队列反馈 |
| Rust 支持 | tokio-tungstenite / tungstenite |
| JS 支持 | 原生 WebSocket API / @tauri-apps/api 无内置，需手动 ws |

**优点：**
- 实时双向通信，服务端可主动推送状态
- 比 SSE 和 Polling 延迟更低
- 协议开销小
- 适用于长时间连接

**缺点：**
- 需要管理心跳和重连逻辑
- 需要处理连接中断
- 复杂场景需要消息路由

### 2. Server-Sent Events (SSE)

| 特性 | 说明 |
|------|------|
| 协议 | HTTP，单向（服务端→客户端） |
| 延迟 | 低 |
| 适用场景 | 服务端推送进度、日志、事件 |
| Rust 支持 | axum 的 SSE 支持 |
| JS 支持 | EventSource API |

**优点：**
- 单向推送，实现简单
- 基于 HTTP，无需额外协议
- 自动重连（EventSource 内置）

**缺点：**
- 单向：客户端只能通过额外的 HTTP 请求发送数据
- 不适合需要频繁双向通信的场景
- 浏览器连接数限制（HTTP/1.1 下有限制）

### 3. HTTP 长轮询 (Long Polling)

| 特性 | 说明 |
|------|------|
| 协议 | HTTP |
| 延迟 | 中等 |
| 适用场景 | 简单查询、低实时性要求 |

**优点：**
- 实现最简单
- 兼容性最好

**缺点：**
- 延迟高
- 资源浪费（频繁建立/断开连接）
- 不适合实时场景

### 4. gRPC-web

| 特性 | 说明 |
|------|------|
| 协议 | HTTP/2，Protobuf 序列化 |
| 延迟 | 很低 |
| 适用场景 | 高性能 RPC 调用 |
| Rust 支持 | tonic |
| JS 支持 | @grpc/grpc-js + grpc-web |

**优点：**
- 强类型接口定义（Protobuf）
- 双工流（类似 WebSocket + 流式响应）
- 性能高

**缺点：**
- 需要 gRPC 服务端支持（SD、ComfyUI 通常不原生支持）
- 需要额外的代理层（Envoy/gRPC-web proxy）
- 对 Tauri 环境配置复杂
- 打包体积增大

### 5. Tauri 自定义协议

| 特性 | 说明 |
|------|------|
| 原理 | 通过 Tauri IPC 调用 Rust 后端，Rust 端再连接外部服务 |
| 延迟 | 取决于 Tauri IPC 调用的频率 |

**优点：**
- 统一经过 Rust 层，安全性更好
- 可以在 Rust 侧做数据预处理、缓存

**缺点：**
- 需要为每种通信场景定义 Tauri command
- 不适合频繁、大量的小数据包通信
- 增加 Rust 侧的开发量

## 推荐方案

### 综合推荐：WebSocket（实时双向）+ HTTP REST（查询）

```
┌─────────────────┐       WebSocket (实时双向)      ┌──────────────────┐
│                 │ ◄─────────────────────────────► │                  │
│   Tauri App      │      任务状态推送、进度更新      │   AI 服务端      │
│  (Rust + JS)    │                                  │  (SD / ComfyUI)  │
│                 │       HTTP REST (查询/控制)       │                  │
│                 │ ◄─────────────────────────────► │                  │
└─────────────────┘                                  └──────────────────┘
```

### 推荐理由

1. **WebSocket 作为主要通信通道：**
   - 绘图任务通常耗时较长（数秒到数分钟），需要实时进度推送
   - 服务端状态变化（模型加载、队列变化）需要主动通知前端
   - 双向通信简化了任务提交 + 进度监听的分段逻辑

2. **HTTP REST 作为补充：**
   - 初始连接时的配置查询（一次性）
   - 不频繁的数据查询（模型列表、历史记录）
   - 可以作为 WebSocket 异常时的 fallback

3. **不建议的方案：**
   - gRPC-web：额外代理层增加复杂度，AI 服务端通常不支持
   - 纯 HTTP polling：延迟高，浪费带宽，不满足实时需求
   - Tauri 自定义协议作为唯一通道：增加 Rust 侧耦合度，不如 WebSocket 灵活

## Tauri 2 集成方案

### Rust 端（src-tauri）

```toml
# Cargo.toml 新增依赖
tokio-tungstenite = { version = "0.24", features = ["native-tls"] }
futures-util = "0.3"
```

```rust
// 在 src-tauri/src/ 新增 websocket.rs
// 或使用现有 monitor.rs 扩展 WebSocket 能力

use tokio_tungstenite::{connect_async, tungstenite::Message};
use futures_util::StreamExt;

pub async fn connect_ws(url: &str) -> Result<(), String> {
    let (ws_stream, _) = connect_async(url).await.map_err(|e| e.to_string())?;
    let (_, read) = ws_stream.split();
    // 处理消息流...
}
```

### JS 端 (Frontend)

```typescript
// 在 src/ 中封装 WebSocket 客户端
export class WSClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private listeners = new Map<string, Set<Function>>();

  connect(url: string) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      this.emit(data.type, data.payload);
    };
    this.ws.onclose = () => this.scheduleReconnect(url);
  }

  send(type: string, payload: any) {
    this.ws?.send(JSON.stringify({ type, payload }));
  }

  on(event: string, callback: Function) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(callback);
  }
}
```

### 传输消息格式

```json
// 服务端 → 客户端
{
  "type": "generation.progress",
  "payload": {
    "task_id": "uuid-1234",
    "progress": 0.65,
    "stage": "sampling",
    "eta_seconds": 12
  }
}

// 客户端 → 服务端
{
  "type": "generation.submit",
  "payload": {
    "prompt": "anime girl, school uniform...",
    "params": {
      "width": 1024,
      "height": 1024,
      "steps": 20
    }
  }
}
```

## 当前项目评估

查看 `src-tauri/src/` 现有代码：
- `server.rs` — 定义了 ServerState、ServerMetrics 等状态类型
- `commands.rs` — Tauri commands
- `monitor.rs` — 监控模块
- `discovery.rs` — 服务发现

当前项目使用 **Tauri commands (IPC)** 方式与 Rust 后端通信，Rust 后端通过 HTTP (reqwest) 与 AI 服务端通信。这种方式是间接调用，适合简单的请求-响应模式。

### 升级建议

1. **短期（当前架构可用）：** 保持 Tauri command + HTTP 方式，满足基本需求
2. **中期：** 引入 WebSocket，用于任务进度推送和状态实时更新
3. **长期：** 建立完整的 WebSocket 双工通道，配合 HTTP REST 查询，分离实时通道和查询通道

## 参考资源

- [tokio-tungstenite crate](https://crates.io/crates/tokio-tungstenite)
- [Tauri 2 IPC 文档](https://v2.tauri.app/develop/commands/)
- [WebSocket MDN 文档](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)
- [axum SSE 示例](https://docs.rs/axum/latest/axum/response/sse/index.html)
