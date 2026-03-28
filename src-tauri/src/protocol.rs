use crate::archive_cache::ArchiveCache;
use crate::extraction_queue::ExtractionQueue;
use crate::error::Result;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use tauri::{AppHandle, Manager, Runtime};

/// Fast hash for ETag generation (no need for cryptographic strength)
fn fast_hash(s: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    s.hash(&mut hasher);
    hasher.finish()
}

pub fn parse_range(
    range_header: Option<&str>,
    file_len: u64,
    max_chunk_size: u64,
) -> (u64, u64, bool) {
    let end_cap = file_len.saturating_sub(1);
    if let Some(range) = range_header {
        if range.starts_with("bytes=") {
            let range_str = &range["bytes=".len()..];
            if range_str.starts_with('-') {
                let suffix = range_str[1..].parse::<u64>().unwrap_or(0);
                let s = if suffix >= file_len {
                    0
                } else {
                    file_len - suffix
                };
                return (s, end_cap, true);
            } else {
                let parts: Vec<&str> = range_str.split('-').collect();
                let s = parts[0].parse::<u64>().unwrap_or(0);
                let e_requested = if parts.len() > 1 && !parts[1].is_empty() {
                    parts[1].parse::<u64>().unwrap_or(end_cap)
                } else {
                    end_cap
                };
                let e = std::cmp::min(
                    e_requested,
                    std::cmp::min(
                        s.saturating_add(max_chunk_size).saturating_sub(1),
                        end_cap,
                    ),
                );
                return (s, e, true);
            }
        }
    }
    (0, end_cap, false)
}

pub fn get_archive_parts(path: &str) -> Option<(&str, &str)> {
    let lower = path.to_lowercase();
    let archive_exts = [
        ".zip", ".rar", ".cbz", ".cbr", ".7z", ".7zip",
        ".tar", ".gz", ".bz2", ".xz", ".iso", ".lzh", ".lha", ".lzma",
    ];
    // Scan for '!' separator and check if preceding portion ends with an archive extension.
    // '!' typically appears 0-1 times, so this is effectively O(1).
    let mut search_from = 0;
    let mut best: Option<usize> = None;
    while let Some(idx) = lower[search_from..].find('!') {
        let bang_pos = search_from + idx;
        let before = &lower[..bang_pos];
        if archive_exts.iter().any(|ext| before.ends_with(ext)) {
            best = Some(bang_pos);
        }
        search_from = bang_pos + 1;
    }
    best.map(|i| (&path[..i], &path[i + 1..]))
}

fn get_ext(path: &str) -> &str {
    match path.rfind('.') {
        Some(i) => &path[i + 1..],
        None => "",
    }
}

pub fn is_image_ext(path: &str) -> bool {
    let ext = get_ext(path);
    ext.eq_ignore_ascii_case("jpg")
        || ext.eq_ignore_ascii_case("jpeg")
        || ext.eq_ignore_ascii_case("png")
        || ext.eq_ignore_ascii_case("gif")
        || ext.eq_ignore_ascii_case("webp")
        || ext.eq_ignore_ascii_case("bmp")
        || ext.eq_ignore_ascii_case("avif")
        || ext.eq_ignore_ascii_case("ico")
        || ext.eq_ignore_ascii_case("tiff")
}

pub fn is_archive_ext(path: &str) -> bool {
    let ext = get_ext(path);
    ext.eq_ignore_ascii_case("zip")
        || ext.eq_ignore_ascii_case("cbz")
        || ext.eq_ignore_ascii_case("7z")
        || ext.eq_ignore_ascii_case("7zip")
        || ext.eq_ignore_ascii_case("rar")
        || ext.eq_ignore_ascii_case("cbr")
        || ext.eq_ignore_ascii_case("tar")
        || ext.eq_ignore_ascii_case("gz")
        || ext.eq_ignore_ascii_case("bz2")
        || ext.eq_ignore_ascii_case("xz")
}

