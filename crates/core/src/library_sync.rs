//! Keeping a library in step with an organization's server (the protocol:
//! docs/server-protocol/README.md, "Sync"): the local change log and records
//! (`local`), and one push-and-pull cycle (`cycle`). When to run a cycle, and
//! how to reach the server signed in, are the app's (the desktop:
//! `src-tauri/src/library_sync/mod.rs`): it hands the cycle a `Server`.

pub mod local;

use std::future::Future;
use std::path::Path;
use std::pin::Pin;

use anyhow::{Context, Result};
use serde_json::{json, Value};

use crate::db::Db;

/// A call to the organization's server, signed in: the method, the path under
/// the API (`/orgs/{id}/sync/push`), and a JSON body. The app makes it (its
/// own sign-in and tokens); an error ends the cycle and is the app's to show.
pub trait Server: Sync {
    fn call<'a>(&'a self, method: &'a str, path: &'a str, body: Option<Value>) -> Pin<Box<dyn Future<Output = Result<Value>> + Send + 'a>>;
}

/// The organization an open library file belongs to: `<app data>/orgs/<id>/library.db`.
pub fn org_of(home_path: &Path, open: &Path) -> Option<String> {
    if open == home_path {
        return None;
    }
    let id = open.parent()?.file_name()?.to_str()?.to_string();
    let orgs = open.parent()?.parent()?;
    (orgs.file_name()? == "orgs" && Some(orgs.parent()?) == home_path.parent()).then_some(id)
}

pub fn with_conn<T>(db: &Db, f: impl FnOnce(&rusqlite::Connection) -> Result<T>) -> Result<T> {
    let conn = db.conn().lock().unwrap();
    f(&conn)
}

/// Run `f` on the open library only if it's still `org`'s (a switch may have
/// happened while the network was busy).
fn on_org<T>(db: &Db, org: &str, f: impl FnOnce(&rusqlite::Connection) -> Result<T>) -> Result<Option<T>> {
    let conn = db.conn().lock().unwrap();
    if org_of(db.home_path(), &db.open_path()).as_deref() != Some(org) {
        return Ok(None);
    }
    f(&conn).map(Some)
}

/// One round: everything waiting goes up, then everything new comes down.
/// Returns the last refusal (its code and the server's words), if the server
/// turned a change down; the app says it in its own words.
/// `changed` is called when records here changed (to refresh the windows).
pub async fn cycle(db: &Db, org: &str, server: &dyn Server, changed: &(dyn Fn() + Sync)) -> Result<Option<(String, String)>> {
    let mut message = None;
    let mut conflicts = 0;
    // Push, a batch at a time.
    for _ in 0..20 {
        let Some((device, batch)) = on_org(db, org, |c| Ok((local::device(c)?, local::prepare_push(c)?)))? else {
            return Ok(None);
        };
        if batch.is_empty() {
            break;
        }
        let body = json!({ "device": device, "changes": batch.iter().map(local::Pending::to_json).collect::<Vec<_>>() });
        let resp = server.call("POST", &format!("/orgs/{org}/sync/push"), Some(body)).await?;
        let results: Vec<local::PushResult> =
            serde_json::from_value(resp.get("results").cloned().unwrap_or(Value::Null)).context("reading the server's reply")?;
        let Some(outcome) = on_org(db, org, |c| local::apply_push(c, &batch, &results))? else {
            return Ok(None);
        };
        conflicts += outcome.conflicts;
        if let Some((code, text)) = outcome.refused.last() {
            message = Some((code.clone(), text.clone()));
        }
        if !outcome.refused.is_empty() {
            changed();
        }
    }
    // Learned timing, a batch at a time.
    let learning = local::learning_path(&db.open_path());
    for _ in 0..20 {
        let Some((device, batch)) =
            on_org(db, org, |c| Ok((local::device(c)?, local::with_learning(c, &learning, || local::prepare_performances(c, 200))?)))?
        else {
            return Ok(None);
        };
        if batch.is_empty() {
            break;
        }
        let body = json!({ "device": device, "changes": batch.iter().map(local::Pending::to_json).collect::<Vec<_>>() });
        let resp = server.call("POST", &format!("/orgs/{org}/sync/push"), Some(body)).await?;
        let results: Vec<local::PushResult> =
            serde_json::from_value(resp.get("results").cloned().unwrap_or(Value::Null)).context("reading the server's reply")?;
        if on_org(db, org, |c| local::apply_push(c, &batch, &results))?.is_none() {
            return Ok(None);
        }
    }
    if conflicts > 0 {
        log::info!("library sync: {conflicts} song(s) changed on two computers; the other words were kept as a revision");
    }
    // Pull until the server has nothing newer.
    let Some(mut after) = on_org(db, org, local::cursor)? else { return Ok(None) };
    let mut pulled = 0;
    for _ in 0..1000 {
        let page = server.call("GET", &format!("/orgs/{org}/sync/pull?after={after}"), None).await?;
        let seq = page.get("seq").and_then(Value::as_i64).unwrap_or(after);
        if seq < after {
            on_org(db, org, local::reset)?;
            after = 0;
            continue;
        }
        let records: Vec<local::Pulled> =
            serde_json::from_value(page.get("records").cloned().unwrap_or(json!([]))).context("reading the server's records")?;
        let Some(n) = on_org(db, org, |c| local::with_learning(c, &learning, || local::apply_pull(c, &records, seq)))? else {
            return Ok(None);
        };
        pulled += n;
        after = seq;
        if !page.get("more").and_then(Value::as_bool).unwrap_or(false) {
            break;
        }
    }
    if pulled > 0 {
        changed();
    }
    Ok(message)
}
