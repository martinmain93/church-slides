//! "Delete all my data": everything Church Slides keeps on this computer, and
//! optionally the person's account on the server.
//!
//! The files can't go while the app has them open (libraries, the engine's
//! recordings), so the command signs out, leaves a note in the app's folder
//! and the app restarts; the next start clears the folder before opening
//! anything. Downloaded speech models stay: they're the app's, not the
//! person's, and large to download again.

use std::path::Path;

use serde_json::json;

/// Left in the app's folder: clear it on the next start.
const PENDING: &str = "delete-all-data.pending";
/// Kept when clearing: the app's own downloads, not anyone's data.
const KEEP: &[&str] = &["models"];

/// At start, before anything opens a file there: finish a wipe asked for
/// last time. Returns whether one ran.
pub fn finish_pending(app_data: &Path, also: &[&Path]) -> bool {
    if !app_data.join(PENDING).exists() {
        return false;
    }
    clear_folder(app_data, KEEP, Some(PENDING));
    for dir in also {
        clear_folder(dir, &[], None);
    }
    // Last, so a wipe cut short runs again next time.
    let _ = std::fs::remove_file(app_data.join(PENDING));
    true
}

fn clear_folder(dir: &Path, keep: &[&str], last: Option<&str>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if keep.contains(&name.as_ref()) || last == Some(name.as_ref()) {
            continue;
        }
        let path = entry.path();
        let gone = if path.is_dir() && !path.is_symlink() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        if let Err(e) = gone {
            log::warn!("couldn't delete {}: {e}", path.display());
        }
    }
}

/// Delete the account on the server first, if asked (nothing here changes if
/// that's refused), then sign out and set the wipe for the next start. The
/// interface clears its own storage, then restarts the app.
#[tauri::command]
pub async fn delete_all_data(app: tauri::AppHandle, account: bool) -> Result<(), String> {
    use tauri::Manager;
    if app.state::<crate::keep_awake::KeepAwake>().presenting() {
        return Err("Finish the service first.".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    if account {
        crate::account::api(&dir, "DELETE", "/me", Some(json!({ "confirm": "delete" })))
            .await
            .map_err(|e| format!("{e:#}"))?;
    }
    // Sign-ins kept in the keychain go now (the files go on restart).
    let _ = crate::account::sign_out(&dir).await;
    let _ = crate::cloud::forget(&dir);
    std::fs::write(dir.join(PENDING), b"").map_err(|e| format!("Couldn't start deleting: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clears_everything_but_the_speech_models_and_only_when_asked() {
        let d = tempfile::tempdir().unwrap();
        let logs = tempfile::tempdir().unwrap();
        let app = d.path();
        std::fs::write(app.join("library.db"), b"songs").unwrap();
        std::fs::create_dir_all(app.join("orgs/grace")).unwrap();
        std::fs::write(app.join("orgs/grace/library.db"), b"songs").unwrap();
        std::fs::create_dir_all(app.join("models/speech")).unwrap();
        std::fs::write(app.join("models/speech/model.bin"), b"weights").unwrap();
        std::fs::write(logs.path().join("app.log"), b"lines").unwrap();

        assert!(!finish_pending(app, &[logs.path()]));
        assert!(app.join("library.db").exists());

        std::fs::write(app.join(PENDING), b"").unwrap();
        assert!(finish_pending(app, &[logs.path()]));
        let left: Vec<_> = std::fs::read_dir(app).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, vec![std::ffi::OsString::from("models")]);
        assert!(app.join("models/speech/model.bin").exists());
        assert_eq!(std::fs::read_dir(logs.path()).unwrap().count(), 0);
    }
}
