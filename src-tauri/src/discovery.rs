use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::sync::Arc;
use std::net::UdpSocket;
use std::time::Duration;
use std::thread;

/// 局域网发现的服务器信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanServerInfo {
    pub ip: String,
    pub port: u16,
    pub name: String,
    pub version: String,
}

/// 发现状态
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveryState {
    pub running: bool,
    pub found_servers: Vec<LanServerInfo>,
}

impl Default for DiscoveryState {
    fn default() -> Self {
        Self {
            running: false,
            found_servers: Vec::new(),
        }
    }
}

/// 广播/监听管理器
pub struct DiscoveryManager {
    pub state: Arc<Mutex<DiscoveryState>>,
    /// 后台线程句柄（广播监听端）
    pub listener_handle: Mutex<Option<thread::JoinHandle<()>>>,
}

impl DiscoveryManager {
    pub fn new() -> Self {
        Self {
            state: Arc::new(Mutex::new(DiscoveryState::default())),
            listener_handle: Mutex::new(None),
        }
    }
}

// ─── 协议常量 ───
const BROADCAST_PORT: u16 = 42069;
const BROADCAST_ADDR: &str = "255.255.255.255:42069";
const MAGIC_HEADER: &[u8] = b"YGCY_DISCOVER";

/// 启动局域网监听（发现其他 YGCY 服务端）
/// 收到广播包后自动停止监听
pub fn start_listener(manager: &DiscoveryManager) {
    {
        let mut state = manager.state.lock().unwrap();
        if state.running {
            return;
        }
        state.running = true;
        state.found_servers.clear();
    }

    let state_arc = Arc::clone(&manager.state);

    let handle = thread::spawn(move || {
        let socket = match UdpSocket::bind(format!("0.0.0.0:{}", BROADCAST_PORT)) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[discovery] 绑定监听端口失败: {}", e);
                let mut st = state_arc.lock().unwrap();
                st.running = false;
                return;
            }
        };

        socket.set_read_timeout(Some(Duration::from_secs(5))).ok();
        eprintln!("[discovery] 开始监听局域网广播 (端口 {})", BROADCAST_PORT);

        let mut buf = [0u8; 1024];
        loop {
            match socket.recv_from(&mut buf) {
                Ok((len, src)) => {
                    let data = &buf[..len];

                    // 验证魔数头
                    if data.starts_with(MAGIC_HEADER) {
                        let payload = &data[MAGIC_HEADER.len()..];
                        if let Ok(info) = serde_json::from_slice::<LanServerInfo>(payload) {
                            let mut st = state_arc.lock().unwrap();

                            // 去重：IP+port 相同的不重复添加
                            let exists = st.found_servers.iter().any(|s| s.ip == info.ip && s.port == info.port);
                            if !exists {
                                eprintln!("[discovery] 发现服务器: {}:{} ({})", info.ip, info.port, info.name);
                                st.found_servers.push(info.clone());
                            }

                            // ★ 自动关闭：发现任何一个服务器后停止监听
                            eprintln!("[discovery] 已发现服务器，自动关闭广播监听");
                            st.running = false;
                            drop(st);
                            break;
                        }
                    }
                }
                Err(e) => {
                    // 超时是正常的，继续
                    if e.kind() != std::io::ErrorKind::WouldBlock
                        && e.kind() != std::io::ErrorKind::TimedOut
                        && e.kind() != std::io::ErrorKind::Interrupted
                    {
                        eprintln!("[discovery] 接收错误: {}", e);
                    }

                    // 检查是否被要求停止
                    let st = state_arc.lock().unwrap();
                    if !st.running {
                        drop(st);
                        break;
                    }
                }
            }
        }

        // 确保状态正确
        {
            let mut st = state_arc.lock().unwrap();
            st.running = false;
        }
        eprintln!("[discovery] 监听线程结束");
    });

    *manager.listener_handle.lock().unwrap() = Some(handle);
}

/// 向局域网广播自身（服务端调用）
pub fn broadcast_self(ip: &str, port: u16, name: &str, version: &str) -> Result<(), String> {
    let info = LanServerInfo {
        ip: ip.to_string(),
        port,
        name: name.to_string(),
        version: version.to_string(),
    };

    let mut payload = MAGIC_HEADER.to_vec();
    payload.extend(
        serde_json::to_vec(&info).map_err(|e| format!("序列化失败: {}", e))?
    );

    let socket = UdpSocket::bind("0.0.0.0:0")
        .map_err(|e| format!("创建 UDP socket 失败: {}", e))?;

    socket.set_broadcast(true)
        .map_err(|e| format!("设置广播失败: {}", e))?;

    socket.send_to(&payload, BROADCAST_ADDR)
        .map_err(|e| format!("发送广播失败: {}", e))?;

    eprintln!("[discovery] 已广播自身: {}:{} ({})", ip, port, name);
    Ok(())
}

/// 停止监听
pub fn stop_listener(manager: &DiscoveryManager) {
    let mut state = manager.state.lock().unwrap();
    state.running = false;
    drop(state);
    // 线程会在下一次超时或循环检测时退出
}
