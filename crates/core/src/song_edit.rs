//! Saving a song from the editor.
//!
//! A save writes only the fields that differ from the song as it was opened,
//! so a change another device made to a field left alone here stays. A field
//! both changed is refused and nothing is written; the phone then asks
//! whether to save over the other change (reopening from the current song). The chart is the original JSON,
//! stored beside the song in the same transaction; an unchanged chart is left
//! as it is, and none deletes it.

use anyhow::{bail, Result};
use rusqlite::{params, OptionalExtension};

use crate::db::Db;

/// A song as the editor reads and writes it. `id` is None for a new song.
/// Empty credits and order mean none. `chart_json` is the chart's original
/// text, even when it isn't a chart this version understands; None means the
/// song has no chart.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditableSong {
    pub id: Option<String>,
    pub title: String,
    pub body_text: String,
    pub slide_order: String,
    pub author: String,
    pub copyright: String,
    pub ccli: String,
    pub chart_json: Option<String>,
}

struct StoredSong {
    title: String,
    body: String,
    ccli: Option<String>,
    author: Option<String>,
    copyright: Option<String>,
    slide_order: Option<String>,
}

struct StoredChart {
    json: String,
    original_key: Option<String>,
}

#[derive(PartialEq, Eq)]
struct Norm {
    title: String,
    body: String,
    ccli: Option<String>,
    author: Option<String>,
    copyright: Option<String>,
    slide_order: Option<String>,
}

fn unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn song_id(id: &Option<String>) -> Option<String> {
    id.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn opt_text(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() {
        None
    } else {
        Some(t.to_string())
    }
}

fn titled(s: &str) -> String {
    opt_text(s).unwrap_or_else(|| "Untitled".to_string())
}

fn stored_opt(s: &Option<String>) -> Option<String> {
    s.as_deref().and_then(opt_text)
}

fn has_title_or_words(s: &EditableSong) -> bool {
    !s.title.trim().is_empty() || !s.body_text.trim().is_empty()
}

fn norm_song(s: &EditableSong) -> Norm {
    Norm {
        title: titled(&s.title),
        body: s.body_text.clone(),
        ccli: opt_text(&s.ccli),
        author: opt_text(&s.author),
        copyright: opt_text(&s.copyright),
        slide_order: opt_text(&s.slide_order),
    }
}

fn norm_stored(s: &StoredSong) -> Norm {
    Norm {
        title: titled(&s.title),
        body: s.body.clone(),
        ccli: stored_opt(&s.ccli),
        author: stored_opt(&s.author),
        copyright: stored_opt(&s.copyright),
        slide_order: stored_opt(&s.slide_order),
    }
}

/// The key written in the chart, if the text is JSON and names one.
fn key_in_chart(json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let key = v.get("key")?.as_str()?.trim();
    if key.is_empty() {
        None
    } else {
        Some(key.to_string())
    }
}

fn chart_cleared_its_key(json: &str) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
        return false;
    };
    match v.get("key") {
        Some(k) if k.is_null() => true,
        Some(k) => k.as_str().is_some_and(|s| s.trim().is_empty()),
        None => false,
    }
}

fn read_song(conn: &rusqlite::Connection, id: &str) -> Result<Option<StoredSong>> {
    Ok(conn
        .query_row(
            "SELECT title, body_text, ccli, author, copyright, slide_order FROM songs WHERE id = ?1",
            [id],
            |r| {
                Ok(StoredSong {
                    title: r.get(0)?,
                    body: r.get(1)?,
                    ccli: r.get(2)?,
                    author: r.get(3)?,
                    copyright: r.get(4)?,
                    slide_order: r.get(5)?,
                })
            },
        )
        .optional()?)
}

fn read_chart(conn: &rusqlite::Connection, id: &str) -> Result<Option<StoredChart>> {
    Ok(conn
        .query_row(
            "SELECT chart_json, original_key FROM song_charts WHERE song_id = ?1",
            [id],
            |r| {
                Ok(StoredChart {
                    json: r.get(0)?,
                    original_key: r.get(1)?,
                })
            },
        )
        .optional()?)
}