pub fn is_video_ext(path: &str) -> bool {
    let ext = get_ext(path);
    ext.eq_ignore_ascii_case("mp4")
        || ext.eq_ignore_ascii_case("mkv")
        || ext.eq_ignore_ascii_case("avi")
        || ext.eq_ignore_ascii_case("mov")
        || ext.eq_ignore_ascii_case("wmv")
        || ext.eq_ignore_ascii_case("webm")
        || ext.eq_ignore_ascii_case("flv")
        || ext.eq_ignore_ascii_case("m4v")
}

pub fn is_audio_ext(path: &str) -> bool {
    let ext = get_ext(path);
    ext.eq_ignore_ascii_case("mp3")
        || ext.eq_ignore_ascii_case("wav")
        || ext.eq_ignore_ascii_case("ogg")
        || ext.eq_ignore_ascii_case("flac")
        || ext.eq_ignore_ascii_case("m4a")
        || ext.eq_ignore_ascii_case("aac")
}

/// Resize image data to fit within max_w × max_h, encoding as JPEG quality 90.
/// Returns original data if image is already small enough or on any error.
fn maybe_resize_image(data: Vec<u8>, max_w: u32, max_h: u32) -> (Vec<u8>, &'static str) {
    // Skip resize for small files — decoding overhead not worth it
    if data.len() < 1_000_000 {
        return (data, "");
    }
    let img = match image::load_from_memory(&data) {
        Ok(img) => img,
        Err(_) => return (data, ""),
    };
    if img.width() <= max_w && img.height() <= max_h {
        return (data, "");
    }

    use fast_image_resize as fr;
    use std::num::NonZeroU32;

    let scale = f64::min(max_w as f64 / img.width() as f64, max_h as f64 / img.height() as f64);
    let new_w = std::cmp::max(1, (img.width() as f64 * scale) as u32);
    let new_h = std::cmp::max(1, (img.height() as f64 * scale) as u32);

    let src_w = match NonZeroU32::new(img.width()) { Some(v) => v, None => return (data, "") };
    let src_h = match NonZeroU32::new(img.height()) { Some(v) => v, None => return (data, "") };
    let dst_w = match NonZeroU32::new(new_w) { Some(v) => v, None => return (data, "") };
    let dst_h = match NonZeroU32::new(new_h) { Some(v) => v, None => return (data, "") };

    let src_image = match fr::Image::from_vec_u8(src_w, src_h, img.to_rgba8().into_raw(), fr::PixelType::U8x4) {
        Ok(img) => img,
        Err(_) => return (data, ""),
    };

    let mut dst_image = fr::Image::new(dst_w, dst_h, fr::PixelType::U8x4);
    // Use Bilinear for speed (faster than Lanczos3, good enough for display)
    let mut resizer = fr::Resizer::new(fr::ResizeAlg::Convolution(fr::FilterType::Bilinear));
    if resizer.resize(&src_image.view(), &mut dst_image.view_mut()).is_err() {
        return (data, "");
    }

    let rgba = match image::RgbaImage::from_raw(new_w, new_h, dst_image.into_vec()) {
        Some(img) => img,
        None => return (data, ""),
    };

    let mut buf = std::io::Cursor::new(Vec::new());
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 90);
    if image::DynamicImage::ImageRgba8(rgba).write_with_encoder(encoder).is_err() {
        return (data, "");
    }
    (buf.into_inner(), "image/jpeg")
}

/// Parse maxw/maxh from query string
fn parse_resize_params(query: &str) -> Option<(u32, u32)> {
    let mut max_w = None;
    let mut max_h = None;
    for pair in query.split('&') {
        if let Some(val) = pair.strip_prefix("maxw=") {
            max_w = val.parse().ok();
        } else if let Some(val) = pair.strip_prefix("maxh=") {
            max_h = val.parse().ok();
        }
    }
    match (max_w, max_h) {
        (Some(w), Some(h)) if w > 0 && h > 0 => Some((w, h)),
        _ => None,
    }
}

pub fn is_supported_content(path: &str) -> bool {
    is_image_ext(path) || is_archive_ext(path) || is_video_ext(path) || is_audio_ext(path)
}

