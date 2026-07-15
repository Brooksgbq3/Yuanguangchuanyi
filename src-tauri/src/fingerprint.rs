use serde::{Serialize, Deserialize};
use sha2::{Sha256, Digest};
use std::path::PathBuf;
use std::process::Command;
use std::collections::HashMap;

// ============================================================
// 机器指纹校验
// ============================================================

/// 桌面上的指纹文件路径
pub fn get_fingerprint_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join("Desktop/machine_fingerprint.json")
}

/// 机器指纹文件结构（匹配桌面文件的格式）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MachineFingerprint {
    #[serde(rename = "说明")]
    pub note: String,
    #[serde(rename = "生成时间")]
    pub generated_at: String,
    #[serde(rename = "hash算法")]
    pub hash_algo: HashMap<String, String>,
    #[serde(rename = "硬件条目")]
    pub hardware_entries: HardwareEntries,
    #[serde(rename = "整体机器指纹(原始值拼接后hash)")]
    pub overall_fingerprint: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareEntries {
    #[serde(rename = "CPU_ID")]
    pub cpu_id: HardwareItem,
    #[serde(rename = "序列号(System)")]
    pub serial_number: HardwareItem,
    #[serde(rename = "硬件UUID")]
    pub hardware_uuid: HardwareItem,
    #[serde(rename = "网卡MAC地址")]
    pub mac_address: HardwareItem,
    #[serde(rename = "系统信息")]
    pub system_info: HardwareItem,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareItem {
    #[serde(rename = "原始值")]
    pub raw_value: String,
    #[serde(rename = "收集方式")]
    pub collection_method: String,
    pub hash: HashMap<String, String>,
}

/// 在 Mac 上收集硬件信息
fn collect_mac_hardware() -> HashMap<String, HardwareItem> {
    let mut items = HashMap::new();

    // 1. CPU 信息（ARM M3 芯片没有 CPUID，用芯片型号代替）
    let cpu_info = run_cmd("sysctl", &["-n", "machdep.cpu.brand_string"])
        .unwrap_or_else(|| "Apple M3".into());
    let cpu_hash = sha256_hex(&cpu_info);
    items.insert("CPU_ID".into(), HardwareItem {
        raw_value: cpu_info.clone(),
        collection_method: "sysctl machdep.cpu.brand_string".into(),
        hash: { let mut h = HashMap::new(); h.insert("sha256".into(), cpu_hash); h },
    });

    // 2. 序列号
    let serial = run_cmd("system_profiler", &["SPHardwareDataType"])
        .and_then(|s| {
            s.lines().find(|l| l.contains("Serial Number"))
                .and_then(|l| l.split(':').nth(1))
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_else(|| "UNKNOWN".into());
    let serial_hash = sha256_hex(&serial);
    items.insert("序列号(System)".into(), HardwareItem {
        raw_value: serial.clone(),
        collection_method: "system_profiler SPHardwareDataType Serial Number".into(),
        hash: { let mut h = HashMap::new(); h.insert("sha256".into(), serial_hash); h },
    });

    // 3. 硬件 UUID
    let hw_uuid = run_cmd("system_profiler", &["SPHardwareDataType"])
        .and_then(|s| {
            s.lines().find(|l| l.contains("Hardware UUID"))
                .and_then(|l| l.split(':').nth(1))
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_else(|| "UNKNOWN".into());
    let uuid_hash = sha256_hex(&hw_uuid);
    items.insert("硬件UUID".into(), HardwareItem {
        raw_value: hw_uuid.clone(),
        collection_method: "system_profiler SPHardwareDataType Hardware UUID".into(),
        hash: { let mut h = HashMap::new(); h.insert("sha256".into(), uuid_hash); h },
    });

    // 4. MAC 地址
    let mac = run_cmd("ifconfig", &["en0"])
        .and_then(|s| {
            s.lines().find(|l| l.trim().starts_with("ether"))
                .and_then(|l| l.split_whitespace().nth(1))
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_else(|| "UNKNOWN".into());
    let mac_hash = sha256_hex(&mac);
    items.insert("网卡MAC地址".into(), HardwareItem {
        raw_value: mac.clone(),
        collection_method: "ifconfig en0 ether".into(),
        hash: { let mut h = HashMap::new(); h.insert("sha256".into(), mac_hash); h },
    });

    // 5. 系统信息（型号 + OS 版本）
    let model = run_cmd("system_profiler", &["SPHardwareDataType"])
        .and_then(|s| {
            s.lines().find(|l| l.contains("Model Identifier"))
                .and_then(|l| l.split(':').nth(1))
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_else(|| "UNKNOWN".into());
    let os_ver = run_cmd("sw_vers", &["-productVersion"]).unwrap_or_else(|| "UNKNOWN".into());
    let sys_info = format!("{} macOS {}", model, os_ver);
    let sys_hash = sha256_hex(&sys_info);
    items.insert("系统信息".into(), HardwareItem {
        raw_value: sys_info.clone(),
        collection_method: "system_profiler Model Identifier + sw_vers -productVersion".into(),
        hash: { let mut h = HashMap::new(); h.insert("sha256".into(), sys_hash); h },
    });

    items
}

/// 计算 SHA256 的十六进制字符串
pub fn sha256_hex(data: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data.as_bytes());
    hex::encode(hasher.finalize())
}

/// 计算文件内容的 SHA256 哈希（用于图片命名）
pub fn sha256_bytes(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn run_cmd(cmd: &str, args: &[&str]) -> Option<String> {
    Command::new(cmd)
        .args(args)
        .output()
        .ok()
        .and_then(|o| {
            if o.status.success() {
                Some(String::from_utf8_lossy(&o.stdout).trim().to_string())
            } else {
                None
            }
        })
}

/// 校验机器指纹
/// 如果指纹文件不存在，则生成一个并校验通过
/// 如果存在但内容不匹配，返回错误信息
pub fn verify_machine_fingerprint() -> Result<(), String> {
    let fp_path = get_fingerprint_path();

    // 收集本机硬件信息
    let hardware = collect_mac_hardware();
    let raw_values: Vec<&str> = hardware.iter()
        .map(|(_, item)| item.raw_value.as_str())
        .collect();
    let combined = raw_values.join("|");
    let current_overall_hash = sha256_hex(&combined);

    // 如果指纹文件不存在，生成一个
    if !fp_path.exists() {
        let entries = HardwareEntries {
            cpu_id: hardware.get("CPU_ID").cloned().unwrap_or_else(|| HardwareItem {
                raw_value: "UNKNOWN".into(), collection_method: "".into(), hash: HashMap::new(),
            }),
            serial_number: hardware.get("序列号(System)").cloned().unwrap_or_else(|| HardwareItem {
                raw_value: "UNKNOWN".into(), collection_method: "".into(), hash: HashMap::new(),
            }),
            hardware_uuid: hardware.get("硬件UUID").cloned().unwrap_or_else(|| HardwareItem {
                raw_value: "UNKNOWN".into(), collection_method: "".into(), hash: HashMap::new(),
            }),
            mac_address: hardware.get("网卡MAC地址").cloned().unwrap_or_else(|| HardwareItem {
                raw_value: "UNKNOWN".into(), collection_method: "".into(), hash: HashMap::new(),
            }),
            system_info: hardware.get("系统信息").cloned().unwrap_or_else(|| HardwareItem {
                raw_value: "UNKNOWN".into(), collection_method: "".into(), hash: HashMap::new(),
            }),
        };

        let mut overall = HashMap::new();
        overall.insert("sha256".into(), current_overall_hash.clone());

        let fp = MachineFingerprint {
            note: "硬件信息Hash指纹，用于机器身份标识".into(),
            generated_at: chrono::Utc::now().format("%Y-%m-%d %H:%M").to_string(),
            hash_algo: {
                let mut h = HashMap::new();
                h.insert("sha256".into(), "256位, 64字节十六进制".into());
                h
            },
            hardware_entries: entries,
            overall_fingerprint: overall,
        };

        if let Ok(json) = serde_json::to_string_pretty(&fp) {
            let _ = std::fs::write(&fp_path, &json);
            eprintln!("[指纹] 已生成机器指纹文件: {:?}", fp_path);
        }
        return Ok(());
    }

    // 读取现有指纹文件
    let content = std::fs::read_to_string(&fp_path)
        .map_err(|_| format!("无法读取机器指纹文件: {:?}", fp_path))?;

    let stored: MachineFingerprint = serde_json::from_str(&content)
        .map_err(|_| "机器指纹文件格式错误".to_string())?;

    // 比较整体指纹 hash
    let stored_overall = stored.overall_fingerprint.get("sha256")
        .ok_or("指纹文件中缺少整体 sha256 hash".to_string())?;

    if *stored_overall != current_overall_hash {
        return Err(format!(
            "你的电脑未获许可\n\n\
             请联系开发者：郭博全\n\
             电话：18095119500\n\
             邮箱：lxshuiyihan@outlook.com\n\n\
             指纹不匹配\n\
             期望: {}\n\
             当前: {}",
            stored_overall, current_overall_hash
        ));
    }

    eprintln!("[指纹] 机器指纹校验通过");
    Ok(())
}
