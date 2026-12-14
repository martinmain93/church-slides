//! Song keys (docs/roadmap/SONG_KEYS.md): the key a team usually plays a song
//! in, the keys it has been played in, and the keys that work for its leaders.
//!
//! Nobody sets the usual key. Choosing a key for a service is how it's
//! learned: the service log (`service_songs.song_key`) records the key each
//! song was played in, and the usual key is the one used most in its last
//! few services. With no keyed service yet, it's the chart's written key.
//!
//! The web app has the same rules in TypeScript (`src/core/songKeys.ts`);
//! `tests::shared_cases` and its test read the same cases.

use std::collections::HashMap;

use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::chords::parse_chord;
use crate::db::Db;

/// How many of a song's most recent keyed services decide its usual key.
pub const USUAL_KEY_SERVICES: usize = 5;

/// The SQL for a song's written key: the chart's `original_key`, else the
/// `key` inside its chart JSON. Needs `song_charts` aliased as `c`.
pub(crate) const WRITTEN_KEY_SQL: &str = "COALESCE(NULLIF(TRIM(c.original_key), ''), \
    CASE WHEN json_valid(c.chart_json) THEN CASE WHEN json_type(c.chart_json, '$.key') = 'text' \
    THEN NULLIF(TRIM(json_extract(c.chart_json, '$.key')), '') END END)";

/// One key a song has been played in.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PlayedKey {
    /// As it was last written ("Bb", "F#m").
    pub key: String,
    /// How many services played it in this key.
    pub count: u32,
    /// When the last of them started (unix ms).
    pub last_at: i64,
}

/// What the library knows about one song's keys.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SongKeys {
    /// The key it's usually played in, or None with no history and no chart key.
    pub usual_key: Option<String>,
    /// Every key it's been played in, most used first.
    pub played: Vec<PlayedKey>,
    /// Keys that work, as stored ("G-Bb", "A"), or None.
    pub key_range: Option<String>,
    /// The key its chords are written in, or None without a chart.
    pub written_key: Option<String>,
}

/// A key's identity, ignoring spelling: (root pitch class, minor). "A#" and
/// "Bb" are one key; "G" and "Em" are not.
fn identity(key: &str) -> Option<(u8, bool)> {
    let c = parse_chord(key.trim())?;
    let s = c.suffix.as_str();
    let minor = (s.starts_with('m') && !s.starts_with("maj")) || s.starts_with("min") || s.starts_with('-');
    Some((c.root, minor))
}

/// The usual key from a song's service history, newest first (`(key, started_at)`;
/// None where the key isn't known), falling back to the written key.
pub fn usual_key_from(history: &[(Option<String>, i64)], written: Option<&str>) -> Option<String> {
    let keyed: Vec<(&str, (u8, bool))> = history
        .iter()
        .filter_map(|(k, _)| k.as_deref().and_then(|k| identity(k).map(|id| (k.trim(), id))))
        .take(USUAL_KEY_SERVICES)
        .collect();
    if keyed.is_empty() {
        return written.map(str::trim).filter(|k| !k.is_empty()).map(String::from);
    }
    let mut counts: HashMap<(u8, bool), usize> = HashMap::new();
    for (_, id) in &keyed {
        *counts.entry(*id).or_default() += 1;
    }
    let most = counts.values().copied().max().unwrap_or(0);
    // Newest first, so the first key with the top count is the most recent of a tie.
    keyed
        .iter()
        .find(|(_, id)| counts[id] == most)
        .map(|(k, _)| (*k).to_string())
}

/// Every key in a song's history, newest first in, most used first out
/// (a tie goes to the most recent). Spelled as most recently written.
pub fn played_keys_from(history: &[(Option<String>, i64)]) -> Vec<PlayedKey> {
    let mut out: Vec<(PlayedKey, (u8, bool))> = Vec::new();
    for (k, at) in history {
        let Some(k) = k.as_deref().map(str::trim) else { continue };
        let Some(id) = identity(k) else { continue };
        match out.iter_mut().find(|(_, i)| *i == id) {
            Some((p, _)) => p.count += 1,
            None => out.push((PlayedKey { key: k.to_string(), count: 1, last_at: *at }, id)),
        }
    }
    let mut out: Vec<PlayedKey> = out.into_iter().map(|(p, _)| p).collect();
    out.sort_by(|a, b| b.count.cmp(&a.count).then(b.last_at.cmp(&a.last_at)));
    out
}

