//! The app's own assistant (Ask): the same tools outside assistants get over
//! MCP (`mcp::tools`), run in this process on the library that's open, and
//! the organization's AI key to reach the model with
//! (docs/roadmap/ASSISTANT.md). The conversation itself runs in the
//! interface (`src/assistant/`), shared with the web app.

use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::db::Db;
use crate::library_watch::LIBRARY_CHANGED_EVENT;
use crate::mcp::tools::{self, Library};

/// The tools over the app's own library, made on first use.
#[derive(Default)]
pub struct Assistant(std::sync::OnceLock<Arc<Library>>);

impl Assistant {
    fn library(&self, app: &tauri::AppHandle) -> Result<Arc<Library>, String> {
        if let Some(lib) = self.0.get() {
            return Ok(lib.clone());
        }
        let db = app.try_state::<Arc<Db>>().ok_or("The library isn't open yet.")?.inner().clone();
        let data = app.path().app_data_dir().ok();
        // Snapshots before the first change, as for outside assistants.
        let backups = data.as_ref().map(|d| d.join("ai-backups"));
        let lib = Arc::new(Library::new(db, backups).with_app(data));
        Ok(self.0.get_or_init(|| lib).clone())
    }
}

#[derive(Serialize)]
pub struct AssistantTools {
    tools: Value,
    instructions: &'static str,
}

/// Tools outside assistants have that Ask doesn't: it never looks through
/// the computer. Song files come in through the app's importer, from what
/// the person drops on Ask (`src/assistant/attachments.ts`).
const NOT_FOR_ASK: &[&str] = &["find_song_files", "import_song_files"];

#[tauri::command]
pub fn assistant_tools() -> AssistantTools {
    let tools = tools::specs()
        .as_array()
        .map(|all| all.iter().filter(|t| !NOT_FOR_ASK.iter().any(|n| t["name"] == *n)).cloned().collect())
        .unwrap_or_default();
    AssistantTools { tools: Value::Array(tools), instructions: crate::mcp::INSTRUCTIONS }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolAnswer {
    text: String,
    is_error: bool,
    /// What takes the change back (`mcp::tools::undo`), for `assistant_undo`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    undo: Vec<Value>,
}

/// Run one tool. A refusal (bad id, a song a service uses) comes back as text
/// for the model to read, not as an error.
#[tauri::command]
pub async fn assistant_call(
    app: tauri::AppHandle,
    state: tauri::State<'_, Assistant>,
    name: String,
    arguments: Value,
) -> Result<ToolAnswer, String> {
    if NOT_FOR_ASK.contains(&name.as_str()) {
        return Ok(ToolAnswer { text: "Ask can't look through this computer's files. Drop the song files on Ask instead.".into(), is_error: true, undo: Vec::new() });
    }
    let reads = is_read_only(&name);
    if !reads {
        if let Some(refusal) = open_role(&app).and_then(|role| refused_for(&role, &name)) {
            return Ok(ToolAnswer { text: refusal, is_error: true, undo: Vec::new() });
        }
    }
    let lib = state.library(&app)?;
    let answer = tauri::async_runtime::spawn_blocking(move || match lib.call_undoable(&name, &arguments) {
        Ok((v, undo)) => ToolAnswer { text: serde_json::to_string_pretty(&v).unwrap_or_default(), is_error: false, undo },
        Err(e) => ToolAnswer { text: format!("{e:#}"), is_error: true, undo: Vec::new() },
    })
    .await
    .map_err(|e| e.to_string())?;
    // This process's own writes don't wake `library_watch`: say so here.
    if !reads && !answer.is_error {
        let _ = app.emit(LIBRARY_CHANGED_EVENT, ());
    }
    Ok(answer)
}

/// Take back one request's changes (the records `assistant_call` handed
/// out), as far as nobody has changed them since.
#[tauri::command]
pub async fn assistant_undo(
    app: tauri::AppHandle,
    state: tauri::State<'_, Assistant>,
    records: Vec<Value>,
) -> Result<tools::UndoReport, String> {
    if records.len() > 500 {
        return Err("That's more than one request's changes.".into());
    }
    // The same rule as the changes themselves: a service undo needs services, a song undo songs.
    if let Some(role) = open_role(&app) {
        let songs = records.iter().any(|r| r["type"] == "song");
        if let Some(refusal) = refused_for(&role, if songs { "update_song" } else { "update_setlist" }) {
            return Err(refusal.replace(" Say so to the person.", ""));
        }
    }
    let lib = state.library(&app)?;
    let report = tauri::async_runtime::spawn_blocking(move || lib.undo(&records))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))?;
    if report.undone > 0 {
        let _ = app.emit(LIBRARY_CHANGED_EVENT, ());
    }
    Ok(report)
}

