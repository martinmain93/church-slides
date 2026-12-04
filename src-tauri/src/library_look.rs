//! The library look's commands for the window; the look itself is the
//! core's (`church_slides_core::library_look`).

use std::sync::Arc;

use church_slides_core::db::Db;
pub use church_slides_core::library_look::{get, set, LibraryLook};

#[tauri::command]
pub async fn get_library_look(state: tauri::State<'_, Arc<Db>>) -> Result<Option<LibraryLook>, String> {
    get(&state).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_library_look(
    state: tauri::State<'_, Arc<Db>>,
    display: Option<String>,
    scripture: Option<String>,
) -> Result<(), String> {
    for json in [&display, &scripture].into_iter().flatten() {
        if json.len() > 4096 || serde_json::from_str::<serde_json::Value>(json).is_err() {
            return Err("That isn't a look.".into());
        }
    }
    set(&state, &LibraryLook { display, scripture }).map_err(|e| e.to_string())
}
