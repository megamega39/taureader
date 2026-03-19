use crate::archive_cache::ArchiveCache;
use crate::extraction_queue::ExtractionQueue;
use crate::error::Result;
use std::io::{Read, Seek, SeekFrom};
use tauri::{AppHandle, Manager, Runtime};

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
    let exts = [
        ".zip!", ".rar!", ".cbz!", ".cbr!", ".7z!", ".7zip!", ".tar!", ".gz!", ".bz2!", ".xz!",
        ".iso!", ".lzh!", ".lha!", ".lzma!",
    ];
    let mut best_match: Option<(usize, usize)> = None;
    for ext in exts {
        let mut start = 0;
        while let Some(idx) = lower[start..].find(ext) {
            let actual_idx = start + idx;
            if best_match.is_none() || actual_idx > best_match.unwrap().0 {
                best_match = Some((actual_idx, ext.len()));
            }
            start = actual_idx + 1;
        }
    }
    if let Some((idx, ext_len)) = best_match {
        return Some((&path[..idx + ext_len - 1], &path[idx + ext_len..]));
    }
    None
}

pub fn is_image_ext(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".jpg")
        || l.ends_with(".jpeg")
        || l.ends_with(".png")
        || l.ends_with(".gif")
        || l.ends_with(".webp")
        || l.ends_with(".bmp")
        || l.ends_with(".avif")
        || l.ends_with(".ico")
        || l.ends_with(".tiff")
}

pub fn is_archive_ext(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".zip")
        || l.ends_with(".cbz")
        || l.ends_with(".7z")
        || l.ends_with(".7zip")
        || l.ends_with(".rar")
        || l.ends_with(".cbr")
        || l.ends_with(".tar")
        || l.ends_with(".gz")
        || l.ends_with(".bz2")
        || l.ends_with(".xz")
}

pub fn is_video_ext(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".mp4")
        || l.ends_with(".mkv")
        || l.ends_with(".avi")
        || l.ends_with(".mov")
        || l.ends_with(".wmv")
        || l.ends_with(".webm")
        || l.ends_with(".flv")
        || l.ends_with(".m4v")
}

pub fn is_audio_ext(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".mp3")
        || l.ends_with(".wav")
        || l.ends_with(".ogg")
        || l.ends_with(".flac")
        || l.ends_with(".m4a")
        || l.ends_with(".aac")
}

pub fn is_supported_content(path: &str) -> bool {
    is_image_ext(path) || is_archive_ext(path) || is_video_ext(path) || is_audio_ext(path)
}

fn build_response(
    status: u16,
    etag: &str,
    mime: &str,
    body: Vec<u8>,
) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("ETag", etag)
        .header("Cache-Control", "public, max-age=3600")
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
    Ok(build_response(200, etag, "image/jpeg", data))
}

async fn handle_archive_request<R: Runtime>(
    handle: &AppHandle<R>,
    archive_path: &str,
    inner_path: &str,
    cache: &ArchiveCache,
    etag: &str,
    range: Option<&str>,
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
    if let Some(target_temp) = cache.get_temp_file_path(archive_path, &inner_norm) {
        if let Ok(mut f) = std::fs::File::open(target_temp) {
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
            data = queue
                .get_or_extract(archive_path, &inner_norm, (*cache_arc).clone())
                .await?;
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

    let mime = mime_guess::from_path(&inner_norm)
        .first_or_octet_stream()
        .to_string();
    let status = if is_range { 206 } else { 200 };
    let mut resp = build_response(status, etag, &mime, data);
    if is_range {
        resp.headers_mut().insert(
            "Content-Range",
            format!("bytes {}-{}/{}", start, end, file_len)
                .parse()
                .unwrap(),
        );
    }
    Ok(resp)
}

fn handle_local_file_request(
    path: &str,
    range: Option<&str>,
) -> Result<tauri::http::Response<Vec<u8>>> {
    let mut file = std::fs::File::open(path)?;
    let meta = file.metadata()?;
    let file_len = meta.len();
    let (start, end, is_range) = parse_range(range, file_len, 8 * 1024 * 1024);
    let chunk_len = (end - start + 1) as usize;
    let mut buf = vec![0; chunk_len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut buf)?;

    let mime = mime_guess::from_path(path)
        .first_or_octet_stream()
        .to_string();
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
    let is_thumb = request.uri().query().unwrap_or("").contains("type=thumb");
    let range = request.headers().get("Range").and_then(|h| h.to_str().ok());
    let if_none_match = request
        .headers()
        .get("If-None-Match")
        .and_then(|h| h.to_str().ok());

    let mut etag = String::new();
    if let Some((archive, inner)) = get_archive_parts(&path_str) {
        if let Ok(meta) = std::fs::metadata(archive) {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            etag = format!(
                "W/\"{}-{:x}-{:x}-{}\"",
                format!("{:x}", md5::compute(inner)),
                mtime,
                meta.len(),
                if is_thumb { "t" } else { "f" }
            );
        }
    } else if let Ok(meta) = std::fs::metadata(&path_str) {
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        etag = format!(
            "W/\"{}-{:x}-{:x}-{}\"",
            format!("{:x}", md5::compute(&path_str)),
            mtime,
            meta.len(),
            if is_thumb { "t" } else { "f" }
        );
    }

    if !etag.is_empty() && if_none_match == Some(&etag) {
        return build_response(304, &etag, "text/plain", Vec::new());
    }

    let cache = handle.state::<std::sync::Arc<ArchiveCache>>();
    let result = if is_thumb {
        handle_thumbnail_request(handle, &path_str, cache.as_ref(), &etag).await
    } else if let Some((archive, inner)) = get_archive_parts(&path_str) {
        handle_archive_request(handle, archive, inner, cache.as_ref(), &etag, range).await
    } else {
        handle_local_file_request(&path_str, range)
    };

    match result {
        Ok(resp) => resp,
        Err(e) => {
            println!("[Protocol] Error: {}", e);
            tauri::http::Response::builder()
                .status(404)
                .body(e.to_string().as_bytes().to_vec())
                .unwrap()
        }
    }
}
