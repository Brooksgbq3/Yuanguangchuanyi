use rusqlite::{Connection, params};
use std::path::PathBuf;
use std::sync::Mutex;
use serde::{Serialize, Deserialize};

// ============================================================
// 数据库管理器 — 封装 SQLite 连接
// ============================================================

pub struct Database {
    pub conn: Mutex<Connection>,
    pub db_path: PathBuf,
}

impl Database {
    /// 打开（或创建）SQLite 数据库，自动建表
    pub fn open(data_dir: &PathBuf) -> Result<Self, String> {
        let db_path = data_dir.join("ygcy_queue.db");
        let conn = Connection::open(&db_path).map_err(|e| format!("打开数据库失败: {}", e))?;

        // 启用 WAL 模式 — 读写不互斥
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;")
            .map_err(|e| format!("设置 PRAGMA 失败: {}", e))?;

        // 建表：generation_tasks
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS generation_tasks (
                id              TEXT PRIMARY KEY,
                task_type       TEXT NOT NULL DEFAULT 'text2img',
                status          TEXT NOT NULL DEFAULT 'queued',
                prompt          TEXT NOT NULL DEFAULT '',
                negative_prompt TEXT NOT NULL DEFAULT '',
                model           TEXT NOT NULL DEFAULT 'local_sd',
                progress        REAL NOT NULL DEFAULT 0.0,
                result_data     TEXT,
                result_path     TEXT,
                error           TEXT,
                source          TEXT NOT NULL DEFAULT 'create',
                story_id        TEXT,
                story_title     TEXT,
                scene_number    INTEGER,
                params_json     TEXT,
                created_at      INTEGER NOT NULL,
                completed_at    INTEGER,
                duration_ms     INTEGER,
                deleted_at      INTEGER,
                image_hash      TEXT
            );

            CREATE TABLE IF NOT EXISTS image_results (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id     TEXT REFERENCES generation_tasks(id) ON DELETE CASCADE,
                prompt      TEXT NOT NULL,
                params_json TEXT,
                file_path   TEXT,
                file_size   INTEGER,
                created_at  INTEGER NOT NULL,
                FOREIGN KEY (task_id) REFERENCES generation_tasks(id)
            );

            CREATE INDEX IF NOT EXISTS idx_tasks_status ON generation_tasks(status);
            CREATE INDEX IF NOT EXISTS idx_tasks_created ON generation_tasks(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_images_task ON image_results(task_id);

            CREATE TABLE IF NOT EXISTS device_performance (
                device_id TEXT PRIMARY KEY,
                hostname TEXT NOT NULL DEFAULT '',
                ip TEXT NOT NULL DEFAULT '',
                port INTEGER NOT NULL DEFAULT 17860,
                gpu TEXT NOT NULL DEFAULT '',
                memory_gb REAL NOT NULL DEFAULT 0.0,
                cpu_cores INTEGER NOT NULL DEFAULT 0,
                avg_gen_time_ms REAL NOT NULL DEFAULT 0.0,
                generation_count INTEGER NOT NULL DEFAULT 0,
                models_available TEXT NOT NULL DEFAULT '',
                current_model TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'unknown',
                last_seen_at INTEGER NOT NULL DEFAULT 0,
                first_seen_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS task_routing_cache (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                prompt_hash TEXT NOT NULL,
                prompt_sample TEXT NOT NULL DEFAULT '',
                analysis_result TEXT NOT NULL DEFAULT '',
                assigned_device_id TEXT NOT NULL DEFAULT '',
                model_name TEXT NOT NULL DEFAULT '',
                actual_time_ms INTEGER,
                hit_count INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL DEFAULT 0,
                last_used_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_routing_hash ON task_routing_cache(prompt_hash);
        ").map_err(|e| format!("建表失败: {}", e))?;

        Ok(Database {
            conn: Mutex::new(conn),
            db_path,
        })
    }
}

// ============================================================
// 任务队列 — 数据结构
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationTask {
    pub id: String,
    pub task_type: String,
    pub status: String,
    pub prompt: String,
    pub negative_prompt: String,
    pub model: String,
    pub progress: f64,
    pub result_data: Option<String>,
    pub result_path: Option<String>,
    pub error: Option<String>,
    pub source: String,
    pub story_id: Option<String>,
    pub story_title: Option<String>,
    pub scene_number: Option<i32>,
    pub params_json: Option<String>,
    pub created_at: i64,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub deleted_at: Option<i64>,
    pub image_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskPatch {
    pub status: Option<String>,
    pub progress: Option<f64>,
    pub result_data: Option<String>,
    pub result_path: Option<String>,
    pub error: Option<String>,
    pub completed_at: Option<i64>,
    pub duration_ms: Option<i64>,
    pub deleted_at: Option<i64>,
    pub image_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageResult {
    pub id: i64,
    pub task_id: Option<String>,
    pub prompt: String,
    pub params_json: Option<String>,
    pub file_path: String,
    pub file_size: Option<i64>,
    pub created_at: i64,
}

// ============================================================
// 任务 CRUD
// ============================================================

/// 插入一条新任务
pub fn insert_task(db: &Database, task: &GenerationTask) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "INSERT INTO generation_tasks (id, task_type, status, prompt, negative_prompt, model, progress, result_data, result_path, error, source, story_id, story_title, scene_number, params_json, created_at, completed_at, duration_ms, deleted_at, image_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
        params![
            task.id, task.task_type, task.status, task.prompt, task.negative_prompt,
            task.model, task.progress, task.result_data, task.result_path, task.error,
            task.source, task.story_id, task.story_title, task.scene_number,
            task.params_json, task.created_at, task.completed_at, task.duration_ms,
            task.deleted_at, task.image_hash
        ],
    ).map_err(|e| format!("插入任务失败: {}", e))?;
    Ok(())
}

/// 更新任务状态
pub fn update_task(db: &Database, id: &str, patch: &TaskPatch) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut set_clauses = Vec::new();
    let mut param_values: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();

    if let Some(ref v) = patch.status { set_clauses.push("status = ?"); param_values.push(Box::new(v.clone())); }
    if let Some(v) = patch.progress { set_clauses.push("progress = ?"); param_values.push(Box::new(v)); }
    if let Some(ref v) = patch.result_data { set_clauses.push("result_data = ?"); param_values.push(Box::new(v.clone())); }
    if let Some(ref v) = patch.result_path { set_clauses.push("result_path = ?"); param_values.push(Box::new(v.clone())); }
    if let Some(ref v) = patch.error { set_clauses.push("error = ?"); param_values.push(Box::new(v.clone())); }
    if let Some(v) = patch.completed_at { set_clauses.push("completed_at = ?"); param_values.push(Box::new(v)); }
    if let Some(v) = patch.duration_ms { set_clauses.push("duration_ms = ?"); param_values.push(Box::new(v)); }
    if let Some(v) = patch.deleted_at { set_clauses.push("deleted_at = ?"); param_values.push(Box::new(v)); }
    if let Some(ref v) = patch.image_hash { set_clauses.push("image_hash = ?"); param_values.push(Box::new(v.clone())); }

    if set_clauses.is_empty() {
        return Ok(());
    }

    let sql = format!("UPDATE generation_tasks SET {} WHERE id = ?", set_clauses.join(", "));
    param_values.push(Box::new(id.to_string()));

    let params_ref: Vec<&dyn rusqlite::types::ToSql> = param_values.iter().map(|p| p.as_ref()).collect();
    conn.execute(&sql, params_ref.as_slice()).map_err(|e| format!("更新任务失败: {}", e))?;
    Ok(())
}

/// 查询所有任务（按创建时间降序），默认过滤已删除的
pub fn list_tasks(db: &Database, limit: Option<i64>, offset: Option<i64>, include_deleted: Option<bool>) -> Result<Vec<GenerationTask>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let deleted_filter = if include_deleted.unwrap_or(false) { "" } else { " WHERE deleted_at IS NULL" };
    let sql = format!(
        "SELECT id, task_type, status, prompt, negative_prompt, model, progress, result_data, result_path, error, source, story_id, story_title, scene_number, params_json, created_at, completed_at, duration_ms, deleted_at, image_hash
         FROM generation_tasks{} ORDER BY created_at DESC LIMIT ?1 OFFSET ?2", deleted_filter
    );
    let limit_val = limit.unwrap_or(200);
    let offset_val = offset.unwrap_or(0);

    let mut stmt = conn.prepare(&sql).map_err(|e| format!("准备查询失败: {}", e))?;
    let rows = stmt.query_map(params![limit_val, offset_val], |row| {
        Ok(GenerationTask {
            id: row.get(0)?,
            task_type: row.get(1)?,
            status: row.get(2)?,
            prompt: row.get(3)?,
            negative_prompt: row.get(4)?,
            model: row.get(5)?,
            progress: row.get(6)?,
            result_data: row.get(7)?,
            result_path: row.get(8)?,
            error: row.get(9)?,
            source: row.get(10)?,
            story_id: row.get(11)?,
            story_title: row.get(12)?,
            scene_number: row.get(13)?,
            params_json: row.get(14)?,
            created_at: row.get(15)?,
            completed_at: row.get(16)?,
            duration_ms: row.get(17)?,
            deleted_at: row.get(18)?,
            image_hash: row.get(19)?,
        })
    }).map_err(|e| format!("查询任务失败: {}", e))?;

    let mut tasks = Vec::new();
    for row in rows {
        tasks.push(row.map_err(|e| format!("读取行失败: {}", e))?);
    }
    Ok(tasks)
}

/// 获取单个任务
pub fn get_task(db: &Database, id: &str) -> Result<Option<GenerationTask>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, task_type, status, prompt, negative_prompt, model, progress, result_data, result_path, error, source, story_id, story_title, scene_number, params_json, created_at, completed_at, duration_ms, deleted_at, image_hash
         FROM generation_tasks WHERE id = ?1"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let mut rows = stmt.query_map(params![id], |row| {
        Ok(GenerationTask {
            id: row.get(0)?,
            task_type: row.get(1)?,
            status: row.get(2)?,
            prompt: row.get(3)?,
            negative_prompt: row.get(4)?,
            model: row.get(5)?,
            progress: row.get(6)?,
            result_data: row.get(7)?,
            result_path: row.get(8)?,
            error: row.get(9)?,
            source: row.get(10)?,
            story_id: row.get(11)?,
            story_title: row.get(12)?,
            scene_number: row.get(13)?,
            params_json: row.get(14)?,
            created_at: row.get(15)?,
            completed_at: row.get(16)?,
            duration_ms: row.get(17)?,
            deleted_at: row.get(18)?,
            image_hash: row.get(19)?,
        })
    }).map_err(|e| format!("查询任务失败: {}", e))?;

    match rows.next() {
        Some(Ok(task)) => Ok(Some(task)),
        Some(Err(e)) => Err(format!("读取行失败: {}", e)),
        None => Ok(None),
    }
}

