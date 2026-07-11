use std::sync::Mutex;
use serde::{Deserialize, Serialize};

/// Server process state tracked by Tauri
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerState {
    pub status: String,               // "stopped" | "starting" | "running" | "paused" | "error"
    pub model_loaded: bool,
    pub current_model: String,
    pub pid: Option<u32>,
    pub port: u16,
    pub uptime_seconds: f64,
    pub generation_count: u32,
    pub avg_generation_time: f64,
}

impl Default for ServerState {
    fn default() -> Self {
        Self {
            status: "stopped".into(),
            model_loaded: false,
            current_model: String::new(),
            pid: None,
            port: 17860,
            uptime_seconds: 0.0,
            generation_count: 0,
            avg_generation_time: 0.0,
        }
    }
}

/// Extended server metrics for monitoring
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerMetrics {
    pub cpu_percent: f64,
    pub memory_mb: f64,
    pub memory_percent: f64,
    pub disk_usage_mb: f64,
    pub uptime_seconds: f64,
    pub generation_count: u32,
    pub avg_generation_time: f64,
    pub last_generation_time: f64,
    pub queue_length: u32,
    pub success_rate: f64,
    pub error_count: u32,
    pub model_loaded: bool,
    pub current_model: String,
    pub model_size_mb: f64,
    pub gpu_name: String,
    pub gpu_memory_mb: f64,
    pub port: u16,
}

impl Default for ServerMetrics {
    fn default() -> Self {
        Self {
            cpu_percent: 0.0,
            memory_mb: 0.0,
            memory_percent: 0.0,
            disk_usage_mb: 0.0,
            uptime_seconds: 0.0,
            generation_count: 0,
            avg_generation_time: 0.0,
            last_generation_time: 0.0,
            queue_length: 0,
            success_rate: 1.0,
            error_count: 0,
            model_loaded: false,
            current_model: String::new(),
            model_size_mb: 0.0,
            gpu_name: String::new(),
            gpu_memory_mb: 0.0,
            port: 17860,
        }
    }
}

/// System-level metrics
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemMetrics {
    pub total_memory_mb: f64,
    pub used_memory_mb: f64,
    pub free_memory_mb: f64,
    pub memory_percent: f64,
    pub total_swap_mb: f64,
    pub used_swap_mb: f64,
    pub cpu_usage_percent: f64,
    pub cpu_count: u32,
    pub disk_free_mb: f64,
    pub disk_total_mb: f64,
    pub process_count: u32,
    pub temperature: f64,
    pub hostname: String,
    pub os_version: String,
    pub python_version: String,
    pub torch_version: String,
    pub launch_time: String,
}

impl Default for SystemMetrics {
    fn default() -> Self {
        Self {
            total_memory_mb: 0.0,
            used_memory_mb: 0.0,
            free_memory_mb: 0.0,
            memory_percent: 0.0,
            total_swap_mb: 0.0,
            used_swap_mb: 0.0,
            cpu_usage_percent: 0.0,
            cpu_count: 0,
            disk_free_mb: 0.0,
            disk_total_mb: 0.0,
            process_count: 0,
            temperature: 0.0,
            hostname: String::new(),
            os_version: String::new(),
            python_version: String::new(),
            torch_version: String::new(),
            launch_time: String::new(),
        }
    }
}

/// Combined full server status
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FullServerStatus {
    pub sd: ServerMetrics,
    pub cosyvoice: ServerMetrics,
    pub system: SystemMetrics,
}

/// Model info from scanning
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub path: String,
    pub name: String,
    pub size_mb: f64,
    pub short_path: String,
}

/// Model scanning result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelList {
    pub models: Vec<ModelInfo>,
    pub current_model: String,
    pub count: usize,
}

/// Server-generation params
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenParams {
    pub steps: u32,
    pub width: u32,
    pub height: u32,
    pub cfg_scale: f64,
    pub negative_prompt: String,
    pub max_concurrent: u32,
    pub max_response_time: u32, // seconds
}

impl Default for GenParams {
    fn default() -> Self {
        Self {
            steps: 20,
            width: 512,
            height: 512,
            cfg_scale: 7.0,
            negative_prompt: "lowres, bad anatomy, bad hands, text, error, extra fingers, fewer fingers".into(),
            max_concurrent: 1,
            max_response_time: 300,
        }
    }
}

/// A process handle stored in AppState (Tauri-managed)
pub struct ServerProcess {
    pub child: Mutex<Option<std::process::Child>>,
}

impl ServerProcess {
    pub fn new() -> Self {
        Self { child: Mutex::new(None) }
    }
}
