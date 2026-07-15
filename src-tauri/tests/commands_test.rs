use app_lib::data::AppData;
use app_lib::AppState;
use app_lib::commands;
use app_lib::project::Project;
use app_lib::db;

// ============================================================
// Helper: create a temporary AppState for testing
// ============================================================
fn create_test_state() -> (tempfile::TempDir, AppState) {
    let tmp_dir = tempfile::TempDir::new().unwrap();
    let state = AppState {
        data_dir: tmp_dir.path().to_path_buf(),
    };
    (tmp_dir, state)
}

/// Directly write AppData to the state's data_dir
fn write_data(state: &AppState, data: &AppData) {
    let path = state.data_dir.join("app_data.json");
    let json = serde_json::to_string_pretty(data).unwrap();
    std::fs::write(&path, json).unwrap();
}

/// Directly read AppData from the state's data_dir
fn read_data(state: &AppState) -> AppData {
    let path = state.data_dir.join("app_data.json");
    if path.exists() {
        let content = std::fs::read_to_string(&path).unwrap_or_default();
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        AppData::default()
    }
}

// ============================================================
// Tests for settings (get_setting / save_setting)
// ============================================================
#[test]
fn test_settings_read_write() {
    let (_tmp, state) = create_test_state();

    // Initially empty
    let val = app_lib::commands::get_setting_inner(&state, "theme".into());
    assert_eq!(val.unwrap(), "");

    // Write a value
    let result = app_lib::commands::save_setting_inner(&state, "theme".into(), "dark".into());
    assert!(result.is_ok());

    // Read it back
    let val = app_lib::commands::get_setting_inner(&state, "theme".into());
    assert_eq!(val.unwrap(), "dark");

    // Overwrite
    app_lib::commands::save_setting_inner(&state, "theme".into(), "light".into()).unwrap();
    let val = app_lib::commands::get_setting_inner(&state, "theme".into());
    assert_eq!(val.unwrap(), "light");

    // Multiple keys
    app_lib::commands::save_setting_inner(&state, "lang".into(), "zh".into()).unwrap();
    let val = app_lib::commands::get_setting_inner(&state, "lang".into());
    assert_eq!(val.unwrap(), "zh");
}

// ============================================================
// Tests for list_projects
// ============================================================
#[test]
fn test_list_projects_empty() {
    let (_tmp, state) = create_test_state();
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert!(projects.is_empty());
}

#[test]
fn test_list_projects_with_data() {
    let (_tmp, state) = create_test_state();
    let mut data = AppData::default();
    let p = Project::new("Test Project".into(), "/tmp/test_proj".into());
    data.projects.push(p);
    write_data(&state, &data);

    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].name, "Test Project");
}

// ============================================================
// Tests for create_project (with cleanup)
// ============================================================
#[test]
fn test_create_project_roundtrip() {
    let (_tmp, state) = create_test_state();

    // Set projects_dir first
    let proj_dir = "/tmp/ygcy_test_projects";
    std::fs::create_dir_all(proj_dir).ok();
    app_lib::commands::save_setting_inner(&state, "projects_dir".into(), proj_dir.into()).unwrap();

    // Create a project
    let project = app_lib::commands::create_project_inner(&state, "测试项目".into()).unwrap();
    assert_eq!(project.name, "测试项目");
    assert!(!project.id.is_empty());

    // Verify it appears in list
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].id, project.id);

    // Verify directory was created
    if let Some(dir) = &project.project_dir {
        assert!(std::path::Path::new(dir).exists());
        assert!(std::path::Path::new(dir).join("images").exists());
        assert!(std::path::Path::new(dir).join("audio").exists());
    }

    // Cleanup: delete the project
    app_lib::commands::delete_project_inner(&state, project.id.clone()).unwrap();
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert!(projects.is_empty());
}

// ============================================================
// Tests for read_text_file
// ============================================================
#[test]
fn test_read_text_file() {
    let tmp_file = "/tmp/ygcy_test_readme.txt";
    std::fs::write(tmp_file, "Hello, 愿光传意!").unwrap();

    let result = commands::read_text_file(tmp_file.into());
    assert!(result.is_ok());
    assert_eq!(result.unwrap(), "Hello, 愿光传意!");

    // Non-existent file
    let result = commands::read_text_file("/tmp/nonexistent.txt".into());
    assert!(result.is_err());

    // Cleanup
    std::fs::remove_file(tmp_file).ok();
}

