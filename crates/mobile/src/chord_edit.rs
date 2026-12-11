//! Tapping a word to place, change, or clear its chords. The rules live in
//! the core; this is the shape the phone calls.

use church_slides_core::chord_edit::{self, EditChordLine as CoreLine};
use church_slides_core::chord_palette;

use crate::CoreError;

/// One column of the chord palette. `degree` is 1–7, or 0 for a chord between them.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PaletteColumn {
    pub degree: u32,
    pub basic: String,
    /// Simplest first, drawn just above `basic`.
    pub alts: Vec<String>,
}

/// The seven chords of `key`, plus every chord in `used`, in palette order.
#[uniffi::export]
pub fn chord_palette(key: String, used: Vec<String>) -> Vec<PaletteColumn> {
    let key = key.trim().to_string();
    let key_ref = if key.is_empty() { None } else { Some(key.as_str()) };
    chord_palette::palette_columns(key_ref, &used)
        .into_iter()
        .map(|c| PaletteColumn { degree: u32::from(c.degree), basic: c.basic, alts: c.alts })
        .collect()
}

/// The chord as it will be stored. A number is spelled in `key` when the song
/// has one. `em` becomes `Em`. An empty key leaves a number as a number.
#[uniffi::export]
pub fn spell_chord(symbol: String, key: String) -> String {
    let key = key.trim().to_string();
    chord_edit::prepare_symbol(&symbol, (!key.is_empty()).then_some(key.as_str()))
}

/// A letter chord as a Nashville number in `key`. A number, or a symbol that
/// is not a chord, comes back unchanged.
#[uniffi::export]
pub fn chord_number(symbol: String, key: String) -> String {
    church_slides_core::chords::chord_to_number(&symbol, &key)
}

/// Whether tapping `chord` writes it. `break_before` is "", "line", or "section".
#[uniffi::export]
pub fn should_stamp(
    holding: Option<String>,
    chord_here: Option<String>,
    break_before: String,
    chord: String,
) -> bool {
    chord_palette::should_stamp(holding.as_deref(), chord_here.as_deref(), &break_before, &chord)
}

/// One tapped word. `chords` is empty, or the chords on it separated by spaces.
#[derive(Debug, Clone, uniffi::Record)]
pub struct EditChordWord {
    pub text: String,
    pub chords: String,
}

/// One lyric line. `section` is the heading on the first line of a section
/// and empty on the rest.
#[derive(Debug, Clone, uniffi::Record)]
pub struct EditChordLine {
    pub section: String,
    pub words: Vec<EditChordWord>,
}

fn failed(message: String) -> CoreError {
    CoreError::Failed { message }
}

fn lines_from(lines: Vec<CoreLine>) -> Vec<EditChordLine> {
    lines
        .into_iter()
        .map(|l| EditChordLine {
            section: l.section,
            words: l
                .words
                .into_iter()
                .map(|w| EditChordWord {
                    text: w.text,
                    chords: w.chords,
                })
                .collect(),
        })
        .collect()
}

/// Lyric lines for the chord editor. `chart_json` none when the song has no
/// chart yet: the lines still come from the words, with no chords on them.
#[uniffi::export]
pub fn chord_edit_lines(
    body: String,
    chart_json: Option<String>,
) -> Result<Vec<EditChordLine>, CoreError> {
    chord_edit::chord_edit_lines(&body, chart_json.as_deref())
        .map(lines_from)
        .map_err(failed)
}

/// Place `symbols` on the word at `line` and `word`. Several chords are
/// separated by spaces (`G Gsus2`, `D/F#`). Empty removes the chords on that
/// word.
///
/// The written key in a chart, if it names one.
#[uniffi::export]
pub fn chart_key(chart_json: Option<String>) -> Option<String> {
    chord_edit::chart_key(chart_json.as_deref())
}

/// The chart with its written key set, or cleared when `key` is none.
/// None when nothing is left to keep.
#[uniffi::export]
pub fn chart_with_key(
    chart_json: Option<String>,
    key: Option<String>,
) -> Result<Option<String>, CoreError> {
    chord_edit::chart_with_key(chart_json.as_deref(), key.as_deref()).map_err(failed)
}

/// The chart to store, or none when there is nothing left to keep.
#[uniffi::export]
pub fn place_word_chord(
    body: String,
    chart_json: Option<String>,
    line: u32,
    word: u32,
    symbols: String,
) -> Result<Option<String>, CoreError> {
    chord_edit::place_word_chord(&body, chart_json.as_deref(), line, word, &symbols).map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tap_places_a_chord_and_a_key() {
        let body = "[Verse 1]\nAmazing grace";
        let lines = chord_edit_lines(body.into(), None).unwrap();
        assert_eq!(lines[0].section, "verse 1");
        assert_eq!(lines[0].words[0].text, "Amazing");
        assert_eq!(lines[0].words[0].chords, "");
        assert_eq!(lines[0].words[1].text, "grace");
        let chart = place_word_chord(body.into(), None, 0, 0, "G".into())
            .unwrap()
            .unwrap();
        assert!(chart.contains("\"key\":null"), "{chart}");
        let lines = chord_edit_lines(body.into(), Some(chart)).unwrap();
        assert_eq!(lines[0].words[0].chords, "G");
        assert_eq!(lines[0].words[1].chords, "");
    }
}
