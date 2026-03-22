//! Network share enumeration for Windows.
//! Uses WNetOpenEnum/WNetEnumResource to list UNC paths (\\server\share).

use crate::{error::Result, types::FileInfo};

#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{ERROR_NO_MORE_ITEMS, HANDLE};
#[cfg(target_os = "windows")]
use windows::Win32::NetworkManagement::WNet::{
    WNetCloseEnum, WNetEnumResourceW, WNetOpenEnumW, NETRESOURCEW, NET_RESOURCE_SCOPE,
    NET_RESOURCE_TYPE, WNET_OPEN_ENUM_USAGE,
};

#[cfg(target_os = "windows")]
const RESOURCE_GLOBALNET: u32 = 2;
#[cfg(target_os = "windows")]
const RESOURCETYPE_ANY: u32 = 0;
#[cfg(target_os = "windows")]
const RESOURCEUSAGE_CONNECTABLE_VAL: u32 = 1;
#[cfg(target_os = "windows")]
const RESOURCEUSAGE_CONTAINER_VAL: u32 = 2;
#[cfg(target_os = "windows")]
const BOTH_USAGE: u32 = RESOURCEUSAGE_CONNECTABLE_VAL | RESOURCEUSAGE_CONTAINER_VAL;

#[cfg(target_os = "windows")]
fn pwid_to_string(pwstr: *mut u16) -> Option<String> {
    if pwstr.is_null() {
        return None;
    }
    let mut len = 0;
    while unsafe { *pwstr.add(len) } != 0 {
        len += 1;
    }
    if len == 0 {
        return None;
    }
    let slice = unsafe { std::slice::from_raw_parts(pwstr, len) };
    String::from_utf16(slice).ok()
}

#[cfg(target_os = "windows")]
fn enumerate_network_resources_impl(
    results: &mut Vec<FileInfo>,
    net_resource: Option<*const NETRESOURCEW>,
    depth: u32,
) {
    const MAX_DEPTH: u32 = 4;

    if depth > MAX_DEPTH {
        return;
    }

    let mut enum_handle = HANDLE::default();

    let scope = NET_RESOURCE_SCOPE(RESOURCE_GLOBALNET);
    let resource_type = NET_RESOURCE_TYPE(RESOURCETYPE_ANY);
    let usage = WNET_OPEN_ENUM_USAGE(BOTH_USAGE);

    let ret = unsafe {
        WNetOpenEnumW(
            scope,
            resource_type,
            usage,
            net_resource,
            &mut enum_handle,
        )
    };

    if ret.is_err() {
        return;
    }

    let mut buffer_size: u32 = 16384;
    let mut buffer: Vec<u8> = vec![0; buffer_size as usize];
    let mut count: u32 = 0xFFFF;

    loop {
        buffer_size = buffer.len() as u32;

        let ret = unsafe {
            WNetEnumResourceW(
                enum_handle,
                &mut count,
                buffer.as_mut_ptr().cast(),
                &mut buffer_size,
            )
        };

        if ret == ERROR_NO_MORE_ITEMS {
            break;
        }
        if ret.is_err() {
            break;
        }

        if count == 0 {
            break;
        }

        let mut offset = 0;
        for _ in 0..count {
            let nr = unsafe { &*(buffer.as_ptr().add(offset) as *const NETRESOURCEW) };
            let next_offset = std::mem::size_of::<NETRESOURCEW>();
            offset += next_offset;

            let remote_name = pwid_to_string(nr.lpRemoteName.0 as *mut u16);
            let display_name = pwid_to_string(nr.lpComment.0 as *mut u16)
                .or_else(|| remote_name.clone());

            let usage_flags = nr.dwUsage;
            let is_container = (usage_flags & RESOURCEUSAGE_CONTAINER_VAL) != 0;
            let is_connectable = (usage_flags & RESOURCEUSAGE_CONNECTABLE_VAL) != 0;

            if is_connectable {
                if let Some(ref path) = remote_name {
                    if path.starts_with("\\\\") {
                        let name = display_name
                            .unwrap_or_else(|| path.trim_start_matches('\\').to_string());
                        let path_normalized = path.replace('\\', "/");
                        results.push(FileInfo {
                            path: path_normalized.clone(),
                            name,
                            is_dir: true,
                            size: 0,
                            mtime: 0,
                        });
                    }
                }
            }

            if is_container {
                let nr_copy = nr.clone();
                enumerate_network_resources_impl(results, Some(&nr_copy as *const _), depth + 1);
            }
        }
        count = 0xFFFF;
    }

    unsafe {
        let _ = WNetCloseEnum(enum_handle);
    }
}

pub fn get_network_resources_impl() -> Result<Vec<FileInfo>> {
    #[cfg(target_os = "windows")]
    {
        let mut results = Vec::new();
        enumerate_network_resources_impl(&mut results, None, 0);
        return Ok(results);
    }
    #[cfg(not(target_os = "windows"))]
    Ok(Vec::new())
}
