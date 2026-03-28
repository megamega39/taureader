use crate::{crawler, error::Result, protocol, types::FileInfo};
use std::path::Path;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn scan_dir(app: AppHandle, path: String, recursive: bool) -> Result<()> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    crawler::scan_directory(&conn, &path, recursive).map_err(|e| e.into())
}

#[tauri::command]
pub async fn get_drives() -> Result<Vec<FileInfo>> {
    let mut drives = Vec::new();
    for c in b'A'..=b'Z' {
        let drive = format!("{}:\\", c as char);
        if Path::new(&drive).exists() {
            drives.push(FileInfo {
                path: drive.clone(),
                name: drive.clone(),
                is_dir: true,
                size: 0,
                mtime: 0,
            });
        }
    }
    Ok(drives)
}

#[tauri::command]
pub async fn get_network_resources() -> Result<Vec<FileInfo>> {
    #[cfg(target_os = "windows")]
    return crate::network::get_network_resources_impl();
    #[cfg(not(target_os = "windows"))]
    return Ok(Vec::new());
}

#[tauri::command]
pub async fn get_special_folders(app: AppHandle) -> Result<Vec<FileInfo>> {
    let mut folders = Vec::new();
    let resolver = app.path();

    let special = vec![
        ("Desktop", resolver.desktop_dir()),
        ("Documents", resolver.document_dir()),
        ("Downloads", resolver.download_dir()),
        ("Pictures", resolver.picture_dir()),
        ("Videos", resolver.video_dir()),
    ];

    for (name, path_res) in special {
        if let Ok(path) = path_res {
            if path.exists() {
                let metadata = path.metadata().ok();
                let mut size = 0;
                let mut mtime = 0;
                if let Some(m) = metadata.as_ref() {
                    size = m.len();
                    if let Ok(mod_time) = m.modified() {
                        if let Ok(duration) = mod_time.duration_since(std::time::UNIX_EPOCH) {
                            mtime = duration.as_secs() as i64;
                        }
                    }
                }
                folders.push(FileInfo {
                    path: path.to_string_lossy().to_string(),
                    name: name.to_string(),
                    is_dir: true,
                    size,
                    mtime,
                });
            }
        }
    }
    Ok(folders)
}

/// On Windows, "C:" without trailing slash fails read_dir. Normalize to "C:\\".
#[cfg(windows)]
fn path_for_read_dir(p: &str) -> std::borrow::Cow<'_, str> {
    if p.len() == 2 && p.as_bytes()[1] == b':' && p.as_bytes()[0].is_ascii_alphabetic() {
        return std::borrow::Cow::Owned(format!("{}\\", p));
    }
    std::borrow::Cow::Borrowed(p)
}

#[cfg(not(windows))]
fn path_for_read_dir(p: &str) -> std::borrow::Cow<'_, str> {
    std::borrow::Cow::Borrowed(p)
}

#[tauri::command]
pub async fn list_directory_live(path: String) -> Result<Vec<FileInfo>> {
    let path = path_for_read_dir(&path).to_string();
    let entries = std::fs::read_dir(&path)?;
    let mut files = Vec::new();
    for entry in entries {
        if let Ok(entry) = entry {
            let path_buf = entry.path();
            let metadata = entry.metadata().ok();
            let is_dir = metadata.as_ref().map(|m| m.is_dir()).unwrap_or(false);

            if !is_dir && !protocol::is_supported_content(&path_buf.to_string_lossy()) {
                continue;
            }

            let mut size = 0;
            let mut mtime = 0;
            if let Some(m) = metadata.as_ref() {
                size = m.len();
                if let Ok(mod_time) = m.modified() {
                    if let Ok(duration) = mod_time.duration_since(std::time::UNIX_EPOCH) {
                        mtime = duration.as_secs() as i64;
                    }
                }
            }
            files.push(FileInfo {
                path: path_buf.to_string_lossy().replace('\\', "/"),
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir,
                size,
                mtime,
            });
        }
    }
    Ok(files)
}

