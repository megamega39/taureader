use tauri::{AppHandle, Runtime};

pub struct MenuState<R: Runtime>(pub tauri::menu::Menu<R>);

pub fn build_menu<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::menu::Menu<R>, tauri::Error> {
    tauri::menu::Menu::with_items(app, &[])
}

#[tauri::command]
pub fn set_menu_visible<R: Runtime>(_app: AppHandle<R>, _visible: bool) -> Result<(), String> {
    // Tauri 2 の Menu に show/hide が無いため、ウィンドウのメニューバー表示は
    // プラットフォーム依存。現状は no-op。
    Ok(())
}
