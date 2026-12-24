//! Undo for Ask, one request at a time (docs/roadmap/ASSISTANT_NEXT.md §2).
//!
//! Before a tool changes the library, the songs and services it names are
//! read as records (the same shape sync sends); after it, they're read
//! again. The pair is the undo record, handed to the interface, which keeps
//! it with the request and hands it back to undo. Undo writes each record
//! back as it was, newest first, but only where it's still as the tool left
//! it: anything changed since (by a person, another computer, a later
//! request) is left alone and named.
//!
//! Deletes and merges aren't undone here: Ask asks before them, and a
//! deleted record can't come back through sync.

use anyhow::{bail, Result};
use church_slides_core::library_sync::{local as records, with_conn};
use rusqlite::Connection;
use serde_json::{json, Map, Value};

use super::Library;

/// The tools whose changes can be taken back.
const UNDOABLE: &[&str] = &[
    "create_song",
    "update_song",
    "create_setlist",
    "update_setlist",
    "add_scripture_to_setlist",
    "add_text_to_setlist",
    "set_song_key_for_setlist",
];

/// What an undo did.
#[derive(Debug, Default, serde::Serialize)]
pub struct UndoReport {
    pub undone: usize,
    /// What was left because it changed since: "Sunday 6 Dec".
    pub skipped: Vec<String>,
}

type Snapshot = Vec<(&'static str, String, Option<Map<String, Value>>)>;

impl Library {
    /// Run a tool, and say what takes its change back (nothing for reads,
    /// deletes and merges).
    pub fn call_undoable(&self, name: &str, args: &Value) -> Result<(Value, Vec<Value>)> {
        if !UNDOABLE.contains(&name) {
            return Ok((self.call(name, args)?, Vec::new()));
        }
        let library = self.db.open_path();
        let mut keys = ids_in(args);
        let before = with_conn(&self.db, |c| snapshot(c, &keys))?;
        let out = self.call(name, args)?;
        // The tool switched libraries first: the snapshot was of the other one.
        if self.db.open_path() != library {
            return Ok((out, Vec::new()));
        }
        // What a create made (its answer's own id): the rest of an answer
        // only mentions things, which weren't read before it ran.
        if name.starts_with("create_") {
            for k in ids_in(&out["id"]) {
                if !keys.contains(&k) {
                    keys.push(k);
                }
            }
        }
        let after = with_conn(&self.db, |c| snapshot(c, &keys))?;
        let lib = library_tag(&library);
        let mut undo = Vec::new();
        for (ty, id, now) in after {
            let was = before.iter().find(|(t, i, _)| *t == ty && *i == id).and_then(|(_, _, m)| m.clone());
            if !same(was.as_ref(), now.as_ref()) {
                undo.push(json!({ "library": lib, "type": ty, "id": id, "before": was, "after": now }));
            }
        }
        Ok((out, undo))
    }

    /// Take back one request's changes, newest first.
    pub fn undo(&self, undo: &[Value]) -> Result<UndoReport> {
        let library = library_tag(&self.db.open_path());
        if undo.iter().any(|r| r["library"].as_str() != Some(library.as_str())) {
            bail!("Those changes were made in another library. Open it to undo them.");
        }
        with_conn(&self.db, |conn| {
            let tx = conn.unchecked_transaction()?;
            let mut report = UndoReport::default();
            for r in in_undo_order(undo) {
                let (Some(ty), Some(id)) = (r["type"].as_str(), r["id"].as_str()) else { bail!("That isn't an undo record.") };
                let ty = match ty {
                    "song" => "song",
                    "setlist" => "setlist",
                    _ => bail!("That isn't an undo record."),
                };
                let before = r["before"].as_object();
                let after = r["after"].as_object();
                let now = records::read(&tx, ty, id)?;
                // Named as it is now: that's the name the person can find.
                let name = name_of(now.as_ref().or(before).or(after)).unwrap_or_else(|| if ty == "song" { "a song" } else { "a service" }.to_string());
                // Each left thing says why, so the person knows what to do.
                let skip = |report: &mut UndoReport, why: &str| {
                    let said = format!("{name} ({why})");
                    if !report.skipped.contains(&said) {
                        report.skipped.push(said);
                    }
                };
                let left_unfilled = unfilled(after);
                if !same(as_compared(now.as_ref(), &left_unfilled).as_ref(), as_compared(after, &left_unfilled).as_ref()) {
                    // As undo would leave it already: undone before (its answer
                    // was lost), or put back by hand.
                    let was_unfilled = unfilled(before);
                    if same(as_compared(now.as_ref(), &was_unfilled).as_ref(), as_compared(before, &was_unfilled).as_ref()) {
                        report.undone += 1;
                        continue;
                    }
                    skip(&mut report, if now.is_none() { "deleted since" } else { "changed since" });
                    continue;
                }
                // A service whose songs have gone since (deleted or merged
                // away, or not synced here yet) can't have them back.
                if let Some(b) = before {
                    if ty == "setlist" && !songs_all_here(&tx, b)? {
                        skip(&mut report, "a song in it is gone");
                        continue;
                    }
                }
                match before {
                    Some(b) => {
                        // When it was last used is the app's to keep.
                        let mut b = b.clone();
                        if let Some(used) = now.as_ref().and_then(|n| n.get("last_used_at")) {
                            b.insert("last_used_at".into(), used.clone());
                        }
                        records::write(&tx, ty, id, &b)?
                    }
                    // Made by the request: a song a service still uses stays.
                    None if !records::remove(&tx, ty, id)? => {
                        skip(&mut report, "used in a service");
                        continue;
                    }
                    None => {}
                }
                report.undone += 1;
            }
            tx.commit()?;
            Ok(report)
        })
    }
}

/// Every song and setlist id named anywhere in `v`.
fn ids_in(v: &Value) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    fn walk(v: &Value, out: &mut Vec<(&'static str, String)>) {
        match v {
            Value::String(s) => {
                let ty = if s.starts_with("song_") {
                    "song"
                } else if s.starts_with("setlist_") {
                    "setlist"
                } else {
                    return;
                };
                if s.len() < 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') && !out.iter().any(|(_, i)| i == s) {
                    out.push((ty, s.clone()));
                }
            }
            Value::Array(a) => a.iter().for_each(|x| walk(x, out)),
            Value::Object(o) => o.values().for_each(|x| walk(x, out)),
            _ => {}
        }
    }
    walk(v, &mut out);
    out
}

