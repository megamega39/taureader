use crate::db;
use crate::error::Result;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub async fn add_history_entry(
    app: AppHandle,
    path: String,
    name: String,
    entry_type: String,
) -> Result<()> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    db::add_history(&conn, &path, &name, &entry_type)?;
    Ok(())
}

#[tauri::command]
pub async fn get_history_entries(
    app: AppHandle,
    offset: i64,
    limit: i64,
) -> Result<Vec<db::HistoryRow>> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    let entries = db::get_history_entries(&conn, offset, limit)?;
    Ok(entries)
}

#[tauri::command]
pub async fn get_history_count(app: AppHandle) -> Result<i64> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    let count = db::get_history_count(&conn)?;
    Ok(count)
}

#[tauri::command]
pub async fn clear_history(app: AppHandle) -> Result<()> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    db::clear_all_history(&conn)?;
    Ok(())
}

#[tauri::command]
pub async fn delete_history_entry(app: AppHandle, id: i64) -> Result<()> {
    let db_state = app.state::<crate::DbState>();
    let conn = db_state.0.lock().unwrap();
    db::delete_history_entry(&conn, id)?;
    Ok(())
}
