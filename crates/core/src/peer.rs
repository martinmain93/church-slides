//! Copying a service, or a whole library, between two Church Slides devices
//! on the same network (the desktop's "Nearby"; `src-tauri/src/peer_sync.rs`
//! serves it, phones ask through `PeerClient`). This is the data: the bundle
//! that travels, building one, how one lands in a library and how each song
//! is matched first (`plan_bundle`, the same rules as
//! `src/lib/peerSync/plan.ts`, held to `data/fixtures/peer_plan.json`).
//!
//! Nothing moves without a person agreeing on the *other* device: a sent
//! bundle waits for its operator to import it, and getting one needs that
//! operator to allow access first.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::{anyhow, bail, Context, Result};
use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::db::Db;
use crate::{charts, setlists};

/// The newest bundle this copy reads. Bumped when a bundle changes in a way
/// an older receiver can't read; 2 added scripture and text items, 3 the
/// whole library.
pub const PROTOCOL: u32 = 3;
/// Fixed so a peer added by address keeps working; any free port otherwise.
pub const PREFERRED_PORT: u16 = 7778;
/// Where a granted token travels.
pub const TOKEN_HEADER: &str = "x-peer-token";
const BACKUPS_KEPT: usize = 10;

// --- The bundle ------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SetlistBundle {
    pub protocol: u32,
    pub setlist_name: String,
    /// The day the service is for (`YYYY-MM-DD`); older copies send none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub service_date: Option<String>,
    /// Each song once, however many times the set plays it.
    pub songs: Vec<BundleSong>,
    pub items: Vec<BundleItem>,
    /// Every song in the sender's library, and no setlist: the receiver adds
    /// the songs and makes nothing on Home.
    #[serde(default)]
    pub library: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BundleSong {
    /// The song's id on the sending machine; only links items to songs here.
    pub ref_id: String,
    pub title: String,
    pub body_text: String,
    pub slide_order: Option<String>,
    pub ccli: Option<String>,
    pub author: Option<String>,
    pub copyright: Option<String>,
    pub default_tempo_wps: Option<f64>,
    pub chart: Option<BundleChart>,
    // `scriptures` (passages attached to songs) was dropped on 2026-10-19.
    // Bundles from older copies still carry it and serde ignores it; older
    // copies receiving from this one default it to empty.
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BundleChart {
    pub chart_json: String,
    pub original_key: Option<String>,
    pub source_format: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BundleItem {
    /// Empty for a scripture or text item, which has no song.
    pub song_ref: String,
    /// The per-setlist slide edits (migration 004), verbatim.
    pub slides_override: Option<String>,
    /// "song", "scripture" or "text" (migration 009). Older bundles carry
    /// songs only and leave it out.
    #[serde(default = "song_kind")]
    pub kind: String,
    /// A scripture or text item's content, verbatim — the passage text it was
    /// prepared with travels too, so the receiver needs no Bible to show it.
    #[serde(default)]
    pub content: Option<String>,
    /// The item's own style (migration 011). Older bundles leave it out.
    #[serde(default)]
    pub look: Option<String>,
    /// The song's key for this service (migration 012). Older bundles leave it out.
    #[serde(default)]
    pub song_key: Option<String>,
}

fn song_kind() -> String {
    "song".into()
}

/// The protocol a bundle needs. Songs-only setlists stay at 1 so older
/// copies keep receiving them; one with scripture or text items is 2, which
/// an older copy refuses with "update this computer" rather than mangling.
const PROTOCOL_SERVICE_ITEMS: u32 = 2;
/// An older copy would apply a library as an empty setlist, so it's refused there.
const PROTOCOL_LIBRARY: u32 = 3;

pub fn build_bundle(db: &Arc<Db>, setlist_id: &str) -> Result<SetlistBundle> {
    let detail = setlists::get_setlist(db, setlist_id)?.ok_or_else(|| anyhow!("no setlist {setlist_id}"))?;
    let mut songs: Vec<BundleSong> = Vec::new();
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for it in &detail.items {
        if it.item.kind != "song" {
            items.push(BundleItem {
                song_ref: String::new(),
                slides_override: it.item.slides_override.clone(),
                kind: it.item.kind.clone(),
                content: it.item.content.clone(),
                look: it.item.look.clone(),
                song_key: None,
            });
            continue;
        }
        let Some(song) = &it.song else { continue };
        items.push(BundleItem {
            song_ref: song.id.clone(),
            slides_override: it.item.slides_override.clone(),
            kind: song_kind(),
            content: None,
            look: it.item.look.clone(),
            song_key: it.item.song_key.clone(),
        });
        if seen.insert(song.id.clone()) {
            songs.push(BundleSong {
                ref_id: song.id.clone(),
                title: song.title.clone(),
                body_text: song.body_text.clone(),
                slide_order: song.slide_order.clone(),
                ccli: song.ccli.clone(),
                author: song.author.clone(),
                copyright: song.copyright.clone(),
                default_tempo_wps: song.default_tempo_wps,
                chart: None,
            });
        }
    }
    attach_charts(db, &mut songs)?;
    let protocol = if items.iter().any(|i| i.kind != "song") { PROTOCOL_SERVICE_ITEMS } else { 1 };
    Ok(SetlistBundle {
        protocol,
        setlist_name: detail.setlist.name,
        service_date: detail.setlist.service_date,
        songs,
        items,
        library: false,
    })
}

/// Every song in the library, with its chords; no setlist.
pub fn build_library_bundle(db: &Arc<Db>) -> Result<SetlistBundle> {
    let mut songs: Vec<BundleSong> = db
        .list_songs()?
        .into_iter()
        .map(|song| BundleSong {
            ref_id: song.id,
            title: song.title,
            body_text: song.body_text,
            slide_order: song.slide_order,
            ccli: song.ccli,
            author: song.author,
            copyright: song.copyright,
            default_tempo_wps: song.default_tempo_wps,
            chart: None,
        })
        .collect();
    attach_charts(db, &mut songs)?;
    Ok(SetlistBundle {
        protocol: PROTOCOL_LIBRARY,
        setlist_name: String::new(),
        service_date: None,
        songs,
        items: Vec::new(),
        library: true,
    })
}

fn attach_charts(db: &Arc<Db>, songs: &mut [BundleSong]) -> Result<()> {
    let ids: Vec<String> = songs.iter().map(|s| s.ref_id.clone()).collect();
    let mut charts = charts::get_charts(db, &ids)?;
    for s in songs {
        s.chart = charts.remove(&s.ref_id).map(|c| BundleChart {
            chart_json: c.chart_json,
            original_key: c.original_key,
            source_format: c.source_format,
        });
    }
    Ok(())
}

// --- Applying a received bundle ---------------------------------------------------

/// What to do with one incoming song. Chosen by the receiver's operator (or
/// automatically, when the library already holds an identical copy).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SongDecision {
    /// Not in this library: add it.
    New,
    /// Use this library's song as it is. Missing chords and licensing facts are filled in from the incoming copy; nothing is
    /// overwritten.
    UseExisting { song_id: String },
    /// Overwrite this library's song with the incoming lyrics (and chart, if
    /// it has one). The library is snapshotted first.
    ReplaceExisting { song_id: String },
    /// Keep this library's song and add the incoming one beside it.
    KeepBoth,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApplySummary {
    /// Empty for a whole library, which makes no setlist.
    pub setlist_id: String,
    pub setlist_name: String,
    pub songs_created: usize,
    pub songs_reused: usize,
    pub songs_replaced: usize,
    pub charts_added: usize,
    /// The library as it was before, when anything was overwritten.
    pub backup_path: Option<String>,
}

fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", ulid::Ulid::new().to_string().to_lowercase())
}

pub fn apply_bundle(
    db: &Arc<Db>,
    bundle: &SetlistBundle,
    decisions: &HashMap<String, SongDecision>,
    from_name: &str,
    backup_dir: Option<&Path>,
) -> Result<ApplySummary> {
    if bundle.protocol > PROTOCOL {
        bail!("This setlist came from a newer version of Church Slides — update this computer to receive it.");
    }
    for s in &bundle.songs {
        if !decisions.contains_key(&s.ref_id) {
            bail!("no decision for \"{}\"", s.title);
        }
    }
    let replacing = decisions.values().any(|d| matches!(d, SongDecision::ReplaceExisting { .. }));
    let backup_path = match (replacing, backup_dir) {
        (true, Some(dir)) => Some(snapshot(db, dir)?),
        _ => None,
    };

    let now = unix_ms();
    let mut conn = db.conn().lock().unwrap();
    let tx = conn.transaction()?;
    let mut summary = ApplySummary {
        setlist_id: if bundle.library { String::new() } else { new_id("setlist") },
        setlist_name: if bundle.library { String::new() } else { unique_setlist_name(&tx, &bundle.setlist_name, from_name)? },
        songs_created: 0,
        songs_reused: 0,
        songs_replaced: 0,
        charts_added: 0,
        backup_path: backup_path.map(|p| p.display().to_string()),
    };

    // Sender's song id -> this library's song id.
    let mut local: HashMap<&str, String> = HashMap::new();
    for s in &bundle.songs {
        let id = match &decisions[&s.ref_id] {
            SongDecision::New | SongDecision::KeepBoth => {
                let title = if matches!(decisions[&s.ref_id], SongDecision::KeepBoth) {
                    format!("{} ({from_name})", s.title)
                } else {
                    s.title.clone()
                };
                let id = new_id("song");
                tx.execute(
                    "INSERT INTO songs (id, title, body_text, ccli, author, copyright, default_tempo_wps, \
                        slide_order, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
                    params![id, title, s.body_text, s.ccli, s.author, s.copyright, s.default_tempo_wps, s.slide_order, now],
                )?;
                summary.songs_created += 1;
                if let Some(c) = &s.chart {
                    upsert_chart(&tx, &id, c, now, true)?;
                    summary.charts_added += 1;
                }
                id
            }
            SongDecision::UseExisting { song_id } => {
                require_song(&tx, song_id)?;
                tx.execute(
                    "UPDATE songs SET \
                        ccli = COALESCE(NULLIF(TRIM(ccli), ''), ?2), \
                        author = COALESCE(NULLIF(TRIM(author), ''), ?3), \
                        copyright = COALESCE(NULLIF(TRIM(copyright), ''), ?4) \
                     WHERE id = ?1",
                    params![song_id, s.ccli, s.author, s.copyright],
                )?;
                if let Some(c) = &s.chart {
                    if upsert_chart(&tx, song_id, c, now, false)? {
                        summary.charts_added += 1;
                    }
                }
                summary.songs_reused += 1;
                song_id.clone()
            }
            SongDecision::ReplaceExisting { song_id } => {
                require_song(&tx, song_id)?;
                tx.execute(
                    "UPDATE songs SET title = ?2, body_text = ?3, slide_order = ?4, \
                        ccli = COALESCE(?5, ccli), author = COALESCE(?6, author), \
                        copyright = COALESCE(?7, copyright), updated_at = ?8 WHERE id = ?1",
                    params![song_id, s.title, s.body_text, s.slide_order, s.ccli, s.author, s.copyright, now],
                )?;
                if let Some(c) = &s.chart {
                    upsert_chart(&tx, song_id, c, now, true)?;
                    summary.charts_added += 1;
                }
                summary.songs_replaced += 1;
                song_id.clone()
            }
        };
        local.insert(s.ref_id.as_str(), id);
    }

    if bundle.library {
        tx.commit()?;
        return Ok(summary);
    }
    // A malformed date from another copy is dropped, not refused: the songs still come.
    let service_date = setlists::checked_date(bundle.service_date.as_deref()).ok().flatten();
    tx.execute(
        "INSERT INTO setlists (id, name, created_at, service_date) VALUES (?1, ?2, ?3, ?4)",
        params![summary.setlist_id, summary.setlist_name, now, service_date],
    )?;
    for (pos, it) in bundle.items.iter().enumerate() {
        if it.kind != "song" {
            if !setlists::SERVICE_ITEM_KINDS.contains(&it.kind.as_str()) {
                bail!("This setlist holds an item this version can't show — update this computer to receive it.");
            }
            tx.execute(
                "INSERT INTO setlist_items (id, setlist_id, kind, song_id, position, slides_override, content, look) \
                 VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7)",
                params![new_id("item"), summary.setlist_id, it.kind, pos as i64, it.slides_override, it.content, it.look],
            )?;
            continue;
        }
        let song_id = local
            .get(it.song_ref.as_str())
            .ok_or_else(|| anyhow!("setlist item refers to a song that wasn't sent"))?;
        tx.execute(
            "INSERT INTO setlist_items (id, setlist_id, kind, song_id, position, slides_override, look, song_key) \
             VALUES (?1, ?2, 'song', ?3, ?4, ?5, ?6, ?7)",
            params![new_id("item"), summary.setlist_id, song_id, pos as i64, it.slides_override, it.look, it.song_key],
        )?;
    }
    tx.commit()?;
    Ok(summary)
}

fn require_song(tx: &rusqlite::Transaction, id: &str) -> Result<()> {
    let n: i64 = tx.query_row("SELECT COUNT(*) FROM songs WHERE id = ?1", params![id], |r| r.get(0))?;
    if n == 0 {
        bail!("no song with id {id} in this library");
    }
    Ok(())
}

/// Returns whether a chart was written. `overwrite: false` only fills a gap.
fn upsert_chart(tx: &rusqlite::Transaction, song_id: &str, c: &BundleChart, now: i64, overwrite: bool) -> Result<bool> {
    let sql = if overwrite {
        "INSERT INTO song_charts (song_id, chart_json, original_key, source_format, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(song_id) DO UPDATE SET chart_json = excluded.chart_json, \
         original_key = excluded.original_key, source_format = excluded.source_format, updated_at = excluded.updated_at"
    } else {
        "INSERT OR IGNORE INTO song_charts (song_id, chart_json, original_key, source_format, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5)"
    };
    Ok(tx.execute(sql, params![song_id, c.chart_json, c.original_key, c.source_format, now])? > 0)
}

/// "Sunday" stays "Sunday" unless this library already has one; then it's
/// "Sunday (Sarah's MacBook)", numbered if even that's taken.
fn unique_setlist_name(tx: &rusqlite::Transaction, name: &str, from_name: &str) -> Result<String> {
    let taken = |n: &str| -> Result<bool> {
        Ok(tx.query_row("SELECT COUNT(*) FROM setlists WHERE name = ?1", params![n], |r| r.get::<_, i64>(0))? > 0)
    };
    if !taken(name)? {
        return Ok(name.to_string());
    }
    let base = format!("{name} ({from_name})");
    if !taken(&base)? {
        return Ok(base);
    }
    for i in 2.. {
        let n = format!("{base} {i}");
        if !taken(&n)? {
            return Ok(n);
        }
    }
    unreachable!()
}

fn snapshot(db: &Db, dir: &Path) -> Result<PathBuf> {
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let path = dir.join(format!("library-before-sync-{}.db", unix_ms()));
    {
        let conn = db.conn().lock().unwrap();
        conn.execute("VACUUM INTO ?1", params![path.to_string_lossy()])
            .context("snapshotting the library before replacing songs")?;
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        let mut files: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("library-before-sync-") && n.ends_with(".db"))
            })
            .collect();
        files.sort();
        let excess = files.len().saturating_sub(BACKUPS_KEPT);
        for old in &files[..excess] {
            let _ = std::fs::remove_file(old);
        }
    }
    Ok(path)
}

