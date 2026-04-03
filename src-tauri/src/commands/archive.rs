use crate::{archive, archive_cache, error::Result, path_utils, protocol, types::FileInfo};
use lazy_static::lazy_static;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

lazy_static! {
    static ref FULL_EXTRACT_RUNNING: AtomicBool = AtomicBool::new(false);
    /// Cancel flag: set to true to abort the current background_full_extract
    static ref FULL_EXTRACT_CANCEL: AtomicBool = AtomicBool::new(false);
}

/// Strip UI prefix (pc-, special-, favorite-, network-) only when result is an absolute path.
fn strip_path_prefix(p: &str) -> &str {
    for prefix in ["pc-", "special-", "favorite-", "network-"] {
        if p.starts_with(prefix) {
            let rest = &p[prefix.len()..];
            let rest_trim = rest.trim();
            // Only strip if result looks like absolute path (e.g. "C:/..." or "//server/...")
            if (rest_trim.len() >= 2
                && rest_trim.as_bytes()[1] == b':'
                && rest_trim.as_bytes().get(2).map_or(false, |&c| c == b'/' || c == b'\\'))
                || rest_trim.starts_with("//")
                || rest_trim.starts_with("\\\\")
            {
                return rest_trim;
            }
        }
    }
    p
}

/// Filter raw archive entries into FileInfo list for a given inner path
fn filter_archive_entries(
    entries: &[archive::ArchiveEntry],
    archive_path_owned: &str,
    inner_path: &str,
) -> Vec<FileInfo> {
    let normalized: Vec<std::borrow::Cow<str>> = entries
        .iter()
        .map(|e| {
            if e.name.contains('\\') || e.name.starts_with('/') {
                std::borrow::Cow::Owned(
                    e.name.replace('\\', "/").trim_start_matches('/').to_string()
                )
            } else {
                std::borrow::Cow::Borrowed(e.name.as_str())
            }
        })
        .collect();

    let mut current_inner = inner_path.to_string();
    let mut filtered = Vec::new();
    let mut dive_count = 0;
    const MAX_DIVE: i32 = 10;

    loop {
        filtered.clear();
        let mut seen_dirs = std::collections::HashSet::new();

        for (idx, entry_name) in normalized.iter().enumerate() {
            let entry = &entries[idx];
            if entry_name.starts_with(&current_inner) && *entry_name != current_inner {
                let relative = entry_name[current_inner.len()..].trim_start_matches('/');
                if relative.is_empty() {
                    continue;
                }

                let mut path_parts = relative.split('/');
                if let Some(first) = path_parts.next() {
                    if first.is_empty() {
                        continue;
                    }

                    let is_dir = entry.is_dir || path_parts.next().is_some();
                    let sub_vpath = if current_inner.is_empty() {
                        first.to_string()
                    } else {
                        format!("{}/{}", current_inner, first)
                    };
                    let full_vpath = format!("{}!{}", archive_path_owned, sub_vpath);

                    if is_dir {
                        if !seen_dirs.contains(first) {
                            filtered.push(FileInfo {
                                path: full_vpath,
                                name: first.to_string(),
                                is_dir: true,
                                size: 0,
                                mtime: entry.mtime,
                            });
                            seen_dirs.insert(first.to_string());
                        }
                    } else {
                        if !protocol::is_supported_content(&entry.name) {
                            continue;
                        }
                        filtered.push(FileInfo {
                            path: full_vpath,
                            name: first.to_string(),
                            is_dir: false,
                            size: entry.size,
                            mtime: entry.mtime,
                        });
                    }
                }
            }
        }

        if filtered.len() == 1 && filtered[0].is_dir && dive_count < MAX_DIVE {
            if let Some((_, r)) = protocol::get_archive_parts(&filtered[0].path) {
                current_inner = r.to_string();
            } else {
                break;
            }
            dive_count += 1;
            continue;
        }
        break;
    }
    filtered
}

/// First-batch size for streaming: return this many entries immediately, rest via event
const STREAM_FIRST_BATCH: usize = 20;