// ============================================================
// Tests for read_image_as_base64
// ============================================================
#[test]
fn test_read_image_as_base64_png() {
    // Create a minimal 1x1 PNG
    let png_bytes = create_minimal_png();
    let path = "/tmp/ygcy_test_image.png";
    std::fs::write(path, &png_bytes).unwrap();

    let result = commands::read_image_as_base64(path.into());
    assert!(result.is_ok());
    let data_url = result.unwrap();
    assert!(data_url.starts_with("data:image/png;base64,"));

    // Verify it's valid base64 after the prefix
    let b64_part = &data_url["data:image/png;base64,".len()..];
    use base64::Engine;
    let decoded = base64::engine::general_purpose::STANDARD.decode(b64_part);
    assert!(decoded.is_ok());
    assert_eq!(decoded.unwrap().len(), png_bytes.len());

    std::fs::remove_file(path).ok();
}

#[test]
fn test_read_image_as_base64_nonexistent() {
    let result = commands::read_image_as_base64("/tmp/ygcy_nonexistent.png".into());
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("读取文件失败"));
}

// ============================================================
// Tests for save_base64_file
// ============================================================
#[test]
fn test_save_base64_file() {
    use base64::Engine;
    let original_data = "Hello, 愿光传意 base64 test!";
    let b64 = base64::engine::general_purpose::STANDARD.encode(original_data.as_bytes());

    let output_path = "/tmp/ygcy_test_output.bin";
    let result = commands::save_base64_file(output_path.into(), b64);
    assert!(result.is_ok());

    // Verify file was written correctly
    let saved = std::fs::read(output_path).unwrap();
    assert_eq!(saved, original_data.as_bytes());

    std::fs::remove_file(output_path).ok();
}

#[test]
fn test_save_base64_file_invalid() {
    let result = commands::save_base64_file("/tmp/ygcy_test_bad.bin".into(), "not-valid-base64!!".into());
    assert!(result.is_err());
    assert!(result.unwrap_err().contains("base64"));
}

// ============================================================
// Tests for list_stories / create_story
// ============================================================
#[test]
fn test_list_stories_empty() {
    let (_tmp, state) = create_test_state();
    let stories = app_lib::commands::list_stories_inner(&state).unwrap();
    assert!(stories.is_empty());
}

#[test]
fn test_create_story_roundtrip() {
    let (_tmp, state) = create_test_state();

    // Create a story
    let story = app_lib::commands::create_story_inner(
        &state,
        "测试故事".into(),
        Some("作者".into()),
        "有一个美丽的故事...".into(),
        "novel".into(),
    ).unwrap();
    assert_eq!(story.title, "测试故事");

    // List stories
    let stories = app_lib::commands::list_stories_inner(&state).unwrap();
    assert_eq!(stories.len(), 1);
    assert_eq!(stories[0].id, story.id);

    // Create another story
    let story2 = app_lib::commands::create_story_inner(
        &state,
        "第二个故事".into(),
        None,
        "内容...".into(),
        "first_person".into(),
    ).unwrap();
    assert_eq!(story2.title, "第二个故事");

    let stories = app_lib::commands::list_stories_inner(&state).unwrap();
    assert_eq!(stories.len(), 2);
}

#[test]
fn test_delete_story() {
    let (_tmp, state) = create_test_state();
    let story = app_lib::commands::create_story_inner(
        &state,
        "待删除故事".into(),
        None,
        "内容".into(),
        "novel".into(),
    ).unwrap();

    // Delete it
    app_lib::commands::delete_story_inner(&state, story.id.clone()).unwrap();

    // Verify it's gone
    let stories = app_lib::commands::list_stories_inner(&state).unwrap();
    assert!(stories.is_empty());
}

// ============================================================
// Tests for save_story / get_story
// ============================================================
#[test]
fn test_save_and_get_story() {
    let (_tmp, state) = create_test_state();
    let mut story = app_lib::commands::create_story_inner(
        &state,
        "原故事".into(),
        None,
        "原始内容".into(),
        "novel".into(),
    ).unwrap();

    // Modify title
    story.title = "修改后的故事".into();
    app_lib::commands::save_story_inner(&state, story.clone()).unwrap();

    // Fetch it back
    let fetched = app_lib::commands::get_story_inner(&state, story.id.clone()).unwrap();
    assert_eq!(fetched.title, "修改后的故事");
}

