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
};

const MAX_DIMENSION: i32 = 4096;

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
