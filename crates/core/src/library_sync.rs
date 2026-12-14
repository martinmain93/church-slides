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
    fn call<'a>(
        &'a self,
        method: &'a str,
        path: &'a str,
        body: Option<Value>,
    ) -> Pin<Box<dyn Future<Output = Result<Value>> + Send + 'a>>;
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
fn on_org<T>(
    db: &Db,
    org: &str,
    f: impl FnOnce(&rusqlite::Connection) -> Result<T>,
) -> Result<Option<T>> {
    let conn = db.conn().lock().unwrap();
    if org_of(db.home_path(), &db.open_path()).as_deref() != Some(org) {
        return Ok(None);
    }
    f(&conn).map(Some)
}

/// How many times one round will pull and send a service's items again after
/// the server says the list it was based on is no longer current.
const STALE_RETRIES: usize = 4;

/// One round: everything waiting goes up, then everything new comes down.
/// Returns the last refusal (its code and the server's words), if the server
/// turned a change down; the app says it in its own words.
/// `changed` is called when records here changed (to refresh the windows).
///
/// A `stale` refusal (a service's items changed on another device) is not
/// final: the change stays, this round pulls, and it is sent again on the
/// version just pulled. Clients from before that code treat `stale` as any
/// other refusal and drop the change. A whole-request `403 forbidden` — a
/// member whose role may change nothing — rolls the batch back through the
/// same path as a per-change refusal, then pulls. A network failure or any
/// other status leaves the batch waiting and tries again later.
pub async fn cycle(
    db: &Db,
    org: &str,
    server: &dyn Server,
    changed: &(dyn Fn() + Sync),
) -> Result<Option<(String, String)>> {
    let mut message = None;
    let mut conflicts = 0;
    let learning = local::learning_path(&db.open_path());
    // Push, a batch at a time. Then learned timing, the same way.
    if !push_batches(
        db,
        org,
        server,
        changed,
        &mut conflicts,
        &mut message,
        |c| local::prepare_push(c),
    )
    .await?
    {
        return Ok(None);
    }
    if !push_batches(
        db,
        org,
        server,
        changed,
        &mut conflicts,
        &mut message,
        |c| local::with_learning(c, &learning, || local::prepare_performances(c, 200)),
    )
    .await?
    {
        return Ok(None);
    }
    if conflicts > 0 {
        log::info!("library sync: {conflicts} song(s) changed on two computers; the other words were kept as a revision");
    }
    if !pull(db, org, server, changed).await? {
        return Ok(None);
    }
    Ok(message)
}