#[tauri::command]
pub async fn list_entries(app: AppHandle, path: String) -> Result<Vec<FileInfo>> {
    if path == "pc" {
        return super::fs::get_drives().await;
    }

    let path_clean = strip_path_prefix(&path).to_string();

    if let Some((archive_path_str, inner_part)) = protocol::get_archive_parts(&path_clean) {
        let archive_path_owned = archive_path_str.to_string();
        let inner_owned = path_utils::normalize(inner_part);

        // Offload synchronous archive I/O to blocking thread pool
        let app_clone = app.clone();
        let path_for_event = path_clean.clone();
        let (filtered, was_cached) = tauri::async_runtime::spawn_blocking(move || {
            let cache = app_clone.state::<std::sync::Arc<archive_cache::ArchiveCache>>();
            let (entries, was_cached) = archive::get_archive_entries_with_cache_info(&app_clone, &archive_path_owned, cache.as_ref())?;
            let filtered = filter_archive_entries(&entries, &archive_path_owned, &inner_owned);
            Ok::<(Vec<FileInfo>, bool), crate::error::AppError>((filtered, was_cached))
        })
        .await
        .map_err(|e| crate::error::AppError::Internal(format!("spawn_blocking: {}", e)))??;

        // If cached or small, return everything at once
        if was_cached || filtered.len() <= STREAM_FIRST_BATCH {
            return Ok(filtered);
        }

        // Stream: return first batch immediately, send rest via event
        let first_batch = filtered[..STREAM_FIRST_BATCH].to_vec();
        let remaining = filtered[STREAM_FIRST_BATCH..].to_vec();
        let app_for_emit = app.clone();
        tauri::async_runtime::spawn(async move {
            // Small delay to let frontend process the first batch
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            let _ = app_for_emit.emit("archive:entries:remaining", serde_json::json!({
                "path": path_for_event,
                "entries": remaining,
            }));
        });
        return Ok(first_batch);
    }

    let result = super::fs::list_directory_live(path_clean).await?;
    let app_clone = app.clone();
    let result_clone = result.clone();
    tauri::async_runtime::spawn(async move {
        let _ = super::media::start_prefetch(app_clone, result_clone).await;
    });
    Ok(result)
}

/// 複数パスをまとめて取得。IPC 往復を減らしてツリー展開時の負荷を軽減。
#[tauri::command]
pub async fn list_entries_batch(app: AppHandle, paths: Vec<String>) -> Result<Vec<Vec<FileInfo>>> {
    let mut results = Vec::with_capacity(paths.len());
    for path in paths {
        match list_entries(app.clone(), path).await {
            Ok(entries) => results.push(entries),
            Err(e) => return Err(e),
        }
    }
    Ok(results)
}