// ============================================================
// Tests for project CRUD
// ============================================================
#[test]
fn test_get_project() {
    let (_tmp, state) = create_test_state();

    // Non-existent
    let result = app_lib::commands::get_project_inner(&state, "nonexistent".into());
    assert!(result.is_err());

    // Create and get
    app_lib::commands::save_setting_inner(&state, "projects_dir".into(), "/tmp/ygcy_test_projects".into()).unwrap();
    let project = app_lib::commands::create_project_inner(&state, "查找项目".into()).unwrap();

    let fetched = app_lib::commands::get_project_inner(&state, project.id.clone()).unwrap();
    assert_eq!(fetched.name, "查找项目");
}

// ============================================================
// Test SRT parsing (pure function)
// ============================================================
#[test]
fn test_parse_srt() {
    // Access the parse_srt function via the module it's in
    let srt_input = "1\n00:00:01,000 --> 00:00:04,000\nHello world\n\n2\n00:00:05,000 --> 00:00:08,000\nSecond subtitle\n";
    let entries = app_lib::commands::parse_srt_for_test(srt_input);
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].index, 1);
    assert_eq!(entries[0].start, "00:00:01,000");
    assert_eq!(entries[0].text, "Hello world");
    assert_eq!(entries[1].index, 2);
    assert_eq!(entries[1].text, "Second subtitle");
}

// ============================================================
// Tests for API keys
// ============================================================
#[test]
fn test_api_keys_crud() {
    let (_tmp, state) = create_test_state();

    // Initially empty
    let keys = app_lib::commands::list_api_keys_inner(&state).unwrap();
    assert!(keys.is_empty());

    // Save a key
    app_lib::commands::save_api_key_inner(&state, "openai".into(), "sk-test123".into()).unwrap();
    let keys = app_lib::commands::list_api_keys_inner(&state).unwrap();
    assert_eq!(keys.len(), 1);
    assert_eq!(keys[0], ("openai".to_string(), "sk-test123".to_string()));

    // Update
    app_lib::commands::save_api_key_inner(&state, "openai".into(), "sk-updated".into()).unwrap();
    let keys = app_lib::commands::list_api_keys_inner(&state).unwrap();
    assert_eq!(keys[0].1, "sk-updated");

    // Delete
    app_lib::commands::delete_api_key_inner(&state, "openai".into()).unwrap();
    let keys = app_lib::commands::list_api_keys_inner(&state).unwrap();
    assert!(keys.is_empty());
}

// ============================================================
// Tests for trash
// ============================================================
#[test]
fn test_trash_operations() {
    let (_tmp, state) = create_test_state();

    // Initially empty
    let trash = app_lib::commands::list_trash_inner(&state).unwrap();
    assert!(trash.is_empty());

    // Create a project then delete it (should go to trash)
    app_lib::commands::save_setting_inner(&state, "projects_dir".into(), "/tmp/ygcy_test_trash".into()).unwrap();
    let project = app_lib::commands::create_project_inner(&state, "待删除".into()).unwrap();
    app_lib::commands::delete_project_inner(&state, project.id.clone()).unwrap();

    // Should be in trash
    let trash = app_lib::commands::list_trash_inner(&state).unwrap();
    assert_eq!(trash.len(), 1);
    assert_eq!(trash[0].item_type, "project");

    // Restore from trash
    app_lib::commands::restore_from_trash_inner(&state, trash[0].id.clone()).unwrap();
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].id, project.id);
}

// ============================================================
// Tests for LanServerInfo serialization/deserialization
// ============================================================
#[test]
fn test_discovery_lan() {
    use app_lib::discovery::LanServerInfo;

    let info = LanServerInfo {
        ip: "192.168.1.100".into(),
        port: 17860,
        name: "测试服务器".into(),
        version: "0.1.0".into(),
    };

    // Serialize
    let json = serde_json::to_string(&info).unwrap();
    assert!(json.contains("192.168.1.100"));
    assert!(json.contains("17860"));
    assert!(json.contains("测试服务器"));

    // Deserialize
    let deserialized: LanServerInfo = serde_json::from_str(&json).unwrap();
    assert_eq!(deserialized.ip, "192.168.1.100");
    assert_eq!(deserialized.port, 17860);
    assert_eq!(deserialized.name, "测试服务器");
    assert_eq!(deserialized.version, "0.1.0");
}