fn write_chart(
    conn: &rusqlite::Connection,
    song_id: &str,
    json: &str,
    previous_key: Option<&str>,
    now: i64,
) -> Result<()> {
    // A chart that names no key keeps the key already stored beside it
    // (a sheet imported without one, or JSON this version doesn't read).
    // `"key": null` means the editor cleared it. A chart that omits `key`
    // keeps the key stored beside it (an imported sheet).
    let key = if chart_cleared_its_key(json) {
        None
    } else {
        key_in_chart(json).or_else(|| previous_key.map(str::to_string))
    };
    conn.execute(
        "INSERT INTO song_charts (song_id, chart_json, original_key, source_format, updated_at) \
         VALUES (?1, ?2, ?3, 'editor', ?4) \
         ON CONFLICT(song_id) DO UPDATE SET chart_json = excluded.chart_json, \
            original_key = excluded.original_key, source_format = excluded.source_format, \
            updated_at = excluded.updated_at",
        params![song_id, json, key, now],
    )?;
    Ok(())
}

fn pick<T>(changed: bool, still_the_opened_value: bool, want: T, keep: T) -> Result<T> {
    if !changed {
        return Ok(keep);
    }
    if !still_the_opened_value {
        bail!("Someone else changed it on another device.");
    }
    Ok(want)
}

/// The song for the editor. An error if it isn't there.
pub fn editable_song(db: &Db, id: &str) -> Result<EditableSong> {
    let conn = db.conn().lock().unwrap();
    let Some(song) = read_song(&conn, id)? else {
        bail!("That song is gone.")
    };
    let chart = read_chart(&conn, id)?;
    Ok(EditableSong {
        id: Some(id.to_string()),
        title: song.title,
        body_text: song.body,
        slide_order: song.slide_order.unwrap_or_default(),
        author: song.author.unwrap_or_default(),
        copyright: song.copyright.unwrap_or_default(),
        ccli: song.ccli.unwrap_or_default(),
        chart_json: chart.map(|c| c.json),
    })
}

/// Save an edit. `original` is the song as the editor opened it; `draft` is
/// what's there now. A new song (`draft.id` none) needs a title or some words.
/// Returns the song's id.
pub fn save_edited_song(db: &Db, original: &EditableSong, draft: &EditableSong) -> Result<String> {
    if let (Some(a), Some(b)) = (song_id(&original.id), song_id(&draft.id)) {
        if a != b {
            bail!("That isn't the song that was open.");
        }
    }
    let mut conn = db.conn().lock().unwrap();
    let tx = conn.transaction()?;
    let id = if let Some(id) = song_id(&draft.id) {
        update(&tx, &id, original, draft)?
    } else {
        create(&tx, draft)?
    };
    tx.commit()?;
    Ok(id)
}

fn create(conn: &rusqlite::Connection, draft: &EditableSong) -> Result<String> {
    if !has_title_or_words(draft) {
        bail!("Give it a title or some words.");
    }
    let id = format!("song_{}", ulid::Ulid::new().to_string().to_lowercase());
    let now = unix_ms();
    let song = norm_song(draft);
    conn.execute(
        "INSERT INTO songs (id, title, body_text, ccli, author, copyright, \
                            default_tempo_wps, slide_order, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, ?8)",
        params![
            id,
            song.title,
            draft.body_text,
            song.ccli,
            song.author,
            song.copyright,
            song.slide_order,
            now
        ],
    )?;
    if let Some(json) = &draft.chart_json {
        write_chart(conn, &id, json, None, now)?;
    }
    Ok(id)
}

