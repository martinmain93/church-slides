//! "Fits next": a few library songs that would sit well after another (close
//! key, similar tempo, same time signature), each with a short reason.
//!
//! The same rules as `src/lib/band/fitsNext.ts` and
//! `src/lib/smartSearch/musicalFit.ts`, held to the cases the TypeScript
//! generates (`data/fixtures/fits_next.json`, `scripts/chord_fixtures.ts`).

use std::collections::HashSet;

use anyhow::Result;

use crate::charts::{list_chart_meta, ChartMeta};
use crate::chords::{is_minor_suffix, key_family, parse_chord, transpose_key};
use crate::db::{Db, SortKey};

const KEY_WEIGHT: f64 = 0.45;
const TEMPO_WEIGHT: f64 = 0.35;
const TIME_WEIGHT: f64 = 0.2;
/// Beyond this many bpm apart, tempos don't count as close at all.
const TEMPO_RANGE: f64 = 25.0;
/// Below this a song doesn't fit well enough to suggest. Same key alone clears it.
const MIN_SCORE: f64 = 0.4;
/// A move costs a little: the band has to think, the singer may strain.
const MOVE_PENALTY: f64 = 0.1;
/// The moves tried, smallest first. Further than three semitones and it isn't
/// the same song for the singer any more.
const MOVES: [i32; 6] = [1, -1, 2, -2, 3, -3];

/// A song that may be suggested.
#[derive(Debug, Clone)]
pub struct FitSong {
    pub id: String,
    pub meta: ChartMeta,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Fit {
    pub song_id: String,
    /// "Same key, similar tempo".
    pub reason: String,
    /// The key it would be played in: its own, or the moved one.
    pub key: Option<String>,
    /// Semitones it's moved from its written key (0: as written).
    pub semitones: i32,
}

/// The library's songs with a chart, most used first.
pub fn fit_songs(db: &Db) -> Result<Vec<FitSong>> {
    let mut meta = list_chart_meta(db)?;
    Ok(db
        .list_songs_sorted(SortKey::Popular)?
        .into_iter()
        .filter_map(|s| meta.remove(&s.id).map(|meta| FitSong { id: s.id, meta }))
        .collect())
}

/// Up to `limit` songs that fit after one with `now`'s key, tempo and time
/// signature, best first; `library`'s order decides between equals. Empty
/// when `now` says nothing musical.
pub fn fits_after(now: &ChartMeta, library: &[FitSong], leave_out: &HashSet<String>, limit: usize) -> Vec<Fit> {
    if key_of(now).is_none() && tempo_of(now).is_none() && time_of(now).is_none() {
        return Vec::new();
    }
    let mut scored: Vec<(f64, Fit)> = Vec::new();
    for song in library.iter().filter(|s| !leave_out.contains(&s.id)) {
        let mut best = (score(now, &song.meta), song.meta.clone(), 0);
        // A chart can be moved; worth it only when the written key is a stretch.
        if let (true, Some(from), Some(to)) = (song.meta.has_chords, key_of(&song.meta), key_of(now)) {
            if fifths_distance(to, from).is_some_and(|d| d > 1) {
                let into = MOVES.into_iter().find(|&s| fifths_distance(&transpose_key(from, s), to) == Some(0));
                if let Some(s) = into {
                    let moved = ChartMeta { key: Some(transpose_key(from, s)), ..song.meta.clone() };
                    let points = score(now, &moved) - MOVE_PENALTY;
                    if points > best.0 {
                        best = (points, moved, s);
                    }
                }
            }
        }
        let (points, meta, semitones) = best;
        if points < MIN_SCORE {
            continue;
        }
        let reason = reason_for(now, &meta, semitones);
        if !reason.is_empty() {
            scored.push((points, Fit { song_id: song.id.clone(), reason, key: meta.key, semitones }));
        }
    }
    scored.sort_by(|a, b| b.0.total_cmp(&a.0));
    scored.into_iter().take(limit).map(|(_, fit)| fit).collect()
}

fn key_of(m: &ChartMeta) -> Option<&str> {
    m.key.as_deref().filter(|k| !k.is_empty())
}

fn tempo_of(m: &ChartMeta) -> Option<f64> {
    m.tempo.filter(|t| t.is_finite() && *t != 0.0)
}

fn time_of(m: &ChartMeta) -> Option<String> {
    m.time.as_deref().and_then(normalize_time)
}

/// A chart's time signature written the usual way: "C" is 4/4, "¢" 2/2.
fn normalize_time(time: &str) -> Option<String> {
    let t: String = time.to_lowercase().split_whitespace().collect();
    match t.as_str() {
        "c" | "common" => return Some("4/4".into()),
        "¢" | "cut" | "c|" => return Some("2/2".into()),
        _ => {}
    }
    let (a, b) = t.split_once('/')?;
    let number = |n: &str| (1..=2).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit());
    (number(a) && number(b)).then_some(t)
}