/// This person's role in the organization whose library is open; `None` for
/// this computer's own library, where they may change anything.
fn open_role(app: &tauri::AppHandle) -> Option<String> {
    let db = app.try_state::<Arc<Db>>()?;
    let home = db.home_path();
    let open = crate::libraries::remembered_path(home);
    let app_data = app.path().app_data_dir().ok()?;
    crate::account::memberships(&app_data)
        .into_iter()
        .find(|m| crate::libraries::org_path(home, &m.org_id).is_ok_and(|p| p == open))
        .map(|m| m.role)
}

/// Why `role` may not run tool `name`, as the server would refuse it at sync
/// (the same rule as `src/core/roles.ts`): songs for owners, admins and
/// operators; services for them and set leaders.
fn refused_for(role: &str, name: &str) -> Option<String> {
    let songs = matches!(role, "owner" | "admin" | "operator");
    let services = songs || role == "set_leader";
    let needs_songs = matches!(name, "create_song" | "update_song" | "delete_song" | "merge_songs");
    if needs_songs && !songs {
        return Some(format!("Your role ({}) can't change songs in this organization's library. Say so to the person.", role.replace('_', " ")));
    }
    if !needs_songs && !services {
        return Some(format!("Your role ({}) can't change this organization's services. Say so to the person.", role.replace('_', " ")));
    }
    None
}

fn is_read_only(name: &str) -> bool {
    tools::specs()
        .as_array()
        .and_then(|all| all.iter().find(|t| t["name"] == name))
        .is_some_and(|t| t["annotations"]["readOnlyHint"] == true)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantKey {
    base_url: String,
    key: String,
    expires_at: i64,
    org_name: String,
    features: Vec<String>,
}

/// The organization's AI key, kept fresh by `hosted_ai` while someone who
/// runs services is signed in. None: no Ask.
#[tauri::command]
pub fn assistant_key(app: tauri::AppHandle) -> Option<AssistantKey> {
    let dir: PathBuf = app.path().app_data_dir().ok()?;
    let h = crate::hosted_ai::current(&dir)?;
    Some(AssistantKey { base_url: h.base_url, key: h.key, expires_at: h.expires_at, org_name: h.org_name, features: h.features })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ask_never_looks_through_the_computer() {
        let names: Vec<String> = assistant_tools().tools.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
        assert!(names.contains(&"create_setlist".to_string()));
        assert!(!names.iter().any(|n| NOT_FOR_ASK.contains(&n.as_str())));
    }

    #[test]
    fn only_reads_leave_the_app_unrefreshed() {
        assert!(is_read_only("list_songs"));
        assert!(is_read_only("get_setlist"));
        assert!(!is_read_only("create_setlist"));
        assert!(!is_read_only("delete_song"));
        assert!(refused_for("set_leader", "update_song").is_some());
        assert!(refused_for("set_leader", "merge_songs").is_some());
        assert!(refused_for("set_leader", "update_setlist").is_none());
        assert!(refused_for("member", "create_setlist").is_some());
        assert!(refused_for("operator", "delete_song").is_none());
        assert!(!is_read_only("no_such_tool"));
    }
}