fn snapshot(conn: &Connection, keys: &[(&'static str, String)]) -> Result<Snapshot> {
    keys.iter().map(|(ty, id)| Ok((*ty, id.clone(), records::read(conn, ty, id)?))).collect()
}

/// Which library a record came from, without its file path (which carries
/// the computer's user name) being kept with the conversation.
fn library_tag(path: &std::path::Path) -> String {
    // FNV-1a: the same across app versions (the std hasher isn't promised to be).
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.to_string_lossy().bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// Records equal, numbers compared by value: a record that went through the
/// interface comes back with 2.0 as 2.
fn same(a: Option<&Map<String, Value>>, b: Option<&Map<String, Value>>) -> bool {
    fn eq(a: &Value, b: &Value) -> bool {
        match (a, b) {
            (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
            (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| eq(p, q)),
            (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| eq(v, w))),
            _ => a == b,
        }
    }
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => eq(&Value::Object(x.clone()), &Value::Object(y.clone())),
        _ => false,
    }
}

/// The order to take records back in: everything changed put back first,
/// newest first; then what the request made goes, services before songs (a
/// song it made and put in a service can go once the service has).
fn in_undo_order(undo: &[Value]) -> Vec<&Value> {
    let made = |r: &Value| r["before"].is_null();
    let newest_first = || undo.iter().rev();
    newest_first()
        .filter(|r| !made(r))
        .chain(newest_first().filter(|r| made(r) && r["type"] == "setlist"))
        .chain(newest_first().filter(|r| made(r) && r["type"] != "setlist"))
        .collect()
}

/// A reading's content as an object, whether stored as JSON text or not.
fn content_of(item: &Map<String, Value>) -> Option<Map<String, Value>> {
    match item.get("content")? {
        Value::String(s) => serde_json::from_str::<Value>(s).ok()?.as_object().cloned(),
        Value::Object(o) => Some(o.clone()),
        _ => None,
    }
}

/// The readings a request left with only their reference: the app fills in
/// their verses (and clears their placeholder slides) when the service is
/// opened. Ask's tools never add verses themselves.
fn unfilled(m: Option<&Map<String, Value>>) -> Vec<String> {
    let items = m.and_then(|m| m.get("items")).and_then(Value::as_array);
    items
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter(|item| item.get("kind").and_then(Value::as_str) == Some("scripture"))
        .filter(|item| {
            content_of(item).is_some_and(|c| {
                let has = |k: &str| c.get(k).is_some_and(|v| !v.is_null() && v != "" && v.as_array().is_none_or(|a| !a.is_empty()));
                !has("verses") && !has("own_text")
            })
        })
        .filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_string))
        .collect()
}