// ============================================================
// Tests for CosyVoiceState default values
// ============================================================
#[test]
fn test_cosyvoice_state() {
    use app_lib::cosyvoice::CosyVoiceState;

    let state = CosyVoiceState::default();
    assert_eq!(state.status, "stopped");
    assert_eq!(state.pid, None);
    assert_eq!(state.port, 17861);
}

// ============================================================
// Tests for ServerState and ServerMetrics default values
// ============================================================
#[test]
fn test_server_state() {
    use app_lib::server::ServerState;

    let state = ServerState::default();
    assert_eq!(state.status, "stopped");
    assert!(!state.model_loaded);
    assert_eq!(state.current_model, "");
    assert_eq!(state.pid, None);
    assert_eq!(state.port, 17860);
    assert_eq!(state.uptime_seconds, 0.0);
    assert_eq!(state.generation_count, 0);
    assert_eq!(state.avg_generation_time, 0.0);
}

#[test]
fn test_server_metrics() {
    use app_lib::server::ServerMetrics;

    let metrics = ServerMetrics::default();
    assert_eq!(metrics.cpu_percent, 0.0);
    assert_eq!(metrics.memory_mb, 0.0);
    assert_eq!(metrics.port, 17860);
    assert_eq!(metrics.generation_count, 0);
    assert_eq!(metrics.success_rate, 1.0);
    assert_eq!(metrics.error_count, 0);
    assert!(!metrics.model_loaded);
    assert_eq!(metrics.current_model, "");
}

// ============================================================
// Tests for SystemMonitorData structure
// ============================================================
#[test]
fn test_monitor_data() {
    use app_lib::monitor::{
        SystemMonitorData, CpuInfo, MemoryInfo, DiskInfo, NetworkInfo,
        SystemInfo, GpuInfo, ServerProcessInfo,
    };

    let data = SystemMonitorData {
        cpu: CpuInfo {
            usage_percent: 45.5,
            cores: 8,
            frequency_mhz: 2400.0,
            per_core_usage: vec![50.0, 45.0, 40.0, 35.0, 30.0, 25.0, 20.0, 15.0],
        },
        memory: MemoryInfo {
            total_mb: 16384.0,
            used_mb: 8192.0,
            percent: 50.0,
            swap_total_mb: 2048.0,
            swap_used_mb: 512.0,
        },
        disk: DiskInfo {
            total_gb: 512.0,
            free_gb: 256.0,
            percent: 50.0,
        },
        network: NetworkInfo {
            received_mb: 1024.0,
            transmitted_mb: 512.0,
        },
        system: SystemInfo {
            hostname: "test-host".into(),
            os_version: "macOS 14.0".into(),
            kernel_version: "23.0.0".into(),
            uptime_seconds: 3600,
            process_count: 128,
            python_version: "3.11".into(),
            torch_version: "2.0.0".into(),
            launch_time: "2024-01-01T00:00:00Z".into(),
            timezone: "Asia/Shanghai".into(),
            ipv4_addresses: vec!["192.168.1.1".into()],
            ipv6_addresses: vec![],
            ip_address: "192.168.1.1".into(),
            mac_address: "00:11:22:33:44:55".into(),
            device_name: "MacBook Pro".into(),
        },
        gpu: GpuInfo {
            model: "Apple M1".into(),
            memory_mb: 8192.0,
            memory_used_mb: 2048.0,
            cores: 8,
            is_metal: true,
        },
        sd_server: ServerProcessInfo {
            pid: Some(12345),
            cpu_percent: 10.0,
            memory_mb: 512.0,
            port: 17860,
            running: true,
            uptime_seconds: 300,
        },
        cosyvoice_server: ServerProcessInfo {
            pid: Some(12346),
            cpu_percent: 5.0,
            memory_mb: 256.0,
            port: 17861,
            running: true,
            uptime_seconds: 150,
        },
    };

    // Verify serialization roundtrip
    let json = serde_json::to_string(&data).unwrap();
    assert!(json.contains("test-host"));
    assert!(json.contains("192.168.1.1"));
    assert!(json.contains("Apple M1"));
    assert!(json.contains("17860"));

    let deserialized: SystemMonitorData = serde_json::from_str(&json).unwrap();
    assert_eq!(deserialized.system.hostname, "test-host");
    assert_eq!(deserialized.cpu.cores, 8);
    assert_eq!(deserialized.memory.total_mb, 16384.0);
    assert_eq!(deserialized.disk.total_gb, 512.0);
    assert_eq!(deserialized.gpu.model, "Apple M1");
    assert_eq!(deserialized.sd_server.port, 17860);
    assert_eq!(deserialized.cosyvoice_server.port, 17861);
}

