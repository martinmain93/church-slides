//! A whole library in one file, out and in: every song with its chords, keys,
//! lead sheets and linked passages, saved text slides, and the services with
//! their items. For a backup, or to move to another computer.
//!
//! Version 2 holds each record as sync sends it (`library_sync::local::read`),
//! so a field added there is carried here too. Version 1 held songs only, and
//! is what the ProPresenter importer makes. Unknown fields are ignored; a file
//! from a newer version is refused.
//!
//! Bringing a file in never deletes a song or a service. One that's already
//! here (the same id) goes back to how it is in the file; a song keeps its
//! chords when the file has none. One deleted from an organization's library
//! comes back as a new one: the server never takes a deleted id back. All of
//! it is written, or none.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use anyhow::{bail, Context, Result};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::db::Db;
use church_slides_core::library_sync::local;

pub const CURRENT_SCHEMA_VERSION: u64 = 2;

/// (record type, the list it's in, the table that has its ids). Songs come
/// before the services that use them.
const KINDS: &[(&str, &str, &str)] = &[
    ("song", "songs", "songs"),
    ("reading", "readings", "readings"),
    ("setlist", "setlists", "setlists"),
    ("service", "services", "services"),
];

#[derive(Debug, Clone, Default, Serialize)]
pub struct ImportSummary {
    pub songs_added: usize,
    pub songs_updated: usize,
    pub services_added: usize,
    pub services_updated: usize,
}

pub fn export_library_json(db: &Arc<Db>) -> Result<String> {
    let conn = db.conn().lock().unwrap();
    let mut blob = json!({ "schema_version": CURRENT_SCHEMA_VERSION, "exported_at": unix_ms() });
    for (ty, list, table) in KINDS {
        let ids: Vec<String> = conn
            .prepare(&format!("SELECT id FROM {table} ORDER BY id"))?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let mut records = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(mut record) = local::read(&conn, ty, &id)? else { continue };
            // An empty column is said to be empty, so that it's emptied again
            // on the way in.
            for column in local::columns(ty) {
                record.entry(*column).or_insert(Value::Null);
            }
            record.insert("id".into(), Value::from(id));
            records.push(Value::Object(record));
        }
        blob[*list] = Value::Array(records);
    }
    serde_json::to_string_pretty(&blob).context("writing the library file")
}

pub fn import_library_json(db: &Arc<Db>, json: &str) -> Result<ImportSummary> {
    let blob: Value = serde_json::from_str(json).context("This isn't a library file, or it's damaged")?;
    match blob.get("schema_version").and_then(Value::as_u64) {
        Some(v) if v <= CURRENT_SCHEMA_VERSION => {}
        Some(_) => bail!("This file is from a newer Church Slides. Update this computer's app, then try again."),
        None => bail!("This isn't a Church Slides library file."),
    }

    let mut conn = db.conn().lock().unwrap();
    let tx = conn.transaction()?;
    let mut summary = ImportSummary::default();
    let mut renamed: HashMap<String, String> = HashMap::new();
    for (ty, list, _) in KINDS {
        for record in blob.get(*list).and_then(Value::as_array).into_iter().flatten() {
            let mut record = record.as_object().context("This library file is damaged")?.clone();
            let id = match record.remove("id") {
                Some(Value::String(id)) if !id.is_empty() => id,
                _ => bail!("This library file is damaged: a {ty} has no id"),
            };
            let id = match id_to_bring_back(&tx, ty, &id)? {
                Some(new) => {
                    // Its items too: the old service may still be here, with
                    // changes that haven't gone up.
                    rename_items(&mut record, &new[id.len()..]);
                    renamed.insert(id, new.clone());
                    new
                }
                None => id,
            };
            point_at_renamed(&mut record, &renamed);
            let here = local::read(&tx, ty, &id)?;
            let existed = here.is_some();
            let had = here.as_ref().map(item_ids).unwrap_or_default();
            // What the file doesn't mention stays: an older file, or a song
            // whose chords were added since.
            let mut merged = here.unwrap_or_default();
            merged.extend(record);
            if *ty == "setlist" {
                keep_items_with_songs(&tx, &mut merged, &had)?;
            }
            local::write(&tx, ty, &id, &merged).with_context(|| format!("bringing in {ty} {id}"))?;
            match (*ty, existed) {
                ("song", false) => summary.songs_added += 1,
                ("song", true) => summary.songs_updated += 1,
                ("setlist", false) => summary.services_added += 1,
                ("setlist", true) => summary.services_updated += 1,
                _ => {}
            }
        }
    }
    tx.commit()?;
    Ok(summary)
}