fn unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// --- Matching incoming songs ------------------------------------------------------

/// A title as two copies of a song are compared: lower case, no bracketed
/// extras ("(Live)"), no apostrophes, "10,000" as "10000", words only
/// (`normalizeTitle` in `src/lib/chords/import/plan.ts`).
pub fn normalize_title(t: &str) -> String {
    let lower: Vec<char> = t.to_lowercase().chars().collect();
    // "(…)" and "[…]" become a space, shortest first, left to right
    let mut out: Vec<char> = Vec::with_capacity(lower.len());
    let mut i = 0;
    while i < lower.len() {
        let close = match lower[i] {
            '(' => Some(')'),
            '[' => Some(']'),
            _ => None,
        };
        if let Some(close) = close {
            if let Some(end) = lower[i + 1..].iter().position(|&c| c == close) {
                out.push(' ');
                i += end + 2;
                continue;
            }
        }
        out.push(lower[i]);
        i += 1;
    }
    let chars: Vec<char> = out.into_iter().filter(|c| !matches!(c, '\u{2018}' | '\u{2019}' | '\'')).collect();
    let word = |c: Option<&char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == '_');
    let mut joined: Vec<char> = Vec::with_capacity(chars.len());
    for (i, &c) in chars.iter().enumerate() {
        let thousands = (c == ',' || c == '.')
            && i > 0
            && chars[i - 1].is_ascii_digit()
            && chars.get(i + 1..i + 4).is_some_and(|d| d.iter().all(char::is_ascii_digit))
            && !word(chars.get(i + 4));
        if !thousands {
            joined.push(c);
        }
    }
    let spaced: String = joined.into_iter().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    spaced.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Words as a song means them: line endings, spacing and runs of blank lines