// ============================================================
// Tests for copy_project behavior (by manipulating AppData directly)
// ============================================================
#[test]
fn test_copy_project() {
    let (_tmp, state) = create_test_state();

    // Create an original project with data
    let proj_dir = "/tmp/ygcy_test_copy_project";
    std::fs::create_dir_all(proj_dir).ok();
    app_lib::commands::save_setting_inner(&state, "projects_dir".into(), proj_dir.into()).unwrap();
    let original = app_lib::commands::create_project_inner(&state, "原始项目".into()).unwrap();
    let original_id = original.id.clone();

    // Simulate copy_project logic using AppData
    let mut data = read_data(&state);
    let original = data.projects.iter().find(|p| p.id == original_id).cloned().unwrap();

    // Create a copy with new ID
    let mut copy = original.clone();
    let new_id = uuid::Uuid::new_v4().to_string();
    copy.id = new_id.clone();
    copy.name = "原始项目(副本)".into();
    copy.created_at = chrono::Utc::now().to_rfc3339();
    copy.updated_at = chrono::Utc::now().to_rfc3339();

    // Set a new project_dir for the copy
    let copy_dir = format!("{}_{}", &copy.name, &new_id[..8]);
    let copy_path = std::path::Path::new(proj_dir).join(&copy_dir);
    copy.project_dir = Some(copy_path.to_string_lossy().to_string());

    data.projects.push(copy.clone());
    write_data(&state, &data);

    // Verify copy is in the list
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    assert_eq!(projects.len(), 2);

    // Find the copy
    let found_copy = projects.iter().find(|p| p.id == new_id).unwrap();
    assert_eq!(found_copy.name, "原始项目(副本)");
    assert_ne!(found_copy.id, original_id);

    // Clean up
    std::fs::remove_dir_all(proj_dir).ok();
}

// ============================================================
// Tests for rename_project behavior (by manipulating AppData directly)
// ============================================================
#[test]
fn test_rename_project() {
    let (_tmp, state) = create_test_state();

    // Create a project
    let proj_dir = "/tmp/ygcy_test_rename_project";
    std::fs::create_dir_all(proj_dir).ok();
    app_lib::commands::save_setting_inner(&state, "projects_dir".into(), proj_dir.into()).unwrap();
    let project = app_lib::commands::create_project_inner(&state, "旧名称".into()).unwrap();
    let project_id = project.id.clone();

    // Simulate rename_project logic
    let mut data = read_data(&state);
    let proj = data.projects.iter_mut().find(|p| p.id == project_id).unwrap();
    proj.name = "新名称".into();
    proj.updated_at = chrono::Utc::now().to_rfc3339();

    // Update project_dir if it exists
    if let Some(ref dir) = proj.project_dir.clone() {
        let old_path = std::path::Path::new(dir);
        if old_path.exists() {
            let parent = old_path.parent().unwrap_or(std::path::Path::new("."));
            let new_dir_name = format!("{}_{}", "新名称", &proj.id[..8]);
            let new_path = parent.join(&new_dir_name);
            if old_path != new_path {
                std::fs::rename(old_path, &new_path).ok();
            }
            proj.project_dir = Some(new_path.to_string_lossy().to_string());
        }
    }

    write_data(&state, &data);

    // Verify renamed
    let projects = app_lib::commands::list_projects_inner(&state).unwrap();
    let renamed = projects.iter().find(|p| p.id == project_id).unwrap();
    assert_eq!(renamed.name, "新名称");

    // Clean up
    std::fs::remove_dir_all(proj_dir).ok();
}

