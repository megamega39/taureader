use crate::archive_cache::ArchiveCache;
use crate::error::{AppError, Result};
use crate::path_utils;
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::Manager;

lazy_static! {
    static ref RAR_LOCKS: Mutex<HashMap<String, Arc<Mutex<()>>>> = Mutex::new(HashMap::new());
}

fn get_rar_lock(path: &str) -> Arc<Mutex<()>> {
    let mut locks = RAR_LOCKS.lock().unwrap();
    locks.entry(path.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ArchiveEntry {
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    #[serde(default)]
    pub mtime: i64,
}

pub trait ArchiveProvider {
    fn list_entries(&self, cache: &ArchiveCache) -> Result<Vec<ArchiveEntry>>;
    fn extract_entry(&self, inner_path: &str, cache: &ArchiveCache) -> Result<Vec<u8>>;
    fn read_range(
        &self,
        inner_path: &str,
        cache: &ArchiveCache,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>>;
}

struct ZipProvider<'a> {
    path: &'a str,
}

impl<'a> ArchiveProvider for ZipProvider<'a> {
    fn list_entries(&self, cache: &ArchiveCache) -> Result<Vec<ArchiveEntry>> {
        let handle = cache.get_zip_handle(self.path)?;
        let mut archive = handle.lock().unwrap();
        let mut entries = Vec::with_capacity(archive.len());
        for i in 0..archive.len() {
            let file = archive
                .by_index_raw(i)
                .map_err(|e| AppError::Archive(e.to_string()))?;
            // Use DOS DateTime directly — avoids chrono overhead and extra_data parsing
            let mtime = file
                .last_modified()
                .map(|dt| {
                    // Simple DOS date→timestamp: days since epoch approximation
                    let y = dt.year() as i64;
                    let m = dt.month() as i64;
                    let d = dt.day() as i64;
                    let h = dt.hour() as i64;
                    let min = dt.minute() as i64;
                    let s = dt.second() as i64;
                    // Approximate: good enough for sorting
                    let days = (y - 1970) * 365 + (y - 1969) / 4 + match m {
                        1 => 0, 2 => 31, 3 => 59, 4 => 90, 5 => 120, 6 => 151,
                        7 => 181, 8 => 212, 9 => 243, 10 => 273, 11 => 304, _ => 334,
                    } + d - 1;
                    days * 86400 + h * 3600 + min * 60 + s
                })
                .unwrap_or(0);
            entries.push(ArchiveEntry {
                name: file.name().to_string(),
                is_dir: file.is_dir(),
                size: file.size(),
                mtime,
            });
        }
        Ok(entries)
    }

    fn extract_entry(&self, inner_path: &str, cache: &ArchiveCache) -> Result<Vec<u8>> {
        let handle = cache.get_zip_handle(self.path)?;
        let mut archive = handle.lock().unwrap();
        let mut inner_file = archive
            .by_name(inner_path)
            .map_err(|e| AppError::Archive(e.to_string()))?;
        let mut buf = Vec::new();
        inner_file.read_to_end(&mut buf)?;
        Ok(buf)
    }

    fn read_range(
        &self,
        inner_path: &str,
        cache: &ArchiveCache,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>> {
        let handle = cache.get_zip_handle(self.path)?;
        let mut archive = handle.lock().unwrap();
        let mut inner_file = archive
            .by_name(inner_path)
            .map_err(|e| AppError::Archive(e.to_string()))?;
        if offset > 0 {
            std::io::copy(&mut inner_file.by_ref().take(offset), &mut std::io::sink())?;
        }
        let mut buf = vec![0; length as usize];
        inner_file.read_exact(&mut buf)?;
        Ok(buf)
    }
}

struct SevenZProvider<'a> {
    path: &'a str,
}

impl<'a> ArchiveProvider for SevenZProvider<'a> {
    fn list_entries(&self, cache: &ArchiveCache) -> Result<Vec<ArchiveEntry>> {
        let handle = cache.get_sevenz_handle(self.path)?;
        let reader = handle.lock().unwrap();
        let archive = reader.archive();
        let mut entries = Vec::new();
        for entry in &archive.files {
            let mtime = if entry.has_last_modified_date {
                // sevenz_rust uses nt_time::FileTime (Windows FILETIME: 100ns since 1601-01-01)
                entry.last_modified_date.to_unix_time()
            } else {
                0
            };
            entries.push(ArchiveEntry {
                name: entry.name().to_string(),
                is_dir: entry.is_directory(),
                size: entry.size(),
                mtime,
            });
        }
        Ok(entries)
    }

    fn extract_entry(&self, inner_path: &str, _cache: &ArchiveCache) -> Result<Vec<u8>> {
        let mut found = false;
        let mut inner_buf = Vec::new();
        sevenz_rust::decompress_file_with_extract_fn(Path::new(self.path), "", |entry, r, _| {
            if entry.name().replace('\\', "/") == inner_path {
                found = true;
                let _ = r.read_to_end(&mut inner_buf);
                Ok(false)
            } else {
                Ok(true)
            }
        })
        .map_err(|e| AppError::Archive(e.to_string()))?;
        if found {
            Ok(inner_buf)
        } else {
            Err(AppError::NotFound(inner_path.to_string()))
        }
    }

    fn read_range(
        &self,
        inner_path: &str,
        cache: &ArchiveCache,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>> {
        let data = self.extract_entry(inner_path, cache)?;
        let start = offset as usize;
        let end = std::cmp::min((offset + length) as usize, data.len());
        if start < data.len() {
            Ok(data[start..end].to_vec())
        } else {
            Err(AppError::Archive("Offset out of bounds".to_string()))
        }
    }
}

struct RarProvider<'a> {
    path: &'a str,
}

impl<'a> ArchiveProvider for RarProvider<'a> {
    fn list_entries(&self, cache: &ArchiveCache) -> Result<Vec<ArchiveEntry>> {
        if let Some(cached_temp) = cache.get_extraction_path(self.path) {
            return self.list_temp_dir(&cached_temp);
        }
        // Use 7z.exe to list entries (supports RAR4/RAR5 fully)
        let entries = list_entries_via_7z(self.path)?;
        Ok(entries)
    }

    fn extract_entry(&self, inner_path: &str, cache: &ArchiveCache) -> Result<Vec<u8>> {
        let norm = path_utils::normalize(inner_path);
        let norm = norm.as_str();

        // 1. Check if already extracted (full extract cache or previous single extract)
        if let Some(cached_temp) = cache.get_extraction_path(self.path) {
            let p = cached_temp.join(norm);
            match std::fs::read(&p) {
                Ok(data) => return Ok(data),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
                Err(e) => return Err(e.into()),
            }
        }

        // 2. Single-file extract (fast: only extracts the one file we need)
        let temp_hash = format!("{:x}", md5::compute(self.path.as_bytes()));
        let temp_dir = std::env::temp_dir().join(format!("tr_{}", &temp_hash[..8]));
        if extract_single_via_7z(self.path, norm, &temp_dir).is_ok() {
            let p = temp_dir.join(norm);
            match std::fs::read(&p) {
                Ok(data) => {
                    cache.set_extraction_path(self.path.to_string(), temp_dir);
                    return Ok(data);
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
                Err(e) => return Err(e.into()),
            }
        }

        // 3. Fallback: full extract (in case single extract failed)
        let rar_lock = get_rar_lock(self.path);
        let _lock = rar_lock.lock().unwrap();
        extract_via_7z(self.path, &temp_dir)?;
        cache.set_extraction_path(self.path.to_string(), temp_dir.clone());
        let p = temp_dir.join(norm);
        std::fs::read(&p).map_err(|_| AppError::NotFound(inner_path.to_string()))
    }

    fn read_range(
        &self,
        inner_path: &str,
        cache: &ArchiveCache,
        offset: u64,
        length: u64,
    ) -> Result<Vec<u8>> {
        let data = self.extract_entry(inner_path, cache)?;
        let start = offset as usize;
        let end = std::cmp::min((offset + length) as usize, data.len());
        if start < data.len() {
            Ok(data[start..end].to_vec())
        } else {
            Err(AppError::Archive("Offset out of bounds".to_string()))
        }
    }
}

impl<'a> RarProvider<'a> {
    fn list_temp_dir(&self, root: &Path) -> Result<Vec<ArchiveEntry>> {
        let mut entries = Vec::new();
        fn add_dir(dir: &Path, root: &Path, entries: &mut Vec<ArchiveEntry>) -> Result<()> {
            for entry in std::fs::read_dir(dir)? {
                let entry = entry?;
                let path = entry.path();
                let rel = path
                    .strip_prefix(root)
                    .map_err(|e| AppError::Internal(e.to_string()))?;
                let meta = entry.metadata()?;
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                entries.push(ArchiveEntry {
                    name: rel.to_string_lossy().replace('\\', "/"),
                    is_dir: meta.is_dir(),
                    size: meta.len(),
                    mtime,
                });
                if meta.is_dir() {
                    add_dir(&path, root, entries)?;
                }
            }
            Ok(())
        }
        add_dir(root, root, &mut entries)?;
        Ok(entries)
    }
}

/// Find the 7z sidecar binary path
fn get_7z_path() -> Result<std::path::PathBuf> {
    let exe = std::env::current_exe().map_err(|e| AppError::Internal(e.to_string()))?;
    let dir = exe.parent().ok_or_else(|| AppError::Internal("No parent dir".into()))?;
    let sidecar = dir.join("7z-x86_64-pc-windows-msvc.exe");
    if sidecar.exists() {
        return Ok(sidecar);
    }
    // Fallback: check system-installed 7z
    let system_7z = Path::new("C:\\Program Files\\7-Zip\\7z.exe");
    if system_7z.exists() {
        return Ok(system_7z.to_path_buf());
    }
    Err(AppError::NotFound("7z.exe not found".into()))
}

/// List archive entries using 7z.exe (supports RAR4/RAR5/7z/ZIP etc.)
fn list_entries_via_7z(archive_path: &str) -> Result<Vec<ArchiveEntry>> {
    let seven_z = get_7z_path()?;
    let output = std::process::Command::new(&seven_z)
        .args(["l", "-slt", "-sccUTF-8", archive_path])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| AppError::Archive(format!("Failed to run 7z: {}", e)))?;

    let stdout = String::from_utf8_lossy(&output.stdout);

    // Accept output even with non-zero exit code if stdout contains entries
    // (non-standard archives may trigger warnings/errors but still list fine)
    if !output.status.success() && !stdout.contains("Path = ") {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::Archive(format!(
            "7z list failed (exit {}): {}",
            output.status.code().unwrap_or(-1),
            stderr.chars().take(500).collect::<String>()
        )));
    }
    let mut entries = Vec::new();
    let mut current_path = String::new();
    let mut current_size: u64 = 0;
    let mut current_is_dir = false;
    let mut current_mtime: i64 = 0;
    let mut in_entry = false;

    for line in stdout.lines() {
        let line = line.trim();
        if line.starts_with("Path = ") && in_entry {
            // Save previous entry
            if !current_path.is_empty() {
                entries.push(ArchiveEntry {
                    name: current_path.replace('\\', "/"),
                    is_dir: current_is_dir,
                    size: current_size,
                    mtime: current_mtime,
                });
            }
            current_path = line["Path = ".len()..].to_string();
            current_size = 0;
            current_is_dir = false;
            current_mtime = 0;
        } else if line.starts_with("Path = ") {
            // First "Path = " is the archive itself, skip it
            in_entry = true;
        } else if line.starts_with("Size = ") {
            current_size = line["Size = ".len()..].parse().unwrap_or(0);
        } else if line.starts_with("Folder = +") {
            current_is_dir = true;
        } else if line.starts_with("Modified = ") {
            // Parse "2024-11-28 06:04:32" format
            let date_str = &line["Modified = ".len()..];
            if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(date_str, "%Y-%m-%d %H:%M:%S") {
                current_mtime = dt.and_utc().timestamp();
            }
        }
    }
    // Push last entry
    if !current_path.is_empty() && in_entry {
        entries.push(ArchiveEntry {
            name: current_path.replace('\\', "/"),
            is_dir: current_is_dir,
            size: current_size,
            mtime: current_mtime,
        });
    }

    Ok(entries)
}

/// Extract an archive to a directory using 7z.exe
fn extract_via_7z(archive_path: &str, output_dir: &Path) -> Result<()> {
    let seven_z = get_7z_path()?;
    std::fs::create_dir_all(output_dir)?;
    let _output = std::process::Command::new(&seven_z)
        .args([
            "x", "-y",
            &format!("-o{}", output_dir.to_string_lossy()),
            "-sccUTF-8",
            archive_path,
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| AppError::Archive(format!("Failed to run 7z: {}", e)))?;

    // Don't check exit code — non-standard archives may return error codes
    // but still extract files successfully. Caller checks if files exist.
    Ok(())
}

/// Extract a single file from an archive using 7z.exe (much faster than full extract)
fn extract_single_via_7z(archive_path: &str, inner_path: &str, output_dir: &Path) -> Result<()> {
    let seven_z = get_7z_path()?;
    std::fs::create_dir_all(output_dir)?;
    let _output = std::process::Command::new(&seven_z)
        .args([
            "x", "-y",
            &format!("-o{}", output_dir.to_string_lossy()),
            "-sccUTF-8",
            archive_path,
            inner_path,
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| AppError::Archive(format!("Failed to run 7z: {}", e)))?;

    // Don't check exit code — caller verifies the extracted file exists
    Ok(())
}

fn get_provider(path: &str) -> Result<Box<dyn ArchiveProvider + '_>> {
    let lower = path.to_lowercase();
    if lower.ends_with(".zip") || lower.ends_with(".cbz") {
        Ok(Box::new(ZipProvider { path }))
    } else if lower.ends_with(".7z") || lower.ends_with(".7zip") {
        Ok(Box::new(SevenZProvider { path }))
    } else if lower.ends_with(".rar") || lower.ends_with(".cbr") {
        Ok(Box::new(RarProvider { path }))
    } else {
        Err(AppError::Unsupported(path.to_string()))
    }
}

/// Returns (entries, was_cached). `was_cached = true` means entries came from DB cache (fast).
pub fn get_archive_entries_with_cache_info<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path_str: &str,
    cache: &ArchiveCache,
) -> Result<(Vec<ArchiveEntry>, bool)> {
    let path = Path::new(path_str);
    let mtime = path
        .metadata()?
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| AppError::Internal(e.to_string()))?
        .as_secs() as i64;

    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();

    if let Ok(Some((json, cached_mtime))) = crate::db::get_cached_archive_entries(&conn, path_str) {
        if cached_mtime == mtime {
            if let Ok(entries) = serde_json::from_str::<Vec<ArchiveEntry>>(&json) {
                return Ok((entries, true));
            }
        }
    }
    let provider = get_provider(path_str)?;
    let entries = match provider.list_entries(cache) {
        Ok(e) => e,
        Err(_) => {
            // Fallback: use 7z.exe for non-standard ZIP archives
            list_entries_via_7z(path_str)?
        }
    };
    if let Ok(json) = serde_json::to_string(&entries) {
        let _ = crate::db::set_cached_archive_entries(&conn, path_str, &json, mtime);
    }
    Ok((entries, false))
}

