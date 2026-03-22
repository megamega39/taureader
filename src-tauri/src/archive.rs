use crate::archive_cache::ArchiveCache;
use crate::error::{AppError, Result};
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;
use tauri::Manager;

lazy_static! {
    static ref RAR_LOCK: Mutex<()> = Mutex::new(());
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
        let mut entries = Vec::new();
        for i in 0..archive.len() {
            let file = archive
                .by_index(i)
                .map_err(|e| AppError::Archive(e.to_string()))?;
            // Prefer ExtendedTimestamp (Unix mtime) when present; fallback to DOS DateTime
            let mtime = file
                .extra_data_fields()
                .find_map(|ef| {
                    if let zip::ExtraField::ExtendedTimestamp(et) = ef {
                        et.mod_time().map(|t| t as i64)
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    file.last_modified().and_then(|dt| {
                        chrono::NaiveDate::from_ymd_opt(
                            dt.year() as i32,
                            dt.month() as u32,
                            dt.day() as u32,
                        )
                        .and_then(|d| {
                            chrono::NaiveTime::from_hms_opt(
                                dt.hour() as u32,
                                dt.minute() as u32,
                                dt.second() as u32,
                            )
                            .map(|t| d.and_time(t))
                        })
                        .map(|ndt| ndt.and_utc().timestamp())
                    })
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
        let target = inner_path.to_string();
        sevenz_rust::decompress_file_with_extract_fn(Path::new(self.path), "", |entry, r, _| {
            if entry.name().replace('\\', "/") == target {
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
        let _lock = RAR_LOCK.lock().unwrap();
        if let Some(cached_temp) = cache.get_extraction_path(self.path) {
            return self.list_temp_dir(&cached_temp);
        }
        let temp_hash = format!("{:x}", md5::compute(self.path.as_bytes()));
        let temp_dir = std::env::temp_dir().join(format!("taureader_rar_{}", temp_hash));
        std::fs::create_dir_all(&temp_dir)
            .map_err(|e| AppError::Archive(format!("Failed to create temp dir: {}", e)))?;
        let path_buf = Path::new(self.path).canonicalize()
            .map_err(|e| AppError::Archive(format!("RAR file not found or inaccessible: {} ({})", self.path, e)))?;
        let rar_path = path_buf.to_string_lossy();
        let archive = rar::Archive::extract_all(&*rar_path, &temp_dir.to_string_lossy(), "")
            .map_err(|e| AppError::Archive(format!("RAR extract failed for {:?}: {}", self.path, e)))?;
        cache.set_extraction_path(self.path.to_string(), temp_dir.clone());
        let mut entries = Vec::new();
        for e in &archive.files {
            // RAR5: mtime may be in extra block (when extra_area has FileTimeBlock); base mtime is Unix sec when flags.time
            let mtime = e.extra
                .file_time
                .as_ref()
                .and_then(|ft| ft.modification_time)
                .map(|ndt| ndt.and_utc().timestamp())
                .unwrap_or_else(|| e.mtime as i64);
            entries.push(ArchiveEntry {
                name: e.name.clone().replace('\\', "/"),
                is_dir: e.flags.directory,
                size: e.unpacked_size,
                mtime,
            });
        }
        Ok(entries)
    }

    fn extract_entry(&self, inner_path: &str, cache: &ArchiveCache) -> Result<Vec<u8>> {
        if let Some(cached_temp) = cache.get_extraction_path(self.path) {
            let p = cached_temp.join(inner_path.replace('\\', "/").trim_start_matches('/'));
            if p.exists() {
                return Ok(std::fs::read(p)?);
            }
        }
        self.list_entries(cache)?; // Force extraction
        if let Some(cached_temp) = cache.get_extraction_path(self.path) {
            let p = cached_temp.join(inner_path.replace('\\', "/").trim_start_matches('/'));
            if p.exists() {
                return Ok(std::fs::read(p)?);
            }
        }
        Err(AppError::NotFound(inner_path.to_string()))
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

pub fn get_archive_entries<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path_str: &str,
    cache: &ArchiveCache,
) -> Result<Vec<ArchiveEntry>> {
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
                return Ok(entries);
            }
        }
    }
    let provider = get_provider(path_str)?;
    let entries = provider.list_entries(cache)?;
    if let Ok(json) = serde_json::to_string(&entries) {
        let _ = crate::db::set_cached_archive_entries(&conn, path_str, &json, mtime);
    }
    Ok(entries)
}

pub fn get_entry_size<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
) -> Result<u64> {
    let norm = inner_path
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string();
    let entries = get_archive_entries(app, archive_path, cache)?;
    entries
        .into_iter()
        .find(|e| e.name.replace('\\', "/") == norm)
        .map(|e| e.size)
        .ok_or_else(|| AppError::NotFound(norm))
}

pub fn extract_single_entry(
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
) -> Result<Vec<u8>> {
    get_provider(archive_path)?.extract_entry(inner_path, cache)
}

pub fn read_entry_range(
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
    offset: u64,
    length: u64,
) -> Result<Vec<u8>> {
    get_provider(archive_path)?.read_range(inner_path, cache, offset, length)
}

pub fn full_extract_to_temp(archive_path: &str, temp_root: &Path) -> Result<()> {
    let lower = archive_path.to_lowercase();
    if lower.ends_with(".zip") || lower.ends_with(".cbz") {
        let file = std::fs::File::open(archive_path)?;
        let mut archive =
            zip::ZipArchive::new(file).map_err(|e| AppError::Archive(e.to_string()))?;
        for i in 0..archive.len() {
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
        sevenz_rust::decompress_file(archive_path, temp_root)
            .map_err(|e| AppError::Archive(e.to_string()))?;
    } else if lower.ends_with(".rar") || lower.ends_with(".cbr") {
        let path_buf = Path::new(archive_path).canonicalize()
            .map_err(|e| AppError::Archive(format!("RAR file not found: {} ({})", archive_path, e)))?;
        let rar_path = path_buf.to_string_lossy();
        let _ = rar::Archive::extract_all(&*rar_path, &temp_root.to_string_lossy(), "")
            .map_err(|e| AppError::Archive(e.to_string()))?;
    } else {
        return Err(AppError::Unsupported(archive_path.to_string()));
    }
    Ok(())
}