fn build_response(
    status: u16,
    etag: &str,
    mime: &str,
    cache_control: &str,
    body: Vec<u8>,
) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("ETag", etag)
        .header("Cache-Control", cache_control)
        .header("Content-Type", mime)
        .body(body)
        .unwrap_or_else(|_| tauri::http::Response::default())
}

async fn handle_thumbnail_request<R: Runtime>(
    handle: &AppHandle<R>,
    path: &str,
    cache: &ArchiveCache,
    etag: &str,
) -> Result<tauri::http::Response<Vec<u8>>> {
    let data = crate::thumbnails::get_thumbnail(handle, path, cache).await?;
    Ok(build_response(200, etag, "image/jpeg", "public, max-age=86400", data))
}

async fn handle_archive_request<R: Runtime>(
    handle: &AppHandle<R>,
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
    etag: &str,
    range: Option<&str>,
    resize: Option<(u32, u32)>,
) -> Result<tauri::http::Response<Vec<u8>>> {
    let inner_norm = inner_path
        .replace('\\', "/")
        .trim_start_matches('/')
        .to_string();
    let file_len = crate::archive::get_entry_size(handle, archive_path, &inner_norm, cache)?;
    let (start, end, is_range) = parse_range(range, file_len, 10 * 1024 * 1024);
    let chunk_len = (end - start + 1) as usize;

    let mut data = Vec::new();
    let mut from_temp = false;
    // Try to read from temp cache; open file directly (avoids TOCTOU with exists+open)
    if let Some(target_temp) = cache.get_temp_file_path(archive_path, &inner_norm) {
        if let Ok(mut f) = std::fs::File::open(&target_temp) {
            if f.seek(SeekFrom::Start(start)).is_ok() {
                let mut b = vec![0; chunk_len];
                if f.read_exact(&mut b).is_ok() {
                    data = b;
                    from_temp = true;
                }
            }
        }
    }
    if !from_temp {
        let is_full_file = start == 0 && chunk_len as u64 == file_len;
        if is_full_file {
            let queue = handle.state::<ExtractionQueue>();
            let cache_arc = handle.state::<std::sync::Arc<ArchiveCache>>();
            let arc_data = queue
                .get_or_extract(archive_path, &inner_norm, (*cache_arc).clone())
                .await?;
            // Avoid cloning if we're the sole owner of the Arc
            data = match std::sync::Arc::try_unwrap(arc_data) {
                Ok(vec) => vec,
                Err(arc) => (*arc).clone(),
            };
        } else {
            data = crate::archive::read_entry_range(
                archive_path,
                &inner_norm,
                cache,
                start,
                chunk_len as u64,
            )?;
        }
    }

    let mut mime = mime_guess::from_path(&inner_norm)
        .first_or_octet_stream()
        .to_string();

    // Apply resize for display optimization (only for full-file image requests)
    if !is_range {
        if let Some((max_w, max_h)) = resize {
            if is_image_ext(&inner_norm) {
                let (resized, new_mime) = tokio::task::spawn_blocking(move || {
                    maybe_resize_image(data, max_w, max_h)
                }).await.unwrap_or_else(|_| (Vec::new(), ""));
                data = resized;
                if !new_mime.is_empty() {
                    mime = new_mime.to_string();
                }
            }
        }
    }

    let status = if is_range { 206 } else { 200 };
    // Archives are immutable — cache aggressively
    let mut resp = build_response(status, etag, &mime, "public, max-age=604800", data);
    if is_range {
        if let Ok(val) = format!("bytes {}-{}/{}", start, end, file_len).parse() {
            resp.headers_mut().insert("Content-Range", val);
        }
    }
    Ok(resp)
}

fn handle_local_file_request(
    path: &str,
    range: Option<&str>,
    resize: Option<(u32, u32)>,
) -> Result<tauri::http::Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let meta = file.metadata()?;
    let file_len = meta.len();
    let (start, end, is_range) = parse_range(range, file_len, 8 * 1024 * 1024);
    let chunk_len = (end - start + 1) as usize;
    let mut buf = vec![0; chunk_len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut buf)?;

    let mut mime = mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string();

    // Resize is handled by the caller (handle_request) via spawn_blocking
    let status = if is_range { 206 } else { 200 };
    let mut resp = tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes");
    if is_range {
        resp = resp.header(
            "Content-Range",
            format!("bytes {}-{}/{}", start, end, file_len),
        );
    }
    Ok(resp.body(buf).unwrap())
}

