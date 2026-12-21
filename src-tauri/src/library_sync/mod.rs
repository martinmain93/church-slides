//! Keeping an organization's library in step with its server
//! (docs/roadmap/LIBRARIES_AND_SYNC.md; the protocol is in
//! docs/server-protocol/README.md, "Sync").
//!
//! While an organization's library is open, one loop sends this computer's
//! changes (a few seconds after they're made) and pulls everyone else's: at
//! once when the app window's change-notice socket says so (`sync_now`), and
//! every minute regardless. There's no Sync button: a status shows only when
//! something's waiting or wrong.

pub use church_slides_core::library_sync::{cycle, local, org_of, with_conn};

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use serde::Serialize;
use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::db::Db;

pub const STATUS_EVENT: &str = "library-sync";

/// How often changes are looked for while some wait, and how often the
/// server is asked anyway.
const PUSH_EVERY: Duration = Duration::from_secs(3);
const PULL_EVERY: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct SyncStatus {
    /// The organization whose library is open, if any.
    pub org_id: Option<String>,
    /// "off" (this computer's library), "syncing", "ok", "offline",
    /// "signed_out" or "error".
    pub state: &'static str,
    /// Changes made here that haven't gone up yet.
    pub waiting: i64,
    /// What went wrong, or a change the server refused, in words.
    pub message: Option<String>,
    /// This library's first download hasn't finished: nothing's here yet.
    pub downloading: bool,
}

#[derive(Default)]
pub struct LibrarySync {
    status: Mutex<SyncStatus>,
    kick: tokio::sync::Notify,
}


impl LibrarySync {
    pub fn status(&self) -> SyncStatus {
        self.status.lock().unwrap().clone()
    }

    /// Pull now (a change notice came, or a library was opened).
    pub fn kick(&self) {
        self.kick.notify_one();
    }

    fn set(&self, app: &tauri::AppHandle, status: SyncStatus) {
        let mut cur = self.status.lock().unwrap();
        if *cur != status {
            *cur = status.clone();
            let _ = app.emit(STATUS_EVENT, status);
        }
    }

    /// Run the loop for the life of the app.
    pub fn start(self: &Arc<Self>, app: tauri::AppHandle, db: Arc<Db>, app_data: PathBuf) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut last_pull: Option<(String, Instant)> = None;
            let mut backoff = PUSH_EVERY;
            // Libraries pulled in full since the app started. An empty one
            // stays at change 0, and isn't downloading every time it's asked.
            let mut downloaded = std::collections::HashSet::new();
            loop {
                let pull_due = |org: &str, last: &Option<(String, Instant)>| {
                    last.as_ref().map_or(true, |(o, at)| o != org || at.elapsed() >= PULL_EVERY)
                };
                let org = org_of(db.home_path(), &db.open_path());
                let mut wait = PUSH_EVERY;
                match &org {
                    None => {
                        me.set(&app, SyncStatus { state: "off", ..Default::default() });
                        last_pull = None;
                    }
                    Some(org) => {
                        let waiting = with_conn(&db, local::waiting).unwrap_or(0);
                        if waiting > 0 || pull_due(org, &last_pull) {
                            let previous = me.status();
                            let downloading = !downloaded.contains(org)
                                && with_conn(&db, local::cursor).is_ok_and(|seq| seq == 0)
                                // A library just moved in is going up, not coming down.
                                && waiting == 0;
                            me.set(&app, SyncStatus { org_id: Some(org.clone()), state: "syncing", waiting, message: previous.message.clone(), downloading });
                            let changed = || {
                                let _ = app.emit(crate::library_watch::LIBRARY_CHANGED_EVENT, ());
                            };
                            let server = DesktopServer { app_data: &app_data };
                            match cycle(&db, org, &server, &changed).await.map(|refused| {
                                refused.map(|(code, text)| refusal_text(&code, &text, org, &app_data))
                            }) {
                                Ok(message) => {
                                    last_pull = Some((org.clone(), Instant::now()));
                                    downloaded.insert(org.clone());
                                    backoff = PUSH_EVERY;
                                    let waiting = with_conn(&db, local::waiting).unwrap_or(0);
                                    // A refusal stays shown until the next one, so it isn't missed.
                                    let message = message.or(previous.message.filter(|_| previous.state == "ok"));
                                    me.set(&app, SyncStatus { org_id: Some(org.clone()), state: "ok", waiting, message, downloading: false });
                                }
                                Err(e) => {
                                    let signed_out = e.is::<crate::account::SignedOut>();
                                    let text = format!("{e:#}");
                                    let offline = text.contains("Couldn't reach the server");
                                    log::info!("library sync for {org}: {text}");
                                    me.set(&app, SyncStatus {
                                        org_id: Some(org.clone()),
                                        state: if signed_out { "signed_out" } else if offline { "offline" } else { "error" },
                                        waiting,
                                        message: (!signed_out && !offline).then_some(text),
                                        downloading,
                                    });
                                    wait = backoff;
                                    backoff = (backoff * 2).min(PULL_EVERY);
                                }
                            }
                        }
                    }
                }
                tokio::select! {
                    _ = me.kick.notified() => { last_pull = None; }
                    _ = tokio::time::sleep(wait) => {}
                }
            }
        });
    }
}


