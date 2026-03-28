use std::io::Cursor;
use std::path::Path;
use windows::core::{Interface, HSTRING};
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Gdi::{
    GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS,
    HBITMAP,
};
use windows::Win32::System::Com::{CoInitialize, CoUninitialize};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_RESIZETOFIT,
    SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_SMALLICON, SHGFI_USEFILEATTRIBUTES,
    SHGetStockIconInfo, SHSTOCKICONINFO, SHGSI_ICON, SHGSI_SMALLICON, SHSTOCKICONID,
};
use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;
const MAX_DIMENSION: i32 = 4096;

/// Windowsのプロパティダイアログを開く (SHObjectProperties via Win32 API)
pub fn show_file_properties(path: &str) -> Result<(), String> {
    use windows::Win32::UI::Shell::SHObjectProperties;
    use windows::Win32::UI::Shell::SHOP_FILEPATH;

    let native = path.replace('/', "\\");
    let wide: Vec<u16> = native.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let result = SHObjectProperties(
            HWND::default(),
            SHOP_FILEPATH,
            windows::core::PCWSTR(wide.as_ptr()),
            None,
        );
        if !result.as_bool() {
            return Err("Failed to open properties dialog".to_string());
        }
    }
    Ok(())
}

fn base64_encode(data: &[u8]) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        result.push(CHARS[((n >> 18) & 63) as usize] as char);
        result.push(CHARS[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 { result.push(CHARS[((n >> 6) & 63) as usize] as char); } else { result.push('='); }
        if chunk.len() > 2 { result.push(CHARS[(n & 63) as usize] as char); } else { result.push('='); }
    }
    result
}

unsafe fn hicon_to_png_data_url(hicon: windows::Win32::UI::WindowsAndMessaging::HICON) -> Result<String, String> {
    use image::ImageFormat;
    use std::io::Cursor;

    let mut icon_info = windows::Win32::UI::WindowsAndMessaging::ICONINFO::default();
    if windows::Win32::UI::WindowsAndMessaging::GetIconInfo(hicon, &mut icon_info).is_err() {
        return Err("GetIconInfo failed".to_string());
    }

    let hbm = if !icon_info.hbmColor.is_invalid() { icon_info.hbmColor } else { icon_info.hbmMask };

    let mut bitmap = BITMAP::default();
    if GetObjectW(hbm, std::mem::size_of::<BITMAP>() as i32, Some(&mut bitmap as *mut _ as *mut _)) == 0 {
        return Err("GetObjectW failed".to_string());
    }

    let w = bitmap.bmWidth;
    let h = bitmap.bmHeight;
    if w <= 0 || h <= 0 { return Err("Invalid bitmap".to_string()); }

    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, biCompression: 0,
            ..Default::default()
        },
        ..Default::default()
    };

    let hdc = GetDC(HWND::default());
    let mut buffer = vec![0u8; (w as usize) * (h as usize) * 4];
    GetDIBits(hdc, hbm, 0, h as u32, Some(buffer.as_mut_ptr() as *mut _), &mut bmi, DIB_RGB_COLORS);
    ReleaseDC(HWND::default(), hdc);

    if !icon_info.hbmColor.is_invalid() { let _ = windows::Win32::Graphics::Gdi::DeleteObject(icon_info.hbmColor); }
    if !icon_info.hbmMask.is_invalid() { let _ = windows::Win32::Graphics::Gdi::DeleteObject(icon_info.hbmMask); }

    for i in (0..buffer.len()).step_by(4) { buffer.swap(i, i + 2); } // BGRA -> RGBA

    let img = image::RgbaImage::from_raw(w as u32, h as u32, buffer).ok_or("Failed to create image")?;
    let mut png_buf = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img).write_to(&mut png_buf, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", base64_encode(&png_buf.into_inner())))
}

pub fn get_file_icon(path: &str, is_directory: bool) -> Result<String, String> {
    unsafe {
        let native = path.replace('/', "\\");
        let wide: Vec<u16> = native.encode_utf16().chain(std::iter::once(0)).collect();

        let mut shfi = SHFILEINFOW::default();
        let exists = std::path::Path::new(&native).exists();
        let mut flags = SHGFI_ICON | SHGFI_SMALLICON;
        if !exists { flags |= SHGFI_USEFILEATTRIBUTES; }
        let attrs = if is_directory { 0x10u32 } else { 0x80u32 };

        let result = SHGetFileInfoW(
            windows::core::PCWSTR(wide.as_ptr()),
            windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(attrs),
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            flags,
        );

        if result == 0 || shfi.hIcon.is_invalid() {
            return Err(format!("SHGetFileInfo failed for: {}", native));
        }

        let data_url = hicon_to_png_data_url(shfi.hIcon);
        let _ = DestroyIcon(shfi.hIcon);
        data_url
    }
}