/// `false` when the open library changed while this was running.
async fn push_batches(
    db: &Db,
    org: &str,
    server: &dyn Server,
    changed: &(dyn Fn() + Sync),
    conflicts: &mut usize,
    message: &mut Option<(String, String)>,
    prepare: impl Fn(&rusqlite::Connection) -> Result<Vec<local::Pending>>,
) -> Result<bool> {
    let mut stale_rounds = 0;
    for _ in 0..20 {
        let Some((device, batch)) = on_org(db, org, |c| Ok((local::device(c)?, prepare(c)?)))?
        else {
            return Ok(false);
        };
        if batch.is_empty() {
            break;
        }
        // `merges`: this app merges service lists itself, so the server may
        // refuse a stale one rather than let it overwrite.
        let body = json!({ "device": device, "changes": batch.iter().map(local::Pending::to_json).collect::<Vec<_>>(), "merges": ["items"] });
        let resp = match server
            .call("POST", &format!("/orgs/{org}/sync/push"), Some(body))
            .await
        {
            Ok(v) => v,
            Err(e) => {
                let Some(denial) = role_denial(&e) else {
                    return Err(e);
                };
                // The whole request was refused before anything was written.
                // Roll it back the same way as a change refused one by one.
                let results = forbidden_results(&batch, &denial.message);
                if !note_push(db, org, &batch, &results, conflicts, message, changed).await? {
                    return Ok(false);
                }
                break;
            }
        };
        let results: Vec<local::PushResult> =
            serde_json::from_value(resp.get("results").cloned().unwrap_or(Value::Null))
                .context("reading the server's reply")?;
        let (stale, rest): (Vec<_>, Vec<_>) = results
            .into_iter()
            .partition(|r| r.code.as_deref() == Some("stale"));
        if !stale.is_empty() {
            // Applied siblings are recorded. The stale ones stay waiting:
            // pull brings the other device's list, then the next pass sends
            // this one again. A `stale` result is not remembered on the
            // server, so the new op (or the same one) is judged afresh.
            if !rest.is_empty()
                && !note_push(db, org, &batch, &rest, conflicts, message, changed).await?
            {
                return Ok(false);
            }
            stale_rounds += 1;
            log::info!("library sync: a service's items changed on another device; pulling, then saving again");
            if stale_rounds >= STALE_RETRIES {
                break;
            }
            if !pull(db, org, server, changed).await? {
                return Ok(false);
            }
            continue;
        }
        if !note_push(db, org, &batch, &rest, conflicts, message, changed).await? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn forbidden_results(batch: &[local::Pending], message: &str) -> Vec<local::PushResult> {
    batch
        .iter()
        .map(|p| local::PushResult {
            op: p.op.clone(),
            status: "refused".into(),
            seq: None,
            conflict: None,
            code: Some("forbidden".into()),
            message: Some(message.to_string()),
        })
        .collect()
}

/// A member demoted to a role that may change nothing: the route answers
/// `403` with `error.code` `forbidden`, and nothing in the push was applied.
/// Any other failure (offline, 500, a 403 without that code) is not this.
fn role_denial(err: &anyhow::Error) -> Option<&crate::account::ServerRefused> {
    err.downcast_ref::<crate::account::ServerRefused>()
        .filter(|r| r.status == 403 && r.code.as_deref() == Some("forbidden"))
}

/// `false` when the open library changed while this was running.
async fn note_push(
    db: &Db,
    org: &str,
    batch: &[local::Pending],
    results: &[local::PushResult],
    conflicts: &mut usize,
    message: &mut Option<(String, String)>,
    changed: &(dyn Fn() + Sync),
) -> Result<bool> {
    let Some(outcome) = on_org(db, org, |c| local::apply_push(c, batch, results))? else {
        return Ok(false);
    };
    *conflicts += outcome.conflicts;
    if let Some((code, text)) = outcome.refused.last() {
        *message = Some((code.clone(), text.clone()));
    }
    if !outcome.refused.is_empty() {
        changed();
    }
    Ok(true)
}

/// Pull until the server has nothing newer. `false` when the open library
/// changed while this was running.
async fn pull(
    db: &Db,
    org: &str,
    server: &dyn Server,
    changed: &(dyn Fn() + Sync),
) -> Result<bool> {
    let learning = local::learning_path(&db.open_path());
    let Some(mut after) = on_org(db, org, local::cursor)? else {
        return Ok(false);
    };
    let mut pulled = 0;
    for _ in 0..1000 {
        let page = server
            .call("GET", &format!("/orgs/{org}/sync/pull?after={after}"), None)
            .await?;
        let seq = page.get("seq").and_then(Value::as_i64).unwrap_or(after);
        if seq < after {
            if on_org(db, org, local::reset)?.is_none() {
                return Ok(false);
            }
            after = 0;
            continue;
        }
        let records: Vec<local::Pulled> =
            serde_json::from_value(page.get("records").cloned().unwrap_or(json!([])))
                .context("reading the server's records")?;
        let Some(n) = on_org(db, org, |c| {
            local::with_learning(c, &learning, || local::apply_pull(c, &records, seq))
        })?
        else {
            return Ok(false);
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
    Ok(true)
}

#[cfg(test)]
mod tests {
    use std::future::Future;
    use std::path::Path;
    use std::pin::Pin;
    use std::sync::{Arc, Mutex};

    use anyhow::Result;
    use serde_json::{json, Map, Value};

    use super::*;
    use crate::account::ServerRefused;
    use crate::db::{Db, NewSong};
    use crate::setlists;

    #[derive(Clone)]
    struct Rec {
        fields: Map<String, Value>,
        seq: i64,
        deleted: bool,
        /// Last change to `items`: the change number and which device. Kept
        /// when the list itself is removed.
        items_version: Option<(i64, String)>,
    }

    #[derive(Debug)]
    struct Hit {
        stored: Vec<String>,
        incoming: Vec<String>,
    }

    struct Mem {
        seq: i64,
        records: Vec<((String, String), Rec)>,
        calls: Vec<&'static str>,
        stale: Vec<Hit>,
        /// "off", "forbidden", "bare", "internal".
        mode: &'static str,
    }

    struct MemServer {
        inner: Mutex<Mem>,
    }

    impl MemServer {
        fn new() -> Self {
            Self {
                inner: Mutex::new(Mem {
                    seq: 0,
                    records: Vec::new(),
                    calls: Vec::new(),
                    stale: Vec::new(),
                    mode: "off",
                }),
            }
        }

        fn set_mode(&self, mode: &'static str) {
            self.inner.lock().unwrap().mode = mode;
        }
    }

    fn song_ids(v: &Value) -> Vec<String> {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| i.get("song_id").and_then(Value::as_str).map(str::to_string))
            .collect()
    }

    impl MemServer {
        fn dispatch(&self, body: Option<Value>) -> Result<Value> {
            let mut g = self.inner.lock().unwrap();
            g.calls.push("push");
            match g.mode {
                "offline" => anyhow::bail!("Couldn't reach the server"),
                "forbidden" => {
                    return Err(ServerRefused {
                        status: 403,
                        code: Some("forbidden".into()),
                        message: "Your role in this organization doesn't allow that.".into(),
                    }
                    .into())
                }
                "bare" => {
                    return Err(ServerRefused {
                        status: 403,
                        code: None,
                        message: "blocked".into(),
                    }
                    .into())
                }
                "internal" => {
                    return Err(ServerRefused {
                        status: 500,
                        code: Some("internal".into()),
                        message: "The server failed.".into(),
                    }
                    .into())
                }
                _ => {}
            }
            let body = body.unwrap_or(Value::Null);
            let device = body
                .get("device")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let changes = body
                .get("changes")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut results = Vec::new();
            for c in changes {
                let op = c
                    .get("op")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let ty = c
                    .get("type")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let id = c
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let base = c.get("base").and_then(Value::as_i64).unwrap_or(0);
                let key = (ty.clone(), id.clone());
                if c.get("delete").and_then(Value::as_bool) == Some(true) {
                    g.seq += 1;
                    let seq = g.seq;
                    if let Some((_, rec)) = g.records.iter_mut().find(|(k, _)| k == &key) {
                        rec.deleted = true;
                        rec.seq = seq;
                    }
                    results.push(json!({ "op": op, "status": "applied", "seq": seq }));
                    continue;
                }
                let set = c
                    .get("set")
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default();
                let existing = g
                    .records
                    .iter()
                    .find(|(k, _)| k == &key)
                    .map(|(_, r)| r.clone());
                if ty == "setlist" {
                    if let Some(incoming) = set.get("items") {
                        if let Some(rec) = &existing {
                            if let Some((seq, dev)) = &rec.items_version {
                                let current =
                                    rec.fields.get("items").cloned().unwrap_or(Value::Null);
                                if *seq > base && dev != &device && current != *incoming {
                                    g.stale.push(Hit {
                                        stored: song_ids(&current),
                                        incoming: song_ids(incoming),
                                    });
                                    results.push(json!({
                                        "op": op,
                                        "status": "refused",
                                        "code": "stale",
                                        "message": "This service's items changed on another device.",
                                    }));
                                    continue;
                                }
                            }
                        }
                    }
                }
                g.seq += 1;
                let seq = g.seq;
                let mut items_version = existing.as_ref().and_then(|r| r.items_version.clone());
                let mut fields = existing.map(|r| r.fields).unwrap_or_default();
                for (k, v) in &set {
                    if v.is_null() {
                        fields.remove(k);
                    } else {
                        fields.insert(k.clone(), v.clone());
                    }
                }
                if set.contains_key("items") {
                    items_version = Some((seq, device.clone()));
                }
                let rec = Rec {
                    fields,
                    seq,
                    deleted: false,
                    items_version,
                };
                if let Some((_, slot)) = g.records.iter_mut().find(|(k, _)| k == &key) {
                    *slot = rec;
                } else {
                    g.records.push((key, rec));
                }
                results.push(json!({ "op": op, "status": "applied", "seq": seq }));
            }
            Ok(json!({ "results": results, "latest": g.seq }))
        }

        fn pull_page(&self, after: i64) -> Value {
            let mut g = self.inner.lock().unwrap();
            g.calls.push("pull");
            let mut records: Vec<Value> = g
                .records
                .iter()
                .filter(|(_, r)| r.seq > after)
                .map(|((ty, id), r)| json!({ "type": ty, "id": id, "seq": r.seq, "deleted": r.deleted, "fields": r.fields }))
                .collect();
            records.sort_by_key(|r| r.get("seq").and_then(Value::as_i64).unwrap_or(0));
            json!({ "records": records, "seq": g.seq, "more": false })
        }
    }

    impl Server for MemServer {
        fn call<'a>(
            &'a self,
            method: &'a str,
            path: &'a str,
            body: Option<Value>,
        ) -> Pin<Box<dyn Future<Output = Result<Value>> + Send + 'a>> {
            Box::pin(async move {
                if method == "GET" {
                    let after = path
                        .split("after=")
                        .nth(1)
                        .and_then(|s| s.parse().ok())
                        .unwrap_or(0);
                    return Ok(self.pull_page(after));
                }
                self.dispatch(body)
            })
        }
    }

    fn computer(dir: &Path) -> Arc<Db> {
        let db = Arc::new(Db::open(&dir.join("library.db")).unwrap());
        db.switch_to(&dir.join("orgs").join("o1").join("library.db"))
            .unwrap();
        db
    }

    fn hymn(title: &str) -> NewSong {
        NewSong {
            title: title.into(),
            body_text: format!("[Verse 1]\n{title}"),
            ccli: None,
            author: None,
            copyright: None,
            default_tempo_wps: None,
            slide_order: None,
        }
    }

    fn titles(db: &Arc<Db>, id: &str) -> String {
        db.get_song(id).unwrap().unwrap().title
    }

    fn item_songs(db: &Arc<Db>, list: &str) -> Vec<String> {
        setlists::get_setlist(db, list)
            .unwrap()
            .unwrap()
            .items
            .into_iter()
            .filter_map(|i| i.item.song_id)
            .collect()
    }

    async fn round(db: &Arc<Db>, server: &MemServer) -> Result<Option<(String, String)>> {
        cycle(db, "o1", server, &|| {}).await
    }

    #[tokio::test]
    async fn two_appends_push_before_pull_keeps_the_local_edit_and_does_not_apply_the_stale_list() {
        let server = MemServer::new();
        let (dir_a, dir_b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (a, b) = (computer(dir_a.path()), computer(dir_b.path()));
        let s1 = a.create_song(hymn("Morning Hymn")).unwrap();
        let s2 = a.create_song(hymn("Second Hymn")).unwrap();
        let s3 = a.create_song(hymn("Third Hymn")).unwrap();
        let list = setlists::create_setlist(&a, "Sunday", None).unwrap();
        setlists::add_setlist_item(&a, &list, &s1).unwrap();
        round(&a, &server).await.unwrap();
        round(&b, &server).await.unwrap();

        setlists::add_setlist_item(&a, &list, &s2).unwrap();
        setlists::add_setlist_item(&b, &list, &s3).unwrap();
        round(&a, &server).await.unwrap();
        let mark = server.inner.lock().unwrap().calls.len();
        round(&b, &server).await.unwrap();

        let g = server.inner.lock().unwrap();
        let during = &g.calls[mark..];
        assert!(
            during.windows(3).any(|w| w == ["push", "pull", "push"]),
            "pull, then retry: {during:?}"
        );
        let hit = g.stale.first().expect("the second append was stale");
        assert!(
            hit.stored.contains(&s2),
            "the first append was not overwritten: {hit:?}"
        );
        assert!(!hit.stored.contains(&s3), "the stale list was not applied");
        assert!(hit.incoming.contains(&s3));
        drop(g);
        let on_b = item_songs(&b, &list);
        assert!(
            on_b.contains(&s3),
            "the local append was not dropped: {on_b:?}"
        );
        assert!(on_b.contains(&s1));
    }

    #[tokio::test]
    async fn the_keys_a_service_played_and_a_songs_range_reach_the_other_computer() {
        let server = MemServer::new();
        let (dir_a, dir_b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (a, b) = (computer(dir_a.path()), computer(dir_b.path()));
        let s1 = a.create_song(hymn("Morning Hymn")).unwrap();
        let list = setlists::create_setlist(&a, "Sunday", None).unwrap();
        let item = setlists::add_setlist_item(&a, &list, &s1).unwrap();
        setlists::set_setlist_item_key(&a, &list, &item, Some("Bb")).unwrap();
        setlists::mark_setlist_used(&a, &list).unwrap();
        crate::song_keys::set_key_range(&a, &s1, Some("G-C")).unwrap();
        round(&a, &server).await.unwrap();
        round(&b, &server).await.unwrap();

        let k = crate::song_keys::song_keys(&b, &s1).unwrap();
        assert_eq!(k.usual_key.as_deref(), Some("Bb"));
        assert_eq!(k.played.len(), 1);
        assert_eq!(k.key_range.as_deref(), Some("G-C"));
    }

    #[tokio::test]
    async fn a_whole_request_role_denial_rolls_back_and_still_pulls() {
        let server = MemServer::new();
        let (dir_a, dir_b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (a, b) = (computer(dir_a.path()), computer(dir_b.path()));
        let song = a.create_song(hymn("Morning Hymn")).unwrap();
        round(&a, &server).await.unwrap();
        round(&b, &server).await.unwrap();
        let later = a.create_song(hymn("Later Hymn")).unwrap();
        round(&a, &server).await.unwrap();

        b.update_song(&song, hymn("Renamed")).unwrap();
        server.set_mode("forbidden");
        let msg = round(&b, &server).await.unwrap();
        assert_eq!(msg.map(|m| m.0), Some("forbidden".into()));
        assert_eq!(titles(&b, &song), "Morning Hymn");
        assert_eq!(local::waiting(&b.conn().lock().unwrap()).unwrap(), 0);
        assert_eq!(titles(&b, &later), "Later Hymn", "the pull still ran");
    }

    #[tokio::test]
    async fn offline_and_other_failures_do_not_drop_the_pending_change() {
        let server = MemServer::new();
        let dir = tempfile::tempdir().unwrap();
        let db = computer(dir.path());
        let song = db.create_song(hymn("Morning Hymn")).unwrap();
        round(&db, &server).await.unwrap();
        db.update_song(&song, hymn("Renamed")).unwrap();

        for mode in ["offline", "bare", "internal"] {
            server.set_mode(mode);
            let err = round(&db, &server).await.unwrap_err();
            if mode == "offline" {
                assert!(err.to_string().contains("Couldn't reach the server"));
            } else {
                let refused = err.downcast_ref::<ServerRefused>().unwrap();
                assert_ne!(refused.code.as_deref(), Some("forbidden"));
            }
            assert_eq!(titles(&db, &song), "Renamed", "{mode}");
            assert!(
                local::waiting(&db.conn().lock().unwrap()).unwrap() > 0,
                "{mode}"
            );
        }
    }
}