/// 逻辑删除任务（设置 deleted_at 时间戳）
pub fn soft_delete_task(db: &Database, id: &str) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();
    let patch = TaskPatch {
        deleted_at: Some(now),
        ..Default::default()
    };
    update_task(db, id, &patch)
}

/// 逻辑删除所有已完成/失败的任务
pub fn soft_delete_all_completed(db: &Database) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let now = chrono::Utc::now().timestamp_millis();
    let count = conn.execute(
        "UPDATE generation_tasks SET deleted_at = ?1 WHERE deleted_at IS NULL AND status IN ('completed', 'failed', 'timeout')",
        params![now],
    ).map_err(|e| format!("批量逻辑删除失败: {}", e))?;
    Ok(count as i64)
}

/// 真删除任务
pub fn delete_task_permanently(db: &Database, id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute("DELETE FROM generation_tasks WHERE id = ?1", params![id])
        .map_err(|e| format!("删除任务失败: {}", e))?;
    Ok(())
}

/// 获取统计信息
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskStats {
    pub total: i64,
    pub running: i64,
    pub queued: i64,
    pub completed: i64,
    pub failed: i64,
    pub deleted: i64,
}

pub fn get_task_stats(db: &Database) -> Result<TaskStats, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'running' AND deleted_at IS NULL THEN 1 ELSE 0 END) as running,
            SUM(CASE WHEN status = 'queued' AND deleted_at IS NULL THEN 1 ELSE 0 END) as queued,
            SUM(CASE WHEN status = 'completed' AND deleted_at IS NULL THEN 1 ELSE 0 END) as completed,
            SUM(CASE WHEN (status = 'failed' OR status = 'timeout') AND deleted_at IS NULL THEN 1 ELSE 0 END) as failed,
            SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) as deleted
         FROM generation_tasks"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let stats = stmt.query_row([], |row| {
        Ok(TaskStats {
            total: row.get(0)?,
            running: row.get(1)?,
            queued: row.get(2)?,
            completed: row.get(3)?,
            failed: row.get(4)?,
            deleted: row.get(5)?,
        })
    }).map_err(|e| format!("查询统计失败: {}", e))?;

    Ok(stats)
}