/// don't count (`normalizeBody`).
pub fn normalize_body(body: &str) -> String {
    let text = body.replace("\r\n", "\n").replace('\r', "\n");
    let mut joined = text.split('\n').map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\n");
    // two blank lines or more ("\n{3,}") become one
    while joined.contains("\n\n\n") {
        joined = joined.replace("\n\n\n", "\n\n");
    }
    joined.trim().to_string()
}

fn normalize_order(order: Option<&str>) -> String {
    order.unwrap_or("").chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase()
}

/// The same words in the same order.
pub fn same_content(a_body: &str, a_order: Option<&str>, b_body: &str, b_order: Option<&str>) -> bool {
    normalize_body(a_body) == normalize_body(b_body) && normalize_order(a_order) == normalize_order(b_order)
}

/// How one incoming song lands, before anything is written.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlanRow {
    /// Not in this library: it's added.
    New,
    /// This library has it with the same words: that one is used.
    Same { song_id: String },
    /// This library has a song by that name (or CCLI number) with different
    /// words: the person chooses (mine, theirs or both); no default.
    Differs { song_id: String },
}

/// Each of the bundle's songs against this library, in the bundle's order
/// (`planSetlistSync`): by CCLI number first, else by title; an identical
/// copy wins when the library has two.
pub fn plan_bundle(bundle: &SetlistBundle, library: &[crate::db::SongRow]) -> Vec<PlanRow> {
    let mut by_ccli: HashMap<String, Vec<&crate::db::SongRow>> = HashMap::new();
    let mut by_title: HashMap<String, Vec<&crate::db::SongRow>> = HashMap::new();
    for s in library {
        if let Some(c) = s.ccli.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            by_ccli.entry(c.to_string()).or_default().push(s);
        }
        by_title.entry(normalize_title(&s.title)).or_default().push(s);
    }
    bundle
        .songs
        .iter()
        .map(|song| {
            let ccli = song.ccli.as_deref().map(str::trim).filter(|c| !c.is_empty());
            let candidates = ccli
                .and_then(|c| by_ccli.get(c))
                .or_else(|| by_title.get(&normalize_title(&song.title)))
                .map(Vec::as_slice)
                .unwrap_or_default();
            let Some(first) = candidates.first() else { return PlanRow::New };
            match candidates.iter().find(|c| same_content(&c.body_text, c.slide_order.as_deref(), &song.body_text, song.slide_order.as_deref())) {
                Some(same) => PlanRow::Same { song_id: same.id.clone() },
                None => PlanRow::Differs { song_id: first.id.clone() },
            }
        })
        .collect()
}

