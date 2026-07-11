use serde::{Deserialize, Serialize};
use sysinfo::{
    CpuRefreshKind, Disks, MemoryRefreshKind, Networks, ProcessRefreshKind,
    ProcessesToUpdate, RefreshKind, System,
};
use tokio::task::spawn_blocking;
use std::path::PathBuf;

/// Thread-local data dir for collect_server_process_info to read server_state
static DATA_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn init_data_dir(dir: PathBuf) {
    let _ = DATA_DIR.set(dir);
}

// ============================================================
// Data Structures
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemMonitorData {
    pub cpu: CpuInfo,
    pub memory: MemoryInfo,
    pub disk: DiskInfo,
    pub network: NetworkInfo,
    pub system: SystemInfo,
    pub gpu: GpuInfo,
    pub sd_server: ServerProcessInfo,
    pub cosyvoice_server: ServerProcessInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CpuInfo {
    pub usage_percent: f64,
    pub cores: u32,
    pub frequency_mhz: f64,
    pub per_core_usage: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryInfo {
    pub total_mb: f64,
    pub used_mb: f64,
    pub percent: f64,
    pub swap_total_mb: f64,
    pub swap_used_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskInfo {
    pub total_gb: f64,
    pub free_gb: f64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkInfo {
    pub received_mb: f64,
    pub transmitted_mb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemInfo {
    pub hostname: String,
    pub os_version: String,
    pub kernel_version: String,
    pub uptime_seconds: u64,
    pub process_count: u32,
    pub python_version: String,
    pub torch_version: String,
    pub launch_time: String,
    pub timezone: String,
    pub ipv4_addresses: Vec<String>,
    pub ipv6_addresses: Vec<String>,
    pub ip_address: String,
    pub mac_address: String,
    pub device_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuInfo {
    pub model: String,
    pub memory_mb: f64,
    pub memory_used_mb: f64,
    pub cores: u32,
    pub is_metal: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerProcessInfo {
    pub pid: Option<u32>,
    pub cpu_percent: f64,
    pub memory_mb: f64,
    pub port: u16,
    pub running: bool,
    pub uptime_seconds: u64,
}

// ============================================================
// Async Collectors — each wrapped in spawn_blocking
// ============================================================

/// Collect CPU info (usage, cores, frequency, per-core)
pub async fn collect_cpu_info() -> CpuInfo {
    spawn_blocking(|| {
        let mut system = System::new_with_specifics(
            RefreshKind::nothing()
                .with_cpu(CpuRefreshKind::everything()),
        );
        // Sysinfo needs a short interval to measure CPU usage delta
        std::thread::sleep(std::time::Duration::from_millis(200));
        system.refresh_cpu_specifics(CpuRefreshKind::everything());

        let cores = system.physical_core_count().unwrap_or(0) as u32;
        let global_usage = system.global_cpu_usage() as f64;
        let frequency_mhz = system
            .cpus()
            .first()
            .map(|c| c.frequency() as f64)
            .unwrap_or(0.0);

        let per_core_usage: Vec<f64> = system
            .cpus()
            .iter()
            .map(|c| c.cpu_usage() as f64)
            .collect();

        CpuInfo {
            usage_percent: global_usage,
            cores,
            frequency_mhz,
            per_core_usage,
        }
    })
    .await
    .unwrap_or_else(|_| CpuInfo {
        usage_percent: 0.0,
        cores: 0,
        frequency_mhz: 0.0,
        per_core_usage: vec![],
    })
}

/// Collect memory info (RAM + swap)
pub async fn collect_memory_info() -> MemoryInfo {
    spawn_blocking(|| {
        let system = System::new_with_specifics(
            RefreshKind::nothing()
                .with_memory(MemoryRefreshKind::everything()),
        );
        // Memory is refreshed on construction with new_with_specifics

        let total_mb = system.total_memory() as f64 / 1024.0; // kB -> MB
        let used_mb = system.used_memory() as f64 / 1024.0;
        let percent = if system.total_memory() > 0 {
            (system.used_memory() as f64 / system.total_memory() as f64) * 100.0
        } else {
            0.0
        };
        let swap_total_mb = system.total_swap() as f64 / 1024.0;
        let swap_used_mb = system.used_swap() as f64 / 1024.0;

        MemoryInfo {
            total_mb,
            used_mb,
            percent,
            swap_total_mb,
            swap_used_mb,
        }
    })
    .await
    .unwrap_or_else(|_| MemoryInfo {
        total_mb: 0.0,
        used_mb: 0.0,
        percent: 0.0,
        swap_total_mb: 0.0,
        swap_used_mb: 0.0,
    })
}

/// Collect disk info (Home partition /)
pub async fn collect_disk_info() -> DiskInfo {
    spawn_blocking(|| {
        let disks = Disks::new_with_refreshed_list();
        // Look for / or /System/Volumes/Data (macOS APFS volume)
        let home_disk = disks
            .iter()
            .find(|d| d.mount_point() == std::path::Path::new("/"))
            .or_else(|| {
                disks
                    .iter()
                    .find(|d| {
                        d.mount_point()
                            == std::path::Path::new("/System/Volumes/Data")
                    })
            })
            .or_else(|| disks.iter().next());

        match home_disk {
            Some(disk) => {
                let total_gb = disk.total_space() as f64 / 1_073_741_824.0; // bytes -> GB
                let free_gb = disk.available_space() as f64 / 1_073_741_824.0;
                let percent = if disk.total_space() > 0 {
                    ((disk.total_space() - disk.available_space()) as f64
                        / disk.total_space() as f64)
                        * 100.0
                } else {
                    0.0
                };
                DiskInfo {
                    total_gb,
                    free_gb,
                    percent,
                }
            }
            None => DiskInfo {
                total_gb: 0.0,
                free_gb: 0.0,
                percent: 0.0,
            },
        }
    })
    .await
    .unwrap_or_else(|_| DiskInfo {
        total_gb: 0.0,
        free_gb: 0.0,
        percent: 0.0,
    })
}

/// Collect network info (received/transmitted bytes)
pub async fn collect_network_info() -> NetworkInfo {
    spawn_blocking(|| {
        let networks = Networks::new_with_refreshed_list();

        let (received, transmitted) = networks
            .iter()
            .fold((0u64, 0u64), |(rx, tx), (_, data)| {
                (rx + data.total_received(), tx + data.total_transmitted())
            });

        NetworkInfo {
            received_mb: received as f64 / 1_048_576.0,
            transmitted_mb: transmitted as f64 / 1_048_576.0,
        }
    })
    .await
    .unwrap_or_else(|_| NetworkInfo {
        received_mb: 0.0,
        transmitted_mb: 0.0,
    })
}

/// Collect system info (hostname, OS, kernel, uptime, processes)
pub async fn collect_system_info() -> SystemInfo {
    spawn_blocking(|| {
        let mut system = System::new_with_specifics(
            RefreshKind::nothing()
                .with_processes(ProcessRefreshKind::nothing()),
        );
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            false,
            ProcessRefreshKind::nothing(),
        );

        let hostname = System::host_name().unwrap_or_else(|| "unknown".into());
        let os_version =
            System::os_version().unwrap_or_else(|| "unknown".into());
        let kernel_version =
            System::kernel_version().unwrap_or_else(|| "unknown".into());
        let uptime_seconds = System::uptime();
        let process_count = system.processes().len() as u32;
        let device_name =
            System::name().unwrap_or_else(|| "unknown".into());

        // Timezone
        let timezone = std::env::var("TZ").unwrap_or_else(|_| {
            // macOS: read /etc/localtime symlink
            std::fs::read_link("/etc/localtime")
                .ok()
                .map(|link| {
                    link.to_string_lossy()
                        .trim_start_matches("/usr/share/zoneinfo/")
                        .to_string()
                })
                .unwrap_or_else(|| "UTC".into())
        });

        // IP & MAC from system_profiler or ifconfig
        let ipv4_addresses = get_all_ipv4_addresses();
        let ipv6_addresses = get_all_ipv6_addresses();
        let ip_address = ipv4_addresses.first().cloned().unwrap_or_else(|| "127.0.0.1".into());
        let mac_address = get_mac_address();

        SystemInfo {
            hostname,
            os_version,
            kernel_version,
            uptime_seconds,
            process_count,
            python_version: String::new(), // filled separately
            torch_version: String::new(),  // filled separately
            launch_time: String::new(),    // filled separately
            timezone,
            ipv4_addresses,
            ipv6_addresses,
            ip_address,
            mac_address,
            device_name,
        }
    })
    .await
    .unwrap_or_else(|_| SystemInfo {
        hostname: "unknown".into(),
        os_version: "unknown".into(),
        kernel_version: "unknown".into(),
        uptime_seconds: 0,
        process_count: 0,
        python_version: String::new(),
        torch_version: String::new(),
        launch_time: String::new(),
        timezone: "UTC".into(),
        ipv4_addresses: vec![],
        ipv6_addresses: vec![],
        ip_address: String::new(),
        mac_address: String::new(),
        device_name: "unknown".into(),
    })
}

/// Collect GPU info via system_profiler (macOS)
pub async fn collect_gpu_info() -> GpuInfo {
    spawn_blocking(|| {
        let output = std::process::Command::new("system_profiler")
            .args(["SPDisplaysDataType", "-json"])
            .output();

        match output {
            Ok(out) if out.status.success() => {
                let stdout = String::from_utf8_lossy(&out.stdout);
                if let Ok(json) =
                    serde_json::from_str::<serde_json::Value>(&stdout)
                {
                    if let Some(displays) =
                        json["SPDisplaysDataType"].as_array()
                    {
                        if let Some(first) = displays.first() {
                            let model = first["sppci_model"]
                                .as_str()
                                .unwrap_or("Unknown GPU")
                                .to_string();
                            let memory_str = first["spdisplays_vram"]
                                .as_str()
                                .unwrap_or("0")
                                .replace(" MB", "");
                            let memory_mb: f64 =
                                memory_str.parse().unwrap_or(0.0);
                            let is_metal = first["spdisplays_metal"]
                                .as_str()
                                .map(|s| s.contains("Supported"))
                                .unwrap_or(false);
                            let cores: u32 = first["spspipestotal"]
                                .as_u64()
                                .unwrap_or(0)
                                as u32;

                            return GpuInfo {
                                model,
                                memory_mb,
                                memory_used_mb: 0.0,
                                cores,
                                is_metal,
                            };
                        }
                    }
                }
                GpuInfo {
                    model: "Unknown".into(),
                    memory_mb: 0.0,
                    memory_used_mb: 0.0,
                    cores: 0,
                    is_metal: false,
                }
            }
            _ => GpuInfo {
                model: "Unknown".into(),
                memory_mb: 0.0,
                memory_used_mb: 0.0,
                cores: 0,
                is_metal: false,
            },
        }
    })
    .await
    .unwrap_or_else(|_| GpuInfo {
        model: "Unknown".into(),
        memory_mb: 0.0,
        memory_used_mb: 0.0,
        cores: 0,
        is_metal: false,
    })
}

/// Collect process info for a specific server process by name
pub async fn collect_server_process_info(
    process_name: &str,
    port: u16,
) -> ServerProcessInfo {
    let name = process_name.to_string();
    spawn_blocking(move || {
        // First, check Tauri-managed server_state from app_data.json
        let managed_state = DATA_DIR.get().and_then(|dir| {
            let path = dir.join("app_data.json");
            std::fs::read_to_string(&path).ok().and_then(|s| {
                let data: serde_json::Value = serde_json::from_str(&s).ok()?;
                let server_state = data.get("server_state")?;
                let status = server_state.get("status")?.as_str()?;
                Some(status.to_string())
            })
        });

        let mut system = System::new_with_specifics(
            RefreshKind::nothing().with_processes(
                ProcessRefreshKind::everything(),
            ),
        );

        // Find the process by name
        let proc_entry = system.processes().iter().find(|(_, p)| {
            p.name().to_string_lossy().contains(&name)
                || p.exe()
                    .map(|e| e.to_string_lossy().contains(&name))
                    .unwrap_or(false)
        })
        .map(|(pid, p)| (*pid, p))
        // If not found by name, try matching by cmdline containing the port
        .or_else(|| {
            let port_str = port.to_string();
            system.processes().iter().find(|(_, p)| {
                p.cmd().iter().any(|arg| {
                    arg.to_string_lossy().contains(&port_str)
                })
            })
            .map(|(pid, p)| (*pid, p))
        });

        match proc_entry {
            Some((_pid, proc)) => {
                let mem_mb = proc.memory() as f64 / 1024.0; // kB -> MB
                let cpu = proc.cpu_usage() as f64;
                let uptime = proc.run_time();
                let running = matches!(
                    proc.status(),
                    sysinfo::ProcessStatus::Run
                        | sysinfo::ProcessStatus::Sleep
                        | sysinfo::ProcessStatus::Idle
                );

                ServerProcessInfo {
                    pid: Some(_pid.as_u32()),
                    cpu_percent: cpu,
                    memory_mb: mem_mb,
                    port,
                    running,
                    uptime_seconds: uptime,
                }
            }
            None => {
                // Process not found by sysinfo — check managed state for status
                let running = match managed_state.as_deref() {
                    Some("running") | Some("starting") => true,
                    _ => false,
                };
                ServerProcessInfo {
                    pid: None,
                    cpu_percent: 0.0,
                    memory_mb: 0.0,
                    port,
                    running,
                    uptime_seconds: 0,
                }
            }
        }
    })
    .await
    .unwrap_or_else(|_| ServerProcessInfo {
        pid: None,
        cpu_percent: 0.0,
        memory_mb: 0.0,
        port,
        running: false,
        uptime_seconds: 0,
    })
}

/// Collect everything — one-shot full system snapshot
pub async fn collect_all() -> SystemMonitorData {
    // Run all collectors concurrently
    let (cpu, memory, disk, network, system, gpu, sd_server, cosyvoice_server) =
        tokio::join!(
            collect_cpu_info(),
            collect_memory_info(),
            collect_disk_info(),
            collect_network_info(),
            collect_system_info(),
            collect_gpu_info(),
            collect_server_process_info("sd_server", 17860),
            collect_server_process_info("cosyvoice", 17861),
        );

    SystemMonitorData {
        cpu,
        memory,
        disk,
        network,
        system,
        gpu,
        sd_server,
        cosyvoice_server,
    }
}

// ============================================================
// Helper: get local IP address
// ============================================================

fn get_all_ipv4_addresses() -> Vec<String> {
    let mut addrs = Vec::new();
    // Parse ifconfig for all non-loopback interfaces
    if let Ok(output) = std::process::Command::new("ifconfig")
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut current_iface = String::new();
        for line in stdout.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(" ") {
                continue;
            }
            if !trimmed.starts_with('\t') && !trimmed.starts_with(' ') && trimmed.contains(":") && !trimmed.starts_with("inet") {
                current_iface = trimmed.split(':').next().unwrap_or("").to_string();
            }
            if current_iface == "lo0" || current_iface == "lo" {
                continue;
            }
            if trimmed.starts_with("inet ") {
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if parts.len() >= 2 {
                    let ip = parts[1].to_string();
                    if !addrs.contains(&ip) {
                        addrs.push(ip);
                    }
                }
            }
        }
    }
    // Fallback
    if addrs.is_empty() {
        if let Ok(output) = std::process::Command::new("ipconfig")
            .args(["getifaddr", "en0"])
            .output()
        {
            if output.status.success() {
                let addr = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !addr.is_empty() && !addrs.contains(&addr) {
                    addrs.push(addr);
                }
            }
        }
    }
    if addrs.is_empty() {
        addrs.push("127.0.0.1".into());
    }
    addrs
}

fn get_all_ipv6_addresses() -> Vec<String> {
    // Only include ::1 (localhost). All other IPv6 addresses (link-local fe80::,
    // public 2001::, 240e::, etc.) are excluded since LAN communication uses IPv4.
    // This avoids cluttering the dashboard with irrelevant addresses.
    let mut addrs = Vec::new();
    if let Ok(output) = std::process::Command::new("ifconfig")
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut current_iface = String::new();
        for line in stdout.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if !trimmed.starts_with('\t') && !trimmed.starts_with(' ') && trimmed.contains(":") && !trimmed.starts_with("inet") {
                current_iface = trimmed.split(':').next().unwrap_or("").to_string();
            }
            // Only collect ::1 from loopback interface, skip all others entirely
            if current_iface == "lo0" || current_iface == "lo" {
                if trimmed.starts_with("inet6 ") {
                    let parts: Vec<&str> = trimmed.split_whitespace().collect();
                    if parts.len() >= 2 {
                        let ip = parts[1].to_string();
                        if ip == "::1" && !addrs.contains(&ip) {
                            addrs.push(ip);
                        }
                    }
                }
                continue;
            }
        }
    }
    addrs
}

fn get_mac_address() -> String {
    if let Ok(output) = std::process::Command::new("ifconfig")
        .arg("en0")
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            let line = line.trim();
            if line.starts_with("ether ") {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2 {
                    return parts[1].to_string();
                }
            }
        }
    }
    String::new()
}
