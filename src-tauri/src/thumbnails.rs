use crate::archive;
use crate::archive_cache::ArchiveCache;
use crate::error::{AppError, Result};
use crate::protocol::is_image_ext;
use lazy_static::lazy_static;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::Semaphore;

lazy_static! {
    static ref THUMB_SEMAPHORE: Arc<Semaphore> = Arc::new(Semaphore::new(num_cpus::get().max(2)));
}

/**
 * Backend thumbnail generation
 * Resizes images on-the-fly and caches them in app_data/thumbnails.
 */
pub async fn get_thumbnail<R: Runtime>(
    handle: &AppHandle<R>,
    path: &str,
    cache: &ArchiveCache,
) -> Result<Vec<u8>> {
    let app_dir = handle.path().app_data_dir()?;
    let thumb_dir = app_dir.join("thumbnails");
    if !thumb_dir.exists() {
        std::fs::create_dir_all(&thumb_dir)?;
    }

    // Use hash of the full path for cache filename
    let path_hash = format!("{:x}", md5::compute(path.as_bytes()));
    let thumb_path = thumb_dir.join(format!("{}.jpg", path_hash));

    // Check disk cache first
    if thumb_path.exists() {
        return Ok(std::fs::read(thumb_path)?);
    }

    // Heavy start: thumbnail generation
    // Use an async wait on the semaphore to limit concurrency without immediate failure
    let _permit = THUMB_SEMAPHORE
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;

    // Load original data
    let data = if let Some((archive_path, inner_path)) = crate::protocol::get_archive_parts(path) {
        archive::extract_single_entry(archive_path, inner_path, cache)?
    } else {
        let path_obj = Path::new(path);
        if path_obj.is_dir() {
            // Find first image recursively in directory
            let first_img = find_first_image_recursive(path_obj, 0)?;
            std::fs::read(first_img)?
        } else if crate::protocol::is_archive_ext(path) {
            // Find first image in archive
            find_first_image_in_archive(handle, path, cache).await?
        } else if crate::protocol::is_video_ext(path) {
            #[cfg(target_os = "windows")]
            {
                crate::win_shell::get_shell_thumbnail(path_obj)?
            }
            #[cfg(not(target_os = "windows"))]
            {
                return Err(AppError::Unsupported("Video thumbnails".to_string()));
            }
        } else {
            std::fs::read(path)?
        }
    };

    // Load and Resize using image crate
    let img = image::load_from_memory(&data).map_err(|e| AppError::Internal(e.to_string()))?;

    // Create a square-ish thumbnail (max height/width 256)
    // Use fast_image_resize for MUCH faster processing
    use fast_image_resize as fr;
    use std::num::NonZeroU32;

    let width = NonZeroU32::new(img.width())
        .ok_or_else(|| AppError::Internal("Image has zero width".to_string()))?;
    let height = NonZeroU32::new(img.height())
        .ok_or_else(|| AppError::Internal("Image has zero height".to_string()))?;

    // Calculate thumbnail dimensions maintaining aspect ratio
    let (n_width, n_height) = if img.width() > img.height() {
        (256, (256 * img.height() / img.width()))
    } else {
        ((256 * img.width() / img.height()), 256)
    };
    let n_width = std::cmp::max(1, n_width);
    let n_height = std::cmp::max(1, n_height);

    let dst_width = NonZeroU32::new(n_width)
        .ok_or_else(|| AppError::Internal("Thumbnail width is zero".to_string()))?;
    let dst_height = NonZeroU32::new(n_height)
        .ok_or_else(|| AppError::Internal("Thumbnail height is zero".to_string()))?;

    let src_image = fr::Image::from_vec_u8(
        width,
        height,
        img.to_rgba8().into_raw(),
        fr::PixelType::U8x4,
    )
    .map_err(|e| AppError::Internal(e.to_string()))?;

    let mut dst_image = fr::Image::new(dst_width, dst_height, fr::PixelType::U8x4);

    let mut resizer = fr::Resizer::new(fr::ResizeAlg::Convolution(fr::FilterType::Bilinear));
    resizer
        .resize(&src_image.view(), &mut dst_image.view_mut())
        .map_err(|e| AppError::Internal(e.to_string()))?;

    // Convert back to image::DynamicImage to write as JPEG
    let thumb_rgba = image::RgbaImage::from_raw(n_width, n_height, dst_image.into_vec())
        .ok_or_else(|| AppError::Internal("Failed to create RGBA image".to_string()))?;
    let thumb = image::DynamicImage::ImageRgba8(thumb_rgba);

    let mut out = Cursor::new(Vec::new());
    // Write as JPEG with decent quality
    thumb
        .write_to(&mut out, image::ImageFormat::Jpeg)
        .map_err(|e| AppError::Internal(e.to_string()))?;
    let thumb_data = out.into_inner();

    // Persist to cache folder (log errors but continue)
    if let Err(e) = std::fs::write(&thumb_path, &thumb_data) {
        eprintln!("[Thumbnails] Failed to cache thumbnail {:?}: {}", thumb_path, e);
    }

    Ok(thumb_data)
}

fn find_first_image_recursive(dir: &Path, depth: u32) -> Result<PathBuf> {
    if depth > 3 {
        return Err(AppError::Internal("Max depth reached".to_string()));
    }

    if let Ok(entries) = std::fs::read_dir(dir) {
        let mut subdirs = Vec::new();
        let mut count = 0;

        for entry in entries.flatten() {
            count += 1;
            if count > 50 {
                break;
            } // Limit entries per dir to avoid freezing on huge folders

            let p = entry.path();
            if p.is_file() && is_image_ext(&p.to_string_lossy()) {
                return Ok(p);
            }
            if p.is_dir() {
                subdirs.push(p);
            }
        }

        // Priority 2: Subdirectories (limit to first few)
        for p in subdirs.into_iter().take(3) {
            if let Ok(found) = find_first_image_recursive(&p, depth + 1) {
                return Ok(found);
            }
        }
    }

    Err(AppError::NotFound(
        "No image found in directory".to_string(),
    ))
}

async fn find_first_image_in_archive<R: Runtime>(
    handle: &AppHandle<R>,
    path: &str,
    cache: &ArchiveCache,
) -> Result<Vec<u8>> {
    let entries = archive::get_archive_entries(handle, path, cache)?;
    for e in entries {
        if !e.is_dir && is_image_ext(&e.name) {
            return archive::extract_single_entry(path, &e.name, cache);
        }
    }
    Err(AppError::NotFound("No image found in archive".to_string()))
}
