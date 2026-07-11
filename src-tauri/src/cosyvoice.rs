use std::sync::Mutex;
use serde::{Deserialize, Serialize};

/// CosyVoice server state tracked by Tauri
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosyVoiceState {
    pub status: String,  // "stopped" | "starting" | "running" | "error"
    pub pid: Option<u32>,
    pub port: u16,
}

impl Default for CosyVoiceState {
    fn default() -> Self {
        Self {
            status: "stopped".into(),
            pid: None,
            port: 17861,
        }
    }
}

/// Voice option from CosyVoice
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosyVoiceInfo {
    pub id: String,
    pub label: String,
}

/// Result of cosyvoice check
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CosyVoiceCheckResult {
    pub installed: bool,
    pub version: String,
}

/// A process handle stored in AppState (Tauri-managed)
pub struct CosyVoiceProcess {
    pub child: Mutex<Option<std::process::Child>>,
}

impl CosyVoiceProcess {
    pub fn new() -> Self {
        Self { child: Mutex::new(None) }
    }
}