// ============================================================
// Tests for style preset operations (save/delete via JSON file)
// ============================================================
#[test]
fn test_style_preset_ops() {
    // Create a temporary mj_suffixes.json file
    let tmp_dir = tempfile::TempDir::new().unwrap();
    let mj_path = tmp_dir.path().join("mj_suffixes.json");

    let initial_json = serde_json::json!({
        "suffixes": {
            "default": {
                "绘图模型": "midjourney",
                "版本": "v6",
                "风格提示词": "default style"
            }
        },
        "current_model": "midjourney"
    });

    std::fs::write(&mj_path, serde_json::to_string_pretty(&initial_json).unwrap()).unwrap();

    // Test: read and parse the file
    let content = std::fs::read_to_string(&mj_path).unwrap();
    let mut root: serde_json::Value = serde_json::from_str(&content).unwrap();
    let suffixes = root.get_mut("suffixes").and_then(|s| s.as_object_mut()).unwrap();

    // Add a new preset
    let new_preset = serde_json::json!({
        "绘图模型": "midjourney",
        "版本": "v6",
        "风格提示词": "cinematic lighting --ar 16:9"
    });
    suffixes.insert("cinematic".into(), new_preset.clone());

    // Write back
    std::fs::write(&mj_path, serde_json::to_string_pretty(&root).unwrap()).unwrap();

    // Read back and verify
    let content = std::fs::read_to_string(&mj_path).unwrap();
    let root: serde_json::Value = serde_json::from_str(&content).unwrap();
    let suffixes = root.get("suffixes").and_then(|s| s.as_object()).unwrap();
    assert!(suffixes.contains_key("cinematic"));
    assert!(suffixes.contains_key("default"));

    // Delete the preset
    let content = std::fs::read_to_string(&mj_path).unwrap();
    let mut root: serde_json::Value = serde_json::from_str(&content).unwrap();
    let suffixes = root.get_mut("suffixes").and_then(|s| s.as_object_mut()).unwrap();
    suffixes.remove("cinematic");

    std::fs::write(&mj_path, serde_json::to_string_pretty(&root).unwrap()).unwrap();

    // Verify deletion
    let content = std::fs::read_to_string(&mj_path).unwrap();
    let root: serde_json::Value = serde_json::from_str(&content).unwrap();
    let suffixes = root.get("suffixes").and_then(|s| s.as_object()).unwrap();
    assert!(!suffixes.contains_key("cinematic"));
    assert!(suffixes.contains_key("default"));
}

// ============================================================
// Test: load_style_presets (from the built-in assets)
// ============================================================
#[test]
fn test_load_style_presets() {
    use app_lib::api::storyboard::load_style_presets;

    let presets = load_style_presets();
    // The built-in mj_suffixes.json should have at least some presets
    assert!(!presets.is_empty(), "Should have at least one style preset from built-in assets");

    // Each preset should have a name
    for preset in &presets {
        assert!(!preset.name.is_empty(), "Each preset should have a name");
    }

    // Verify serialization
    let json = serde_json::to_string(&presets).unwrap();
    assert!(json.contains("name"));
}

// ============================================================
// Helper: Create a minimal valid PNG file
// ============================================================
fn create_minimal_png() -> Vec<u8> {
    // Minimal PNG: 1x1 pixel red
    let mut bytes = Vec::new();
    // PNG signature
    bytes.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    // IHDR chunk
    let ihdr_data = vec![
        0, 0, 0, 1, // width = 1
        0, 0, 0, 1, // height = 1
        8, // bit depth
        2, // color type (RGB)
        0, 0, 0, // compression, filter, interlace
    ];
    append_chunk(&mut bytes, b"IHDR", &ihdr_data);
    // IDAT chunk (raw image data: red pixel)
    let filter_byte = vec![0]; // no filter
    let pixel = vec![255, 0, 0]; // RGB red
    let mut raw = filter_byte;
    raw.extend_from_slice(&pixel);
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(&raw).unwrap();
    let compressed = encoder.finish().unwrap();
    append_chunk(&mut bytes, b"IDAT", &compressed);
    // IEND chunk
    append_chunk(&mut bytes, b"IEND", &[]);
    bytes
}