fn update(
    conn: &rusqlite::Connection,
    id: &str,
    original: &EditableSong,
    draft: &EditableSong,
) -> Result<String> {
    let Some(current) = read_song(conn, id)? else {
        bail!("That song is gone.")
    };
    let current_chart = read_chart(conn, id)?;
    if !has_title_or_words(draft) {
        bail!("Give it a title or some words.");
    }
    let want = norm_song(draft);
    let base = norm_song(original);
    let have = norm_stored(&current);
    let title = pick(
        want.title != base.title,
        have.title == base.title,
        want.title,
        current.title.clone(),
    )?;
    let body = pick(
        want.body != base.body,
        have.body == base.body,
        want.body,
        current.body.clone(),
    )?;
    let ccli = pick(
        want.ccli != base.ccli,
        have.ccli == base.ccli,
        want.ccli,
        current.ccli.clone(),
    )?;
    let author = pick(
        want.author != base.author,
        have.author == base.author,
        want.author,
        current.author.clone(),
    )?;
    let copyright = pick(
        want.copyright != base.copyright,
        have.copyright == base.copyright,
        want.copyright,
        current.copyright.clone(),
    )?;
    let slide_order = pick(
        want.slide_order != base.slide_order,
        have.slide_order == base.slide_order,
        want.slide_order,
        current.slide_order.clone(),
    )?;
    let current_json = current_chart.as_ref().map(|c| c.json.clone());
    let chart_changed = draft.chart_json != original.chart_json;
    if chart_changed && current_json != original.chart_json {
        bail!("Someone else changed it on another device.");
    }
    let song_changed = title != current.title
        || body != current.body
        || ccli != current.ccli
        || author != current.author
        || copyright != current.copyright
        || slide_order != current.slide_order;
    if !song_changed && !chart_changed {
        return Ok(id.to_string());
    }
    let now = unix_ms();
    if song_changed {
        let n = conn.execute(
            "UPDATE songs SET title = ?2, body_text = ?3, ccli = ?4, author = ?5, \
             copyright = ?6, slide_order = ?7, updated_at = ?8 WHERE id = ?1",
            params![id, title, body, ccli, author, copyright, slide_order, now],
        )?;
        if n == 0 {
            bail!("That song is gone.");
        }
    }
    if chart_changed {
        match &draft.chart_json {
            None => {
                conn.execute("DELETE FROM song_charts WHERE song_id = ?1", [id])?;
            }
            Some(json) => {
                let previous = current_chart
                    .as_ref()
                    .and_then(|c| c.original_key.as_deref());
                write_chart(conn, id, json, previous, now)?;
            }
        }
    }
    Ok(id.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library_sync::local::{self, PushResult};
    use serde_json::Value;

    const CHART: &str = r#"{"version":1,"key":"G","tempo":72,"time":"4/4","sections":[]}"#;
    const NO_KEY: &str = r#"{"version":1,"key":null,"tempo":80,"time":"6/8","sections":[]}"#;

    fn org() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("library.db")).unwrap();
        db.switch_to(&dir.path().join("orgs").join("org1").join("library.db"))
            .unwrap();
        (dir, db)
    }

    fn blank() -> EditableSong {
        EditableSong {
            id: None,
            title: String::new(),
            body_text: String::new(),
            slide_order: String::new(),
            author: String::new(),
            copyright: String::new(),
            ccli: String::new(),
            chart_json: None,
        }
    }

    fn q(db: &Db, sql: &str) -> Vec<Value> {
        db.query_json(sql).unwrap()
    }

    fn one(db: &Db, sql: &str) -> Value {
        q(db, sql).into_iter().next().unwrap()
    }

    fn exec(db: &Db, sql: &str, params: impl rusqlite::Params) {
        db.conn().lock().unwrap().execute(sql, params).unwrap();
    }

    fn gen(db: &Db, id: &str) -> Option<i64> {
        q(
            db,
            &format!("SELECT gen FROM sync_dirty WHERE type = 'song' AND id = '{id}'"),
        )
        .into_iter()
        .next()
        .and_then(|r| r["gen"].as_i64())
    }

    #[test]
    fn a_new_song_can_be_a_title_or_some_words() {
        let (_dir, db) = org();
        let err = save_edited_song(&db, &blank(), &blank()).unwrap_err();
        assert!(err.to_string().contains("title or some words"), "{err}");
        assert_eq!(one(&db, "SELECT COUNT(*) AS n FROM songs")["n"], 0);

        let mut title_only = blank();
        title_only.title = "  Holy, Holy, Holy  ".into();
        title_only.author = "  ".into();
        let id = save_edited_song(&db, &blank(), &title_only).unwrap();
        assert!(id.starts_with("song_") && id == id.to_lowercase());
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.title, "Holy, Holy, Holy");
        assert_eq!(saved.body_text, "");
        assert_eq!(saved.author, "");
        assert!(saved.chart_json.is_none());

        let mut words = blank();
        words.body_text = "[Verse 1]\nAmazing grace\n".into();
        words.chart_json = Some(CHART.into());
        words.ccli = "  22025  ".into();
        let id = save_edited_song(&db, &blank(), &words).unwrap();
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.title, "Untitled");
        assert_eq!(saved.body_text, "[Verse 1]\nAmazing grace\n");
        assert_eq!(saved.ccli, "22025");
        assert_eq!(saved.chart_json.as_deref(), Some(CHART));
        let chart = one(
            &db,
            &format!("SELECT original_key, source_format FROM song_charts WHERE song_id = '{id}'"),
        );
        assert_eq!(chart["original_key"], "G");
        assert_eq!(chart["source_format"], "editor");
        assert!(one(
            &db,
            &format!("SELECT default_tempo_wps FROM songs WHERE id = '{id}'")
        )["default_tempo_wps"]
            .is_null());
    }

    #[test]
    fn an_edit_keeps_what_it_didnt_change_and_clears_an_empty_credit() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        made.body_text = "The xylophone hums\n".into();
        made.author = "Zephyrson".into();
        made.copyright = "Public domain".into();
        made.ccli = "42".into();
        made.slide_order = " V1, C ".into();
        made.chart_json = Some(CHART.into());
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        exec(
            &db,
            "UPDATE songs SET default_tempo_wps = 1.25 WHERE id = ?1",
            [&id],
        );
        exec(
            &db,
            "UPDATE song_charts SET chart_json = ?1, original_key = 'D', source_format = 'chordpro', updated_at = 5 WHERE song_id = ?2",
            params!["{not-json", &id],
        );
        exec(
            &db,
            "INSERT INTO song_scriptures (id, song_id, reference, position) VALUES ('sc1', ?1, 'Psalm 23', 0)",
            [&id],
        );
        exec(
            &db,
            "INSERT INTO song_references (id, song_id, kind, data_json, created_at, updated_at) VALUES ('rf1', ?1, 'lead_sheet', '{}', 0, 0)",
            [&id],
        );

        let original = editable_song(&db, &id).unwrap();
        assert_eq!(original.chart_json.as_deref(), Some("{not-json"));
        let updated_at = one(
            &db,
            &format!("SELECT updated_at FROM songs WHERE id = '{id}'"),
        )["updated_at"]
            .as_i64()
            .unwrap();
        let before = gen(&db, &id);
        save_edited_song(&db, &original, &original).unwrap();
        assert_eq!(
            one(
                &db,
                &format!("SELECT updated_at FROM songs WHERE id = '{id}'")
            )["updated_at"]
                .as_i64()
                .unwrap(),
            updated_at
        );
        assert_eq!(
            gen(&db, &id),
            before,
            "an unchanged save marks nothing to sync"
        );

        let mut draft = original.clone();
        draft.title = "Harbor Light (Hymn)".into();
        save_edited_song(&db, &original, &draft).unwrap();
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.title, "Harbor Light (Hymn)");
        assert_eq!(saved.body_text, "The xylophone hums\n");
        assert_eq!(saved.author, "Zephyrson");
        assert_eq!(saved.copyright, "Public domain");
        assert_eq!(saved.ccli, "42");
        assert_eq!(saved.slide_order, "V1, C");
        assert_eq!(saved.chart_json.as_deref(), Some("{not-json"));
        let chart = one(&db, &format!("SELECT original_key, source_format, updated_at FROM song_charts WHERE song_id = '{id}'"));
        assert_eq!(
            (
                chart["original_key"].as_str(),
                chart["source_format"].as_str(),
                chart["updated_at"].as_i64()
            ),
            (Some("D"), Some("chordpro"), Some(5))
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT default_tempo_wps FROM songs WHERE id = '{id}'")
            )["default_tempo_wps"],
            1.25
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT COUNT(*) AS n FROM song_scriptures WHERE song_id = '{id}'")
            )["n"],
            1
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT COUNT(*) AS n FROM song_references WHERE song_id = '{id}'")
            )["n"],
            1
        );
        assert!(db
            .search_songs("harbor")
            .unwrap()
            .iter()
            .any(|s| s.id == id));
        assert!(db
            .search_songs("xylophone")
            .unwrap()
            .iter()
            .any(|s| s.id == id));
        assert!(db
            .search_songs("zephyrson")
            .unwrap()
            .iter()
            .any(|s| s.id == id));

        let original = editable_song(&db, &id).unwrap();
        let song_updated = one(
            &db,
            &format!("SELECT updated_at FROM songs WHERE id = '{id}'"),
        )["updated_at"]
            .as_i64()
            .unwrap();
        let mut draft = original.clone();
        draft.chart_json = Some(NO_KEY.into());
        save_edited_song(&db, &original, &draft).unwrap();
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.chart_json.as_deref(), Some(NO_KEY));
        let chart = one(
            &db,
            &format!("SELECT original_key, source_format FROM song_charts WHERE song_id = '{id}'"),
        );
        assert!(
            chart["original_key"].is_null(),
            "a chart that sets key to null clears the key stored beside it"
        );
        draft.chart_json = Some(r#"{"version":1,"key":"D","sections":[]}"#.into());
        let rekeyed = editable_song(&db, &id).unwrap();
        save_edited_song(&db, &rekeyed, &draft).unwrap();
        draft.chart_json = Some(r#"{"version":1,"tempo":80,"sections":[]}"#.into());
        let opened = editable_song(&db, &id).unwrap();
        save_edited_song(&db, &opened, &draft).unwrap();
        assert_eq!(
            one(&db, &format!("SELECT original_key FROM song_charts WHERE song_id = '{id}'"))["original_key"],
            "D",
            "a chart that omits key keeps the key stored beside it"
        );
        assert_eq!(chart["source_format"], "editor");
        assert_eq!(
            one(
                &db,
                &format!("SELECT updated_at FROM songs WHERE id = '{id}'")
            )["updated_at"]
                .as_i64()
                .unwrap(),
            song_updated
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT default_tempo_wps FROM songs WHERE id = '{id}'")
            )["default_tempo_wps"],
            1.25
        );

        let original = editable_song(&db, &id).unwrap();
        let mut draft = original.clone();
        draft.chart_json = Some(r#"{"version":1,"key":"A","tempo":90,"sections":[]}"#.into());
        save_edited_song(&db, &original, &draft).unwrap();
        assert_eq!(
            one(
                &db,
                &format!("SELECT original_key FROM song_charts WHERE song_id = '{id}'")
            )["original_key"],
            "A"
        );

        let original = editable_song(&db, &id).unwrap();
        let mut draft = original.clone();
        draft.author.clear();
        draft.copyright.clear();
        draft.ccli.clear();
        draft.slide_order.clear();
        draft.chart_json = None;
        save_edited_song(&db, &original, &draft).unwrap();
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(
            (
                saved.author.as_str(),
                saved.copyright.as_str(),
                saved.ccli.as_str(),
                saved.slide_order.as_str()
            ),
            ("", "", "", "")
        );
        assert!(saved.chart_json.is_none());
        assert!(q(
            &db,
            &format!("SELECT song_id FROM song_charts WHERE song_id = '{id}'")
        )
        .is_empty());
        assert!(
            db.search_songs("zephyrson").unwrap().is_empty(),
            "the search index dropped the cleared credit"
        );
        assert!(db
            .search_songs("xylophone")
            .unwrap()
            .iter()
            .any(|s| s.id == id));
        assert_eq!(
            one(
                &db,
                &format!("SELECT COUNT(*) AS n FROM song_scriptures WHERE song_id = '{id}'")
            )["n"],
            1
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT default_tempo_wps FROM songs WHERE id = '{id}'")
            )["default_tempo_wps"],
            1.25
        );

        let original = saved;
        let mut draft = original.clone();
        draft.title.clear();
        draft.body_text.clear();
        let err = save_edited_song(&db, &original, &draft).unwrap_err();
        assert!(err.to_string().contains("title or some words"), "{err}");
        assert_eq!(
            editable_song(&db, &id).unwrap().body_text,
            "The xylophone hums\n"
        );
    }

    #[test]
    fn another_devices_change_to_a_field_left_alone_stays() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        made.body_text = "Our words".into();
        made.author = "Ann".into();
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        let original = editable_song(&db, &id).unwrap();
        exec(&db, "UPDATE songs SET author = 'Bob' WHERE id = ?1", [&id]);
        exec(
            &db,
            "INSERT INTO song_charts (song_id, chart_json, original_key, source_format, updated_at) VALUES (?1, ?2, 'D', 'chordpro', 5)",
            params![&id, CHART],
        );
        let mut draft = original.clone();
        draft.title = "Harbor Light (Hymn)".into();
        save_edited_song(&db, &original, &draft).unwrap();
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.title, "Harbor Light (Hymn)");
        assert_eq!(saved.author, "Bob");
        assert_eq!(saved.body_text, "Our words");
        assert_eq!(saved.chart_json.as_deref(), Some(CHART));
        assert_eq!(
            one(
                &db,
                &format!(
                    "SELECT source_format, updated_at FROM song_charts WHERE song_id = '{id}'"
                )
            )["updated_at"],
            5
        );
    }

    #[test]
    fn a_conflict_on_the_same_field_is_refused() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        made.body_text = "Our words".into();
        made.author = "Ann".into();
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        let original = editable_song(&db, &id).unwrap();
        exec(
            &db,
            "UPDATE songs SET title = 'Theirs' WHERE id = ?1",
            [&id],
        );
        let mark = gen(&db, &id);
        let mut draft = original.clone();
        draft.title = "Mine".into();
        draft.author.clear();
        let err = save_edited_song(&db, &original, &draft).unwrap_err();
        assert!(err.to_string().contains("another device"), "{err}");
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.title, "Theirs");
        assert_eq!(
            saved.author, "Ann",
            "a refused save doesn't clear the credit either"
        );
        assert_eq!(saved.body_text, "Our words");
        assert_eq!(gen(&db, &id), mark);
    }

    #[test]
    fn a_conflict_on_the_chart_rolls_the_word_change_back() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        made.body_text = "Our words".into();
        made.chart_json = Some(CHART.into());
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        let original = editable_song(&db, &id).unwrap();
        exec(
            &db,
            "UPDATE song_charts SET chart_json = '{\"tempo\":1}' WHERE song_id = ?1",
            [&id],
        );
        let mark = gen(&db, &id);
        let mut draft = original.clone();
        draft.body_text = "New words".into();
        draft.chart_json = Some(r#"{"tempo":2}"#.into());
        let err = save_edited_song(&db, &original, &draft).unwrap_err();
        assert!(err.to_string().contains("another device"), "{err}");
        let saved = editable_song(&db, &id).unwrap();
        assert_eq!(saved.body_text, "Our words");
        assert_eq!(saved.chart_json.as_deref(), Some(r#"{"tempo":1}"#));
        assert_eq!(
            gen(&db, &id),
            mark,
            "the refused save isn't waiting to sync"
        );
    }

    #[test]
    fn a_deleted_song_is_refused() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        let original = editable_song(&db, &id).unwrap();
        exec(&db, "DELETE FROM songs WHERE id = ?1", [&id]);
        let err = save_edited_song(&db, &original, &original).unwrap_err();
        assert!(err.to_string().contains("gone"), "{err}");
        assert!(editable_song(&db, &id).is_err());
        assert!(q(&db, &format!("SELECT id FROM songs WHERE id = '{id}'")).is_empty());

        let mut other = original.clone();
        other.id = Some("song_other".into());
        let err = save_edited_song(&db, &original, &other).unwrap_err();
        assert!(err.to_string().contains("isn't the song"), "{err}");
    }

    #[test]
    fn an_edit_is_a_normal_sync_write() {
        let (_dir, db) = org();
        let mut made = blank();
        made.title = "Harbor Light".into();
        made.body_text = "Line one of the hymn".into();
        made.slide_order = "V1, C".into();
        made.chart_json = Some(CHART.into());
        let id = save_edited_song(&db, &blank(), &made).unwrap();
        exec(
            &db,
            "UPDATE songs SET default_tempo_wps = 1.25 WHERE id = ?1",
            [&id],
        );
        exec(
            &db,
            "UPDATE song_charts SET updated_at = 5 WHERE song_id = ?1",
            [&id],
        );
        exec(
            &db,
            "INSERT INTO song_scriptures (id, song_id, reference, position) VALUES ('sc1', ?1, 'Psalm 23', 0)",
            [&id],
        );

        let batch = {
            let conn = db.conn().lock().unwrap();
            local::prepare_push(&conn).unwrap()
        };
        assert_eq!(batch.len(), 1);
        assert_eq!(
            (batch[0].ty.as_str(), batch[0].id.as_str()),
            ("song", id.as_str())
        );
        let set = batch[0].set.clone().unwrap();
        assert_eq!(set["title"], "Harbor Light");
        assert_eq!(set["body_text"], "Line one of the hymn");
        assert_eq!(set["slide_order"], "V1, C");
        assert_eq!(set["default_tempo_wps"], 1.25);
        let chart = set["chart"].as_object().unwrap();
        assert_eq!(chart["chart_json"], CHART);
        assert_eq!(chart["original_key"], "G");
        assert_eq!(chart["source_format"], "editor");
        assert_eq!(chart["updated_at"], 5);
        assert_eq!(set["scriptures"].as_array().unwrap().len(), 1);
        {
            let conn = db.conn().lock().unwrap();
            local::apply_push(
                &conn,
                &batch,
                &[PushResult {
                    op: batch[0].op.clone(),
                    status: "applied".into(),
                    seq: Some(1),
                    conflict: None,
                    code: None,
                    message: None,
                }],
            )
            .unwrap();
        }

        let original = editable_song(&db, &id).unwrap();
        let mut draft = original.clone();
        draft.author = "John Newton".into();
        save_edited_song(&db, &original, &draft).unwrap();
        assert_eq!(
            one(
                &db,
                &format!("SELECT updated_at FROM song_charts WHERE song_id = '{id}'")
            )["updated_at"],
            5
        );
        assert_eq!(
            one(
                &db,
                &format!("SELECT default_tempo_wps FROM songs WHERE id = '{id}'")
            )["default_tempo_wps"],
            1.25
        );
        let batch = {
            let conn = db.conn().lock().unwrap();
            local::prepare_push(&conn).unwrap()
        };
        let set = batch[0].set.clone().unwrap();
        let mut keys: Vec<_> = set.keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            ["author", "updated_at"],
            "only the edited field goes up: {set:?}"
        );
        assert_eq!(set["author"], "John Newton");
        {
            let conn = db.conn().lock().unwrap();
            local::apply_push(
                &conn,
                &batch,
                &[PushResult {
                    op: batch[0].op.clone(),
                    status: "applied".into(),
                    seq: Some(2),
                    conflict: None,
                    code: None,
                    message: None,
                }],
            )
            .unwrap();
        }

        let original = editable_song(&db, &id).unwrap();
        let mut draft = original.clone();
        draft.chart_json = None;
        save_edited_song(&db, &original, &draft).unwrap();
        let batch = {
            let conn = db.conn().lock().unwrap();
            local::prepare_push(&conn).unwrap()
        };
        let set = batch[0].set.clone().unwrap();
        assert_eq!(set.len(), 1);
        assert!(
            set["chart"].is_null(),
            "clearing the chart sends a null, not a rewrite: {set:?}"
        );
        assert!(q(
            &db,
            &format!("SELECT song_id FROM song_charts WHERE song_id = '{id}'")
        )
        .is_empty());
        assert_eq!(
            one(
                &db,
                &format!("SELECT COUNT(*) AS n FROM song_scriptures WHERE song_id = '{id}'")
            )["n"],
            1
        );
    }
}