/// The services this library offers another device, most recently used first.
pub fn remote_setlists(db: &Db) -> Result<Vec<RemoteSetlist>> {
    let conn = db.conn().lock().unwrap();
    let mut stmt = conn.prepare(
        "SELECT s.id, s.name, s.last_used_at, s.created_at, \
            (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id), s.service_date \
         FROM setlists s ORDER BY COALESCE(s.last_used_at, s.created_at) DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(RemoteSetlist {
                id: r.get(0)?,
                name: r.get(1)?,
                last_used_at: r.get(2)?,
                created_at: r.get(3)?,
                song_count: r.get::<_, i64>(4)? as usize,
                service_date: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

// --- Who is asking -----------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Hello {
    pub id: String,
    pub name: String,
    pub protocol: u32,
    #[serde(default)]
    pub app_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSetlist {
    /// The day it's for; older copies don't send it.
    #[serde(default)]
    pub service_date: Option<String>,
    pub id: String,
    pub name: String,
    pub song_count: usize,
    pub last_used_at: Option<i64>,
    pub created_at: i64,
}

// --- Asking another device ---------------------------------------------------------

/// What went wrong talking to another device, in words for the person.
#[derive(Debug, Clone, PartialEq)]
pub enum PeerError {
    /// It forgot the access it gave (it restarted): ask again.
    NeedsAccess,
    Failed(String),
}

impl std::fmt::Display for PeerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PeerError::NeedsAccess => f.write_str("The other computer needs to allow access again."),
            PeerError::Failed(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for PeerError {}

/// "pending", "accepted", "declined" or "expired".
pub type Answer = String;

/// Talks to another device's peer server (`/peer/...`).
pub struct PeerClient {
    http: reqwest::Client,
    /// Who this device says it is.
    pub me: Hello,
}

/// The address of a device typed by a person ("192.168.1.20",
/// "192.168.1.20:7778", "http://192.168.1.20:7778/") as a base address.
pub fn base_url(address: &str) -> Option<String> {
    let addr = address.trim().trim_start_matches("http://").trim_end_matches('/');
    if addr.is_empty() || addr.contains(['/', ' ', '@', '?', '#']) {
        return None;
    }
    Some(if addr.contains(':') { format!("http://{addr}") } else { format!("http://{addr}:{PREFERRED_PORT}") })
}

async fn read_json<T: serde::de::DeserializeOwned>(res: reqwest::Response) -> Result<T, PeerError> {
    let status = res.status();
    if status == reqwest::StatusCode::FORBIDDEN {
        return Err(PeerError::NeedsAccess);
    }
    if !status.is_success() {
        let msg = res
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
            .unwrap_or_else(|| format!("the other computer answered {status}"));
        return Err(PeerError::Failed(msg));
    }
    res.json::<T>().await.map_err(|e| PeerError::Failed(format!("unexpected reply: {e}")))
}

fn net_err(e: reqwest::Error) -> PeerError {
    PeerError::Failed(if e.is_connect() || e.is_timeout() {
        "Couldn't reach the other computer. Check it's on the same Wi-Fi and Church Slides is open.".into()
    } else {
        format!("Network error: {e}")
    })
}

fn newer() -> PeerError {
    PeerError::Failed("That came from a newer version of Church Slides. Update this device to receive it.".into())
}

impl PeerClient {
    pub fn new(me: Hello) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(4))
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("http client");
        Self { http, me }
    }

    /// Who is at `base`.
    pub async fn hello(&self, base: &str) -> Result<Hello, PeerError> {
        read_json(self.http.get(format!("{base}/peer/hello")).send().await.map_err(net_err)?).await
    }

    /// Offer a bundle; its operator reviews it. The offer's id, to ask about.
    pub async fn send(&self, base: &str, bundle: &SetlistBundle) -> Result<String, PeerError> {
        let res = self.http.post(format!("{base}/peer/offer")).json(&serde_json::json!({ "from": self.me, "bundle": bundle })).send().await.map_err(net_err)?;
        let v: serde_json::Value = read_json(res).await?;
        v["offer_id"].as_str().map(str::to_string).ok_or_else(|| PeerError::Failed("unexpected reply".into()))
    }

    pub async fn offer_status(&self, base: &str, offer_id: &str) -> Result<Answer, PeerError> {
        let res = self.http.get(format!("{base}/peer/offer/{offer_id}")).send().await.map_err(net_err)?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok("expired".into());
        }
        let v: serde_json::Value = read_json(res).await?;
        Ok(v["status"].as_str().unwrap_or("pending").to_string())
    }

    /// Ask to copy its services; its operator allows it or not.
    pub async fn request_access(&self, base: &str) -> Result<String, PeerError> {
        let res = self.http.post(format!("{base}/peer/access")).json(&serde_json::json!({ "from": self.me })).send().await.map_err(net_err)?;
        let v: serde_json::Value = read_json(res).await?;
        v["request_id"].as_str().map(str::to_string).ok_or_else(|| PeerError::Failed("unexpected reply".into()))
    }

    /// The answer, and once allowed the token that opens its services.
    pub async fn access_status(&self, base: &str, request_id: &str) -> Result<(Answer, Option<String>), PeerError> {
        let res = self.http.get(format!("{base}/peer/access/{request_id}")).send().await.map_err(net_err)?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(("expired".into(), None));
        }
        let v: serde_json::Value = read_json(res).await?;
        Ok((v["status"].as_str().unwrap_or("pending").to_string(), v["token"].as_str().map(str::to_string)))
    }

    pub async fn setlists(&self, base: &str, token: &str) -> Result<Vec<RemoteSetlist>, PeerError> {
        read_json(self.http.get(format!("{base}/peer/setlists")).header(TOKEN_HEADER, token).send().await.map_err(net_err)?).await
    }

    pub async fn setlist(&self, base: &str, token: &str, id: &str) -> Result<SetlistBundle, PeerError> {
        let bundle: SetlistBundle =
            read_json(self.http.get(format!("{base}/peer/setlists/{id}")).header(TOKEN_HEADER, token).send().await.map_err(net_err)?).await?;
        if bundle.protocol > PROTOCOL {
            return Err(newer());
        }
        Ok(bundle)
    }

    pub async fn library(&self, base: &str, token: &str) -> Result<SetlistBundle, PeerError> {
        let res = self.http.get(format!("{base}/peer/library")).header(TOKEN_HEADER, token).send().await.map_err(net_err)?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(PeerError::Failed("The other computer runs an older Church Slides. Update it to copy its whole library.".into()));
        }
        let bundle: SetlistBundle = read_json(res).await?;
        if bundle.protocol > PROTOCOL {
            return Err(newer());
        }
        Ok(bundle)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> (tempfile::TempDir, Arc<Db>) {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Db::open(&dir.path().join("t.db")).unwrap());
        (dir, db)
    }

    fn song(db: &Arc<Db>, title: &str, body: &str) -> String {
        db.create_song(crate::db::NewSong {
            title: title.into(),
            body_text: body.into(),
            ccli: None,
            author: None,
            copyright: None,
            default_tempo_wps: None,
            slide_order: None,
        })
        .unwrap()
    }

    /// A setlist on the "sender" with two songs, one played twice, one with
    /// a chart and a per-setlist edit.
    fn sender() -> (tempfile::TempDir, Arc<Db>, SetlistBundle) {
        let (dir, db) = db();
        let a = song(&db, "Harbour Light", "[v1]\nThe harbour light is burning low");
        let b = song(&db, "Open Fields", "[c]\nOpen fields and morning rain");
        charts::import_charts(
            &db,
            vec![charts::ChartImportItem {
                existing_song_id: Some(a.clone()),
                song: None,
                chart_json: "{\"key\":\"D\"}".into(),
                original_key: Some("D".into()),
                source_format: Some("chordpro".into()),
                fill_metadata: None,
                relabel: None,
            }],
        )
        .unwrap();
        let set = setlists::create_setlist(&db, "Sunday", Some("2026-11-29")).unwrap();
        setlists::add_setlist_item(&db, &set, &a).unwrap();
        let item_b = setlists::add_setlist_item(&db, &set, &b).unwrap();
        setlists::add_setlist_item(&db, &set, &a).unwrap();
        setlists::set_setlist_item_slides(&db, &set, &item_b, Some("[{\"lyrics\":\"edited\"}]")).unwrap();
        let bundle = build_bundle(&db, &set).unwrap();
        (dir, db, bundle)
    }

    #[test]
    fn bundle_carries_each_song_once_with_its_extras() {
        let (_d, _db, b) = sender();
        assert_eq!(b.setlist_name, "Sunday");
        assert_eq!(b.service_date.as_deref(), Some("2026-11-29"));
        assert_eq!(b.items.len(), 3);
        assert_eq!(b.songs.len(), 2);
        let abide = b.songs.iter().find(|s| s.title == "Harbour Light").unwrap();
        assert_eq!(abide.chart.as_ref().unwrap().original_key.as_deref(), Some("D"));
        assert_eq!(b.items[1].slides_override.as_deref(), Some("[{\"lyrics\":\"edited\"}]"));
    }

    #[test]
    fn a_bundle_from_an_older_copy_with_scriptures_still_reads() {
        let (_d, _db, b) = sender();
        let mut json: serde_json::Value = serde_json::to_value(&b).unwrap();
        json["songs"][0]["scriptures"] = serde_json::json!([{
            "reference": "Matthew 14:29", "translation": null, "section_key": null,
            "anchor_lyric": null, "every_repeat": true, "source": "manual",
            "strength": null, "note": null
        }]);
        let back: SetlistBundle = serde_json::from_value(json).unwrap();
        assert_eq!(back.songs.len(), b.songs.len());
    }

    #[test]
    fn apply_reuses_matches_and_adds_the_rest() {
        let (_d, _sdb, bundle) = sender();
        let (_d2, db) = db();
        let mine = song(&db, "Harbour Light", "[v1]\nThe harbour light is burning low");
        let abide = bundle.songs.iter().find(|s| s.title == "Harbour Light").unwrap().ref_id.clone();
        let vision = bundle.songs.iter().find(|s| s.title == "Open Fields").unwrap().ref_id.clone();
        let decisions = HashMap::from([
            (abide, SongDecision::UseExisting { song_id: mine.clone() }),
            (vision, SongDecision::New),
        ]);
        let before = db.list_songs().unwrap().len();
        let s = apply_bundle(&db, &bundle, &decisions, "Sarah's MacBook", None).unwrap();
        assert_eq!((s.songs_created, s.songs_reused, s.charts_added), (1, 1, 1));
        assert_eq!(db.list_songs().unwrap().len(), before + 1, "no duplicate Harbour Light");
        let set = setlists::get_setlist(&db, &s.setlist_id).unwrap().unwrap();
        assert_eq!(set.setlist.name, "Sunday");
        assert_eq!(set.setlist.service_date.as_deref(), Some("2026-11-29"), "the date comes too");
        let ids: Vec<_> = set.items.iter().map(|i| i.item.song_id.clone().unwrap()).collect();
        assert_eq!(ids[0], mine);
        assert_eq!(ids[2], mine);
        assert_eq!(set.items[1].item.slides_override.as_deref(), Some("[{\"lyrics\":\"edited\"}]"));
        assert_eq!(charts::get_charts(&db, std::slice::from_ref(&mine)).unwrap().len(), 1, "chart filled in");

        // The same transfer again: nothing new in the library, and the
        // setlist gets a distinguishable name.
        let again = apply_bundle(&db, &bundle, &HashMap::from([
            (bundle.songs[0].ref_id.clone(), SongDecision::UseExisting { song_id: mine.clone() }),
            (bundle.songs[1].ref_id.clone(), SongDecision::UseExisting { song_id: ids[1].clone() }),
        ]), "Sarah's MacBook", None).unwrap();
        assert_eq!(again.setlist_name, "Sunday (Sarah's MacBook)");
        assert_eq!(db.list_songs().unwrap().len(), before + 1);
    }

    #[test]
    fn replace_overwrites_and_snapshots_keep_both_adds() {
        let (_d, _sdb, bundle) = sender();
        let (dir, db) = db();
        let mine = song(&db, "Harbour Light", "[v1]\nMy different lyrics");
        let wm = song(&db, "Open Fields", "[c]\nOld words");
        let decisions = HashMap::from([
            (bundle.songs[0].ref_id.clone(), SongDecision::ReplaceExisting { song_id: mine.clone() }),
            (bundle.songs[1].ref_id.clone(), SongDecision::KeepBoth),
        ]);
        let s = apply_bundle(&db, &bundle, &decisions, "Sarah's MacBook", Some(&dir.path().join("bk"))).unwrap();
        assert!(std::path::Path::new(s.backup_path.as_ref().unwrap()).exists());
        assert_eq!(db.get_song(&mine).unwrap().unwrap().body_text, "[v1]\nThe harbour light is burning low");
        assert_eq!(db.get_song(&wm).unwrap().unwrap().body_text, "[c]\nOld words");
        assert!(db.list_songs().unwrap().iter().any(|s| s.title == "Open Fields (Sarah's MacBook)"));
    }

    #[test]
    fn apply_refuses_an_undecided_song_and_writes_nothing() {
        let (_d, _sdb, bundle) = sender();
        let (_d2, db) = db();
        let before = db.list_songs().unwrap().len();
        let decisions = HashMap::from([(bundle.songs[0].ref_id.clone(), SongDecision::New)]);
        assert!(apply_bundle(&db, &bundle, &decisions, "X", None).is_err());
        assert_eq!(db.list_songs().unwrap().len(), before);
        assert!(setlists::list_setlists(&db).unwrap().is_empty());
    }

    #[test]
    fn songs_only_bundles_stay_readable_by_older_copies() {
        let (_d, _db, b) = sender();
        assert_eq!(b.protocol, 1);
    }

    #[test]
    fn scripture_and_text_items_travel_with_their_content() {
        let (_d, sdb) = db();
        let a = song(&sdb, "Harbour Light", "[v1]\nThe harbour light is burning low");
        let set = setlists::create_setlist(&sdb, "Sunday", None).unwrap();
        setlists::add_setlist_item(&sdb, &set, &a).unwrap();
        let scripture = r#"{"reference":"John 3:16","verses":[{"ref":"John 3:16","text":"For God so loved"}]}"#;
        setlists::add_service_item(&sdb, &set, "scripture", scripture, None, None).unwrap();
        setlists::add_service_item(&sdb, &set, "text", r#"{"title":"Welcome"}"#, Some("[]"), None).unwrap();
        let bundle = build_bundle(&sdb, &set).unwrap();
        assert_eq!(bundle.protocol, 2);
        assert_eq!(bundle.songs.len(), 1);

        let (_d2, db) = db();
        let decisions = HashMap::from([(bundle.songs[0].ref_id.clone(), SongDecision::New)]);
        let s = apply_bundle(&db, &bundle, &decisions, "X", None).unwrap();
        let got = setlists::get_setlist(&db, &s.setlist_id).unwrap().unwrap();
        let kinds: Vec<&str> = got.items.iter().map(|i| i.item.kind.as_str()).collect();
        assert_eq!(kinds, vec!["song", "scripture", "text"]);
        assert_eq!(got.items[1].item.content.as_deref(), Some(scripture));
        assert_eq!(got.items[2].item.slides_override.as_deref(), Some("[]"));
        assert!(got.items[1].item.song_id.is_none());
    }

    #[test]
    fn whole_library_adds_songs_with_chords_and_makes_no_setlist() {
        let (_d, sdb, _) = sender();
        song(&sdb, "Not in any set", "[v1]\nJust in the library");
        let bundle = build_library_bundle(&sdb).unwrap();
        assert!(bundle.library);
        assert_eq!(bundle.protocol, 3, "an older copy refuses it rather than making an empty setlist");
        // Every song, the seeded example hymns included — not only the set's two.
        assert_eq!(bundle.songs.len(), sdb.list_songs().unwrap().len());
        assert!(bundle.songs.iter().any(|s| s.title == "Not in any set"));
        assert!(bundle.items.is_empty());
        assert!(bundle.songs.iter().find(|s| s.title == "Harbour Light").unwrap().chart.is_some());

        let (_d2, db) = db();
        let before = db.list_songs().unwrap().len();
        let decisions: HashMap<_, _> = bundle.songs.iter().map(|s| (s.ref_id.clone(), SongDecision::New)).collect();
        let s = apply_bundle(&db, &bundle, &decisions, "Sarah's MacBook", None).unwrap();
        assert_eq!(s.songs_created, bundle.songs.len());
        assert_eq!(s.charts_added, 1);
        assert!(s.setlist_id.is_empty());
        assert!(setlists::list_setlists(&db).unwrap().is_empty());
        assert_eq!(db.list_songs().unwrap().len(), before + bundle.songs.len());
    }

    #[test]
    fn matches_incoming_songs_as_the_interface_does() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/peer_plan.json");
        let f: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for c in f["titles"].as_array().unwrap() {
            assert_eq!(normalize_title(c["title"].as_str().unwrap()), c["normalized"], "{}", c["title"]);
        }
        for c in f["bodies"].as_array().unwrap() {
            assert_eq!(normalize_body(c["body"].as_str().unwrap()), c["normalized"], "{:?}", c["body"]);
        }
        let library: Vec<crate::db::SongRow> = serde_json::from_value(f["library"].clone()).unwrap();
        let songs: Vec<BundleSong> = serde_json::from_value(f["bundle"].clone()).unwrap();
        let bundle = SetlistBundle { protocol: 1, setlist_name: String::new(), service_date: None, songs, items: Vec::new(), library: false };
        let got: Vec<serde_json::Value> = plan_bundle(&bundle, &library)
            .iter()
            .zip(&bundle.songs)
            .map(|(row, song)| {
                let (kind, id) = match row {
                    PlanRow::New => ("new", None),
                    PlanRow::Same { song_id } => ("same", Some(song_id.clone())),
                    PlanRow::Differs { song_id } => ("differs", Some(song_id.clone())),
                };
                serde_json::json!({ "ref_id": song.ref_id, "kind": kind, "match": id })
            })
            .collect();
        assert_eq!(serde_json::Value::from(got), f["plan"]);
    }
}