// --- Keys that work ----------------------------------------------------------

/// A song's keys that work: low to high, going up. One key alone is low == high.
#[derive(Debug, Clone, PartialEq)]
pub struct KeyRange {
    pub low: String,
    pub high: String,
}

impl KeyRange {
    /// "G-Bb", "G–Bb", "G to Bb" or "A". None for anything else.
    pub fn parse(s: &str) -> Option<KeyRange> {
        let s = s.trim();
        if s.is_empty() {
            return None;
        }
        let parts: Vec<&str> = s
            .split(['-', '–', '—'])
            .flat_map(|p| p.split(" to "))
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .collect();
        let (low, high) = match parts.as_slice() {
            [one] => (*one, *one),
            [low, high] => (*low, *high),
            _ => return None,
        };
        if !crate::setlists::is_key_name(low) || !crate::setlists::is_key_name(high) {
            return None;
        }
        Some(KeyRange { low: low.to_string(), high: high.to_string() })
    }

    /// As stored: "G-Bb", or "A" for one key.
    pub fn stored(&self) -> String {
        if identity(&self.low) == identity(&self.high) {
            self.low.clone()
        } else {
            format!("{}-{}", self.low, self.high)
        }
    }

    /// Whether a key is in the range, going up from low to high (so "A-D"
    /// holds B and C, and "Bb-D" wraps through C). Only the root counts:
    /// a range is about how high it's sung.
    pub fn contains(&self, key: &str) -> bool {
        let (Some(k), Some(lo), Some(hi)) = (identity(key), identity(&self.low), identity(&self.high)) else {
            return false;
        };
        let span = (i32::from(hi.0) - i32::from(lo.0)).rem_euclid(12);
        (i32::from(k.0) - i32::from(lo.0)).rem_euclid(12) <= span
    }
}

// --- The library ---------------------------------------------------------------

