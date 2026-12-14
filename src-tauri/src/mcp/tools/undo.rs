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
        let lib = library.to_string_lossy().to_string();
        let mut undo = Vec::new();
        for (ty, id, now) in after {
            let was = before.iter().find(|(t, i, _)| *t == ty && *i == id).and_then(|(_, _, m)| m.clone());
            if was != now {
                undo.push(json!({ "library": lib, "type": ty, "id": id, "before": was, "after": now }));
            }
        }
        Ok((out, undo))
    }

    /// Take back one request's changes, newest first.
    pub fn undo(&self, undo: &[Value]) -> Result<UndoReport> {
        let library = self.db.open_path().to_string_lossy().to_string();
        if undo.iter().any(|r| r["library"].as_str() != Some(library.as_str())) {
            bail!("Those changes were made in another library. Open it to undo them.");
        }
        with_conn(&self.db, |conn| {
            let tx = conn.unchecked_transaction()?;
            let mut report = UndoReport::default();
            for r in undo.iter().rev() {
                let (Some(ty), Some(id)) = (r["type"].as_str(), r["id"].as_str()) else { bail!("That isn't an undo record.") };
                let ty = match ty {
                    "song" => "song",
                    "setlist" => "setlist",
                    _ => bail!("That isn't an undo record."),
                };
                let before = r["before"].as_object();
                let after = r["after"].as_object();
                let now = records::read(&tx, ty, id)?;
                let name = name_of(before.or(after)).unwrap_or_else(|| if ty == "song" { "a song" } else { "a service" }.to_string());
                if now.as_ref() != after {
                    if !report.skipped.contains(&name) {
                        report.skipped.push(name);
                    }
                    continue;
                }
                match before {
                    Some(b) => records::write(&tx, ty, id, b)?,
                    // Made by the request: a song a service still uses stays.
                    None if !records::remove(&tx, ty, id)? => {
                        report.skipped.push(name);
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
    fn what_changed_since_is_left_and_named() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        let (_, undo) = l.call_undoable("update_song", &json!({ "id": a, "title": "Grace" })).unwrap();
        // Someone edits it afterwards.
        l.call("update_song", &json!({ "id": a, "title": "Grace Alone" })).unwrap();
        let r = l.undo(&undo).unwrap();
        assert_eq!(r.undone, 0);
        assert_eq!(r.skipped, vec!["Amazing Grace".to_string()]);
        assert_eq!(l.call("get_song", &json!({ "id": a })).unwrap()["title"], "Grace Alone");
    }

    #[test]
    fn reads_deletes_and_other_libraries_have_no_undo() {
        let (_d, l) = lib();
        let a = song(&l, "Amazing Grace");
        assert!(l.call_undoable("get_song", &json!({ "id": a })).unwrap().1.is_empty());
        assert!(l.call_undoable("delete_song", &json!({ "id": a })).unwrap().1.is_empty());
        let other = json!([{ "library": "/elsewhere/library.db", "type": "song", "id": a, "before": null, "after": null }]);
        assert!(l.undo(other.as_array().unwrap()).is_err());
    }
}
