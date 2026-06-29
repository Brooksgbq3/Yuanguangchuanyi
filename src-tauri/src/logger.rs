use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use chrono::Local;

/// 日志级别
pub enum LogLevel {
    Info,
    Warn,
    Error,
    Debug,
}

impl LogLevel {
    pub fn as_str(&self) -> &'static str {
        match self { LogLevel::Info => "INFO", LogLevel::Warn => "WARN", LogLevel::Error => "ERROR", LogLevel::Debug => "DEBUG" }
    }
}

/// 写日志
pub fn log(data_dir: &PathBuf, level: LogLevel, module: &str, message: &str) {
    let log_dir = data_dir.join("logs");
    let _ = std::fs::create_dir_all(&log_dir);
    let date = Local::now().format("%Y-%m-%d").to_string();
    let log_file = log_dir.join(format!("{}.log", date));
    let time = Local::now().format("%H:%M:%S%.3f").to_string();
    let line = format!("[{}] [{}] [{}] {}\n", time, level.as_str(), module, message);
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_file) {
        let _ = f.write_all(line.as_bytes());
    }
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
