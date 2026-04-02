use tauri::Manager;

pub mod archive;
pub mod archive_cache;
pub mod commands;
mod network;
pub mod extraction_queue;
pub mod crawler;
pub mod db;
pub mod error;
pub mod menu;
pub mod protocol;
mod thumbnails;
pub mod types;
pub mod path_utils;
#[cfg(target_os = "windows")]
pub mod win_shell;

pub struct DbState(pub std::sync::Mutex<rusqlite::Connection>);

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol("tra", |ctx, request| {
            tauri::async_runtime::block_on(async {
                protocol::handle_request(ctx.app_handle(), request).await
            })
        })
        .setup(|app| {
            // temp_archives の古いディレクトリをクリーンアップ (非同期で起動をブロックしない)
            let cleanup_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                commands::archive::cleanup_temp_archives(&cleanup_handle);
            });

            // Initialize App State
            app.manage(std::sync::Arc::new(archive_cache::ArchiveCache::new()));
            app.manage(std::sync::Arc::new(extraction_queue::ExtractionQueue::new()));

            // Persistent DB Connection
            let conn = db::init_db(app.handle().clone()).expect("Failed to init DB");
            app.manage(DbState(std::sync::Mutex::new(conn)));

            // Build and set main menu
            let menu = menu::build_menu(app.handle())?;
            app.set_menu(menu.clone())?;
            app.manage(menu::MenuState(menu));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_dir,
            commands::list_files,
            commands::list_folders,
            commands::get_drives,
            commands::list_directory_live,
            commands::get_special_folders,
            commands::get_network_resources,
            commands::list_entries,
            commands::list_entries_batch,
            commands::prefetch_archive_entries,
            commands::get_temp_file_paths,
            commands::rename_file,
            commands::create_dir,
            commands::delete_file,
            commands::get_file_icon,
            commands::show_properties,
            commands::log_to_terminal,
            commands::get_media_data,
            commands::copy_image_to_clipboard,
            commands::has_ffmpeg,
            commands::transcode_video,
            commands::add_history_entry,
            commands::get_history_entries,
            commands::get_history_count,
            commands::clear_history,
            commands::delete_history_entry,
            menu::set_menu_visible
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                // Clean up all temp archive directories on exit
                if let Ok(app_dir) = window.app_handle().path().app_data_dir() {
                    let temp_base = app_dir.join("temp_archives");
                    if temp_base.exists() {
                        let _ = std::fs::remove_dir_all(&temp_base);
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
