use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use chrono::Local;
use std::sync::OnceLock;

/// 日志级别
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LogLevel {
    Info,
    Success,
    Warn,
    Error,
    Debug,
}

impl LogLevel {
    /// 返回带颜色的日志标签文本
    /// 格式: [+success] [-error] [*error] [*warn] [info] [~debug]
    pub fn tag(&self) -> &'static str {
        match self {
            LogLevel::Info    => "[info]",
            LogLevel::Success => "[+success]",
            LogLevel::Warn    => "[*warn]",
            LogLevel::Error   => "[+err]",
            LogLevel::Debug   => "[~debug]",
        }
    }
    pub fn as_str(&self) -> &'static str {
        match self {
            LogLevel::Info    => "INFO",
            LogLevel::Success => "SUCCESS",
            LogLevel::Warn    => "WARN",
            LogLevel::Error   => "ERROR",
            LogLevel::Debug   => "DEBUG",
        }
    }
}

const MODULE_MAP: &[(&str, &str)] = &[
    ("system",     "[system]"),
    ("sd_server",  "[sd_server]"),
    ("sd_generate","[sd_generate]"),
    ("cosyvoice",  "[cosyvoice]"),
    ("network",    "[network]"),
    ("port",       "[port]"),
    ("model",      "[model]"),
    ("style",      "[style]"),
    ("config",     "[config]"),
    ("api",        "[api]"),
    ("db",         "[db]"),
    ("file",       "[file]"),
    ("user",       "[user]"),
];

/// 将 module 名转为显示标签，未知 module 保留原样
fn module_tag(module: &str) -> String {
    for (key, tag) in MODULE_MAP {
        if *key == module {
            return tag.to_string();
        }
    }
    format!("[{}]", module)
}

/// 写日志（持久化，每天一个文件）
/// 格式: 2026-07-24 01:23:45::12 [+success] [system] 消息内容
pub fn log(data_dir: &PathBuf, level: LogLevel, module: &str, message: &str) {
    let log_dir = data_dir.join("logs");
    let _ = std::fs::create_dir_all(&log_dir);
    let date = Local::now().format("%Y-%m-%d").to_string();
    let log_file = log_dir.join(format!("{}.log", date));
    let time = Local::now().format("%Y-%m-%d %H:%M:%S::%3f").to_string();
    let line = format!("{} {} {} {}\n", time, level.tag(), module_tag(module), message);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_file) {
        let _ = f.write_all(line.as_bytes());
    }
}

/// 便捷宏：日志 + stdout 同时输出（开发调试用）
pub fn log_stdout(data_dir: &PathBuf, level: LogLevel, module: &str, message: &str) {
    log(data_dir, level, module, message);
    let time = Local::now().format("%Y-%m-%d %H:%M:%S::%3f").to_string();
    eprintln!("{} {} {} {}", time, level.tag(), module_tag(module), message);
}

/// 内存日志环形缓冲区（给前端实时显示）
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct LogEntry {
    pub time: String,
    pub level: String,
    pub module: String,
    pub message: String,
}

pub struct LiveLogBuffer {
    pub entries: std::sync::Mutex<Vec<LogEntry>>,
}

impl LiveLogBuffer {
    fn push(&self, entry: LogEntry) {
        let mut guard = self.entries.lock().unwrap();
        guard.push(entry);
        if guard.len() > 500 {
            let excess = guard.len() - 500;
            guard.drain(0..excess);
        }
    }
    /// 提取并清空所有未读日志
    pub fn drain_all(&self) -> Vec<LogEntry> {
        let mut guard = self.entries.lock().unwrap();
        let result = guard.clone();
        guard.clear();
        result
    }
    pub fn snapshot(&self) -> Vec<LogEntry> {
        self.entries.lock().unwrap().clone()
    }
}

static LIVE_LOG: OnceLock<LiveLogBuffer> = OnceLock::new();
pub fn get_live_log() -> &'static LiveLogBuffer {
    LIVE_LOG.get_or_init(|| LiveLogBuffer {
        entries: std::sync::Mutex::new(Vec::new()),
    })
}

pub fn log_live(data_dir: &PathBuf, level: LogLevel, module: &str, message: &str) {
    log(data_dir, level, module, message);
    let time = Local::now().format("%Y-%m-%d %H:%M:%S::%3f").to_string();
    get_live_log().push(LogEntry {
        time,
        level: level.as_str().to_lowercase(),
        module: module.to_string(),
        message: message.to_string(),
    });
}

/// 获取实时日志（前端轮询用）
#[tauri::command]
pub fn get_live_logs() -> Vec<LogEntry> {
    get_live_log().drain_all()
}

/// 导出日志命令
#[tauri::command]
pub fn get_logs(data_dir: std::path::PathBuf, date: Option<String>) -> Result<String, String> {
    let log_dir = data_dir.join("logs");
    let date_str = date.unwrap_or_else(|| Local::now().format("%Y-%m-%d").to_string());
    let path = log_dir.join(format!("{}.log", date_str));
    if !path.exists() { return Ok("暂无日志".to_string()); }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}