/// One song's service history, newest first.
fn history(conn: &Connection, song_id: &str) -> Result<Vec<(Option<String>, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT ss.song_key, s.started_at FROM service_songs ss JOIN services s ON s.id = ss.service_id \
         WHERE ss.song_id = ?1 ORDER BY s.started_at DESC",
    )?;
    let rows = stmt
        .query_map([song_id], |r| Ok((r.get::<_, Option<String>>(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn written_key(conn: &Connection, song_id: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row(
            &format!("SELECT {WRITTEN_KEY_SQL} FROM song_charts c WHERE c.song_id = ?1"),
            [song_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten())
}

/// The key to fill in when the song is added to a service: its usual key, but
/// only when services chose it (a chart's written key needs no filling in).
pub(crate) fn key_to_fill(conn: &Connection, song_id: &str) -> Result<Option<String>> {
    let h = history(conn, song_id)?;
    if h.iter().all(|(k, _)| k.as_deref().and_then(identity).is_none()) {
        return Ok(None);
    }
    Ok(usual_key_from(&h, None))
}

/// The key a song was played in at a service: its service key, else its
/// chart's written key, else None.
pub(crate) fn played_key(conn: &Connection, song_id: &str, item_key: Option<&str>) -> Result<Option<String>> {
    match item_key.map(str::trim).filter(|k| !k.is_empty()) {
        Some(k) => Ok(Some(k.to_string())),
        None => written_key(conn, song_id),
    }
}

/// Everything about one song's keys, for its page and the key picker.
pub fn song_keys(db: &Db, song_id: &str) -> Result<SongKeys> {
    let conn = db.conn().lock().unwrap();
    let h = history(&conn, song_id)?;
    let written = written_key(&conn, song_id)?;
    let key_range: Option<String> = conn
        .query_row("SELECT key_range FROM songs WHERE id = ?1", [song_id], |r| r.get(0))
        .optional()?
        .flatten()
        .filter(|r: &String| !r.trim().is_empty());
    Ok(SongKeys {
        usual_key: usual_key_from(&h, written.as_deref()),
        played: played_keys_from(&h),
        key_range,
        written_key: written,
    })
}

/// Song id → usual key, for every song that has one, in one pass: what the
/// library's key badges show.
pub fn list_usual_keys(db: &Db) -> Result<HashMap<String, String>> {
    let conn = db.conn().lock().unwrap();
    let mut histories: HashMap<String, Vec<(Option<String>, i64)>> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT ss.song_id, ss.song_key, s.started_at FROM service_songs ss \
             JOIN services s ON s.id = ss.service_id \
             WHERE ss.song_key IS NOT NULL ORDER BY s.started_at DESC",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, i64>(2)?)))?;
        for row in rows {
            let (song, key, at) = row?;
            histories.entry(song).or_default().push((key, at));
        }
    }
    let mut out = HashMap::new();
    let mut stmt = conn.prepare(&format!("SELECT c.song_id, {WRITTEN_KEY_SQL} FROM song_charts c"))?;
    let written: HashMap<String, Option<String>> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (song, w) in &written {
        if let Some(k) = usual_key_from(histories.get(song).map_or(&[][..], Vec::as_slice), w.as_deref()) {
            out.insert(song.clone(), k);
        }
    }
    for (song, h) in &histories {
        if !out.contains_key(song) {
            if let Some(k) = usual_key_from(h, None) {
                out.insert(song.clone(), k);
            }
        }
    }
    Ok(out)
}

/// Set (or clear, with None or "") a song's keys that work.
pub fn set_key_range(db: &Db, song_id: &str, range: Option<&str>) -> Result<()> {
    let stored = match range.map(str::trim).filter(|r| !r.is_empty()) {
        None => None,
        Some(r) => Some(
            KeyRange::parse(r)
                .ok_or_else(|| anyhow!("\"{r}\" isn't a key range — use one like G-Bb, or one key like A"))?
                .stored(),
        ),
    };
    let conn = db.conn().lock().unwrap();
    let n = conn.execute(
        "UPDATE songs SET key_range = ?2, updated_at = ?3 WHERE id = ?1",
        params![song_id, stored, crate::db::unix_ms()],
    )?;
    if n == 0 {
        return Err(anyhow!("no song with id {song_id}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::NewSong;
    use crate::{charts, setlists};
    use std::sync::Arc;

    fn h(keys: &[Option<&str>]) -> Vec<(Option<String>, i64)> {
        // Newest first: the first entry is the latest service.
        keys.iter().enumerate().map(|(i, k)| (k.map(String::from), 1_000 - i as i64)).collect()
    }

    /// The same cases as `src/__tests__/songKeys.test.ts`.
    #[test]
    fn shared_cases() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../../docs/server-protocol/song-keys-cases.json")).unwrap();
        for c in cases["usual"].as_array().unwrap() {
            let keys: Vec<Option<&str>> = c["history"].as_array().unwrap().iter().map(|v| v.as_str()).collect();
            let got = usual_key_from(&h(&keys), c["written"].as_str());
            assert_eq!(got.as_deref(), c["usual"].as_str(), "{}", c["name"]);
        }
        for c in cases["ranges"].as_array().unwrap() {
            let r = KeyRange::parse(c["range"].as_str().unwrap());
            match c["stored"].as_str() {
                None => assert!(r.is_none(), "{}", c["range"]),
                Some(s) => {
                    let r = r.unwrap();
                    assert_eq!(r.stored(), s);
                    for k in c["in"].as_array().unwrap() {
                        assert!(r.contains(k.as_str().unwrap()), "{} holds {k}", c["range"]);
                    }
                    for k in c["out"].as_array().unwrap() {
                        assert!(!r.contains(k.as_str().unwrap()), "{} leaves out {k}", c["range"]);
                    }
                }
            }
        }
    }

    #[test]
    fn played_keys_count_spellings_as_one_and_list_most_used_first() {
        let p = played_keys_from(&h(&[Some("Bb"), Some("G"), Some("A#"), None, Some("G"), Some("G")]));
        assert_eq!(p.iter().map(|k| (k.key.as_str(), k.count)).collect::<Vec<_>>(), vec![("G", 3), ("Bb", 2)]);
    }

    fn fresh() -> (tempfile::TempDir, Arc<Db>) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open(&dir.path().join("t.db")).unwrap());
        (dir, db)
    }

    fn song(db: &Arc<Db>, title: &str) -> String {
        db.create_song(NewSong {
            title: title.into(),
            body_text: format!("[v]\n{title}"),
            ccli: None,
            author: None,
            copyright: None,
            default_tempo_wps: None,
            slide_order: None,
        })
        .unwrap()
    }

    fn chart(db: &Arc<Db>, song: &str, key: &str) {
        let conn = db.conn().lock().unwrap();
        conn.execute(
            "INSERT INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, '{}', ?2, 0)",
            params![song, key],
        )
        .unwrap();
    }

    /// A service of one setlist at `at`, holding the song in `key`.
    fn service(db: &Arc<Db>, song: &str, key: Option<&str>, at: i64) {
        let sl = setlists::create_setlist(db, "Sunday", None).unwrap();
        let item = setlists::add_setlist_item(db, &sl, song).unwrap();
        setlists::set_setlist_item_key(db, &sl, &item, key).unwrap();
        let conn = db.conn().lock().unwrap();
        crate::services::record_service_start(&conn, &sl, at).unwrap();
    }

    #[test]
    fn services_teach_the_usual_key_and_a_new_service_starts_in_it() {
        let (_d, db) = fresh();
        let s = song(&db, "Alpha");
        chart(&db, &s, "G");
        assert_eq!(song_keys(&db, &s).unwrap().usual_key.as_deref(), Some("G"));

        service(&db, &s, Some("A"), 1_000);
        // No service key: the chart's key is what was played.
        service(&db, &s, None, 2_000);
        service(&db, &s, Some("A"), 3_000);
        let k = song_keys(&db, &s).unwrap();
        assert_eq!(k.usual_key.as_deref(), Some("A"));
        assert_eq!(k.played.iter().map(|p| (p.key.as_str(), p.count)).collect::<Vec<_>>(), vec![("A", 2), ("G", 1)]);
        assert_eq!(list_usual_keys(&db).unwrap()[&s], "A");

        let sl = setlists::create_setlist(&db, "Next", None).unwrap();
        setlists::add_setlist_item(&db, &sl, &s).unwrap();
        let d = setlists::get_setlist(&db, &sl).unwrap().unwrap();
        assert_eq!(d.items[0].item.song_key.as_deref(), Some("A"));
    }

    #[test]
    fn a_song_with_no_history_is_added_without_a_key() {
        let (_d, db) = fresh();
        let s = song(&db, "Alpha");
        chart(&db, &s, "G");
        let sl = setlists::create_setlist(&db, "Next", None).unwrap();
        setlists::add_setlist_item(&db, &sl, &s).unwrap();
        assert_eq!(setlists::get_setlist(&db, &sl).unwrap().unwrap().items[0].item.song_key, None);
    }

    #[test]
    fn changing_the_key_during_a_service_changes_what_it_logged() {
        let (_d, db) = fresh();
        let s = song(&db, "Alpha");
        let sl = setlists::create_setlist(&db, "Sunday", None).unwrap();
        let item = setlists::add_setlist_item(&db, &sl, &s).unwrap();
        setlists::set_setlist_item_key(&db, &sl, &item, Some("D")).unwrap();
        setlists::mark_setlist_used(&db, &sl).unwrap();
        setlists::set_setlist_item_key(&db, &sl, &item, Some("E")).unwrap();
        assert_eq!(song_keys(&db, &s).unwrap().played[0].key, "E");
        // Restarting the service records the key it has now.
        setlists::set_setlist_item_key(&db, &sl, &item, Some("F")).unwrap();
        setlists::mark_setlist_used(&db, &sl).unwrap();
        let k = song_keys(&db, &s).unwrap();
        assert_eq!((k.played.len(), k.played[0].key.as_str()), (1, "F"));
    }

    #[test]
    fn keys_that_work_are_checked_and_stored_plainly() {
        let (_d, db) = fresh();
        let s = song(&db, "Alpha");
        set_key_range(&db, &s, Some("G – Bb")).unwrap();
        assert_eq!(song_keys(&db, &s).unwrap().key_range.as_deref(), Some("G-Bb"));
        assert!(set_key_range(&db, &s, Some("high")).is_err());
        set_key_range(&db, &s, None).unwrap();
        assert_eq!(song_keys(&db, &s).unwrap().key_range, None);
        let _ = charts::list_chart_keys(&db);
    }
}