/// 清除已完成/失败的任务（真删除）
pub fn clean_completed_tasks(db: &Database) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let count = conn.execute(
        "DELETE FROM generation_tasks WHERE status IN ('completed', 'failed', 'timeout') AND deleted_at IS NULL",
        [],
    ).map_err(|e| format!("清除任务失败: {}", e))?;
    Ok(count as i64)
}

// ============================================================
// image_results 表 — 已保存图片记录
// ============================================================

/// 插入图片记录
pub fn insert_image_record(db: &Database, record: &ImageResult) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "INSERT INTO image_results (task_id, prompt, params_json, file_path, file_size, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            record.task_id, record.prompt, record.params_json,
            record.file_path, record.file_size, record.created_at
        ],
    ).map_err(|e| format!("插入图片记录失败: {}", e))?;
    Ok(conn.last_insert_rowid())
}

/// 列出所有图片记录（按创建时间降序）
pub fn list_image_records(db: &Database, limit: i64, offset: i64) -> Result<Vec<ImageResult>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, prompt, params_json, file_path, file_size, created_at
         FROM image_results ORDER BY created_at DESC LIMIT ?1 OFFSET ?2"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let rows = stmt.query_map(params![limit, offset], |row| {
        Ok(ImageResult {
            id: row.get(0)?,
            task_id: row.get(1)?,
            prompt: row.get(2)?,
            params_json: row.get(3)?,
            file_path: row.get(4)?,
            file_size: row.get(5)?,
            created_at: row.get(6)?,
        })
    }).map_err(|e| format!("查询图片记录失败: {}", e))?;

    let mut records = Vec::new();
    for row in rows {
        records.push(row.map_err(|e| format!("读取行失败: {}", e))?);
    }
    Ok(records)
}

