//! Chord symbols and charts: recognise them, move them to another key, lay
//! them over the words. The same rules as `src/lib/chords/chord.ts` and
//! `chart.ts`, held to the cases the TypeScript generates
//! (`data/fixtures/chords.json`, `scripts/chord_fixtures.ts`).
//!
//! Permissive about a chord's quality (`Gmaj7`, `G2`, `G(add9)` are carried
//! through as written) and strict about its root, which is all that moving
//! key touches. Positions in a line are characters (as the TypeScript counts
//! them for any lyric outside the rarest scripts).

use serde::{Deserialize, Serialize};

const SHARP_NAMES: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES: [&str; 12] = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const MAJOR_KEY_NAMES: [&str; 12] = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_KEY_NAMES: [&str; 12] = ["Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm"];
const FLAT_MAJOR_PCS: [u8; 5] = [5, 10, 3, 8, 1];
const FLAT_MINOR_PCS: [u8; 6] = [2, 7, 0, 5, 10, 3];
/// The pieces a chord's quality is made of.
const SUFFIX_TOKENS: [&str; 25] = [
    "maj", "ma", "min", "dim", "aug", "sus", "add", "no", "alt", "omit", "m", "M", "°", "ø", "+", "-", "Δ", "^", "#", "b", "♯", "♭",
    "(", ")", ",",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Chord {
    /// Pitch class of the root, 0 = C.
    pub root: u8,
    /// Everything between the root and a slash bass, as written.
    pub suffix: String,
    pub bass: Option<u8>,
    /// The root as written ("Bb", "C#"), accidentals normalised.
    pub root_text: String,
    /// "m" when a sheet writes a minor bass ("G#m7/D#m").
    pub bass_suffix: String,
}

fn letter_pc(c: char) -> Option<i32> {
    Some(match c {
        'C' => 0,
        'D' => 2,
        'E' => 4,
        'F' => 5,
        'G' => 7,
        'A' => 9,
        'B' => 11,
        _ => return None,
    })
}

fn accidental(c: Option<&char>) -> Option<(i32, &'static str)> {
    match c? {
        '#' | '♯' => Some((1, "#")),
        'b' | '♭' => Some((-1, "b")),
        _ => None,
    }
}

/// (pitch class, text, chars used) of a root at the start of `s`.
fn root_at(s: &[char]) -> Option<(u8, String, usize)> {
    let pc = letter_pc(*s.first()?)?;
    match accidental(s.get(1)) {
        Some((d, a)) => Some((((pc + d + 12) % 12) as u8, format!("{}{a}", s[0]), 2)),
        None => Some((pc as u8, s[0].to_string(), 1)),
    }
}

/// Whether `s` is made only of quality pieces (and digits).
fn is_suffix(s: &[char]) -> bool {
    let tokens: Vec<Vec<char>> = SUFFIX_TOKENS.iter().map(|t| t.chars().collect()).collect();
    let mut reach = vec![false; s.len() + 1];
    reach[0] = true;
    for i in 0..s.len() {
        if !reach[i] {
            continue;
        }
        if s[i].is_ascii_digit() {
            reach[i + 1] = true;
        }
        for t in &tokens {
            if s[i..].starts_with(t) {
                reach[i + t.len()] = true;
            }
        }
    }
    reach[s.len()]
}

/// A chord symbol, or None if it isn't one. Brackets aren't stripped.
pub fn parse_chord(symbol: &str) -> Option<Chord> {
    let s: Vec<char> = symbol.trim().chars().collect();
    let (root, root_text, used) = root_at(&s)?;
    let rest = &s[used..];
    let slash = rest.iter().position(|&c| c == '/');
    let suffix = &rest[..slash.unwrap_or(rest.len())];
    if !is_suffix(suffix) {
        return None;
    }
    let (mut bass, mut bass_suffix) = (None, String::new());
    if let Some(at) = slash {
        let b = &rest[at + 1..];
        let (pc, _, n) = root_at(b)?;
        let tail: String = b[n..].iter().collect();
        if !(tail.is_empty() || tail == "m") {
            return None;
        }
        bass = Some(pc);
        bass_suffix = tail;
    }
    // "A)" at the end of a lyric isn't a chord; "(add9)" is balanced.
    let opens = suffix.iter().filter(|&&c| c == '(').count();
    let closes = suffix.iter().filter(|&&c| c == ')').count();
    if opens != closes {
        return None;
    }
    Some(Chord { root, suffix: suffix.iter().collect(), bass, root_text, bass_suffix })
}

fn is_minor_suffix(suffix: &str) -> bool {
    (suffix.starts_with('m') && !suffix.starts_with("maj")) || suffix.starts_with("min") || suffix.starts_with('-')
}

/// Should chords in this key be spelled with flats?
pub fn key_prefers_flats(key: Option<&str>) -> bool {
    let Some(k) = key.and_then(parse_chord) else { return false };
    if k.root_text.ends_with('b') {
        return true;
    }
    if k.root_text.ends_with('#') {
        return false;
    }
    if is_minor_suffix(&k.suffix) {
        FLAT_MINOR_PCS.contains(&k.root)
    } else {
        FLAT_MAJOR_PCS.contains(&k.root)
    }
}

fn wrap12(n: i32) -> usize {
    n.rem_euclid(12) as usize
}

/// The conventional name of the key `semitones` above `key` (G +3 → Bb).
pub fn transpose_key(key: &str, semitones: i32) -> String {
    let Some(k) = parse_chord(key) else { return key.to_string() };
    if semitones % 12 == 0 {
        return key.to_string();
    }
    let pc = wrap12(i32::from(k.root) + semitones);
    if is_minor_suffix(&k.suffix) { MINOR_KEY_NAMES[pc] } else { MAJOR_KEY_NAMES[pc] }.to_string()
}

/// Move one chord symbol. `target_key` decides sharps or flats; without it
/// the chord keeps whichever it used. Anything that isn't a chord comes back
/// as it was.
pub fn transpose_chord(symbol: &str, semitones: i32, target_key: Option<&str>) -> String {
    if symbol.len() >= 2 && symbol.starts_with('(') && symbol.ends_with(')') {
        return format!("({})", transpose_chord(&symbol[1..symbol.len() - 1], semitones, target_key));
    }
    let Some(c) = parse_chord(symbol) else { return symbol.to_string() };
    if semitones.rem_euclid(12) == 0 {
        return symbol.to_string();
    }
    let flats = match target_key {
        Some(k) => key_prefers_flats(Some(k)),
        None => c.root_text.ends_with('b'),
    };
    let names = if flats { &FLAT_NAMES } else { &SHARP_NAMES };
    let shift = |pc: u8| names[wrap12(i32::from(pc) + semitones)];
    let mut out = format!("{}{}", shift(c.root), c.suffix);
    if let Some(b) = c.bass {
        out.push('/');
        out.push_str(shift(b));
        out.push_str(&c.bass_suffix);
    }
    out
}

/// The major key's tonic for a key (a minor key's relative major).
pub fn major_tonic_pitch_class(key: Option<&str>) -> u8 {
    match key.and_then(parse_chord) {
        None => 7,
        Some(k) if is_minor_suffix(&k.suffix) => (k.root + 3) % 12,
        Some(k) => k.root,
    }
}

/// Semitones up (0..11) from a song's own key to the service's key, comparing
/// major tonics (Em → G is no change). 0 when either is missing or unreadable.
pub fn semitones_to_key(from: Option<&str>, to: Option<&str>) -> i32 {
    match (from, to) {
        (Some(f), Some(t)) if parse_chord(f).is_some() && parse_chord(t).is_some() => {
            (i32::from(major_tonic_pitch_class(to)) - i32::from(major_tonic_pitch_class(from))).rem_euclid(12)
        }
        _ => 0,
    }
}

/// From a chart's key to the service's, the short way round (G → Bb is +3,
/// G → E is −3).
pub fn service_transpose(chart_key: Option<&str>, song_key: Option<&str>) -> i32 {
    let up = semitones_to_key(chart_key, song_key);
    if up > 6 { up - 12 } else { up }
}

/// The 12 keys a song can move to, spelled as a band would write them, with
/// the move to get there (the nearest way, −5 to +6), lowest note first. A
/// minor song's keys are minor.
pub fn key_choices(written_key: &str) -> Vec<(String, i32)> {
    let mut out: Vec<(String, i32, u8)> = (-5..=6)
        .map(|t| {
            let k = transpose_key(written_key, t);
            let pc = parse_chord(&k).map_or(0, |c| c.root);
            (k, t, pc)
        })
        .collect();
    out.sort_by_key(|(_, _, pc)| *pc);
    out.into_iter().map(|(k, t, _)| (k, t)).collect()
}

/// The pitch class (0 = C) of the major key sharing this key's signature
/// (Em → G), which picks a key's colour; None for a key that can't be read.
pub fn key_family(key: &str) -> Option<u8> {
    if key.is_empty() {
        return None;
    }
    let k = parse_chord(key)?;
    Some(if is_minor_suffix(&k.suffix) { (k.root + 3) % 12 } else { k.root })
}

// --- Charts ------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlacedChord {
    /// Characters into the line's text.
    pub pos: usize,
    pub chord: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChartLine {
    /// Empty for a chord-only (instrumental) line.
    pub text: String,
    pub chords: Vec<PlacedChord>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChartSection {
    /// As written in the source ("Verse 1", "Pre-Chorus", "Intro").
    pub label: String,
    /// Blank-line separated groups of lines: a slide's worth each.
    pub stanzas: Vec<Vec<ChartLine>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ChordChart {
    pub key: Option<String>,
    pub tempo: Option<f64>,
    pub time: Option<String>,
    pub sections: Vec<ChartSection>,
}

/// A stored chart, keeping only what has the right shape (a chart synced
/// from another device or a newer app can't break a screen). None for
/// missing or malformed JSON.
pub fn parse_stored_chart(json: Option<&str>) -> Option<ChordChart> {
    use serde_json::Value;
    let v: Value = serde_json::from_str(json?).ok()?;
    let sections = v.get("sections")?.as_array()?;
    let s = |x: Option<&Value>| x.and_then(Value::as_str).map(str::to_string);
    let line = |l: &Value| -> Option<ChartLine> {
        let o = l.as_object()?;
        let chords = o
            .get("chords")
            .and_then(Value::as_array)
            .map(|cs| {
                cs.iter()
                    .filter_map(|p| {
                        let pos = p.get("pos")?.as_f64()?;
                        let chord = p.get("chord")?.as_str()?;
                        (pos >= 0.0).then(|| PlacedChord { pos: pos as usize, chord: chord.to_string() })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Some(ChartLine { text: s(o.get("text")).unwrap_or_default(), chords })
    };
    let sections = sections
        .iter()
        .filter(|sec| sec.is_object())
        .map(|sec| ChartSection {
            label: s(sec.get("label")).unwrap_or_default(),
            stanzas: sec
                .get("stanzas")
                .and_then(Value::as_array)
                .map(|sts| sts.iter().filter_map(Value::as_array).map(|st| st.iter().filter_map(line).collect()).collect())
                .unwrap_or_default(),
        })
        .collect();
    Some(ChordChart { key: s(v.get("key")), tempo: v.get("tempo").and_then(Value::as_f64), time: s(v.get("time")), sections })
}

/// Every chord in a chart moved by `semitones`, spelled for `target_key`.
pub fn transpose_chart(chart: &ChordChart, semitones: i32, target_key: Option<&str>) -> ChordChart {
    if semitones.rem_euclid(12) == 0 {
        return chart.clone();
    }
    let mut out = chart.clone();
    for line in out.sections.iter_mut().flat_map(|s| s.stanzas.iter_mut()).flat_map(|st| st.iter_mut()) {
        for c in &mut line.chords {
            c.chord = transpose_chord(&c.chord, semitones, target_key);
        }
    }
    out.key = chart.key.as_deref().map(|k| transpose_key(k, semitones));
    out
}

/// Chords laid over the words as two rows of characters (for a monospace
/// font). A chord that would run into the one before is pushed right, and the
/// words padded to stay under it, as a musician would pencil it in.
pub fn render_chord_rows(line: &ChartLine) -> (String, String) {
    let mut chord_row: Vec<char> = Vec::new();
    let mut lyric_row: Vec<char> = line.text.chars().collect();
    let mut shift = 0usize;
    let mut sorted = line.chords.clone();
    sorted.sort_by_key(|c| c.pos);
    for c in &sorted {
        let mut col = c.pos + shift;
        if !chord_row.is_empty() && col < chord_row.len() + 1 {
            let push = chord_row.len() + 1 - col;
            let at = (c.pos + shift).min(lyric_row.len());
            lyric_row.splice(at..at, std::iter::repeat(' ').take(push));
            shift += push;
            col += push;
        }
        while chord_row.len() < col {
            chord_row.push(' ');
        }
        chord_row.extend(c.chord.chars());
    }
    (chord_row.into_iter().collect(), lyric_row.into_iter().collect())
}

/// A line as pieces of words, each under the chord played on it: for a
/// proportional font, where the rows of `render_chord_rows` wouldn't line up.
/// The first piece has no chord when the line starts before its first chord;
/// a chord past the end of the words gets an empty piece.
pub fn chord_segments(line: &ChartLine) -> Vec<(Option<String>, String)> {
    let text: Vec<char> = line.text.chars().collect();
    let mut sorted = line.chords.clone();
    sorted.sort_by_key(|c| c.pos);
    let mut out = Vec::new();
    let first = sorted.first().map_or(text.len(), |c| c.pos.min(text.len()));
    if first > 0 || sorted.is_empty() {
        out.push((None, text[..first].iter().collect()));
    }
    for (i, c) in sorted.iter().enumerate() {
        let start = c.pos.min(text.len());
        let end = sorted.get(i + 1).map_or(text.len(), |n| n.pos.min(text.len())).max(start);
        out.push((Some(c.chord.clone()), text[start..end].iter().collect()));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn splits_a_line_into_words_under_their_chords() {
        let line = |text: &str, chords: &[(usize, &str)]| ChartLine {
            text: text.into(),
            chords: chords.iter().map(|(pos, chord)| PlacedChord { pos: *pos, chord: chord.to_string() }).collect(),
        };
        let seg = |v: Vec<(Option<String>, String)>| v.into_iter().map(|(c, t)| (c.unwrap_or_default(), t)).collect::<Vec<_>>();
        let s = |c: &str, t: &str| (c.to_string(), t.to_string());
        assert_eq!(seg(chord_segments(&line("Abide with me", &[(0, "G"), (6, "D/F#")]))), [s("G", "Abide "), s("D/F#", "with me")]);
        assert_eq!(seg(chord_segments(&line("Fast falls", &[(5, "C")]))), [s("", "Fast "), s("C", "falls")]);
        assert_eq!(seg(chord_segments(&line("", &[(0, "G"), (4, "D")]))), [s("G", ""), s("D", "")]);
        assert_eq!(seg(chord_segments(&line("Short", &[(9, "C"), (0, "A")]))), [s("A", "Short"), s("C", "")]);
        assert_eq!(seg(chord_segments(&line("Words only", &[]))), [s("", "Words only")]);
    }

    fn cases() -> Value {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/chords.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn opt(v: &Value) -> Option<&str> {
        v.as_str()
    }

    #[test]
    fn recognises_chords_as_the_typescript_does() {
        for c in cases()["parse"].as_array().unwrap() {
            assert_eq!(parse_chord(c["symbol"].as_str().unwrap()).is_some(), c["chord"].as_bool().unwrap(), "{c}");
        }
    }

    #[test]
    fn transposes_every_case_as_the_typescript_does() {
        let all = cases();
        let list = all["transpose"].as_array().unwrap();
        assert!(list.len() > 1000);
        for c in list {
            let got = transpose_chord(c["symbol"].as_str().unwrap(), c["semitones"].as_i64().unwrap() as i32, opt(&c["key"]));
            assert_eq!(got, c["out"].as_str().unwrap(), "{c}");
        }
    }

    #[test]
    fn keys_as_the_typescript_does() {
        let all = cases();
        for c in all["flats"].as_array().unwrap() {
            assert_eq!(key_prefers_flats(opt(&c["key"])), c["flats"].as_bool().unwrap(), "{c}");
        }
        for c in all["keyShift"].as_array().unwrap() {
            assert_eq!(transpose_key(c["key"].as_str().unwrap(), c["semitones"].as_i64().unwrap() as i32), c["out"].as_str().unwrap(), "{c}");
        }
        for c in all["toKey"].as_array().unwrap() {
            assert_eq!(i64::from(semitones_to_key(opt(&c["from"]), opt(&c["to"]))), c["up"].as_i64().unwrap(), "{c}");
            assert_eq!(i64::from(service_transpose(opt(&c["from"]), opt(&c["to"]))), c["service"].as_i64().unwrap(), "{c}");
        }
    }

    #[test]
    fn key_lists_and_families_as_the_typescript_does() {
        let all = cases();
        for c in all["choices"].as_array().unwrap() {
            let want: Vec<(String, i32)> = c["choices"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| (x["key"].as_str().unwrap().to_string(), x["semitones"].as_i64().unwrap() as i32))
                .collect();
            assert_eq!(key_choices(c["key"].as_str().unwrap()), want, "{c}");
        }
        for c in all["families"].as_array().unwrap() {
            assert_eq!(key_family(c["key"].as_str().unwrap()).map(i64::from), c["family"].as_i64(), "{c}");
        }
    }

    #[test]
    fn lays_chords_over_words_as_the_typescript_does() {
        for c in cases()["rows"].as_array().unwrap() {
            let line: ChartLine = serde_json::from_value(c["line"].clone()).unwrap();
            let (chords, lyrics) = render_chord_rows(&line);
            assert_eq!(chords, c["rows"]["chords"].as_str().unwrap(), "{c}");
            assert_eq!(lyrics, c["rows"]["lyrics"].as_str().unwrap(), "{c}");
        }
    }

    #[test]
    fn reads_a_stored_chart_leniently_and_moves_it() {
        let chart = parse_stored_chart(Some(
            r#"{"key":"G","sections":[{},{"label":"V","stanzas":[[{"text":"Amazing","chords":[{"pos":0,"chord":"G"},{}]}],"x"]}]}"#,
        ))
        .unwrap();
        assert_eq!(chart.sections.len(), 2);
        assert_eq!(chart.sections[0], ChartSection { label: String::new(), stanzas: vec![] });
        assert_eq!(chart.sections[1].stanzas, vec![vec![ChartLine { text: "Amazing".into(), chords: vec![PlacedChord { pos: 0, chord: "G".into() }] }]]);
        assert!(parse_stored_chart(Some(r#"{"sections":"no"}"#)).is_none());
        assert!(parse_stored_chart(Some("not json")).is_none());
        let moved = transpose_chart(&chart, 3, Some("Bb"));
        assert_eq!(moved.key.as_deref(), Some("Bb"));
        assert_eq!(moved.sections[1].stanzas[0][0].chords[0].chord, "Bb");
    }
}