/// 書庫エントリを事前抽出して data_cache に格納。ページ送りの先読み用。
/// 対象アーカイブが未展開なら全展開もトリガーする。
#[tauri::command]
pub async fn prefetch_archive_entries(app: AppHandle, paths: Vec<String>) -> Result<()> {
    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();
    let queue = app.state::<std::sync::Arc<crate::extraction_queue::ExtractionQueue>>();

    // Trigger background full extraction if not yet extracted
    let current_archive = paths.first()
        .and_then(|p| protocol::get_archive_parts(p).map(|(a, _)| a.to_string()))
        .unwrap_or_default();

    if !current_archive.is_empty() {
        // Cancel any running background extraction for a different archive
        if FULL_EXTRACT_RUNNING.load(Ordering::Relaxed) {
            FULL_EXTRACT_CANCEL.store(true, Ordering::Relaxed);
        }

        if cache.get_extraction_path(&current_archive).is_none() {
            // Wait briefly for previous extraction to finish cancelling
            if FULL_EXTRACT_RUNNING.load(Ordering::Relaxed) {
                for _ in 0..50 {
                    if !FULL_EXTRACT_RUNNING.load(Ordering::Relaxed) { break; }
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                }
            }

            if FULL_EXTRACT_RUNNING.compare_exchange(false, true, Ordering::SeqCst, Ordering::Relaxed).is_ok() {
                FULL_EXTRACT_CANCEL.store(false, Ordering::Relaxed);
                let app_clone = app.clone();
                let archive_owned = current_archive.clone();
                tokio::spawn(async move {
                    let _ = background_full_extract(app_clone, archive_owned).await;
                    FULL_EXTRACT_RUNNING.store(false, Ordering::Relaxed);
                });
            }
        }
    }

    // Pre-extract individual entries (limited concurrency)
    let mut spawned = 0;
    const MAX_PREFETCH_SPAWNS: usize = 3;

    for path in paths {
        if spawned >= MAX_PREFETCH_SPAWNS { break; }
        if let Some((archive_path, inner_path)) = protocol::get_archive_parts(&path) {
            if !protocol::is_image_ext(inner_path) {
                continue;
            }
            let norm = crate::path_utils::normalize(inner_path);
            if cache.get_temp_file_path(archive_path, &norm).is_some() {
                continue;
            }
            let key = format!("{}!{}", archive_path, inner_path);
            if cache.get_cached_data(&key).is_some() {
                continue;
            }
            let cache_arc = std::sync::Arc::clone(&cache);
            let queue_arc = std::sync::Arc::clone(&queue);
            let archive_owned = archive_path.to_string();
            let inner_owned = inner_path.to_string();
            spawned += 1;
            tokio::spawn(async move {
                let _ = queue_arc.get_or_extract(&archive_owned, &inner_owned, cache_arc).await;
            });
        }
    }
    Ok(())
}

/// 一時ファイルパスを一括取得。書庫エントリが展開済みならそのパスを返す。
#[tauri::command]
pub async fn get_temp_file_paths(app: AppHandle, paths: Vec<String>) -> Result<Vec<Option<String>>> {
    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();
    let results: Vec<Option<String>> = paths
        .iter()
        .map(|path| {
            if let Some((archive_path, inner_path)) = protocol::get_archive_parts(path) {
                let norm = crate::path_utils::normalize(inner_path);
                cache.get_temp_file_path(archive_path, &norm)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
            } else {
                None
            }
        })
        .collect();
    Ok(results)
}

/// temp_archives 内の古いディレクトリを削除（24時間以上経過したもの）
pub fn cleanup_temp_archives(app: &AppHandle) {
    if let Ok(app_dir) = app.path().app_data_dir() {
        let temp_base = app_dir.join("temp_archives");
        if !temp_base.exists() || !temp_base.is_dir() {
            return;
        }
        let cutoff = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
            .saturating_sub(24 * 3600);
        if let Ok(entries) = std::fs::read_dir(&temp_base) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Ok(meta) = path.metadata() {
                        if let Ok(modified) = meta.modified() {
                            if let Ok(secs) = modified.duration_since(std::time::UNIX_EPOCH) {
                                if secs.as_secs() < cutoff {
                                    let _ = std::fs::remove_dir_all(&path);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

pub async fn background_full_extract(app: AppHandle, archive_path: String) -> Result<()> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| crate::error::AppError::Internal(format!("Failed to get app data dir: {}", e)))?;
    let temp_base = app_dir.join("temp_archives");
    let archive_hash = format!("{:x}", md5::compute(archive_path.as_bytes()));
    let temp_root = temp_base.join(&archive_hash[..8]);

    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();

    if temp_root.exists() {
        cache.set_temp_root(archive_path.clone(), temp_root.clone());
        cache.set_extraction_path(archive_path.clone(), temp_root.clone());
        return Ok(());
    }

    std::fs::create_dir_all(&temp_root)?;
    cache.set_temp_root(archive_path.clone(), temp_root.clone());
    cache.set_extraction_path(archive_path.clone(), temp_root.clone());

    // Offload heavy extraction to blocking thread pool with cancellation support
    let archive_path_clone = archive_path.clone();
    let temp_root_clone = temp_root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        archive::full_extract_to_temp(&archive_path_clone, &temp_root_clone, &FULL_EXTRACT_CANCEL)
    })
    .await
    .map_err(|e| crate::error::AppError::Internal(format!("spawn_blocking: {}", e)))??;
    Ok(())
}