pub async fn handle_request<R: Runtime>(
    handle: &AppHandle<R>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let full_path = request.uri().path();
    // The path() from Uri usually excludes query/fragment.
    // We decode it safely. urlencoding::decode returns Result<Cow<str>, _>.
    let decoded_path = urlencoding::decode(full_path)
        .unwrap_or(std::borrow::Cow::Borrowed(full_path))
        .to_string();
    let path_str = decoded_path.trim_start_matches('/').to_string();

    // Security: reject directory traversal attempts
    if path_str.contains("..") {
        return tauri::http::Response::builder()
            .status(403)
            .body(b"Forbidden".to_vec())
            .unwrap();
    }

    let query = request.uri().query().unwrap_or("");
    let is_thumb = query.contains("type=thumb");
    let resize_params = parse_resize_params(query);
    let range = request.headers().get("Range").and_then(|h| h.to_str().ok());
    let if_none_match = request
        .headers()
        .get("If-None-Match")
        .and_then(|h| h.to_str().ok());

    let archive_parts = get_archive_parts(&path_str);

    let mut etag = String::new();
    if let Some((archive, inner)) = archive_parts {
        if let Ok(meta) = std::fs::metadata(archive) {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let resize_tag = match resize_params {
                Some((w, h)) => format!("r{}x{}", w, h),
                None => "f".to_string(),
            };
            etag = format!(
                "W/\"{:x}-{:x}-{:x}-{}\"",
                fast_hash(inner),
                mtime,
                meta.len(),
                if is_thumb { "t".to_string() } else { resize_tag.clone() }
            );
        }
    } else if let Ok(meta) = std::fs::metadata(&path_str) {
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let resize_tag = match resize_params {
            Some((w, h)) => format!("r{}x{}", w, h),
            None => "f".to_string(),
        };
        etag = format!(
            "W/\"{:x}-{:x}-{:x}-{}\"",
            fast_hash(&path_str),
            mtime,
            meta.len(),
            if is_thumb { "t".to_string() } else { resize_tag }
        );
    }

    if !etag.is_empty() && if_none_match == Some(&etag) {
        return build_response(304, &etag, "text/plain", "public, max-age=3600", Vec::new());
    }

    let cache = handle.state::<std::sync::Arc<ArchiveCache>>();
    let result = if is_thumb {
        handle_thumbnail_request(handle, &path_str, cache.as_ref(), &etag).await
    } else if let Some((archive, inner)) = archive_parts {
        handle_archive_request(handle, archive, inner, cache.as_ref(), &etag, range, resize_params).await
    } else {
        let mut res = handle_local_file_request(&path_str, range, resize_params);
        // Apply resize via spawn_blocking for local files (non-range image requests)
        if let Ok(ref mut resp) = res {
            if !range.is_some() {
                if let Some((max_w, max_h)) = resize_params {
                    if is_image_ext(&path_str) {
                        let body = std::mem::take(resp.body_mut());
                        let (resized, new_mime) = tokio::task::spawn_blocking(move || {
                            maybe_resize_image(body, max_w, max_h)
                        }).await.unwrap_or_else(|_| (Vec::new(), ""));
                        *resp.body_mut() = resized;
                        if !new_mime.is_empty() {
                            resp.headers_mut().insert("Content-Type", new_mime.parse().unwrap());
                        }
                    }
                }
            }
        }
        res
    };

    match result {
        Ok(resp) => resp,
        Err(e) => {
            #[cfg(debug_assertions)]
            eprintln!("[Protocol] Error: {}", e);
            tauri::http::Response::builder()
                .status(404)
                .body(e.to_string().as_bytes().to_vec())
                .unwrap()
        }
    }
}
