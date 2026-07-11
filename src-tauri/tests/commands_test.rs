use app_lib::data::AppData;
use app_lib::AppState;
use app_lib::commands;
use app_lib::project::Project;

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
