use crate::{archive, archive_cache, error::Result, protocol, types::FileInfo};
use std::io::Read;
use std::path::Path;
use tauri::{AppHandle, Manager, Runtime};

#[tauri::command]
pub async fn get_media_data(app: AppHandle, path: String) -> Result<Vec<u8>> {
    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();

    if let Some((archive_path_str, inner_path_str)) = protocol::get_archive_parts(&path) {
        if let Some(temp_path) = cache.get_temp_file_path(archive_path_str, inner_path_str) {
            if let Ok(mut file) = std::fs::File::open(temp_path) {
                let mut buf = Vec::new();
                if file.read_to_end(&mut buf).is_ok() {
                    return Ok(buf);
                }
            }
        }
    }

    if let Some(cached_data) = cache.get_cached_data(&path) {
        return Ok(cached_data.to_vec());
    }

    if let Some((archive_path_str, inner_path_str)) = protocol::get_archive_parts(&path) {
        match archive::extract_single_entry(archive_path_str, inner_path_str, cache.as_ref()) {
            Ok(data) => {
                let arc_data = std::sync::Arc::new(data);
                cache.add_cached_data(path.clone(), std::sync::Arc::clone(&arc_data));

                let app_clone = app.clone();
                let path_clone = path.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = prefetch_next_entry(app_clone, path_clone).await;
                });

                return Ok(std::sync::Arc::try_unwrap(arc_data).unwrap_or_else(|a| (*a).to_vec()));
            }
            Err(e) => return Err(e),
        }
    }

    let path_buf = Path::new(&path);
    if !path_buf.exists() {
        return Err(crate::error::AppError::NotFound(path));
    }

    const MAX_DIRECT_SIZE: u64 = 10 * 1024 * 1024;
    let metadata = std::fs::metadata(path_buf)?;
    if metadata.len() > MAX_DIRECT_SIZE {
        return Err(crate::error::AppError::Internal(
            "File too large".to_string(),
        ));
    }

    let mut file = std::fs::File::open(path_buf)?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    Ok(buf)
}

pub async fn prefetch_next_entry<R: Runtime>(
    app: AppHandle<R>,
    current_path: String,
) -> Result<()> {
    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();
    let (archive_path_str, inner_path_str) = protocol::get_archive_parts(&current_path)
        .ok_or_else(|| crate::error::AppError::NotFound("Not an archive path".to_string()))?;
    let inner_path = inner_path_str
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string();

    let entries = archive::get_archive_entries(&app, archive_path_str, cache.as_ref())?;
    let mut found_current = false;
    let mut next_inner_path = None;

    for e in entries {
        let name = e
            .name
            .replace('\\', "/")
            .trim_start_matches('/')
            .to_string();
        if found_current {
            if protocol::is_image_ext(&name) {
                next_inner_path = Some(name);
                break;
            }
        } else if name == inner_path {
            found_current = true;
        }
    }

    if let Some(next_inner) = next_inner_path {
        let full_next_path = format!("{}!{}", archive_path_str, next_inner);
        if cache.get_cached_data(&full_next_path).is_some() {
            return Ok(());
        }

        if let Ok(b) = archive::extract_single_entry(archive_path_str, &next_inner, cache.as_ref()) {
            cache.add_cached_data(full_next_path, std::sync::Arc::new(b));
        }
    }

    Ok(())
}

pub async fn start_prefetch<R: Runtime>(app: AppHandle<R>, files: Vec<FileInfo>) {
    let cache = app.state::<std::sync::Arc<archive_cache::ArchiveCache>>();

    // Phase 1: Index archives
    let archives: Vec<_> = files
        .iter()
        .filter(|f| !f.is_dir && protocol::is_archive_ext(&f.path))
        .take(30)
        .cloned()
        .collect();

    for archive_info in archives {
        let _ = crate::archive::get_archive_entries(&app, &archive_info.path, cache.as_ref());
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }

    // Phase 2: Proactive Thumbnails
    let thumb_targets: Vec<_> = files
        .iter()
        .filter(|f| {
            let path = f.path.to_lowercase();
            f.is_dir
                || protocol::is_image_ext(&path)
                || protocol::is_archive_ext(&path)
                || protocol::is_video_ext(&path)
        })
        .take(40)
        .cloned()
        .collect();

    for target in thumb_targets {
        let _ = crate::thumbnails::get_thumbnail(&app, &target.path, &*cache).await;
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
}

#[tauri::command]
pub fn log_to_terminal(msg: String) {
    #[cfg(debug_assertions)]
    eprintln!("[Frontend] {}", msg);
}

/// Check if ffmpeg sidecar is available
#[tauri::command]
pub fn has_ffmpeg(app: AppHandle) -> bool {
    use tauri_plugin_shell::ShellExt;
    app.shell().sidecar("ffmpeg").is_ok()
}

/// Transcode a video file to H.264/AAC MP4 using ffmpeg sidecar.
/// Returns the path to the transcoded temporary file.
#[tauri::command]
pub async fn transcode_video(app: AppHandle, path: String) -> Result<String> {
    use tauri_plugin_shell::ShellExt;
    use tauri::Manager;

    let temp_dir = app
        .path()
        .temp_dir()
        .map_err(|e| crate::error::AppError::Internal(e.to_string()))?;
    let transcode_dir = temp_dir.join("taureader_transcode");
    std::fs::create_dir_all(&transcode_dir)?;

    // Generate output filename based on hash of input path
    let hash = format!("{:x}", md5::compute(&path));
    let out_path = transcode_dir.join(format!("{}.mp4", hash));

    // Return cached result if already transcoded
    if out_path.exists() {
        return Ok(out_path.to_string_lossy().to_string());
    }

    let out_str = out_path.to_string_lossy().to_string();

    let output = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| crate::error::AppError::Internal(format!("ffmpeg not found: {}", e)))?
        .args([
            "-i", &path,
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-crf", "18",
            "-c:a", "aac",
            "-b:a", "192k",
            "-movflags", "+faststart",
            "-y",
            &out_str,
        ])
        .output()
        .await
        .map_err(|e| crate::error::AppError::Internal(format!("ffmpeg failed: {}", e)))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        // Clean up failed output
        let _ = std::fs::remove_file(&out_path);
        return Err(crate::error::AppError::Internal(format!(
            "ffmpeg transcode failed: {}",
            stderr.chars().take(500).collect::<String>()
        )));
    }

    Ok(out_str)
}