/// A record as undo compares it: without what the app changes on its own,
/// so opening or starting a service doesn't stop its undo. That's when the
/// service was last used, and, for the readings the request left unfilled,
/// what filling in changes (its verses, translation, cleared slides). A
/// person's own change to a reading (its reference, own text or slides) still
/// counts. The server does the
/// same (`compared` in church-slides-server's src/mcp/tools.ts).
fn as_compared(m: Option<&Map<String, Value>>, unfilled: &[String]) -> Option<Map<String, Value>> {
    let mut m = m?.clone();
    m.remove("last_used_at");
    // Nor when it was saved, or which editor saved the chart: putting a song sheet back (Ask's own undo) saves it anew.
    m.remove("updated_at");
    if let Some(Value::Object(chart)) = m.get_mut("chart") {
        chart.remove("updated_at");
        chart.remove("source_format");
    }
    if let Some(Value::Array(items)) = m.get_mut("items") {
        for item in items.iter_mut().filter_map(Value::as_object_mut) {
            let id = item.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            if unfilled.contains(&id) {
                // Filling in brings verses (and a translation) and clears
                // placeholder slides; a person's own text or slides count.
                let c = content_of(item);
                let field = |k: &str| c.as_ref().and_then(|c| c.get(k).cloned()).unwrap_or(Value::Null);
                item.insert("content".into(), json!({ "reference": field("reference"), "own_text": field("own_text") }));
                if item.get("slides_override").is_none_or(|v| v.is_null() || v == "") {
                    item.remove("slides_override");
                }
            }
        }
    }
    Some(m)
}

/// Every song a setlist record's items name is in this library.
fn songs_all_here(conn: &Connection, setlist: &Map<String, Value>) -> Result<bool> {
    for item in setlist.get("items").and_then(Value::as_array).into_iter().flatten() {
        if let Some(song) = item.get("song_id").and_then(Value::as_str) {
            let here: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM songs WHERE id = ?1)", [song], |r| r.get(0))?;
            if !here {
                return Ok(false);
            }
        }
    }
    Ok(true)
}