fn append_chunk(data: &mut Vec<u8>, chunk_type: &[u8], chunk_data: &[u8]) {
    let length = chunk_data.len() as u32;
    data.extend_from_slice(&length.to_be_bytes());
    data.extend_from_slice(chunk_type);
    data.extend_from_slice(chunk_data);
    // CRC32 over type + data
    let mut crc_data = Vec::new();
    crc_data.extend_from_slice(chunk_type);
    crc_data.extend_from_slice(chunk_data);
    use crc32fast::Hasher;
    let mut hasher = Hasher::new();
    hasher.update(&crc_data);
    data.extend_from_slice(&hasher.finalize().to_be_bytes());
}

// ============================================================
// 持久化测试：模拟切换页面（从文件重读）
// ============================================================

/// 测试图片数据在 SQLite 中持久化后读取
#[test]
fn test_image_persistence() {
    let (_tmp, state) = create_test_state();
    use app_lib::db::Database;
    use app_lib::db::ImageResult;
    let db = Database::open(&state.data_dir).unwrap();

    // 1. 插入图片记录
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let png_bytes = create_minimal_png();

    // 写图片文件
    let images_dir = state.data_dir.join("saved_images");
    std::fs::create_dir_all(&images_dir).unwrap();
    let file_path = images_dir.join("test_0001.png");
    std::fs::write(&file_path, &png_bytes).unwrap();

    let record = ImageResult {
        id: 0,
        task_id: None,
        prompt: "test prompt".into(),
        params_json: None,
        file_path: file_path.to_string_lossy().to_string(),
        file_size: Some(png_bytes.len() as i64),
        created_at: now,
    };
    let inserted_id = db::insert_image_record(&db, &record).unwrap();
    assert!(inserted_id > 0);

    // 2. 模拟切换页面（新建连接重读）
    let db2 = Database::open(&state.data_dir).unwrap();
    let records = db::list_image_records(&db2, 100, 0).unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].prompt, "test prompt");
    assert_eq!(records[0].id, inserted_id);

    // 3. 验证图片文件还在
    assert!(std::path::Path::new(&records[0].file_path).exists());
}

/// 测试故事+分镜数据持久化
#[test]
fn test_storyboard_data_persistence() {
    use app_lib::api::storyboard::{Scene, SceneStatus, Story, StoryMode};
    let (_tmp, state) = create_test_state();
    let data_dir = &state.data_dir;

    // 1. 创建故事
    let story = Story::new("测试故事".into(), None, "内容".into(), StoryMode::ThirdPerson);
    let mut d: crate::AppData = serde_json::from_str("{}").unwrap_or_default();
    d.stories.push(story.clone());
    {
        let path = data_dir.join("app_data.json");
        let json = serde_json::to_string_pretty(&d).unwrap();
        std::fs::write(&path, &json).unwrap();
    }

    // 2. 添加分镜场景
    let scenes = vec![Scene {
        id: "s1".into(),
        scene_number: 1,
        chapter: 1,
        title: Some("第一幕".into()),
        content: "开场内容".into(),
        prompt: "a test scene".into(),
        original_prompt: String::new(),
        characters: vec![],
        narrator_text: None,
        dialogue: vec![],
        style: None,
        image_path: None,
        subtitles: None,
        subtitles_formatted: None,
        status: SceneStatus::Done,
    }];

    // 通过 app_data.json 直接写入（模拟 save_story_scenes）
    let mut d: crate::AppData = {
        let path = data_dir.join("app_data.json");
        let content = std::fs::read_to_string(&path).unwrap_or_default();
        serde_json::from_str(&content).unwrap_or_default()
    };
    if let Some(s) = d.stories.iter_mut().find(|s| s.id == story.id) {
        s.scenes = scenes;
    }
    {
        let path = data_dir.join("app_data.json");
        let json = serde_json::to_string_pretty(&d).unwrap();
        std::fs::write(&path, &json).unwrap();
    }

    // 3. 模拟切换页面——重读文件
    let reloaded: crate::AppData = {
        let path = data_dir.join("app_data.json");
        let content = std::fs::read_to_string(&path).unwrap();
        serde_json::from_str(&content).unwrap()
    };
    let reloaded_story = reloaded.stories.iter().find(|s| s.id == story.id).unwrap();
    assert_eq!(reloaded_story.scenes.len(), 1);
    assert_eq!(reloaded_story.scenes[0].title, Some("第一幕".into()));
}

