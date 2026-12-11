//! The seven chords of a key, and where a song's other chords sit among them.
//! The same answers as `src/lib/chords/stampPalette.ts`.

use crate::chords::{self, Chord};

const MAJOR_IN_C: [&str; 7] = ["C", "Dm", "Em", "F", "G", "Am", "Bdim"];
const MINOR_IN_AM: [&str; 7] = ["Am", "Bdim", "C", "Dm", "Em", "F", "G"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteColumn {
    /// 1–7, or 0 when the chord sits between two numbers.
    pub degree: u8,
    pub basic: String,
    /// Simplest first: drawn just above the basic chord.
    pub alts: Vec<String>,
}

/// The seven numbered chords. A missing key is G.
pub fn numbered_chords(key: Option<&str>) -> Vec<String> {
    let effective = key.filter(|k| chords::parse_chord(k).is_some()).unwrap_or("G");
    let parsed = chords::parse_chord(effective).expect("key");
    let minor = is_minor(&parsed);
    let from = if minor { "Am" } else { "C" };
    let row = if minor { &MINOR_IN_AM } else { &MAJOR_IN_C };
    let steps = semitones(from, effective);
    row.iter().map(|chord| chords::transpose_chord(chord, steps, Some(effective))).collect()
}

pub fn palette_columns(key: Option<&str>, used: &[String]) -> Vec<PaletteColumn> {
    let basics = numbered_chords(key);
    let tonic = chords::parse_chord(key.filter(|k| chords::parse_chord(k).is_some()).unwrap_or("G")).unwrap();
    let mut columns: Vec<Col> = basics
        .iter()
        .enumerate()
        .map(|(i, basic)| Col {
            pc: chords::parse_chord(basic).unwrap().root,
            degree: (i + 1) as u8,
            basic: basic.clone(),
            alts: Vec::new(),
        })
        .collect();
    let mut seen: Vec<String> = basics.iter().map(|c| identity(c)).collect();
    for raw in used {
        for part in raw.split_whitespace() {
            let Some(parsed) = chords::parse_chord(part) else { continue };
            let id = identity(part);
            if seen.iter().any(|s| s == &id) {
                continue;
            }
            seen.push(id);
            let symbol = chords::transpose_chord(part, 0, Some(key.unwrap_or("G")));
            if let Some(degree) = columns.iter().position(|c| c.degree > 0 && c.pc == parsed.root) {
                columns[degree].alts.push(symbol);
            } else if let Some(column) = columns.iter_mut().find(|c| c.degree == 0 && c.pc == parsed.root) {
                if simplicity(&symbol) < simplicity(&column.basic) {
                    let previous = std::mem::replace(&mut column.basic, symbol);
                    column.alts.push(previous);
                } else {
                    column.alts.push(symbol);
                }
            } else {
                columns.push(Col { pc: parsed.root, degree: 0, basic: symbol, alts: Vec::new() });
            }
        }
    }
    for column in &mut columns {
        column.alts.sort_by_key(|c| simplicity(c));
    }
    let order = |pc: u8| (i32::from(pc) - i32::from(tonic.root)).rem_euclid(12);
    columns.sort_by_key(|c| (order(c.pc), c.degree));
    columns
        .into_iter()
        .map(|c| PaletteColumn { degree: c.degree, basic: c.basic, alts: c.alts })
        .collect()
}

/// A break before a word: "" none, "line", or "section".
pub fn should_stamp(holding: Option<&str>, chord_here: Option<&str>, break_before: &str, chord: &str) -> bool {
    if let Some(have) = chord_here.filter(|c| !c.is_empty()) {
        return !same(have, chord);
    }
    match holding {
        Some(held) if same(held, chord) => break_before == "line" || break_before == "section",
        _ => true,
    }
}

struct Col {
    pc: u8,
    degree: u8,
    basic: String,
    alts: Vec<String>,
}

fn semitones(from: &str, to: &str) -> i32 {
    let (Some(a), Some(b)) = (chords::parse_chord(from), chords::parse_chord(to)) else { return 0 };
    (i32::from(b.root) - i32::from(a.root)).rem_euclid(12)
}

fn is_minor(chord: &Chord) -> bool {
    let s = &chord.suffix;
    (s.starts_with('m') && !s.starts_with("maj")) || s.starts_with("min") || s.starts_with('-')
}

fn identity(symbol: &str) -> String {
    match chords::parse_chord(symbol) {
        Some(c) => format!("{}:{}:{}", c.root, c.suffix.to_lowercase(), c.bass.map(|b| b.to_string()).unwrap_or_default()),
        None => symbol.trim().to_string(),
    }
}

fn same(a: &str, b: &str) -> bool {
    let parts = |s: &str| s.split_whitespace().filter(|p| !p.is_empty()).map(identity).collect::<Vec<_>>();
    let left = parts(a);
    let right = parts(b);
    left.len() == right.len() && left.iter().zip(&right).all(|(a, b)| a == b)
}

fn simplicity(symbol: &str) -> i32 {
    let Some(c) = chords::parse_chord(symbol) else { return 100 };
    let suffix = c.suffix.to_lowercase();
    let mut score = if suffix.is_empty() || suffix == "m" || suffix == "dim" {
        0
    } else if suffix.contains("sus") {
        8
    } else if suffix == "7" || suffix == "m7" || suffix == "maj7" {
        12
    } else {
        16 + suffix.len() as i32
    };
    if c.bass.is_some() {
        score += 40;
    }
    score
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_the_seven_chords() {
        assert_eq!(numbered_chords(Some("C")), ["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
        assert_eq!(numbered_chords(Some("G")), ["G", "Am", "Bm", "C", "D", "Em", "F#dim"]);
        assert_eq!(numbered_chords(Some("Am"))[0], "Am");
    }

    #[test]
    fn stacks_a_sus_and_slots_a_chord_between_numbers() {
        let columns = palette_columns(Some("C"), &["Csus4".into(), "F#".into()]);
        let one = columns.iter().find(|c| c.degree == 1).unwrap();
        assert_eq!(one.basic, "C");
        assert_eq!(one.alts, ["Csus4"]);
        let between = columns.iter().position(|c| c.basic == "F#").unwrap();
        let four = columns.iter().position(|c| c.degree == 4).unwrap();
        let five = columns.iter().position(|c| c.degree == 5).unwrap();
        assert!(between > four && between < five);
    }

    #[test]
    fn the_same_chord_again_only_lands_on_a_new_line() {
        assert!(should_stamp(None, None, "none", "G"));
        assert!(!should_stamp(Some("G"), None, "none", "G"));
        assert!(should_stamp(Some("G"), None, "line", "G"));
        assert!(should_stamp(Some("G"), Some("Am"), "none", "G"));
        assert!(should_stamp(Some("G"), Some("G Gsus2"), "none", "G"));
        assert_eq!(numbered_chords(Some("Am7"))[0], "Am");
    }
}