pub fn get_archive_entries<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path_str: &str,
    cache: &ArchiveCache,
) -> Result<Vec<ArchiveEntry>> {
    Ok(get_archive_entries_with_cache_info(app, path_str, cache)?.0)
}

pub fn get_entry_size<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
) -> Result<u64> {
    let norm = path_utils::normalize(inner_path);
    let norm = norm.as_str();
    let entries = get_archive_entries(app, archive_path, cache)?;
    entries
        .iter()
        .find(|e| e.name.replace('\\', "/") == norm)
        .map(|e| e.size)
        .ok_or_else(|| AppError::NotFound(norm.to_string()))
}

pub fn extract_single_entry(
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
) -> Result<Vec<u8>> {
    match get_provider(archive_path)?.extract_entry(inner_path, cache) {
        Ok(data) => Ok(data),
        Err(_) => extract_single_entry_via_7z_fallback(archive_path, inner_path, cache),
    }
}

/// 7z.exe fallback for non-standard archives (broken ZIP etc.)
/// Uses cached full-extract if available, otherwise single-extract + background full-extract
fn extract_single_entry_via_7z_fallback(
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
) -> Result<Vec<u8>> {
    let norm = path_utils::normalize(inner_path);
    let norm = norm.as_str();

    // 1. Check if already fully extracted (cache from previous fallback or background extract)
    if let Some(cached_temp) = cache.get_extraction_path(archive_path) {
        let p = cached_temp.join(norm);
        match std::fs::read(&p) {
            Ok(data) => return Ok(data),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
            Err(e) => return Err(e.into()),
        }
    }

    // 2. Single-file extract (fast: only extracts the one file we need)
    let temp_hash = format!("{:x}", md5::compute(archive_path.as_bytes()));
    let temp_dir = std::env::temp_dir().join(format!("tr_{}", &temp_hash[..8]));
    let _ = extract_single_via_7z(archive_path, norm, &temp_dir);
    let p = temp_dir.join(norm);
    match std::fs::read(&p) {
        Ok(data) => {
            cache.set_extraction_path(archive_path.to_string(), temp_dir.clone());
            // 3. Trigger background full extract so subsequent files are instant
            let archive_owned = archive_path.to_string();
            let temp_owned = temp_dir;
            std::thread::spawn(move || {
                let _ = extract_via_7z(&archive_owned, &temp_owned);
            });
            return Ok(data);
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
        Err(e) => return Err(e.into()),
    }

    // 4. Last resort: full extract then read
    extract_via_7z(archive_path, &temp_dir)?;
    cache.set_extraction_path(archive_path.to_string(), temp_dir.clone());
    std::fs::read(temp_dir.join(norm)).map_err(|_| AppError::NotFound(inner_path.to_string()))
}

pub fn read_entry_range(
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
    offset: u64,
    length: u64,
) -> Result<Vec<u8>> {
    match get_provider(archive_path)?.read_range(inner_path, cache, offset, length) {
        Ok(data) => Ok(data),
        Err(_) => {
            // Fallback: extract full entry, then slice
            let data = extract_single_entry(archive_path, inner_path, cache)?;
            let start = offset as usize;
            let end = std::cmp::min((offset + length) as usize, data.len());
            if start < data.len() {
                Ok(data[start..end].to_vec())
            } else {
                Err(AppError::Archive("Offset out of bounds".to_string()))
            }
        }
    }
}

pub fn full_extract_to_temp(archive_path: &str, temp_root: &Path, cancel: &std::sync::atomic::AtomicBool) -> Result<()> {
    use std::sync::atomic::Ordering::Relaxed;
    let lower = archive_path.to_lowercase();
    if lower.ends_with(".zip") || lower.ends_with(".cbz") {
        let file = std::fs::File::open(archive_path)?;
        let mut archive =
            zip::ZipArchive::new(file).map_err(|e| AppError::Archive(e.to_string()))?;
        for i in 0..archive.len() {
            if cancel.load(Relaxed) { return Ok(()); }
            let mut file = archive
                .by_index(i)
                .map_err(|e| AppError::Archive(e.to_string()))?;
            let outpath = temp_root.join(file.name().replace('\\', "/").trim_start_matches('/'));
            if file.is_dir() {
                let _ = std::fs::create_dir_all(&outpath);
            } else {
                if let Some(p) = outpath.parent() {
                    let _ = std::fs::create_dir_all(p);
                }
                let mut outfile = std::fs::File::create(&outpath)?;
                std::io::copy(&mut file, &mut outfile)?;
            }
        }
    } else if lower.ends_with(".7z") || lower.ends_with(".7zip") {
        // 7z library doesn't support cancellation, but check before starting
        if cancel.load(Relaxed) { return Ok(()); }
        sevenz_rust::decompress_file(archive_path, temp_root)
            .map_err(|e| AppError::Archive(e.to_string()))?;
    } else if lower.ends_with(".rar") || lower.ends_with(".cbr") {
        if cancel.load(Relaxed) { return Ok(()); }
        extract_via_7z(archive_path, temp_root)?;
    } else {
        return Err(AppError::Unsupported(archive_path.to_string()));
    }
    Ok(())
}