/// 测试故事数据在"切换页面"后是否保留
#[test]
fn test_story_persistence_on_page_switch() {
    use app_lib::api::storyboard::{Story, StoryMode};
    let (_tmp, state) = create_test_state();
    let data_dir = &state.data_dir;

    // 1. 创建故事
    let story = Story::new("小说标题".into(), Some("作者".into()), "第一章 内容...".into(), StoryMode::Novel);
    let mut d: crate::AppData = serde_json::from_str("{}").unwrap_or_default();
    d.stories.push(story);
    {
        let path = data_dir.join("app_data.json");
        let json = serde_json::to_string_pretty(&d).unwrap();
        std::fs::write(&path, &json).unwrap();
    }

    // 2. 模拟切换到其他页面（重读文件）
    let reloaded: crate::AppData = {
        let path = data_dir.join("app_data.json");
        let content = std::fs::read_to_string(&path).unwrap();
        serde_json::from_str(&content).unwrap()
    };
    assert_eq!(reloaded.stories.len(), 1);
    assert_eq!(reloaded.stories[0].title, "小说标题");
}

/// 测试批量持久化：写入多项数据后切换页面所有数据都保留
#[test]
fn test_multi_data_persistence() {
    use app_lib::api::storyboard::{Scene, SceneStatus, Story, StoryMode};
    use app_lib::db::{self, Database, ImageResult};

    let (_tmp, state) = create_test_state();
    let data_dir = &state.data_dir;
    let db = Database::open(data_dir).unwrap();

    // 1. 创建故事 + 分镜
    let story = Story::new("长篇小说".into(), None, "内容...".into(), StoryMode::Novel);
    let scenes = vec![
        Scene {
            id: "s1".into(), scene_number: 1, chapter: 1,
            title: Some("开场".into()), content: "开场".into(),
            prompt: "opening".into(), original_prompt: String::new(),
            characters: vec![], narrator_text: None, dialogue: vec![],
            style: None, image_path: None,
            subtitles: None, subtitles_formatted: None,
            status: SceneStatus::Done,
        },
        Scene {
            id: "s2".into(), scene_number: 2, chapter: 1,
            title: Some("高潮".into()), content: "高潮".into(),
            prompt: "climax".into(), original_prompt: String::new(),
            characters: vec![], narrator_text: None, dialogue: vec![],
            style: None, image_path: None,
            subtitles: None, subtitles_formatted: None,
            status: SceneStatus::Pending,
        },
    ];
    let mut d: crate::AppData = serde_json::from_str("{}").unwrap_or_default();
    let mut s = story;
    s.scenes = scenes;
    d.stories.push(s);
    {
        let path = data_dir.join("app_data.json");
        let json = serde_json::to_string_pretty(&d).unwrap();
        std::fs::write(&path, &json).unwrap();
    }

    // 2. 保存图片
    let png_bytes = create_minimal_png();
    let images_dir = data_dir.join("saved_images");
    std::fs::create_dir_all(&images_dir).unwrap();
    let file_path = images_dir.join("multi_0001.png");
    std::fs::write(&file_path, &png_bytes).unwrap();
    let record = ImageResult {
        id: 0, task_id: None, prompt: "multi test".into(), params_json: None,
        file_path: file_path.to_string_lossy().to_string(),
        file_size: Some(png_bytes.len() as i64), created_at: 1000,
    };
    db::insert_image_record(&db, &record).unwrap();

    // 3. 模拟切换页面（全部重读）
    let reloaded: crate::AppData = {
        let path = data_dir.join("app_data.json");
        let content = std::fs::read_to_string(&path).unwrap();
        serde_json::from_str(&content).unwrap()
    };
    let db2 = Database::open(data_dir).unwrap();
    let images = db::list_image_records(&db2, 100, 0).unwrap();

    assert_eq!(reloaded.stories.len(), 1);
    assert_eq!(reloaded.stories[0].scenes.len(), 2);
    assert_eq!(reloaded.stories[0].scenes[0].title, Some("开场".into()));
    assert_eq!(reloaded.stories[0].scenes[1].title, Some("高潮".into()));
    assert_eq!(images.len(), 1);
    assert_eq!(images[0].prompt, "multi test");
    assert!(std::fs::read(&images[0].file_path).is_ok());
}