fn name_of(m: Option<&Map<String, Value>>) -> Option<String> {
    let m = m?;
    m.get("title").or_else(|| m.get("name")).and_then(Value::as_str).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::db::Db;

    fn lib() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open(&dir.path().join("t.db")).unwrap());
        (dir, Library::new(db, None))
    }

    fn song(l: &Library, title: &str) -> String {
        l.call("create_song", &json!({ "title": title, "body_text": "[Verse 1]\nA line of my own" })).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    #[test]
    fn a_request_is_taken_back_newest_first() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let (made, u1) = l.call_undoable("create_setlist", &json!({ "name": "Sunday", "song_ids": [a] })).unwrap();
        let setlist = made["id"].as_str().unwrap().to_string();
        let (_, u2) = l.call_undoable("update_song", &json!({ "id": a, "title": "Amazing Grace (My Chains)" })).unwrap();
        let (_, u3) = l.call_undoable("update_setlist", &json!({ "id": setlist, "name": "Sunday 6 Dec" })).unwrap();
        assert_eq!(u1.len(), 1, "the new service: {u1:?}");
        assert_eq!(u2.len(), 1);
        let all: Vec<Value> = [u1, u2, u3].concat();

        let r = l.undo(&all).unwrap();
        assert_eq!((r.undone, r.skipped.len()), (3, 0));
        let got = l.call("get_song", &json!({ "id": a })).unwrap();
        assert_eq!(got["title"], "Amazing Grace");
        assert!(l.call("get_setlist", &json!({ "id": setlist })).is_err(), "the service it made is gone");
    }

    #[test]
    fn undone_already_is_undone() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let (_, renamed) = l.call_undoable("update_song", &json!({ "id": a, "title": "Grace" })).unwrap();
        let (_, made) = l.call_undoable("create_setlist", &json!({ "name": "Sunday" })).unwrap();
        let all: Vec<Value> = [renamed, made].concat();
        // The second time, because the first answer was lost.
        for _ in 0..2 {
            let r = l.undo(&all).unwrap();
            assert_eq!((r.undone, r.skipped.len()), (2, 0));
        }
        assert_eq!(l.call("get_song", &json!({ "id": a })).unwrap()["title"], "Amazing Grace");
    }

    #[test]
    fn what_changed_since_is_left_and_named() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let (_, undo) = l.call_undoable("update_song", &json!({ "id": a, "title": "Grace" })).unwrap();
        // Someone edits it afterwards.
        l.call("update_song", &json!({ "id": a, "title": "Grace Alone" })).unwrap();
        let r = l.undo(&undo).unwrap();
        assert_eq!(r.undone, 0);
        // Named as it is now, so the person can find it.
        assert_eq!(r.skipped, vec!["Grace Alone (changed since)".to_string()]);
        assert_eq!(l.call("get_song", &json!({ "id": a })).unwrap()["title"], "Grace Alone");
    }

    #[test]
    fn a_service_whose_song_was_deleted_since_is_left() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let b = song(&l, "Holy, Holy, Holy");
        let made = l.call("create_setlist", &json!({ "name": "Sunday", "song_ids": [a, b] })).unwrap();
        let id = made["id"].as_str().unwrap().to_string();
        // "Take Holy, Holy, Holy out of Sunday and delete it."
        let (_, undo) = l.call_undoable("update_setlist", &json!({ "id": id, "song_ids": [a] })).unwrap();
        l.call("delete_song", &json!({ "id": b })).unwrap();
        let r = l.undo(&undo).unwrap();
        assert_eq!((r.undone, r.skipped.clone()), (0, vec!["Sunday (a song in it is gone)".to_string()]));
    }

    #[test]
    fn a_song_put_back_by_its_sheets_undo_still_undoes() {
        // Ask puts a dropped sheet back itself, which saves the song anew.
        let song = |at: i64, chart_at: i64, format: &str, title: &str| {
            json!({ "title": title, "updated_at": at, "chart": { "chart_json": "[]", "original_key": "G", "source_format": format, "updated_at": chart_at } })
                .as_object()
                .unwrap()
                .clone()
        };
        let left = song(1, 1, "chordpro", "Holy");
        assert!(same(as_compared(Some(&left), &[]).as_ref(), as_compared(Some(&song(2, 3, "editor", "Holy")), &[]).as_ref()));
        assert!(!same(as_compared(Some(&left), &[]).as_ref(), as_compared(Some(&song(1, 1, "chordpro", "Holy, Holy")), &[]).as_ref()));
    }

    #[test]
    fn a_reading_filled_in_on_opening_still_undoes() {
        let (_d, l) = lib();
        let made = l.call("create_setlist", &json!({ "name": "Evensong" })).unwrap();
        let id = made["id"].as_str().unwrap().to_string();
        let (_, undo) = l.call_undoable("add_scripture_to_setlist", &json!({ "setlist_id": id, "reference": "Psalm 23" })).unwrap();
        // Opening the service fills in the verses; starting it marks it used.
        with_conn(&l.db, |conn| {
            let mut rec = records::read(conn, "setlist", &id)?.unwrap();
            for item in rec.get_mut("items").and_then(Value::as_array_mut).unwrap().iter_mut().filter_map(Value::as_object_mut) {
                if item.get("kind").and_then(Value::as_str) == Some("scripture") {
                    let filled = json!({ "reference": "Psalm 23", "translation": "web", "abbreviation": "WEB", "verses": [{ "verse": 1, "text": "A line of my own" }] });
                    item.insert("content".into(), json!(filled.to_string()));
                }
            }
            rec.insert("last_used_at".into(), json!(1_800_000_000));
            records::write(conn, "setlist", &id, &rec)
        })
        .unwrap();
        let r = l.undo(&undo).unwrap();
        assert_eq!((r.undone, r.skipped), (1, vec![]));
        let after = l.call("get_setlist", &json!({ "id": id })).unwrap();
        assert!(!after.to_string().contains("Psalm 23"), "{after}");
    }

    #[test]
    fn a_readings_own_text_or_slides_typed_since_are_left() {
        for (field, value) in [("own_text", json!("Our own words for the reading")), ("slides", json!("[\"A slide of our own\"]"))] {
            let (_d, l) = lib();
            let made = l.call("create_setlist", &json!({ "name": "Sext" })).unwrap();
            let id = made["id"].as_str().unwrap().to_string();
            let (_, undo) = l.call_undoable("add_scripture_to_setlist", &json!({ "setlist_id": id, "reference": "Psalm 121" })).unwrap();
            with_conn(&l.db, |conn| {
                let mut rec = records::read(conn, "setlist", &id)?.unwrap();
                for item in rec.get_mut("items").and_then(Value::as_array_mut).unwrap().iter_mut().filter_map(Value::as_object_mut) {
                    if item.get("kind").and_then(Value::as_str) == Some("scripture") {
                        if field == "own_text" {
                            item.insert("content".into(), json!(json!({ "reference": "Psalm 121", "own_text": value }).to_string()));
                        } else {
                            item.insert("slides_override".into(), value.clone());
                        }
                    }
                }
                records::write(conn, "setlist", &id, &rec)
            })
            .unwrap();
            let r = l.undo(&undo).unwrap();
            assert_eq!((r.undone, r.skipped), (0, vec!["Sext (changed since)".to_string()]), "{field}");
        }
    }

    #[test]
    fn a_key_on_a_song_with_no_chart_saves_nothing() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        assert!(l.call_undoable("update_song", &json!({ "id": a, "title": "Grace", "chart_key": "G" })).is_err());
        assert_eq!(l.call("get_song", &json!({ "id": a })).unwrap()["title"], "Amazing Grace");
    }

    #[test]
    fn a_song_made_and_put_in_a_service_goes_with_it() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let made = l.call("create_setlist", &json!({ "name": "Vespers", "song_ids": [a] })).unwrap();
        let id = made["id"].as_str().unwrap().to_string();
        // One request: rename the service, make a song, add it.
        let mut undo = Vec::new();
        let (_, u) = l.call_undoable("update_setlist", &json!({ "id": id, "name": "Vespers (said)" })).unwrap();
        undo.extend(u);
        let (s, u) = l.call_undoable("create_song", &json!({ "title": "A New Hymn", "body_text": "[Verse 1]\nA line of my own" })).unwrap();
        undo.extend(u);
        let new_song = s["id"].as_str().unwrap().to_string();
        let (_, u) = l.call_undoable("update_setlist", &json!({ "id": id, "song_ids": [a, new_song] })).unwrap();
        undo.extend(u);
        // Merged as the app keeps them: one record per thing, first place.
        let merged = vec![
            json!({ "library": undo[0]["library"], "type": "setlist", "id": id, "before": undo[0]["before"], "after": undo[2]["after"] }),
            undo[1].clone(),
        ];
        let r = l.undo(&merged).unwrap();
        assert_eq!((r.undone, r.skipped), (2, vec![]));
        assert!(l.call("get_song", &json!({ "id": new_song })).is_err());
        assert_eq!(l.call("get_setlist", &json!({ "id": id })).unwrap()["name"], "Vespers");
    }

    #[test]
    fn a_reading_changed_by_hand_since_is_left() {
        let (_d, l) = lib();
        let made = l.call("create_setlist", &json!({ "name": "Matins" })).unwrap();
        let id = made["id"].as_str().unwrap().to_string();
        let (_, undo) = l.call_undoable("add_scripture_to_setlist", &json!({ "setlist_id": id, "reference": "Psalm 23" })).unwrap();
        // The leader changes the reading to another psalm.
        with_conn(&l.db, |conn| {
            let mut rec = records::read(conn, "setlist", &id)?.unwrap();
            for item in rec.get_mut("items").and_then(Value::as_array_mut).unwrap().iter_mut().filter_map(Value::as_object_mut) {
                if item.get("kind").and_then(Value::as_str) == Some("scripture") {
                    item.insert("content".into(), json!(json!({ "reference": "Psalm 24" }).to_string()));
                }
            }
            records::write(conn, "setlist", &id, &rec)
        })
        .unwrap();
        let r = l.undo(&undo).unwrap();
        assert_eq!((r.undone, r.skipped), (0, vec!["Matins (changed since)".to_string()]));
    }

    #[test]
    fn numbers_that_come_back_as_whole_numbers_still_match() {
        let a = json!({ "default_tempo_wps": 2.0 });
        let b = json!({ "default_tempo_wps": 2 });
        assert!(same(a.as_object(), b.as_object()));
        assert!(!same(a.as_object(), json!({ "default_tempo_wps": 2.5 }).as_object()));
    }

    #[test]
    fn reads_deletes_and_other_libraries_have_no_undo() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        assert!(l.call_undoable("get_song", &json!({ "id": a })).unwrap().1.is_empty());
        assert!(l.call_undoable("delete_song", &json!({ "id": a })).unwrap().1.is_empty());
        let other = json!([{ "library": library_tag(std::path::Path::new("/elsewhere/library.db")), "type": "song", "id": a, "before": null, "after": null }]);
        assert!(l.undo(other.as_array().unwrap()).is_err());
    }
}
