use rusqlite::{Connection, Result};
use tauri::Manager;

pub fn init_db<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<Connection> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| rusqlite::Error::InvalidPath("Failed to get app data dir".into()))?;
    std::fs::create_dir_all(&app_dir)
        .map_err(|e| rusqlite::Error::InvalidPath(format!("Failed to create app data dir: {}", e).into()))?;

    let db_path = app_dir.join("taureader.db");
    let conn = Connection::open(db_path)?;

    // Enable WAL mode for better concurrency
    let _ = conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()));
    let _ = conn.query_row("PRAGMA synchronous = NORMAL", [], |_| Ok(()));
    let _ = conn.query_row("PRAGMA busy_timeout = 5000", [], |_| Ok(()));

    conn.execute(
        "CREATE TABLE IF NOT EXISTS file_index (
            id INTEGER PRIMARY KEY,
            path TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            parent_path TEXT NOT NULL,
            is_dir BOOLEAN NOT NULL,
            size INTEGER,
            mtime INTEGER,
            type TEXT
        )",
        [],
    )?;

    // Add indexes for fast navigation
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_file_index_parent_path ON file_index (parent_path)",
        [],
    )?;
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_file_index_parent_dir ON file_index (parent_path, is_dir)",
        [],
    )?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS history (
            id INTEGER PRIMARY KEY,
            path TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            entry_type TEXT NOT NULL DEFAULT 'folder',
            last_accessed INTEGER NOT NULL
        )",
        [],
    )?;

    // Ensure name/entry_type columns exist (upgrade from old schema)
    let _ = conn.execute("ALTER TABLE history ADD COLUMN name TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE history ADD COLUMN entry_type TEXT NOT NULL DEFAULT 'folder'", []);

    // Index for fast DESC queries
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_history_last_accessed ON history (last_accessed DESC)",
        [],
    )?;
    // Unique index for UPSERT by path
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_history_path ON history (path)",
        [],
    )?;

    prune_history_if_needed(&conn, 500)?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS archive_meta (
            path TEXT PRIMARY KEY,
            entries_json TEXT NOT NULL,
            mtime INTEGER NOT NULL,
            last_accessed INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;

    // Ensure last_accessed exist in case of upgrade
    let _ = conn.execute(
        "ALTER TABLE archive_meta ADD COLUMN last_accessed INTEGER NOT NULL DEFAULT 0",
        [],
    );

    conn.execute(
        "CREATE TABLE IF NOT EXISTS icon_cache (
            key TEXT PRIMARY KEY,
            data_url TEXT NOT NULL
        )",
        [],
    )?;

    Ok(conn)
}

const HISTORY_MAX_ENTRIES: usize = 500;

fn prune_history_if_needed(conn: &Connection, max_entries: usize) -> Result<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0))?;
    if count > max_entries as i64 {
        conn.execute(
            "DELETE FROM history WHERE id NOT IN (
                SELECT id FROM history ORDER BY last_accessed DESC LIMIT ?
            )",
            rusqlite::params![max_entries],
        )?;
    }
    Ok(())
}

/// 履歴追加時に呼び、LRU で上限を維持する。
pub fn prune_history(conn: &Connection) -> Result<()> {
    prune_history_if_needed(conn, HISTORY_MAX_ENTRIES)
}

pub fn get_cached_icon(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT data_url FROM icon_cache WHERE key = ?", [key], |r| r.get(0)).ok()
}

pub fn set_cached_icon(conn: &Connection, key: &str, data_url: &str) {
    let _ = conn.execute("INSERT OR REPLACE INTO icon_cache (key, data_url) VALUES (?, ?)", [key, data_url]);
}

pub fn get_cached_archive_entries(conn: &Connection, path: &str) -> Result<Option<(String, i64)>> {
    let now = chrono::Utc::now().timestamp();

    // Update last_accessed on hit
    let _ = conn.execute(
        "UPDATE archive_meta SET last_accessed = ? WHERE path = ?",
        rusqlite::params![now, path],
    );

    let mut stmt =
        conn.prepare_cached("SELECT entries_json, mtime FROM archive_meta WHERE path = ?")?;
    let mut rows = stmt.query([path])?;

    if let Some(row) = rows.next()? {
        let json: String = row.get(0)?;
        let mtime: i64 = row.get(1)?;
        Ok(Some((json, mtime)))
    } else {
        Ok(None)
    }
}

// ── History CRUD ──

#[derive(serde::Serialize, Clone)]
pub struct HistoryRow {
    pub id: i64,
    pub path: String,
    pub name: String,
    pub entry_type: String,
    pub last_accessed: i64,
}

pub fn add_history(conn: &Connection, path: &str, name: &str, entry_type: &str) -> Result<()> {
    let now = chrono::Utc::now().timestamp();
    conn.execute(
        "INSERT INTO history (path, name, entry_type, last_accessed)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(path) DO UPDATE SET name = ?2, entry_type = ?3, last_accessed = ?4",
        rusqlite::params![path, name, entry_type, now],
    )?;
    prune_history_if_needed(conn, HISTORY_MAX_ENTRIES)?;
    Ok(())
}

pub fn get_history_entries(conn: &Connection, offset: i64, limit: i64) -> Result<Vec<HistoryRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, path, name, entry_type, last_accessed FROM history ORDER BY last_accessed DESC LIMIT ?1 OFFSET ?2",
    )?;
    let rows = stmt.query_map(rusqlite::params![limit, offset], |row| {
        Ok(HistoryRow {
            id: row.get(0)?,
            path: row.get(1)?,
            name: row.get(2)?,
            entry_type: row.get(3)?,
            last_accessed: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn get_history_count(conn: &Connection) -> Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM history", [], |r| r.get(0))
}

pub fn clear_all_history(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM history", [])?;
    Ok(())
}

pub fn delete_history_entry(conn: &Connection, id: i64) -> Result<()> {
    conn.execute("DELETE FROM history WHERE id = ?", [id])?;
    Ok(())
}

pub fn set_cached_archive_entries(
    conn: &Connection,
    path: &str,
    entries_json: &str,
    mtime: i64,
) -> Result<()> {
    let now = chrono::Utc::now().timestamp();

    conn.execute(
        "INSERT OR REPLACE INTO archive_meta (path, entries_json, mtime, last_accessed) VALUES (?, ?, ?, ?)",
        rusqlite::params![path, entries_json, mtime, now],
    )?;

    // Prune to 2000 entries (LRU) - only when exceeding threshold
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM archive_meta", [], |r| r.get(0))
        .unwrap_or(0);
    if count > 2100 {
        let _ = conn.execute(
            "DELETE FROM archive_meta WHERE path NOT IN (
                SELECT path FROM archive_meta ORDER BY last_accessed DESC LIMIT 2000
            )",
            [],
        );
    }

    Ok(())
}