/// 根据记录 ID 获取单条图片记录
pub fn get_image_record_by_id(db: &Database, id: i64) -> Result<Option<ImageResult>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, prompt, params_json, file_path, file_size, created_at
         FROM image_results WHERE id = ?1"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let mut rows = stmt.query_map(params![id], |row| {
        Ok(ImageResult {
            id: row.get(0)?,
            task_id: row.get(1)?,
            prompt: row.get(2)?,
            params_json: row.get(3)?,
            file_path: row.get(4)?,
            file_size: row.get(5)?,
            created_at: row.get(6)?,
        })
    }).map_err(|e| format!("查询图片记录失败: {}", e))?;

    match rows.next() {
        Some(Ok(r)) => Ok(Some(r)),
        Some(Err(e)) => Err(format!("读取行失败: {}", e)),
        None => Ok(None),
    }
}

/// 删除图片记录（返回 file_path）
pub fn delete_image_record(db: &Database, id: i64) -> Result<Option<String>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let file_path: Option<String> = conn.query_row(
        "SELECT file_path FROM image_results WHERE id = ?1", params![id],
        |row| row.get(0),
    ).ok();

    conn.execute("DELETE FROM image_results WHERE id = ?1", params![id])
        .map_err(|e| format!("删除图片记录失败: {}", e))?;

    Ok(file_path)
}