/// The id a deleted record comes back under, or `None` when it wasn't deleted.
/// Made from the old one, so bringing the same file in again, here or on
/// another computer, finds it instead of adding another.
fn id_to_bring_back(conn: &Connection, ty: &str, id: &str) -> Result<Option<String>> {
    let mut now = id.to_string();
    while let Some(seq) = local::deleted_at_seq(conn, ty, &now)? {
        now = format!("{id}-r{seq}");
    }
    Ok((now != id).then_some(now))
}

fn rename_items(record: &mut Map<String, Value>, suffix: &str) {
    for item in record.get_mut("items").and_then(Value::as_array_mut).into_iter().flatten() {
        if let Some(Value::String(id)) = item.get_mut("id") {
            id.push_str(suffix);
        }
    }
}

/// Services name songs, and past services name songs and the service.
fn point_at_renamed(record: &mut Map<String, Value>, renamed: &HashMap<String, String>) {
    fn point(value: Option<&mut Value>, renamed: &HashMap<String, String>) {
        if let Some(Value::String(id)) = value {
            if let Some(new) = renamed.get(id) {
                *id = new.clone();
            }
        }
    }
    point(record.get_mut("setlist_id"), renamed);
    for item in record.get_mut("items").and_then(Value::as_array_mut).into_iter().flatten() {
        point(item.get_mut("song_id"), renamed);
    }
    for song in record.get_mut("songs").and_then(Value::as_array_mut).into_iter().flatten() {
        point(Some(song), renamed);
    }
    if let Some(keys) = record.get_mut("keys").and_then(Value::as_object_mut) {
        *keys = std::mem::take(keys)
            .into_iter()
            .map(|(id, key)| (renamed.get(&id).cloned().unwrap_or(id), key))
            .collect();
    }
}

fn item_ids(setlist: &Map<String, Value>) -> HashSet<String> {
    let items = setlist.get("items").and_then(Value::as_array).into_iter().flatten();
    items.filter_map(|i| i.get("id").and_then(Value::as_str).map(String::from)).collect()
}

/// A service can only hold songs that are here: leave out an item whose song
/// is neither in the file nor in the library. One the service here already had
/// (`had`) stays: in an organization's library it's waiting for its song to
/// arrive, and leaving it out would delete it for everyone.
fn keep_items_with_songs(conn: &Connection, setlist: &mut Map<String, Value>, had: &HashSet<String>) -> Result<()> {
    let Some(items) = setlist.get_mut("items").and_then(Value::as_array_mut) else { return Ok(()) };
    let songs: HashSet<String> = conn
        .prepare_cached("SELECT id FROM songs")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    items.retain(|i| {
        i.get("song_id").and_then(Value::as_str).is_none_or(|s| songs.contains(s))
            || i.get("id").and_then(Value::as_str).is_some_and(|id| had.contains(id))
    });
    Ok(())
}