#[tauri::command]
pub async fn list_files(app: AppHandle, parent_path: String) -> Result<Vec<FileInfo>> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();

    let mut stmt = conn.prepare_cached(
        "SELECT path, name, is_dir, size, mtime FROM file_index WHERE parent_path = ?1",
    )?;

    let rows = stmt.query_map([parent_path], |row| {
        Ok(FileInfo {
            path: row.get(0)?,
            name: row.get(1)?,
            is_dir: row.get(2)?,
            size: row.get::<_, i64>(3)? as u64,
            mtime: row.get(4)?,
        })
    })?;

    let mut files = Vec::new();
    for row in rows {
        files.push(row?);
    }

    // Prefetch archives in background
    let app_clone = app.clone();
    let files_clone = files.clone();
    tauri::async_runtime::spawn(async move {
        super::media::start_prefetch(app_clone, files_clone).await;
    });

    Ok(files)
}

#[tauri::command]
pub async fn rename_file(path: String, new_name: String) -> Result<()> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(crate::error::AppError::from(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("Not found: {}", path),
        )));
    }
    let parent = p
        .parent()
        .ok_or_else(|| crate::error::AppError::from(std::io::Error::new(std::io::ErrorKind::InvalidInput, "No parent path")))?;
    let new_path = parent.join(&new_name);
    if new_path.exists() {
        return Err(crate::error::AppError::from(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Already exists: {}", new_name),
        )));
    }
    std::fs::rename(&path, &new_path).map_err(|e| e.into())
}

#[tauri::command]
pub async fn create_dir(path: String) -> Result<()> {
    if Path::new(&path).exists() {
        return Err(crate::error::AppError::from(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("Already exists: {}", path),
        )));
    }
    std::fs::create_dir_all(&path).map_err(|e| e.into())
}

#[tauri::command]
pub async fn delete_file(path: String) -> Result<()> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(crate::error::AppError::from(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("File or folder not found: {}", path),
        )));
    }
    trash::delete(&path).map_err(|e| {
        crate::error::AppError::from(std::io::Error::new(
            std::io::ErrorKind::Other,
            format!("Failed to move to recycle bin: {}", e),
        ))
    })
}

#[tauri::command]
pub async fn list_folders(app: AppHandle, parent_path: String) -> Result<Vec<FileInfo>> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();

    let mut stmt = conn.prepare_cached("SELECT path, name, is_dir, size, mtime FROM file_index WHERE parent_path = ?1 AND is_dir = 1")?;

    let rows = stmt
        .query_map([parent_path], |row| {
            Ok(FileInfo {
                path: row.get(0)?,
                name: row.get(1)?,
                is_dir: row.get(2)?,
                size: row.get::<_, i64>(3)? as u64,
                mtime: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut folders = Vec::new();
    for row in rows {
        folders.push(row?);
    }
    Ok(folders)
}

#[tauri::command]
pub fn get_file_icon(app: AppHandle, path: String, is_directory: bool) -> Result<String> {
    // Cache key: path-based for directories (each folder has unique icon),
    // extension-based for files (same ext = same icon)
    let cache_key = match path.as_str() {
        "pc" | "network" => path.clone(),
        _ if is_directory => format!("dir:{}", path.replace('\\', "/").to_lowercase()),
        _ => {
            let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
            format!("ext:{}", ext)
        }
    };

    // Check DB cache first
    let db_state = app.state::<crate::DbState>();
    if let Ok(conn) = db_state.0.lock() {
        if let Some(cached) = crate::db::get_cached_icon(&conn, &cache_key) {
            return Ok(cached);
        }
    }

    #[cfg(target_os = "windows")]
    {
        let result = match path.as_str() {
            "pc" => crate::win_shell::get_stock_icon(15)
                .map_err(|e| crate::error::AppError::Internal(e)),
            "network" => crate::win_shell::get_stock_icon(17)
                .map_err(|e| crate::error::AppError::Internal(e)),
            _ => crate::win_shell::get_file_icon(&path, is_directory)
                .map_err(|e| crate::error::AppError::Internal(e)),
        };

        // Cache on success
        if let Ok(ref data_url) = result {
            if let Ok(conn) = db_state.0.lock() {
                crate::db::set_cached_icon(&conn, &cache_key, data_url);
            }
        }

        result
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (path, is_directory, cache_key);
        Err(crate::error::AppError::Internal("Not supported".to_string()))
    }
}

#[tauri::command]
pub fn show_properties(path: String) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        // For archive inner paths (e.g. "archive.zip!file.jpg"), show properties of the archive file
        let real_path = if let Some(idx) = path.find('!') {
            &path[..idx]
        } else {
            &path
        };
        crate::win_shell::show_file_properties(real_path).map_err(|e| crate::error::AppError::Internal(e))?;
    }
    Ok(())
}
