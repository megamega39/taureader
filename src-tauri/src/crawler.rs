use crate::path_utils;
use rusqlite::Connection;
use walkdir::WalkDir;

pub fn scan_directory(
    conn: &Connection,
    root_path: &str,
    recursive: bool,
) -> Result<(), crate::error::AppError> {
    let max_depth = if recursive { usize::MAX } else { 1 };

    let tx = conn.unchecked_transaction()?;
    {
        let mut stmt = tx.prepare_cached(
            "INSERT OR REPLACE INTO file_index (path, name, parent_path, is_dir, size, mtime)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;

        for entry in WalkDir::new(root_path)
            .max_depth(max_depth)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let is_dir = path.is_dir();
            let metadata = entry.metadata()?;
            let size = metadata.len();
            let mtime = metadata
                .modified()
                .map(|t| {
                    t.duration_since(std::time::UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs()
                })
                .unwrap_or(0);

            let normalized_path = path_utils::to_forward_slash(&path.to_string_lossy()).into_owned();
            let parent = path.parent()
                .map(|p| path_utils::to_forward_slash(&p.to_string_lossy()).into_owned())
                .unwrap_or_default();
            stmt.execute(rusqlite::params![
                &normalized_path,
                name,
                &parent,
                is_dir,
                size,
                mtime as i64,
            ])?;
        }
    }
    tx.commit()?;

    Ok(())
}