fn unix_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::charts::{get_charts, import_charts, ChartImportItem};
    use crate::db::NewSong;
    use crate::seed_hymns::SEED_HYMNS;
    use crate::setlists;

    fn fresh() -> (tempfile::TempDir, Arc<Db>) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open(&dir.path().join("t.db")).unwrap());
        (dir, db)
    }

    fn chart(db: &Db, song: &str, key: &str) {
        import_charts(
            db,
            vec![ChartImportItem {
                existing_song_id: Some(song.into()),
                song: None,
                chart_json: format!(r#"{{"key":"{key}","sections":[]}}"#),
                original_key: Some(key.into()),
                source_format: Some("chordpro".into()),
                fill_metadata: None,
                relabel: None,
            }],
        )
        .unwrap();
    }

    fn key_of(db: &Db, song: &str) -> Option<String> {
        get_charts(db, &[song.to_string()]).unwrap().remove(song).and_then(|c| c.original_key)
    }

    /// A song with chords, in a service in its own key, and a text slide.
    fn filled() -> (tempfile::TempDir, Arc<Db>, String, String) {
        let (dir, db) = fresh();
        let song = db
            .create_song(NewSong {
                title: "Custom".into(),
                body_text: "[v]\nLine".into(),
                ccli: Some("12345".into()),
                author: Some("Me".into()),
                copyright: None,
                default_tempo_wps: Some(1.8),
                slide_order: Some("V1, C, V1".into()),
            })
            .unwrap();
        chart(&db, &song, "G");
        setlists::save_reading(&db, "Welcome", "Good morning").unwrap();
        let service = setlists::create_setlist(&db, "Sunday", Some("2026-12-27")).unwrap();
        let item = setlists::add_setlist_item(&db, &service, &song).unwrap();
        setlists::set_setlist_item_key(&db, &service, &item, Some("A")).unwrap();
        setlists::mark_setlist_used(&db, &service).unwrap();
        (dir, db, song, service)
    }

    #[test]
    fn a_new_computer_gets_everything() {
        let (_a, from, song, service) = filled();
        let (_b, to) = fresh();
        let summary = import_library_json(&to, &export_library_json(&from).unwrap()).unwrap();
        assert_eq!((summary.songs_added, summary.songs_updated), (1, SEED_HYMNS.len()));
        assert_eq!((summary.services_added, summary.services_updated), (1, 0));

        let custom = to.get_song(&song).unwrap().unwrap();
        assert_eq!(custom.ccli.as_deref(), Some("12345"));
        assert_eq!(custom.default_tempo_wps, Some(1.8));
        assert_eq!(custom.slide_order.as_deref(), Some("V1, C, V1"));
        assert_eq!(key_of(&to, &song).as_deref(), Some("G"));
        let sunday = setlists::get_setlist(&to, &service).unwrap().unwrap();
        assert_eq!(sunday.setlist.service_date.as_deref(), Some("2026-12-27"));
        assert_eq!(sunday.items[0].item.song_key.as_deref(), Some("A"));
        assert_eq!(setlists::list_readings(&to).unwrap().len(), 1);
        assert_eq!(crate::services::list_recent_services(&to, 5).unwrap().len(), 1);
        assert_eq!(to.search_songs("wretch").unwrap().len(), 1);
    }

    #[test]
    fn putting_a_backup_back_deletes_nothing() {
        let (_a, db, song, service) = filled();
        let backup = export_library_json(&db).unwrap();
        // Since then: the words were spoiled, and another song and service made.
        db.conn().lock().unwrap().execute("UPDATE songs SET body_text = 'spoiled', copyright = 'x' WHERE id = ?1", [&song]).unwrap();
        let later = db
            .create_song(NewSong { title: "Later".into(), body_text: "New".into(), ccli: None, author: None, copyright: None, default_tempo_wps: None, slide_order: None })
            .unwrap();
        let next = setlists::create_setlist(&db, "Next", None).unwrap();
        setlists::add_setlist_item(&db, &next, &later).unwrap();

        import_library_json(&db, &backup).unwrap();
        let back = db.get_song(&song).unwrap().unwrap();
        assert_eq!(back.body_text, "[v]\nLine");
        assert_eq!(back.copyright, None);
        assert_eq!(key_of(&db, &song).as_deref(), Some("G"));
        assert!(db.get_song(&later).unwrap().is_some());
        assert_eq!(setlists::get_setlist(&db, &next).unwrap().unwrap().items.len(), 1);
        assert_eq!(setlists::get_setlist(&db, &service).unwrap().unwrap().items.len(), 1);
    }

    #[test]
    fn an_older_file_leaves_chords_alone() {
        let (_a, db, song, _) = filled();
        let old = json!({ "schema_version": 1, "exported_at": 0, "songs": [{
            "id": song, "title": "Custom", "body_text": "[v]\nOlder words", "ccli": null, "author": null, "copyright": null,
            "default_tempo_wps": null, "slide_order": null, "created_at": 1, "updated_at": 1 }] });
        let summary = import_library_json(&db, &old.to_string()).unwrap();
        assert_eq!((summary.songs_added, summary.songs_updated), (0, 1));
        assert_eq!(db.get_song(&song).unwrap().unwrap().body_text, "[v]\nOlder words");
        assert_eq!(key_of(&db, &song).as_deref(), Some("G"));

        // Chords added after a version 2 file was made stay as well.
        let backup = export_library_json(&db).unwrap();
        chart(&db, "song_amazing_grace", "D");
        import_library_json(&db, &backup).unwrap();
        assert_eq!(key_of(&db, "song_amazing_grace").as_deref(), Some("D"));
    }

    #[test]
    fn into_an_organizations_library_it_goes_up_to_the_others() {
        let (_a, from, song, _) = filled();
        let (_b, to) = fresh();
        local::install(&to.conn().lock().unwrap()).unwrap();
        import_library_json(&to, &export_library_json(&from).unwrap()).unwrap();
        let conn = to.conn().lock().unwrap();
        let waiting: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sync_dirty WHERE id = ?1)", [&song], |r| r.get(0)).unwrap();
        assert!(waiting);
    }

    #[test]
    fn what_an_organization_deleted_comes_back_as_new_once() {
        let (_a, db, song, service) = filled();
        local::install(&db.conn().lock().unwrap()).unwrap();
        let backup = export_library_json(&db).unwrap();
        let gone = |ty: &str, id: &str, seq| local::Pulled { ty: ty.into(), id: id.into(), seq, deleted: true, fields: Map::new() };
        let delete = |song: &str, service: &str, seq| {
            let conn = db.conn().lock().unwrap();
            conn.execute("DELETE FROM sync_dirty", []).unwrap();
            local::apply_pull(&conn, &[gone("setlist", service, seq), gone("song", song, seq + 1)], seq + 1).unwrap();
        };
        delete(&song, &service, 7);
        assert!(db.get_song(&song).unwrap().is_none());

        let summary = import_library_json(&db, &backup).unwrap();
        assert_eq!((summary.songs_added, summary.services_added), (1, 1));
        let (back, sunday) = (format!("{song}-r8"), format!("{service}-r7"));
        assert!(db.get_song(&song).unwrap().is_none());
        assert_eq!(key_of(&db, &back).as_deref(), Some("G"));
        let list = setlists::get_setlist(&db, &sunday).unwrap().unwrap();
        assert_eq!(list.items[0].item.song_id.as_deref(), Some(back.as_str()));
        assert_eq!(list.items[0].item.song_key.as_deref(), Some("A"));
        assert_eq!(crate::services::list_recent_services(&db, 5).unwrap().len(), 1);
        let up: Vec<String> = local::prepare_push(&db.conn().lock().unwrap()).unwrap().into_iter().map(|p| p.id).collect();
        assert!(up.contains(&back) && up.contains(&sunday) && !up.contains(&song), "{up:?}");

        // The old service still here, changed and not sent, isn't in the way.
        let fields = local::read(&db.conn().lock().unwrap(), "setlist", &sunday).unwrap().unwrap();
        let mut old = fields.clone();
        old["items"][0]["id"] = json!(old["items"][0]["id"].as_str().unwrap().trim_end_matches("-r7"));
        local::write(&db.conn().lock().unwrap(), "setlist", &service, &old).unwrap();
        // The same file again finds them.
        let again = import_library_json(&db, &backup).unwrap();
        assert_eq!((again.songs_added, again.services_added), (0, 0));
        // Deleted once more, they come back once more.
        delete(&back, &sunday, 20);
        import_library_json(&db, &backup).unwrap();
        assert!(db.get_song(&format!("{song}-r21")).unwrap().is_some());
    }

    #[test]
    fn a_service_leaves_out_a_song_that_is_nowhere() {
        let (_a, from, song, service) = filled();
        let mut blob: Value = serde_json::from_str(&export_library_json(&from).unwrap()).unwrap();
        blob["songs"].as_array_mut().unwrap().retain(|s| s["id"] != song.as_str());
        let (_b, to) = fresh();
        import_library_json(&to, &blob.to_string()).unwrap();
        assert!(setlists::get_setlist(&to, &service).unwrap().unwrap().items.is_empty());
    }

    #[test]
    fn a_backup_from_before_a_merge_goes_back_in() {
        let (_a, db, song, _) = filled();
        let keep = "song_amazing_grace";
        db.conn()
            .lock()
            .unwrap()
            .execute_batch(&format!(
                "INSERT INTO song_scriptures (id, song_id, reference, position) VALUES ('sc1', '{song}', 'Psalm 23', 0);
                 INSERT INTO song_references (id, song_id, kind, data_json, created_at, updated_at) VALUES ('rf1', '{song}', 'lead_sheet', '{{}}', 0, 0);"
            ))
            .unwrap();
        let backup = export_library_json(&db).unwrap();
        db.merge_songs(keep, &song).unwrap();

        // Twice: the second time, both songs have their own.
        for _ in 0..2 {
            import_library_json(&db, &backup).unwrap();
            let conn = db.conn().lock().unwrap();
            for table in ["song_scriptures", "song_references"] {
                let n: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE song_id = ?1"), [&song], |r| r.get(0)).unwrap();
                assert_eq!(n, 1, "{table}");
            }
        }
    }

    #[test]
    fn an_item_still_waiting_for_its_song_is_not_deleted_for_everyone() {
        let (_a, db) = fresh();
        let conn = db.conn().lock().unwrap();
        local::install(&conn).unwrap();
        let fields = json!({ "name": "Sunday", "created_at": 1, "updated_at": 1,
            "items": [{ "id": "i1", "song_id": "song_not_here", "position": 0 }], "refs": ["song:song_not_here"] });
        let pulled = local::Pulled { ty: "setlist".into(), id: "list".into(), seq: 1, deleted: false, fields: fields.as_object().unwrap().clone() };
        local::apply_pull(&conn, &[pulled], 1).unwrap();
        drop(conn);

        import_library_json(&db, &export_library_json(&db).unwrap()).unwrap();
        let conn = db.conn().lock().unwrap();
        let list = local::read(&conn, "setlist", "list").unwrap().unwrap();
        assert_eq!(list["items"].as_array().map(Vec::len), Some(1));
        let pushed = local::prepare_push(&conn).unwrap();
        assert!(pushed.iter().all(|p| p.id != "list" || !p.to_json().to_string().contains("\"items\"")));
    }

    #[test]
    fn a_damaged_file_changes_nothing() {
        let (_d, db) = fresh();
        let before = db.list_songs().unwrap().len();
        let half = json!({ "schema_version": 2, "songs": [{ "id": "s1", "title": "One", "body_text": "x", "created_at": 1, "updated_at": 1 }, { "title": "No id" }] });
        assert!(import_library_json(&db, &half.to_string()).is_err());
        assert!(import_library_json(&db, "not json").is_err());
        assert!(import_library_json(&db, "{}").is_err());
        let newer = import_library_json(&db, r#"{"schema_version":999,"songs":[]}"#).unwrap_err();
        assert!(newer.to_string().contains("newer"));
        assert_eq!(db.list_songs().unwrap().len(), before);
    }
}