pub fn get_stock_icon(siid: i32) -> Result<String, String> {
    unsafe {
        let mut sii = SHSTOCKICONINFO { cbSize: std::mem::size_of::<SHSTOCKICONINFO>() as u32, ..Default::default() };
        SHGetStockIconInfo(SHSTOCKICONID(siid), SHGSI_ICON | SHGSI_SMALLICON, &mut sii)
            .map_err(|e| format!("SHGetStockIconInfo failed: {}", e))?;
        if sii.hIcon.is_invalid() { return Err("Invalid stock icon".to_string()); }
        let data_url = hicon_to_png_data_url(sii.hIcon);
        let _ = DestroyIcon(sii.hIcon);
        data_url
    }
}

pub fn get_shell_thumbnail(path: &Path) -> Result<Vec<u8>, String> {
    unsafe {
        // Initialize COM
        let _ = CoInitialize(None);

        let path_hstring = HSTRING::from(path.to_string_lossy().as_ref());

        // Create shell item
        let shell_item: windows::Win32::UI::Shell::IShellItem =
            SHCreateItemFromParsingName(&path_hstring, None).map_err(|e| e.to_string())?;

        // Cast to image factory
        let factory: IShellItemImageFactory = shell_item.cast().map_err(|e| e.to_string())?;

        // Extract bitmap (256x256)
        let hbitmap = factory
            .GetImage(
                windows::Win32::Foundation::SIZE { cx: 256, cy: 256 },
                SIIGBF_RESIZETOFIT,
            )
            .map_err(|e| e.to_string())?;

        if hbitmap.is_invalid() {
            CoUninitialize();
            return Err("Generated HBITMAP is invalid".to_string());
        }

        // Convert HBITMAP to bytes
        let data = hbitmap_to_jpeg(hbitmap).map_err(|e| e.to_string());

        CoUninitialize();
        data
    }
}

unsafe fn hbitmap_to_jpeg(hbitmap: HBITMAP) -> Result<Vec<u8>, String> {
    let mut bitmap = BITMAP::default();
    let obj_size = GetObjectW(
        hbitmap,
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut bitmap as *mut _ as *mut _),
    );
    if obj_size == 0 {
        return Err("GetObjectW failed".to_string());
    }

    let width = bitmap.bmWidth;
    let height = bitmap.bmHeight;

    if width <= 0 || height <= 0 {
        return Err("Invalid bitmap dimensions".to_string());
    }
    if width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err("Bitmap too large".to_string());
    }

    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height, // Top-down
            biPlanes: 1,
            biBitCount: 32,
            biCompression: 0, // BI_RGB
            ..Default::default()
        },
        ..Default::default()
    };

    let hwnd = HWND::default();
    let hdc = GetDC(hwnd);
    if hdc.is_invalid() {
        return Err("GetDC failed".to_string());
    }

    let size = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or("Buffer size overflow".to_string())?;
    let mut buffer: Vec<u8> = vec![0; size];

    let result = GetDIBits(
        hdc,
        hbitmap,
        0,
        height as u32,
        Some(buffer.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );

    let _ = ReleaseDC(hwnd, hdc);

    if result == 0 {
        return Err("Failed to get DIB bits".to_string());
    }

    // Convert BGRA to RGBA for image crate
    for i in (0..buffer.len()).step_by(4) {
        let b = buffer[i];
        let r = buffer[i + 2];
        buffer[i] = r;
        buffer[i + 2] = b;
    }

    // Use image crate to encode as JPEG
    let img = image::RgbaImage::from_raw(width as u32, height as u32, buffer)
        .ok_or("Failed to create RgbaImage from buffer")?;
    let dynamic_img = image::DynamicImage::ImageRgba8(img);

    let mut out = Cursor::new(Vec::new());
    dynamic_img
        .write_to(&mut out, image::ImageFormat::Jpeg)
        .map_err(|e| e.to_string())?;

    Ok(out.into_inner())
}