/// The server as this computer reaches it: signed in through its account
/// (`account::api`), which refreshes tokens and says when it's signed out.
struct DesktopServer<'a> {
    app_data: &'a Path,
}

impl church_slides_core::library_sync::Server for DesktopServer<'_> {
    fn call<'a>(
        &'a self,
        method: &'a str,
        path: &'a str,
        body: Option<Value>,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Value>> + Send + 'a>> {
        Box::pin(crate::account::api(self.app_data, method, path, body))
    }
}

fn refusal_text(code: &str, text: &str, org: &str, app_data: &Path) -> String {
    let name = crate::account::memberships(app_data)
        .into_iter()
        .find(|m| m.org_id == org)
        .map(|m| m.org_name)
        .unwrap_or_else(|| "this organization".into());
    match code {
        "forbidden" => format!("Couldn't save a change: your role can't edit that in {name}."),
        "in_use" => "Couldn't delete it: a service still uses it.".into(),
        "deleted" => "Someone deleted that on another computer.".into(),
        "too_large" => format!("Couldn't save a change: {text}"),
        _ => format!("Couldn't save a change: {text}"),
    }
}

// --- Commands ------------------------------------------------------------------

#[tauri::command]
pub fn library_sync_status(app: tauri::AppHandle) -> SyncStatus {
    app.state::<Arc<LibrarySync>>().status()
}

/// Pull now: the window's change-notice socket heard of a change.
#[tauri::command]
pub fn library_sync_now(app: tauri::AppHandle) {
    app.state::<Arc<LibrarySync>>().kick();
}

/// A one-use address for the open organization's change notices.
#[tauri::command]
pub async fn library_sync_ticket(app: tauri::AppHandle, org_id: String) -> Result<String, String> {
    if org_id.is_empty() || !org_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Not an organization id.".into());
    }
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let resp = crate::account::api(&app_data, "POST", &format!("/orgs/{org_id}/sync/ticket"), None)
        .await
        .map_err(|e| format!("{e:#}"))?;
    resp.get("url").and_then(Value::as_str).map(String::from).ok_or_else(|| "The server sent no address.".into())
}

fn plain_id(id: &str) -> Result<(), String> {
    if (1..=100).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(())
    } else {
        Err("Not an id.".into())
    }
}

/// The open organization library's id, or an error for this computer's own.
fn open_org(app: &tauri::AppHandle) -> Result<(String, PathBuf), String> {
    let db = app.state::<Arc<Db>>();
    let org = org_of(db.home_path(), &db.open_path()).ok_or("Song history is kept for an organization's library.")?;
    Ok((org, app.path().app_data_dir().map_err(|e| e.to_string())?))
}

/// Earlier words of a song, newest first (without the words).
#[tauri::command]
pub async fn library_song_revisions(app: tauri::AppHandle, song_id: String) -> Result<Value, String> {
    plain_id(&song_id)?;
    let (org, app_data) = open_org(&app)?;
    crate::account::api(&app_data, "GET", &format!("/orgs/{org}/sync/revisions?type=song&id={song_id}"), None)
        .await
        .map_err(|e| format!("{e:#}"))
}

/// One earlier version of a song's words.
#[tauri::command]
pub async fn library_song_revision(app: tauri::AppHandle, song_id: String, revision: i64) -> Result<Value, String> {
    plain_id(&song_id)?;
    let (org, app_data) = open_org(&app)?;
    crate::account::api(
        &app_data,
        "GET",
        &format!("/orgs/{org}/sync/revisions?type=song&id={song_id}&revision={revision}"),
        None,
    )
    .await
    .map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod e2e;