/// 统计图片总数
pub fn count_image_records(db: &Database) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.query_row("SELECT COUNT(*) FROM image_results", [], |row| row.get(0))
        .map_err(|e| format!("统计图片失败: {}", e))
}

// ============================================================
// device_performance 表 — 设备性能记录
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevicePerformance {
    pub device_id: String,
    pub hostname: String,
    pub ip: String,
    pub port: u16,
    pub gpu: String,
    pub memory_gb: f64,
    pub cpu_cores: i32,
    pub avg_gen_time_ms: f64,
    pub generation_count: i32,
    pub models_available: String,
    pub current_model: String,
    pub status: String,
    pub last_seen_at: i64,
    pub first_seen_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskRoutingCache {
    pub id: i64,
    pub prompt_hash: String,
    pub prompt_sample: String,
    pub analysis_result: String,
    pub assigned_device_id: String,
    pub model_name: String,
    pub actual_time_ms: Option<i64>,
    pub hit_count: i32,
    pub created_at: i64,
    pub last_used_at: i64,
}

/// 插入或替换设备性能记录
pub fn upsert_device_performance(db: &Database, record: &DevicePerformance) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "INSERT OR REPLACE INTO device_performance (device_id, hostname, ip, port, gpu, memory_gb, cpu_cores, avg_gen_time_ms, generation_count, models_available, current_model, status, last_seen_at, first_seen_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            record.device_id, record.hostname, record.ip, record.port,
            record.gpu, record.memory_gb, record.cpu_cores, record.avg_gen_time_ms,
            record.generation_count, record.models_available, record.current_model,
            record.status, record.last_seen_at, record.first_seen_at
        ],
    ).map_err(|e| format!("写入设备性能记录失败: {}", e))?;
    Ok(())
}

/// 列出所有设备性能记录
pub fn list_device_performances(db: &Database) -> Result<Vec<DevicePerformance>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT device_id, hostname, ip, port, gpu, memory_gb, cpu_cores, avg_gen_time_ms, generation_count, models_available, current_model, status, last_seen_at, first_seen_at
         FROM device_performance ORDER BY last_seen_at DESC"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let rows = stmt.query_map([], |row| {
        Ok(DevicePerformance {
            device_id: row.get(0)?,
            hostname: row.get(1)?,
            ip: row.get(2)?,
            port: row.get(3)?,
            gpu: row.get(4)?,
            memory_gb: row.get(5)?,
            cpu_cores: row.get(6)?,
            avg_gen_time_ms: row.get(7)?,
            generation_count: row.get(8)?,
            models_available: row.get(9)?,
            current_model: row.get(10)?,
            status: row.get(11)?,
            last_seen_at: row.get(12)?,
            first_seen_at: row.get(13)?,
        })
    }).map_err(|e| format!("查询设备性能记录失败: {}", e))?;

    let mut records = Vec::new();
    for row in rows {
        records.push(row.map_err(|e| format!("读取行失败: {}", e))?);
    }
    Ok(records)
}

/// 获取单个设备性能记录
pub fn get_device_performance(db: &Database, device_id: &str) -> Result<Option<DevicePerformance>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT device_id, hostname, ip, port, gpu, memory_gb, cpu_cores, avg_gen_time_ms, generation_count, models_available, current_model, status, last_seen_at, first_seen_at
         FROM device_performance WHERE device_id = ?1"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let mut rows = stmt.query_map(params![device_id], |row| {
        Ok(DevicePerformance {
            device_id: row.get(0)?,
            hostname: row.get(1)?,
            ip: row.get(2)?,
            port: row.get(3)?,
            gpu: row.get(4)?,
            memory_gb: row.get(5)?,
            cpu_cores: row.get(6)?,
            avg_gen_time_ms: row.get(7)?,
            generation_count: row.get(8)?,
            models_available: row.get(9)?,
            current_model: row.get(10)?,
            status: row.get(11)?,
            last_seen_at: row.get(12)?,
            first_seen_at: row.get(13)?,
        })
    }).map_err(|e| format!("查询设备性能记录失败: {}", e))?;

    match rows.next() {
        Some(Ok(r)) => Ok(Some(r)),
        Some(Err(e)) => Err(format!("读取行失败: {}", e)),
        None => Ok(None),
    }
}

