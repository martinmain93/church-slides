//! Setlist items across sync.
//!
//! Three ways a setlist item used to be lost, and what this module does:
//!
//! 1. A pull page can hold a setlist before the song it names. The foreign
//!    key can't be satisfied yet, so the item waits in `sync_pending_items`
//!    until that song is in the file (a later page, or the next launch), then
//!    it is written without marking the setlist changed. A copy already
//!    damaged by the old delete is rebuilt from the shadow when the missing
//!    song has never been pulled here.
//! 2. A newer client can store fields on an item that this one has no column
//!    for. Those fields live in the shadow and are copied back onto the item
//!    by id, so a rename sends only the name.
//! 3. While this computer has unsent edits, a pull merges each item by id and
//!    each of its fields, so an item added here and an item added there both
//!    stay, a delete made here stays deleted, and the order is by position
//!    then id.

use std::collections::{BTreeSet, HashMap, HashSet};

use anyhow::Result;
use rusqlite::{params, Connection};
use serde_json::{Map, Value};

use super::{objects, put_list, shadow, ITEM_COLS};

fn item_id(item: &Map<String, Value>) -> Option<&str> {
    item.get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn song_of(item: &Map<String, Value>) -> Option<&str> {
    item.get("song_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

/// Copy fields this app has no column for from `from` onto items with the
/// same id. Known columns are left as they are.
pub(super) fn retain_unknown(items: &mut [Map<String, Value>], from: &[Map<String, Value>]) {
    let by_id: HashMap<&str, &Map<String, Value>> = from
        .iter()
        .filter_map(|m| item_id(m).map(|id| (id, m)))
        .collect();
    for item in items {
        let Some(id) = item_id(item) else { continue };
        let Some(src) = by_id.get(id) else { continue };
        for (k, v) in *src {
            if !v.is_null() && !ITEM_COLS.contains(&k.as_str()) && !item.contains_key(k) {
                item.insert(k.clone(), v.clone());
            }
        }
    }
}

/// `song:<id>` for every song an item names, sorted, no repeats.
pub(super) fn refs_from_items(items: &[Map<String, Value>]) -> Vec<Value> {
    let refs: BTreeSet<String> = items
        .iter()
        .filter_map(|i| song_of(i).map(|s| format!("song:{s}")))
        .collect();
    refs.into_iter().map(Value::from).collect()
}

fn pos_id(item: &Map<String, Value>) -> (i64, String) {
    let pos = item
        .get("position")
        .and_then(Value::as_i64)
        .unwrap_or(i64::MAX);
    (pos, item_id(item).unwrap_or("").to_string())
}

fn index<'a>(items: &'a [Map<String, Value>]) -> HashMap<&'a str, &'a Map<String, Value>> {
    items
        .iter()
        .filter_map(|m| item_id(m).map(|id| (id, m)))
        .collect()
}

/// One item's fields: a field this computer changed wins; otherwise the
/// server's value wins, including a field only a newer client knows.
fn merge_item(
    base: &Map<String, Value>,
    local: &Map<String, Value>,
    remote: &Map<String, Value>,
) -> Map<String, Value> {
    let mut keys: BTreeSet<&String> = BTreeSet::new();
    keys.extend(base.keys());
    keys.extend(local.keys());
    keys.extend(remote.keys());
    let mut out = Map::new();
    for k in keys {
        let chosen = if local.get(k) != base.get(k) {
            local.get(k)
        } else {
            remote.get(k)
        };
        if let Some(v) = chosen {
            if !v.is_null() {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    out
}

/// Merge the three item lists by id.
///
/// An item only one side added is kept. An item either side removed stays
/// removed, even if the other side edited it, as the web does. Surviving
/// items are ordered by position, then id, and numbered from 0.
pub(super) fn three_way_items(
    base: &[Map<String, Value>],
    local: &[Map<String, Value>],
    remote: &[Map<String, Value>],
) -> Vec<Map<String, Value>> {
    let mut local_owned = local.to_vec();
    retain_unknown(&mut local_owned, base);
    let b = index(base);
    let l = index(&local_owned);
    let r = index(remote);

    let mut ids: Vec<&str> = Vec::new();
    let mut seen = HashSet::new();
    for id in b
        .keys()
        .copied()
        .chain(l.keys().copied())
        .chain(r.keys().copied())
    {
        if !seen.insert(id) {
            continue;
        }
        let keep = match (b.get(id), l.get(id), r.get(id)) {
            (None, local, remote) => local.is_some() || remote.is_some(),
            (Some(_), None, _) => false,
            (Some(_), Some(_), None) => false,
            (Some(_), Some(_), Some(_)) => true,
        };
        if keep {
            ids.push(id);
        }
    }

    let mut out: Vec<Map<String, Value>> = ids
        .into_iter()
        .map(|id| match (b.get(id), l.get(id), r.get(id)) {
            (Some(base), Some(local), Some(remote)) => merge_item(base, local, remote),
            (_, Some(local), Some(remote)) => merge_item(&Map::new(), local, remote),
            (_, Some(local), None) => (*local).clone(),
            (_, None, Some(remote)) => (*remote).clone(),
            _ => Map::new(),
        })
        .filter(|m| !m.is_empty())
        .collect();

    // Items with no id can't be matched. Keep a local one, and a remote one
    // that isn't already the same object.
    for item in local_owned.iter().chain(remote.iter()) {
        if item_id(item).is_some() {
            continue;
        }
        if !out.iter().any(|e| e == item) {
            out.push(item.clone());
        }
    }

    out.sort_by(|a, c| pos_id(a).cmp(&pos_id(c)));
    // Two items added at the same place would tie. Every device numbers them
    // the same way (src/core/records.ts mergeSetlistItems does too), so each
    // lists the service in the same order.
    for (i, item) in out.iter_mut().enumerate() {
        item.insert("position".into(), Value::from(i as i64));
    }
    out
}

fn put_items(out: &mut Map<String, Value>, items: &[Map<String, Value>]) {
    out.remove("items");
    out.remove("refs");
    put_list(
        out,
        "items",
        items.iter().cloned().map(Value::Object).collect(),
    );
    put_list(out, "refs", refs_from_items(items));
}

/// The server's record with this computer's unsent edits on top. Item lists
/// are merged by id; `refs` is rebuilt from the items that remain.
pub(super) fn merge_dirty(
    base: Option<&Map<String, Value>>,
    local: &Map<String, Value>,
    remote: &Map<String, Value>,
    mine: &Map<String, Value>,
) -> Map<String, Value> {
    let Some(base) = base else {
        return super::merged(remote, mine);
    };
    let mut mine = mine.clone();
    mine.remove("items");
    mine.remove("refs");
    let mut out = super::merged(remote, &mine);
    let items = three_way_items(
        &objects(base, "items"),
        &objects(local, "items"),
        &objects(remote, "items"),
    );
    put_items(&mut out, &items);
    out
}

// --- Rows held back until their song arrives --------------------------------

fn remember(conn: &Connection, setlist_id: &str, item: &Map<String, Value>) -> Result<()> {
    let Some(id) = item_id(item) else {
        return Ok(());
    };
    conn.execute(
        "INSERT INTO sync_pending_items (setlist_id, item_id, song_id, item) VALUES (?1, ?2, ?3, ?4) \
         ON CONFLICT (setlist_id, item_id) DO UPDATE SET song_id = excluded.song_id, item = excluded.item",
        params![setlist_id, id, song_of(item), serde_json::to_string(item)?],
    )?;
    Ok(())
}

/// Put an item on the wait list when its song isn't in this file. False when
/// the song is here, or in this computer's own library (nothing arrives there).
pub(super) fn park_without_song(
    conn: &Connection,
    setlist_id: &str,
    item: &Map<String, Value>,
) -> Result<bool> {
    let Some(song) = song_of(item) else {
        return Ok(false);
    };
    if item_id(item).is_none()
        || !super::is_installed(conn)
        || row_exists(conn, "SELECT EXISTS(SELECT 1 FROM songs WHERE id = ?1)", song)?
    {
        return Ok(false);
    }
    remember(conn, setlist_id, item)?;
    Ok(true)
}

pub(super) fn clear_pending(conn: &Connection, setlist_id: &str) -> Result<()> {
    // This computer's own library has no sync tables (an undo writes there too).
    if !super::is_installed(conn) {
        return Ok(());
    }
    conn.execute(
        "DELETE FROM sync_pending_items WHERE setlist_id = ?1",
        [setlist_id],
    )?;
    Ok(())
}

fn pending_maps(conn: &Connection, setlist_id: &str) -> Result<Vec<Map<String, Value>>> {
    let mut stmt = conn.prepare_cached(
        "SELECT item FROM sync_pending_items WHERE setlist_id = ?1 ORDER BY item_id",
    )?;
    let rows = stmt
        .query_map([setlist_id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out = Vec::new();
    for raw in rows {
        if let Ok(Value::Object(m)) = serde_json::from_str(&raw) {
            out.push(m);
        }
    }
    Ok(out)
}

/// Items in the file plus any still waiting on a song, with unknown fields
/// filled in from the shadow.
pub(super) fn items_for_sync(
    conn: &Connection,
    setlist_id: &str,
) -> Result<Vec<Map<String, Value>>> {
    let mut items = super::rows(
        conn,
        "setlist_items",
        ITEM_COLS,
        "setlist_id",
        setlist_id,
        "ORDER BY position, id",
    )?;
    // This computer's own library: nothing waits and nothing's shadowed.
    if !super::is_installed(conn) {
        return Ok(items);
    }
    let have: HashSet<String> = items
        .iter()
        .filter_map(|m| item_id(m).map(str::to_string))
        .collect();
    for extra in pending_maps(conn, setlist_id)? {
        if item_id(&extra).is_some_and(|id| !have.contains(id)) {
            items.push(extra);
        }
    }
    if let Some(sh) = shadow(conn, "setlist", setlist_id)? {
        if !sh.deleted {
            retain_unknown(&mut items, &objects(&sh.fields, "items"));
        }
    }
    items.sort_by(|a, c| pos_id(a).cmp(&pos_id(c)));
    Ok(items)
}

fn setlist_dirty(conn: &Connection, id: &str) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sync_dirty WHERE type = 'setlist' AND id = ?1)",
        [id],
        |r| r.get(0),
    )?)
}

fn row_exists(conn: &Connection, sql: &str, id: &str) -> Result<bool> {
    Ok(conn.query_row(sql, [id], |r| r.get(0))?)
}

/// The old client deleted an item whose song was not here yet, and did it
/// inside the quiet transaction, so the setlist was not marked changed and
/// the shadow still has the item. Put it back when that is still visible:
/// the song has never been pulled (the copy is incomplete), or the setlist
/// has not been edited since. A song this computer has seen and then removed
/// is left removed.
fn repair_legacy(conn: &Connection) -> Result<()> {
    let shadows: Vec<(String, String)> = conn
        .prepare("SELECT id, fields FROM sync_shadow WHERE type = 'setlist' AND deleted = 0")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (setlist_id, raw) in shadows {
        if !row_exists(
            conn,
            "SELECT EXISTS(SELECT 1 FROM setlists WHERE id = ?1)",
            &setlist_id,
        )? {
            continue;
        }
        let fields: Map<String, Value> = serde_json::from_str(&raw).unwrap_or_default();
        let dirty = setlist_dirty(conn, &setlist_id)?;
        let present: HashSet<String> = {
            let mut ids = HashSet::new();
            let mut stmt =
                conn.prepare_cached("SELECT id FROM setlist_items WHERE setlist_id = ?1")?;
            for id in stmt.query_map([&setlist_id], |r| r.get::<_, String>(0))? {
                ids.insert(id?);
            }
            let mut stmt = conn
                .prepare_cached("SELECT item_id FROM sync_pending_items WHERE setlist_id = ?1")?;
            for id in stmt.query_map([&setlist_id], |r| r.get::<_, String>(0))? {
                ids.insert(id?);
            }
            ids
        };
        for item in objects(&fields, "items") {
            let Some(id) = item_id(&item) else { continue };
            if present.contains(id) {
                continue;
            }
            let restore = match song_of(&item) {
                Some(song) => {
                    let here = row_exists(
                        conn,
                        "SELECT EXISTS(SELECT 1 FROM songs WHERE id = ?1)",
                        song,
                    )?;
                    let known = shadow(conn, "song", song)?.is_some();
                    if here {
                        !dirty
                    } else {
                        // Never pulled: the item was dropped because the song
                        // wasn't in this file, not because someone deleted it.
                        !known
                    }
                }
                None => !dirty,
            };
            if restore {
                remember(conn, &setlist_id, &item)?;
            }
        }
    }
    Ok(())
}

fn materialize(conn: &Connection) -> Result<()> {
    let ready: Vec<(String, String, String)> = conn
        .prepare(
            "SELECT setlist_id, item_id, item FROM sync_pending_items p \
             WHERE p.song_id IS NULL OR p.song_id IN (SELECT id FROM songs)",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (setlist_id, item_id, raw) in ready {
        let setlist_here = row_exists(
            conn,
            "SELECT EXISTS(SELECT 1 FROM setlists WHERE id = ?1)",
            &setlist_id,
        )?;
        let already = row_exists(
            conn,
            "SELECT EXISTS(SELECT 1 FROM setlist_items WHERE id = ?1)",
            &item_id,
        )?;
        if setlist_here && !already {
            if let Ok(Value::Object(item)) = serde_json::from_str::<Value>(&raw) {
                super::insert_child(
                    conn,
                    "setlist_items",
                    "setlist_id",
                    &setlist_id,
                    ITEM_COLS,
                    &item,
                )?;
            }
        }
        conn.execute(
            "DELETE FROM sync_pending_items WHERE setlist_id = ?1 AND item_id = ?2",
            params![setlist_id, item_id],
        )?;
    }
    Ok(())
}

fn park_orphans(conn: &Connection) -> Result<()> {
    let sql = format!(
        "SELECT setlist_id, {} FROM setlist_items \
         WHERE song_id IS NOT NULL AND song_id NOT IN (SELECT id FROM songs)",
        ITEM_COLS.join(", ")
    );
    let mut stmt = conn.prepare(&sql)?;
    let orphans = stmt
        .query_map([], |r| {
            let setlist_id: String = r.get(0)?;
            let mut m = Map::new();
            for (i, c) in ITEM_COLS.iter().enumerate() {
                let v = super::json_of(r.get_ref(i + 1)?);
                if !v.is_null() {
                    m.insert((*c).to_string(), v);
                }
            }
            Ok((setlist_id, m))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (setlist_id, mut item) in orphans {
        if let Some(sh) = shadow(conn, "setlist", &setlist_id)? {
            if !sh.deleted {
                retain_unknown(
                    std::slice::from_mut(&mut item),
                    &objects(&sh.fields, "items"),
                );
            }
        }
        let id = item_id(&item).unwrap_or("").to_string();
        remember(conn, &setlist_id, &item)?;
        if !id.is_empty() {
            conn.execute("DELETE FROM setlist_items WHERE id = ?1", [id])?;
        }
    }
    Ok(())
}

/// Restore dropped items, write in any whose song is now here, and hold the
/// rest. Runs inside the quiet transaction.
pub(super) fn settle(conn: &Connection) -> Result<()> {
    repair_legacy(conn)?;
    materialize(conn)?;
    park_orphans(conn)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use serde_json::json;

    use super::super::{self as local, Pulled};
    use super::*;
    use crate::db::Db;
    use crate::setlists;

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    fn item(id: &str, song: &str, position: i64, extra: &[(&str, Value)]) -> Map<String, Value> {
        let mut m = map(json!({ "id": id, "kind": "song", "song_id": song, "position": position }));
        for (k, v) in extra {
            m.insert((*k).to_string(), v.clone());
        }
        m
    }

    fn ids(items: &[Map<String, Value>]) -> Vec<&str> {
        items.iter().map(|m| item_id(m).unwrap()).collect()
    }

    #[test]
    fn three_way_keeps_both_appends_a_local_delete_and_merges_fields() {
        let base = vec![
            item("a", "song_a", 0, &[("song_key", json!("C"))]),
            item("b", "song_b", 1, &[]),
        ];
        let local = vec![
            item("a", "song_a", 0, &[("song_key", json!("D"))]),
            item("c", "song_c", 2, &[]),
        ];
        let remote = vec![
            item(
                "a",
                "song_a",
                1,
                &[
                    ("song_key", json!("C")),
                    ("look", json!("{\"theme\":\"light\"}")),
                ],
            ),
            item("b", "song_b", 1, &[("song_key", json!("G"))]),
            item("d", "song_d", 2, &[("band_note", json!("keep"))]),
        ];
        let merged = three_way_items(&base, &local, &remote);
        assert_eq!(
            ids(&merged),
            vec!["a", "c", "d"],
            "b was deleted here; c and d were added independently"
        );
        assert_eq!(
            merged[0].get("song_key"),
            Some(&json!("D")),
            "the key edited here wins"
        );
        assert_eq!(
            merged.iter().map(|m| m.get("position").cloned()).collect::<Vec<_>>(),
            vec![Some(json!(0)), Some(json!(1)), Some(json!(2))]
        );
        assert_eq!(
            merged[0].get("look").and_then(Value::as_str),
            Some("{\"theme\":\"light\"}")
        );
        assert_eq!(merged[2].get("band_note"), Some(&json!("keep")));
        let refs = refs_from_items(&merged);
        assert_eq!(
            refs,
            vec![
                json!("song:song_a"),
                json!("song:song_c"),
                json!("song:song_d")
            ]
        );
    }

    #[test]
    fn three_way_order_is_position_then_id_and_an_unchanged_remote_delete_sticks() {
        let base = vec![item("b", "song_b", 0, &[]), item("a", "song_a", 0, &[])];
        let local = base.clone();
        let remote = vec![item("a", "song_a", 0, &[])];
        let merged = three_way_items(&base, &local, &remote);
        assert_eq!(ids(&merged), vec!["a"]);

        let both = vec![item("m", "song_m", 1, &[]), item("z", "song_z", 1, &[])];
        let appended = three_way_items(&[], &both[1..], &both[..1]);
        assert_eq!(ids(&appended), vec!["m", "z"]);
    }

    #[test]
    fn a_reorder_here_does_not_bring_back_an_item_removed_there() {
        let base = vec![
            item("a", "song_a", 0, &[]),
            item("b", "song_b", 1, &[]),
            item("c", "song_c", 2, &[]),
        ];
        // Dragged c to the top here, which renumbers b; b removed there.
        let local = vec![
            item("c", "song_c", 0, &[]),
            item("a", "song_a", 1, &[]),
            item("b", "song_b", 2, &[]),
        ];
        let remote = vec![item("a", "song_a", 0, &[]), item("c", "song_c", 2, &[])];
        let merged = three_way_items(&base, &local, &remote);
        assert_eq!(ids(&merged), vec!["c", "a"]);
        let positions: Vec<_> = merged.iter().map(|m| m.get("position").cloned()).collect();
        assert_eq!(positions, vec![Some(json!(0)), Some(json!(1))]);
        // The other side renumbered (removed a; b and c moved up): as on the web.
        let renumbered = vec![item("b", "song_b", 0, &[]), item("c", "song_c", 1, &[])];
        assert_eq!(ids(&three_way_items(&base, &local, &renumbered)), vec!["c", "b"]);
    }

    #[test]
    fn an_unknown_item_field_is_not_treated_as_cleared() {
        let base = vec![item("a", "song_a", 0, &[("band_note", json!("keep"))])];
        let local = vec![item("a", "song_a", 1, &[])];
        let remote = vec![item("a", "song_a", 0, &[("band_note", json!("keep"))])];
        let merged = three_way_items(&base, &local, &remote);
        assert_eq!(merged[0].get("band_note"), Some(&json!("keep")));
        assert_eq!(merged[0].get("position"), Some(&json!(0)));
    }

    struct Org {
        _dir: tempfile::TempDir,
        db: Arc<Db>,
    }

    impl Org {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let db = Arc::new(Db::open(&dir.path().join("library.db")).unwrap());
            db.switch_to(&dir.path().join("orgs").join("o1").join("library.db"))
                .unwrap();
            Org { _dir: dir, db }
        }
    }

    fn song(id: &str, seq: i64) -> Pulled {
        Pulled {
            ty: "song".into(),
            id: id.into(),
            seq,
            deleted: false,
            fields: map(
                json!({ "title": id, "body_text": "words", "created_at": 1, "updated_at": 1 }),
            ),
        }
    }

    fn setlist(id: &str, name: &str, items: Vec<Map<String, Value>>, seq: i64) -> Pulled {
        let mut fields = map(json!({ "name": name, "created_at": 1 }));
        put_items(&mut fields, &items);
        Pulled {
            ty: "setlist".into(),
            id: id.into(),
            seq,
            deleted: false,
            fields,
        }
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    fn only_change(conn: &Connection) -> Value {
        let batch = local::prepare_push(conn).unwrap();
        assert_eq!(batch.len(), 1, "one record is waiting: {batch:?}");
        batch[0].to_json()["set"].clone()
    }

    #[test]
    fn a_setlist_on_an_earlier_page_than_its_song_is_kept_and_a_rename_sends_only_the_name() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("library.db");
        let path = dir.path().join("orgs").join("o1").join("library.db");
        let items = vec![item("item_a", "song_a", 0, &[("band_note", json!("keep"))])];
        {
            let db = Arc::new(Db::open(&home).unwrap());
            db.switch_to(&path).unwrap();
            let conn = db.conn().lock().unwrap();
            local::apply_pull(&conn, &[setlist("list", "Sunday", items, 1)], 1).unwrap();
            assert_eq!(
                count(&conn, "SELECT COUNT(*) FROM setlist_items"),
                0,
                "the song is not here, so the row waits"
            );
            assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 1);
            let held = local::read(&conn, "setlist", "list").unwrap().unwrap();
            assert_eq!(
                held.get("items").and_then(Value::as_array).map(Vec::len),
                Some(1)
            );
            assert_eq!(held["items"][0]["band_note"], json!("keep"));
            assert_eq!(
                local::prepare_push(&conn).unwrap().len(),
                0,
                "holding an item is not a local delete"
            );
            conn.execute("UPDATE setlists SET name = 'Monday' WHERE id = 'list'", [])
                .unwrap();
            assert_eq!(only_change(&conn), json!({ "name": "Monday" }));
        }

        // Relaunch: the wait list is in the file, and the song's page writes the item.
        let db = Arc::new(Db::open(&home).unwrap());
        db.switch_to(&path).unwrap();
        {
            let conn = db.conn().lock().unwrap();
            assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 1);
            local::apply_pull(&conn, &[song("song_a", 2)], 2).unwrap();
            assert_eq!(count(&conn, "SELECT COUNT(*) FROM setlist_items"), 1);
            assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 0);
        }
        let got = setlists::get_setlist(&db, "list").unwrap().unwrap();
        assert_eq!(got.items.len(), 1);
        assert_eq!(got.items[0].item.song_id.as_deref(), Some("song_a"));
        let conn = db.conn().lock().unwrap();
        assert_eq!(
            only_change(&conn),
            json!({ "name": "Monday" }),
            "writing the item in is quiet, so the rename is still the only change"
        );
        let held = local::read(&conn, "setlist", "list").unwrap().unwrap();
        assert_eq!(held["items"][0]["band_note"], json!("keep"));
    }

    #[test]
    fn a_rename_that_went_up_does_not_make_a_later_item_edit_look_current() {
        let org = Org::new();
        let conn = org.db.conn().lock().unwrap();
        let items = vec![item("item_a", "song_a", 0, &[])];
        local::apply_pull(
            &conn,
            &[song("song_a", 1), song("song_b", 2), setlist("list", "Sunday", items, 3)],
            3,
        )
        .unwrap();
        conn.execute("UPDATE setlists SET name = 'Monday' WHERE id = 'list'", [])
            .unwrap();
        let batch = local::prepare_push(&conn).unwrap();
        local::apply_push(
            &conn,
            &batch,
            &[local::PushResult {
                op: batch[0].op.clone(),
                status: "applied".into(),
                // Another device's list went up at 4, unseen here.
                seq: Some(5),
                conflict: None,
                code: None,
                message: None,
            }],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO setlist_items (id, setlist_id, kind, song_id, position) VALUES ('item_b', 'list', 'song', 'song_b', 1)",
            [],
        )
        .unwrap();
        let next = local::prepare_push(&conn).unwrap();
        assert_eq!(next.len(), 1);
        assert_eq!(
            next[0].to_json()["base"],
            json!(3),
            "the list here is still the one pulled at 3, so the server can refuse it as stale"
        );
    }

    #[test]
    fn a_song_later_on_the_same_page_is_written_with_its_item() {
        let org = Org::new();
        let conn = org.db.conn().lock().unwrap();
        let items = vec![item("item_a", "song_a", 0, &[])];
        local::apply_pull(
            &conn,
            &[setlist("list", "Sunday", items, 1), song("song_a", 2)],
            2,
        )
        .unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM setlist_items"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 0);
        assert!(local::prepare_push(&conn).unwrap().is_empty());
    }

    #[test]
    fn a_legacy_incomplete_copy_is_repaired_from_the_shadow_and_not_pushed_as_a_delete() {
        let org = Org::new();
        let conn = org.db.conn().lock().unwrap();
        conn.execute(
            "INSERT INTO setlists (id, name, created_at) VALUES ('list', 'Sunday', 1)",
            [],
        )
        .unwrap();
        conn.execute("DELETE FROM sync_dirty", []).unwrap();
        let items = vec![item("item_a", "song_a", 0, &[("band_note", json!("keep"))])];
        let rec = setlist("list", "Sunday", items, 4);
        local::set_shadow(&conn, "setlist", "list", 4, false, &rec.fields).unwrap();
        local::set_state(&conn, "seq", "4").unwrap();

        assert!(
            local::prepare_push(&conn).unwrap().is_empty(),
            "the missing item is restored to the wait list, not sent as a delete"
        );
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 1);
        let held = local::read(&conn, "setlist", "list").unwrap().unwrap();
        assert_eq!(held["items"][0]["band_note"], json!("keep"));

        conn.execute("UPDATE setlists SET name = 'Monday' WHERE id = 'list'", [])
            .unwrap();
        assert_eq!(only_change(&conn), json!({ "name": "Monday" }));

        local::apply_pull(&conn, &[song("song_a", 5)], 5).unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM setlist_items"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 0);
        assert_eq!(only_change(&conn), json!({ "name": "Monday" }));
    }

    #[test]
    fn deleting_a_song_this_computer_had_does_not_bring_its_item_back() {
        let org = Org::new();
        let items = vec![item("item_a", "song_a", 0, &[])];
        {
            let conn = org.db.conn().lock().unwrap();
            local::apply_pull(
                &conn,
                &[song("song_a", 1), setlist("list", "Sunday", items, 2)],
                2,
            )
            .unwrap();
        }
        org.db.delete_song("song_a").unwrap();
        let conn = org.db.conn().lock().unwrap();
        local::prepare_push(&conn).unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM setlist_items"), 0);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM sync_pending_items"), 0);
    }

    #[test]
    fn a_rename_sends_only_the_name_when_an_item_has_a_newer_field() {
        let org = Org::new();
        let conn = org.db.conn().lock().unwrap();
        let items = vec![item(
            "item_a",
            "song_a",
            0,
            &[("band_note", json!("keep")), ("song_key", json!("G"))],
        )];
        local::apply_pull(
            &conn,
            &[song("song_a", 1), setlist("list", "Sunday", items, 2)],
            2,
        )
        .unwrap();
        conn.execute("UPDATE setlists SET name = 'Monday' WHERE id = 'list'", [])
            .unwrap();
        assert_eq!(only_change(&conn), json!({ "name": "Monday" }));
        let held = local::read(&conn, "setlist", "list").unwrap().unwrap();
        assert_eq!(held["items"][0]["band_note"], json!("keep"));
        assert_eq!(held["items"][0]["song_key"], json!("G"));
    }

    #[test]
    fn a_reorder_sends_the_items_and_keeps_a_newer_field() {
        let org = Org::new();
        let items = vec![
            item("item_a", "song_a", 0, &[("band_note", json!("keep-a"))]),
            item("item_b", "song_b", 1, &[("band_note", json!("keep-b"))]),
        ];
        {
            let conn = org.db.conn().lock().unwrap();
            local::apply_pull(
                &conn,
                &[
                    song("song_a", 1),
                    song("song_b", 2),
                    setlist("list", "Sunday", items, 3),
                ],
                3,
            )
            .unwrap();
        }
        setlists::reorder_setlist(&org.db, "list", &["item_b".into(), "item_a".into()]).unwrap();
        let conn = org.db.conn().lock().unwrap();
        let set = only_change(&conn);
        let keys: Vec<&str> = set
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ["items"], "the reorder is the only change: {set}");
        let sent = set["items"].as_array().unwrap();
        assert_eq!(sent[0]["id"], json!("item_b"));
        assert_eq!(sent[0]["band_note"], json!("keep-b"));
        assert_eq!(sent[1]["id"], json!("item_a"));
        assert_eq!(sent[1]["band_note"], json!("keep-a"));
    }

    #[test]
    fn a_dirty_pull_merges_item_lists_by_id() {
        let org = Org::new();
        let base_items = vec![
            item("item_a", "song_a", 0, &[("song_key", json!("C"))]),
            item("item_b", "song_b", 1, &[]),
        ];
        {
            let conn = org.db.conn().lock().unwrap();
            local::apply_pull(
                &conn,
                &[
                    song("song_a", 1),
                    song("song_b", 2),
                    song("song_c", 3),
                    setlist("list", "Sunday", base_items, 4),
                ],
                4,
            )
            .unwrap();
            assert!(local::prepare_push(&conn).unwrap().is_empty());
        }
        setlists::set_setlist_item_key(&org.db, "list", "item_a", Some("D")).unwrap();
        setlists::remove_setlist_item(&org.db, "list", "item_b").unwrap();
        let added = setlists::add_setlist_item(&org.db, "list", "song_c").unwrap();

        let remote_items = vec![
            item(
                "item_a",
                "song_a",
                1,
                &[
                    ("song_key", json!("C")),
                    ("look", json!("{\"theme\":\"light\"}")),
                ],
            ),
            item("item_b", "song_b", 1, &[("song_key", json!("G"))]),
            item("item_d", "song_d", 3, &[("band_note", json!("from-there"))]),
        ];
        {
            let conn = org.db.conn().lock().unwrap();
            local::apply_pull(
                &conn,
                &[
                    song("song_d", 5),
                    setlist("list", "Sunday", remote_items, 6),
                ],
                6,
            )
            .unwrap();
        }
        let got = setlists::get_setlist(&org.db, "list").unwrap().unwrap();
        let got_ids: Vec<&str> = got.items.iter().map(|i| i.item.id.as_str()).collect();
        assert!(got_ids.contains(&"item_a"), "{got_ids:?}");
        assert!(
            got_ids.contains(&added.as_str()),
            "the item added here stays: {got_ids:?}"
        );
        assert!(
            got_ids.contains(&"item_d"),
            "the item added there stays: {got_ids:?}"
        );
        assert!(
            !got_ids.contains(&"item_b"),
            "the item deleted here stays deleted: {got_ids:?}"
        );

        let a = got.items.iter().find(|i| i.item.id == "item_a").unwrap();
        assert_eq!(a.item.song_key.as_deref(), Some("D"));
        assert_eq!(a.item.look.as_deref(), Some("{\"theme\":\"light\"}"));
        let positions: Vec<i64> = got.items.iter().map(|i| i.item.position).collect();
        assert_eq!(positions, vec![0, 1, 2], "numbered in order, with no ties");
        assert_eq!(got_ids.last(), Some(&"item_d"));
        let d = got.items.iter().find(|i| i.item.id == "item_d").unwrap();
        assert_eq!(d.item.song_id.as_deref(), Some("song_d"));

        let conn = org.db.conn().lock().unwrap();
        let held = local::read(&conn, "setlist", "list").unwrap().unwrap();
        let refs = held["refs"].as_array().unwrap();
        assert_eq!(
            refs,
            &vec![
                json!("song:song_a"),
                json!("song:song_c"),
                json!("song:song_d")
            ]
        );
        let sent_items = held["items"].as_array().unwrap();
        let mut ranked: Vec<_> = sent_items
            .iter()
            .map(|i| (i["position"].as_i64().unwrap(), i["id"].as_str().unwrap()))
            .collect();
        ranked.sort();
        let ranked: Vec<&str> = ranked.into_iter().map(|(_, id)| id).collect();
        let held_ids: Vec<&str> = sent_items
            .iter()
            .map(|i| i["id"].as_str().unwrap())
            .collect();
        assert_eq!(held_ids, ranked, "sync order is position, then id");
        let sent_d = sent_items.iter().find(|i| i["id"] == "item_d").unwrap();
        assert_eq!(sent_d["band_note"], json!("from-there"));

        let set = only_change(&conn);
        let pushed = set["items"].as_array().unwrap();
        assert!(pushed
            .iter()
            .any(|i| i["id"] == "item_d" && i["band_note"] == json!("from-there")));
        assert!(!pushed.iter().any(|i| i["id"] == "item_b"));
        let prefs = set["refs"].as_array().unwrap();
        assert_eq!(
            prefs,
            &vec![
                json!("song:song_a"),
                json!("song:song_c"),
                json!("song:song_d")
            ]
        );
    }
}