/// Steps apart on the circle of fifths, 0-6; a minor key sits with its
/// relative major.
fn fifths_distance(a: &str, b: &str) -> Option<i32> {
    let place = |k: &str| key_family(k).map(|pc| i32::from(pc) * 7 % 12);
    let d = (place(a)? - place(b)?).abs();
    Some(d.min(12 - d))
}

/// Which feel a time signature has: Some(true) in threes, Some(false) in twos.
fn triple(time: &str) -> Option<bool> {
    match time {
        "3/4" | "6/8" | "9/8" | "12/8" | "3/8" => Some(true),
        "4/4" | "2/4" | "2/2" => Some(false),
        _ => None,
    }
}

/// How well the two sit together, 0 to 1. Only facts both charts have count:
/// "unknown" isn't "fits".
fn score(now: &ChartMeta, other: &ChartMeta) -> f64 {
    let mut score = 0.0;
    if let (Some(a), Some(b)) = (key_of(now), key_of(other)) {
        score += KEY_WEIGHT
            * match fifths_distance(a, b) {
                Some(0) => 1.0,
                Some(1) => 0.7,
                Some(2) => 0.35,
                _ => 0.0,
            };
    }
    if let (Some(a), Some(b)) = (tempo_of(now), tempo_of(other)) {
        score += TEMPO_WEIGHT * (1.0 - (a - b).abs() / TEMPO_RANGE).max(0.0);
    }
    if let (Some(a), Some(b)) = (time_of(now), time_of(other)) {
        let same_feel = triple(&a).is_some() && triple(&a) == triple(&b);
        score += TIME_WEIGHT * if a == b { 1.0 } else if same_feel { 0.5 } else { 0.0 };
    }
    score
}

fn is_minor(key: &str) -> bool {
    parse_chord(key).is_some_and(|k| is_minor_suffix(&k.suffix))
}

fn reason_for(now: &ChartMeta, other: &ChartMeta, semitones: i32) -> String {
    let mut why: Vec<String> = Vec::new();
    if let (Some(a), Some(b)) = (key_of(now), key_of(other)) {
        match fifths_distance(a, b) {
            _ if semitones != 0 => why.push(format!("play in {b} ({semitones:+})")),
            Some(0) if is_minor(a) == is_minor(b) => why.push("same key".into()),
            Some(0) => why.push("relative key".into()),
            Some(1) => why.push("close key".into()),
            _ => {}
        }
    }
    if let (Some(a), Some(b)) = (tempo_of(now), tempo_of(other)) {
        let gap = (a - b).abs();
        if gap <= 5.0 {
            why.push("same tempo".into());
        } else if gap <= 15.0 {
            why.push("similar tempo".into());
        }
    }
    if let (Some(a), Some(b)) = (time_of(now), time_of(other)) {
        if a == b {
            why.push(format!("also {b}"));
        }
    }
    let text = why.join(", ");
    let mut chars = text.chars();
    chars.next().map_or(String::new(), |c| c.to_uppercase().chain(chars).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn meta(v: &Value) -> ChartMeta {
        ChartMeta {
            key: v["key"].as_str().map(str::to_string),
            tempo: v["tempo"].as_f64(),
            time: v["time"].as_str().map(str::to_string),
            has_chords: v["hasChart"].as_bool().unwrap_or(false),
        }
    }

    #[test]
    fn suggests_what_the_typescript_does() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/fits_next.json");
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let library: Vec<FitSong> = all["library"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| FitSong { id: s["id"].as_str().unwrap().into(), meta: meta(s) })
            .collect();
        let mut suggested = 0;
        for c in all["cases"].as_array().unwrap() {
            let leave_out: HashSet<String> = serde_json::from_value(c["leaveOut"].clone()).unwrap();
            let want: Vec<Fit> = c["fits"]
                .as_array()
                .unwrap()
                .iter()
                .map(|f| Fit {
                    song_id: f["id"].as_str().unwrap().into(),
                    reason: f["reason"].as_str().unwrap().into(),
                    key: f["key"].as_str().map(str::to_string),
                    semitones: f["semitones"].as_i64().unwrap() as i32,
                })
                .collect();
            suggested += want.len();
            assert_eq!(fits_after(&meta(&c["now"]), &library, &leave_out, 6), want, "{}", c["now"]);
        }
        assert!(suggested > 100);
    }
}