/// 删除设备性能记录
pub fn delete_device_performance(db: &Database, device_id: &str) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "DELETE FROM device_performance WHERE device_id = ?1",
        params![device_id],
    ).map_err(|e| format!("删除设备性能记录失败: {}", e))?;
    Ok(())
}

// ============================================================
// task_routing_cache 表 — 路由缓存
// ============================================================

/// 插入路由缓存记录
pub fn insert_routing_cache(db: &Database, record: &TaskRoutingCache) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "INSERT INTO task_routing_cache (prompt_hash, prompt_sample, analysis_result, assigned_device_id, model_name, actual_time_ms, hit_count, created_at, last_used_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            record.prompt_hash, record.prompt_sample, record.analysis_result,
            record.assigned_device_id, record.model_name, record.actual_time_ms,
            record.hit_count, record.created_at, record.last_used_at
        ],
    ).map_err(|e| format!("插入路由缓存失败: {}", e))?;
    Ok(conn.last_insert_rowid())
}

/// 根据 prompt_hash 获取路由缓存
pub fn get_routing_cache_by_hash(db: &Database, prompt_hash: &str) -> Result<Option<TaskRoutingCache>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, prompt_hash, prompt_sample, analysis_result, assigned_device_id, model_name, actual_time_ms, hit_count, created_at, last_used_at
         FROM task_routing_cache WHERE prompt_hash = ?1"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let mut rows = stmt.query_map(params![prompt_hash], |row| {
        Ok(TaskRoutingCache {
            id: row.get(0)?,
            prompt_hash: row.get(1)?,
            prompt_sample: row.get(2)?,
            analysis_result: row.get(3)?,
            assigned_device_id: row.get(4)?,
            model_name: row.get(5)?,
            actual_time_ms: row.get(6)?,
            hit_count: row.get(7)?,
            created_at: row.get(8)?,
            last_used_at: row.get(9)?,
        })
    }).map_err(|e| format!("查询路由缓存失败: {}", e))?;

    match rows.next() {
        Some(Ok(r)) => Ok(Some(r)),
        Some(Err(e)) => Err(format!("读取行失败: {}", e)),
        None => Ok(None),
    }
}

/// 增加路由缓存的命中次数
pub fn increment_routing_cache_hit(db: &Database, id: i64) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    conn.execute(
        "UPDATE task_routing_cache SET hit_count = hit_count + 1, last_used_at = ?1 WHERE id = ?2",
        params![chrono::Utc::now().timestamp_millis(), id],
    ).map_err(|e| format!("更新路由缓存命中数失败: {}", e))?;
    Ok(())
}

/// 列出路由缓存（按最后使用时间降序）
pub fn list_routing_caches(db: &Database, limit: i64, offset: i64) -> Result<Vec<TaskRoutingCache>, String> {
    let conn = db.conn.lock().map_err(|e| format!("锁定数据库失败: {}", e))?;
    let mut stmt = conn.prepare(
        "SELECT id, prompt_hash, prompt_sample, analysis_result, assigned_device_id, model_name, actual_time_ms, hit_count, created_at, last_used_at
         FROM task_routing_cache ORDER BY last_used_at DESC LIMIT ?1 OFFSET ?2"
    ).map_err(|e| format!("准备查询失败: {}", e))?;

    let rows = stmt.query_map(params![limit, offset], |row| {
        Ok(TaskRoutingCache {
            id: row.get(0)?,
            prompt_hash: row.get(1)?,
            prompt_sample: row.get(2)?,
            analysis_result: row.get(3)?,
            assigned_device_id: row.get(4)?,
            model_name: row.get(5)?,
            actual_time_ms: row.get(6)?,
            hit_count: row.get(7)?,
            created_at: row.get(8)?,
            last_used_at: row.get(9)?,
        })
    }).map_err(|e| format!("查询路由缓存失败: {}", e))?;

    let mut records = Vec::new();
    for row in rows {
        records.push(row.map_err(|e| format!("读取行失败: {}", e))?);
    }
    Ok(records)
}
