//! Place, replace, or remove the chords on one tapped word.
//!
//! The lines come from the song's words (`song::parse_song`), the same words
//! the editor taps. An existing chart is matched to those words the way the
//! band screen matches a slide (`alignSlides`: a run of words, 60% of them,
//! the copy nearest where the previous slide ended), including a word whose
//! spelling has changed. A tap edits that word's chords and leaves every
//! other part of the chart as it was: instrumental sections, chords that
//! fall after a line, chords sitting on a syllable of another word, the
//! chart's version and source, and any field this version doesn't know.
//!
//! A chart whose `version` is present and isn't 1 is refused. Rewriting it
//! would drop whatever a newer app stored.
//!
//! Columns are UTF-16 code units, which is how the TypeScript editor counts.
//! A key already on the chart is left alone. Placing a chord does not invent
//! one: the written key stays unset until someone chooses it.

use serde::Serialize;
use std::collections::HashMap;

use serde_json::{json, Value};

use crate::chords::{self, replace_utf16, utf16_len, utf16_units};
use crate::song::{self, Section};

const ERR_READ: &str = "This chart couldn't be read.";
const ERR_VERSION: &str =
    "This chart was saved by a newer version of Church Slides, so it can't be edited here.";
const ERR_WORD: &str = "That word isn't in this song.";
const ERR_REPEAT: &str = "A repeat mark can't hold a chord.";
const ERR_TOO_LONG: &str = "This song is too long to add chords here.";
/// Past these, matching words to the chart costs seconds and memory a phone
/// doesn't have; no song sung in a service comes near them.
const MAX_SONG_WORDS: usize = 3000;
const MAX_SLIDE_WORDS: usize = 400;

fn too_long(lines: &[BodyLine], chart_words: usize) -> bool {
    let mut per_slide: HashMap<usize, usize> = HashMap::new();
    let mut total = 0;
    for l in lines {
        total += l.words.len();
        *per_slide.entry(l.slide).or_default() += l.words.len();
    }
    total > MAX_SONG_WORDS || chart_words > MAX_SONG_WORDS * 2 || per_slide.values().any(|&n| n > MAX_SLIDE_WORDS)
}

/// One tapped word and the chords already on it, joined by spaces.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditChordWord {
    pub text: String,
    /// Empty when the word has no chord. Several chords keep their order.
    pub chords: String,
}

/// One lyric line. `section` is the heading on the first line of a section
/// ("verse 1", "chorus") and empty on every other line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditChordLine {
    pub section: String,
    pub words: Vec<EditChordWord>,
}

#[derive(Clone)]
struct BodyWord {
    text: String,
    token_start: usize,
    letter_offset: usize,
    chords: String,
}

struct BodyLine {
    slide: usize,
    /// Heading shown beside this line. Empty after the section's first line.
    section: String,
    /// Label stored on a chart section seeded from this slide ("Verse 1").
    chart_label: String,
    text: String,
    words: Vec<BodyWord>,
}

struct Target {
    global_line: usize,
    word: usize,
    norm: String,
    raw: String,
    letter_offset: usize,
}

#[derive(Clone)]
struct StreamWord {
    norm: String,
    section: usize,
    stanza: usize,
    line: usize,
    tok_index: usize,
    symbols: Vec<String>,
}

struct Tok {
    start: usize,
    end: usize,
    raw: String,
    norm: Option<String>,
}

struct Hit {
    tok: usize,
    trailing: bool,
    index: usize,
    pos: f64,
    chord: String,
}

#[derive(Clone, Serialize)]
struct CanonChord {
    pos: usize,
    chord: String,
}

#[derive(Clone, Serialize)]
struct CanonLine {
    text: String,
    chords: Vec<CanonChord>,
}

#[derive(Serialize)]
struct CanonSection {
    label: String,
    stanzas: Vec<Vec<CanonLine>>,
}

#[derive(Serialize)]
struct CanonChart {
    version: u32,
    key: Option<String>,
    tempo: Option<f64>,
    time: Option<String>,
    sections: Vec<CanonSection>,
}

/// The lyric lines a tap can land on, with each word's chords.
pub fn chord_edit_lines(
    body: &str,
    chart_json: Option<&str>,
) -> Result<Vec<EditChordLine>, String> {
    let mut lines = body_lines(body);
    let root = load_chart(chart_json)?;
    let stream = root.as_ref().map(stream_of).unwrap_or_default();
    if too_long(&lines, stream.len()) {
        return Err(ERR_TOO_LONG.to_string());
    }
    if root.is_some() {
        paint(&mut lines, &stream, false);
    }
    Ok(lines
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
        .collect())
}

/// The chart redrawn on the song's own words, for showing it, when the
/// chart's words no longer match the song (words edited since the chords
/// were written, here or on another device). Chords go on the words they
/// were on, as the computer's song view places them. None when the words
/// still match, or there's no chart, or the song is too long: show the
/// chart as stored.
pub fn chart_on_words(body: &str, chart_json: Option<&str>) -> Option<String> {
    let root = load_chart(chart_json).ok()??;
    let stream = stream_of(&root);
    let mut lines = body_lines(body);
    if stream.is_empty() || too_long(&lines, stream.len()) {
        return None;
    }
    let body_words: Vec<String> = lines
        .iter()
        .flat_map(|l| l.words.iter().filter_map(|w| chart_norm(&w.text)))
        .collect();
    if body_words.len() == stream.len() && body_words.iter().zip(&stream).all(|(a, b)| *a == b.norm) {
        return None;
    }
    let spans = paint(&mut lines, &stream, true);
    // Only when the chords found their words: a chart for other words (a
    // different arrangement, another song's sheet) is shown as it is.
    let on_words = stream.iter().filter(|w| !w.symbols.is_empty()).count();
    let placed = lines.iter().flat_map(|l| &l.words).filter(|w| !w.chords.is_empty()).count();
    if on_words == 0 || placed * 10 < on_words * 8 {
        return None;
    }
    redrawn(&root, &lines, &spans, |l, sections| sections.last().map(|s| s.label.as_str()) != Some(l.chart_label.as_str()))
}

/// The chart drawn on a service's own slides, one stanza a slide in the order
/// they're sung, a section starting where one does (`order_in_section` 0).
/// Chords go on the words they were on; None when none of them are sung.
pub fn chart_on_slides(slides: &[crate::song_edit_order::OrderedSlide], chart_json: Option<&str>) -> Option<String> {
    let root = load_chart(chart_json).ok()??;
    let stream = stream_of(&root);
    let mut lines: Vec<BodyLine> = slides
        .iter()
        .enumerate()
        .flat_map(|(i, s)| slide_lines(i, s.section, s.order_in_section, &s.lyrics))
        .collect();
    if stream.is_empty() || too_long(&lines, stream.len()) {
        return None;
    }
    let mut spans = paint(&mut lines, &stream, true);
    paint_lines_alone(&mut lines, &stream, &mut spans);
    if lines.iter().flat_map(|l| &l.words).all(|w| w.chords.is_empty()) {
        return None;
    }
    redrawn(&root, &lines, &spans, |l, _| !l.section.is_empty())
}

/// `lines`, with their chords, as a chart in `root`'s key. Lines of chords
/// alone (an intro, a turnaround) follow the slide they're played after.
/// `starts`: whether a slide's first line begins a section.
fn redrawn(
    root: &Value,
    lines: &[BodyLine],
    spans: &[Option<Span>],
    starts: impl Fn(&BodyLine, &[CanonSection]) -> bool,
) -> Option<String> {
    let stream = stream_of(root);
    let runs = instrumentals_of(root);
    let held = spans.iter().flatten().flat_map(|s| s.held.iter().copied()).collect();
    let after: Vec<Vec<usize>> = runs
        .iter()
        .map(|r| r.before_word.checked_sub(1).map(|b| played_after(b, spans, &held, &stream)).unwrap_or_default())
        .collect();
    let mut sections: Vec<CanonSection> = runs
        .iter()
        .filter(|r| r.before_word == 0)
        .map(|r| CanonSection { label: r.label.clone(), stanzas: vec![r.lines.clone()] })
        .collect();
    let slides: Vec<&[BodyLine]> = lines.chunk_by(|a, b| a.slide == b.slide).collect();
    let mut any = false;
    for (i, slide) in slides.iter().enumerate() {
        let first = &slide[0];
        if !any || starts(first, &sections) {
            sections.push(CanonSection { label: first.chart_label.clone(), stanzas: Vec::new() });
            any = true;
        }
        let stanza = slide
            .iter()
            .map(|l| CanonLine {
                text: l.text.clone(),
                chords: l
                    .words
                    .iter()
                    .flat_map(|w| {
                        let pos = w.token_start + w.letter_offset;
                        w.chords.split_whitespace().map(move |c| CanonChord { pos, chord: c.to_string() })
                    })
                    .collect(),
            })
            .collect();
        sections.last_mut()?.stanzas.push(stanza);
        let goes_on = slides.get(i + 1).is_some_and(|n| !starts(&n[0], &sections));
        for (run, _) in runs.iter().zip(&after).filter(|(_, slides)| slides.contains(&i)) {
            // In the middle of a section it stays in it, so the section isn't cut in two.
            if goes_on || sections.last()?.label == run.label {
                sections.last_mut()?.stanzas.push(run.lines.clone());
            } else {
                sections.push(CanonSection { label: run.label.clone(), stanzas: vec![run.lines.clone()] });
            }
        }
    }
    let chart = CanonChart {
        version: 1,
        key: root.get("key").and_then(|k| k.as_str()).filter(|k| !k.is_empty()).map(str::to_string),
        tempo: None,
        time: None,
        sections,
    };
    serde_json::to_string(&chart).ok()
}

/// The chart words a slide holds, once it's been found.
#[derive(Clone)]
struct Span {
    held: Vec<usize>,
    last: usize,
    /// How many words the slide has after that one.
    trailing: usize,
    /// Found as it is, not line by line.
    whole: bool,
}

/// Lines of chords alone, together: `before_word` is the next sung word's
/// place in the stream.
struct Instrumental {
    before_word: usize,
    label: String,
    lines: Vec<CanonLine>,
}

fn instrumentals_of(root: &Value) -> Vec<Instrumental> {
    let mut out: Vec<Instrumental> = Vec::new();
    let mut words = 0;
    for sec in root.get("sections").and_then(|s| s.as_array()).into_iter().flatten() {
        let label = sec.get("label").and_then(|l| l.as_str()).unwrap_or("");
        for stanza in sec.get("stanzas").and_then(|s| s.as_array()).into_iter().flatten() {
            let mut run = Vec::new();
            for line in stanza.as_array().into_iter().flatten() {
                let text = line.get("text").and_then(|t| t.as_str()).unwrap_or("");
                let n = chart_tokens(text).len();
                if n > 0 {
                    if !run.is_empty() {
                        out.push(Instrumental { before_word: words, label: label.to_string(), lines: std::mem::take(&mut run) });
                    }
                    words += n;
                    continue;
                }
                let chords: Vec<CanonChord> = line
                    .get("chords")
                    .and_then(|c| c.as_array())
                    .into_iter()
                    .flatten()
                    .filter_map(|c| {
                        let pos = c.get("pos")?.as_f64()?.max(0.0) as usize;
                        Some(CanonChord { pos, chord: c.get("chord")?.as_str()?.to_string() })
                    })
                    .collect();
                if !chords.is_empty() {
                    run.push(CanonLine { text: text.to_string(), chords });
                }
            }
            if !run.is_empty() {
                out.push(Instrumental { before_word: words, label: label.to_string(), lines: run });
            }
        }
    }
    out
}

/// Which slides the chords alone before chart word `before + 1` come after:
/// those that end on `before`, or as near as their rewording leaves them.
fn played_after(before: usize, spans: &[Option<Span>], held: &std::collections::HashSet<usize>, stream: &[StreamWord]) -> Vec<usize> {
    let line = |w: usize| stream.get(w).map(|w| (w.section, w.stanza, w.line));
    let ends = |s: &Span| {
        s.last <= before
            && (s.last + 1..=before).all(|w| !held.contains(&w))
            && (s.last == before || line(s.last) == line(before) || before - s.last <= s.trailing + 2)
    };
    let at = |whole: bool| -> Vec<usize> {
        spans.iter().enumerate().filter(|(_, s)| s.as_ref().is_some_and(|s| s.whole == whole && ends(s))).map(|(i, _)| i).collect()
    };
    let whole = at(true);
    if whole.is_empty() { at(false) } else { whole }
}

/// Put `symbols` on the word at `line` / `word` (empty removes them).
///
/// The string is the chart to store, or none when nothing is left to keep:
/// no chords, and no key, tempo, time, or other saved detail.
pub fn place_word_chord(
    body: &str,
    chart_json: Option<&str>,
    line: u32,
    word: u32,
    symbols: &str,
) -> Result<Option<String>, String> {
    let symbols = normalize_symbols(symbols)?;
    let lines = body_lines(body);
    if too_long(&lines, 0) {
        return Err(ERR_TOO_LONG.to_string());
    }
    let line = line as usize;
    let word = word as usize;
    let body_word = lines
        .get(line)
        .and_then(|l| l.words.get(word))
        .ok_or_else(|| ERR_WORD.to_string())?;
    if chart_norm(&body_word.text).is_none() {
        return Err(if is_repeat_mark(&body_word.text) {
            ERR_REPEAT
        } else {
            ERR_WORD
        }
        .to_string());
    }
    let Some(mut root) = load_chart(chart_json)? else {
        if symbols.is_empty() {
            return Ok(None);
        }
        let chart = CanonChart {
            version: 1,
            key: None,
            tempo: None,
            time: None,
            sections: build_sections(&lines, line, word, &symbols),
        };
        return Ok(Some(
            serde_json::to_string(&chart).map_err(|_| ERR_READ.to_string())?,
        ));
    };
    let key = root.get("key").and_then(|k| k.as_str()).filter(|k| !k.is_empty()).map(str::to_string);
    let symbols = spell_in_key(&symbols, key.as_deref());

    let original = chart_json.unwrap_or("").trim().to_string();
    let had_chords = has_any_chord(&root);
    let stream = stream_of(&root);
    if stream.len() > MAX_SONG_WORDS * 2 {
        return Err(ERR_TOO_LONG.to_string());
    }
    let slide = lines[line].slide;
    let targets = slide_targets(&lines, slide);
    let local = targets
        .iter()
        .position(|t| t.global_line == line && t.word == word)
        .ok_or_else(|| ERR_WORD.to_string())?;
    let new_raw = targets[local].raw.clone();
    let letter_offset = targets[local].letter_offset;
    let mut changed = false;
    if let Some(at) = locate_slide(&stream, &lines, slide) {
        let norms: Vec<&str> = targets.iter().map(|t| t.norm.as_str()).collect();
        let map = align(&stream, at, &norms);
        if let Some(si) = map[local] {
            changed = edit_word(&mut root, &stream[si], &new_raw, letter_offset, &symbols)?;
        } else if !symbols.is_empty() {
            // A word added since the chart was written goes in beside its
            // neighbour, so no other word's chord moves.
            // Beside a neighbour on the same line when it has one, so a word
            // put in at a line's start stays on that line in the chart.
            let near = |back: bool, same_line: bool| -> Option<usize> {
                let pick = |i: &usize| map[*i].filter(|_| !same_line || targets[*i].global_line == line);
                if back {
                    (0..local).rev().find_map(|i| pick(&i))
                } else {
                    (local + 1..map.len()).find_map(|i| pick(&i))
                }
            };
            let beside = near(true, true)
                .map(|si| (si, false))
                .or_else(|| near(false, true).map(|si| (si, true)))
                .or_else(|| near(true, false).map(|si| (si, false)))
                .or_else(|| near(false, false).map(|si| (si, true)));
            if let Some((si, ahead)) = beside {
                changed = insert_word(&mut root, &stream[si], ahead, &new_raw, letter_offset, &symbols)?;
            }
        }
    } else if !symbols.is_empty() && stream.is_empty() && !had_chords {
        root["sections"] = serde_json::to_value(build_sections(&lines, line, word, &symbols))
            .map_err(|_| ERR_READ.to_string())?;
        changed = true;
    } else if !symbols.is_empty() {
        push_section(
            &mut root,
            slide_section(&lines, slide, line, word, &symbols),
        )?;
        changed = true;
    }
    if changed && root.get("version").is_none() {
        root["version"] = json!(1);
    }
    if !changed {
        return Ok(worth_keeping(&root).then_some(original));
    }
    if !worth_keeping(&root) {
        return Ok(None);
    }
    Ok(Some(
        serde_json::to_string(&root).map_err(|_| ERR_READ.to_string())?,
    ))
}

/// Each slide's chords on its words, and which chart words each one holds.
/// `reading`: for showing only. A line with fewer than half its words in the
/// chart is a new line, and a word it happens to share has no chord.
fn paint(lines: &mut [BodyLine], stream: &[StreamWord], reading: bool) -> Vec<Option<Span>> {
    let mut hint = 0i64;
    let slides = lines.last().map(|l| l.slide + 1).unwrap_or(0);
    let mut spans = Vec::with_capacity(slides);
    for slide in 0..slides {
        let targets = slide_targets(lines, slide);
        let norms: Vec<&str> = targets.iter().map(|t| t.norm.as_str()).collect();
        let Some(at) = locate(stream, &norms, hint) else {
            spans.push(None);
            continue;
        };
        hint = at as i64 + norms.len() as i64;
        let mut on = align(stream, at, &norms);
        if reading {
            for line in targets.chunk_by(|a, b| a.global_line == b.global_line).scan(0, |i, l| {
                let start = *i;
                *i += l.len();
                Some(start..*i)
            }) {
                let line = &mut on[line];
                if line.iter().flatten().count() * 2 < line.len() {
                    line.fill(None);
                }
            }
        }
        for (t, si) in targets.iter().zip(&on) {
            if let Some(si) = *si {
                lines[t.global_line].words[t.word].chords = stream[si].symbols.join(" ");
            }
        }
        let held: Vec<usize> = on.iter().flatten().copied().collect();
        spans.push(held.iter().copied().max().map(|last| {
            let trailing = on.iter().rev().take_while(|w| **w != Some(last)).count();
            Span { held, last, trailing, whole: true }
        }));
    }
    spans
}

/// A line by itself has to be this long to be found: a shorter one is in many
/// places.
const ALONE_WORDS: usize = 3;

/// For slides `paint` didn't find: a line added to a short slide, or lines of
/// two sections put together. Each of its lines that's a whole line of the
/// chart is found by itself.
fn paint_lines_alone(lines: &mut [BodyLine], stream: &[StreamWord], spans: &mut [Option<Span>]) {
    let chart: Vec<&[StreamWord]> = stream
        .chunk_by(|a, b| (a.section, a.stanza, a.line) == (b.section, b.stanza, b.line))
        .collect();
    let starts: Vec<usize> = chart
        .iter()
        .scan(0, |at, l| {
            let start = *at;
            *at += l.len();
            Some(start)
        })
        .collect();
    for (slide, span) in spans.iter_mut().enumerate() {
        if span.is_some() {
            continue;
        }
        let targets = slide_targets(lines, slide);
        let mut near = 0usize;
        for t in targets.chunk_by(|a, b| a.global_line == b.global_line) {
            let same = (0..chart.len())
                .filter(|&c| t.len() >= ALONE_WORDS && chart[c].len() == t.len() && chart[c].iter().zip(t).all(|(w, t)| w.norm == t.norm))
                .min_by_key(|&c| starts[c].abs_diff(near));
            // Words after the last one found: this line's, when it isn't there.
            let Some(c) = same else {
                if let Some(s) = span {
                    s.trailing += t.len();
                }
                continue;
            };
            near = starts[c] + t.len();
            for (k, t) in t.iter().enumerate() {
                lines[t.global_line].words[t.word].chords = stream[starts[c] + k].symbols.join(" ");
            }
            let held = span.take().map_or(Vec::new(), |s| s.held);
            *span = Some(Span { held: held.into_iter().chain(starts[c]..near).collect(), last: near - 1, trailing: 0, whole: false });
        }
    }
}

/// Which chart word each of the slide's words is, once the slide is found at
/// `at`. Words match in order (the longest common run), so a word added or
/// removed since the chart was written doesn't shift the rest. Between two
/// matches, the same number of words on each side is a word that was edited.
/// A word with no partner is new.
fn align(stream: &[StreamWord], at: usize, target: &[&str]) -> Vec<Option<usize>> {
    let n = target.len();
    let window = &stream[at..window_end(stream, at, n)];
    let pairs = common_run(target, window);
    let line_of = |k: usize| (window[k].section, window[k].stanza, window[k].line);
    let mut out = vec![None; n];
    let (mut ti, mut sj) = (0usize, 0usize);
    let mut prev: Option<usize> = None;
    for (pi, pj) in pairs.iter().copied().chain(std::iter::once((n, window.len()))) {
        let gap_t = pi - ti;
        let gap_s = pj - sj;
        let next = (pi < n).then_some(pj);
        // An edited word: the same number of words on each side of the gap,
        // or after the last match, on the line that match is on.
        if gap_t > 0 && (gap_t == gap_s || (next.is_none() && gap_s >= gap_t)) {
            for k in 0..gap_t {
                let s_k = sj + k;
                let beside = |m: Option<usize>| m.is_some_and(|m| line_of(m) == line_of(s_k));
                if beside(prev) || beside(next) {
                    out[ti + k] = Some(at + s_k);
                }
            }
        }
        if pi < n {
            out[pi] = Some(at + pj);
            prev = Some(pj);
        }
        ti = pi + 1;
        sj = pj + 1;
    }
    out
}

/// Put a word the chart doesn't have yet into its line, just after
/// (`ahead` false) or just before (`ahead` true) `beside`, with its chords.
fn insert_word(
    root: &mut Value,
    beside: &StreamWord,
    ahead: bool,
    new_raw: &str,
    letter_offset: usize,
    symbols: &[String],
) -> Result<bool, String> {
    let line = line_mut(root, beside).ok_or_else(|| ERR_READ.to_string())?;
    let text = line.get("text").and_then(|t| t.as_str()).unwrap_or("").to_string();
    let toks = chart_tokens(&text);
    let tok = toks.get(beside.tok_index).ok_or_else(|| ERR_READ.to_string())?;
    let (at, insert, word_start) = if ahead {
        (tok.start, format!("{new_raw} "), tok.start)
    } else {
        (tok.end, format!(" {new_raw}"), tok.end + 1)
    };
    let width = utf16_len(&insert) as i64;
    let mut chords = line
        .get("chords")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    for c in chords.iter_mut() {
        let Some(pos) = c.get("pos").and_then(|p| p.as_f64()) else { continue };
        // A chord at the end of the word before stays with it.
        if (ahead && pos >= at as f64) || (!ahead && pos > at as f64) {
            c["pos"] = json!((pos as i64) + width);
        }
    }
    let place_at = word_start + letter_offset;
    let insert_at = chords
        .iter()
        .position(|c| c.get("pos").and_then(|p| p.as_f64()).unwrap_or(0.0) > place_at as f64)
        .unwrap_or(chords.len());
    for (k, sym) in symbols.iter().enumerate() {
        chords.insert(insert_at + k, chord_value(place_at, sym));
    }
    line["text"] = json!(replace_utf16(&text, at, at, &insert));
    line["chords"] = Value::Array(chords);
    Ok(true)
}

fn locate_slide(stream: &[StreamWord], lines: &[BodyLine], slide: usize) -> Option<usize> {
    let mut hint = 0i64;
    let slides = lines.last().map(|l| l.slide + 1).unwrap_or(0);
    for s in 0..slides {
        let targets = slide_targets(lines, s);
        let norms: Vec<&str> = targets.iter().map(|t| t.norm.as_str()).collect();
        if let Some(at) = locate(stream, &norms, hint) {
            if s == slide {
                return Some(at);
            }
            hint = at as i64 + norms.len() as i64;
        } else if s == slide {
            return None;
        }
    }
    None
}

/// Words of a slide compared when finding it; enough to tell slides apart,
/// and it keeps a very long slide from taking seconds.
const LOCATE_WORDS: usize = 48;
/// A slide is found from one of its first few words, so up to three added
/// at its start still find it.
const LOCATE_STARTS: usize = 4;

/// Where `target` is in `stream`: exactly as it is, or else the place with the
/// most words in common, in order, at least 60% — the closest together, then
/// the one nearest `hint`. A word added to or taken out of the slide since the
/// chart was written still finds it.
fn locate(stream: &[StreamWord], target: &[&str], hint: i64) -> Option<usize> {
    let probe = &target[..target.len().min(LOCATE_WORDS)];
    let n = probe.len();
    if n == 0 {
        return None;
    }
    let away = |i: usize| (i as i64 - hint).abs();
    // Its own words come before a place that starts on a stray copy of its
    // first one and has them all a little further on.
    let exact = (0..(stream.len() + 1).saturating_sub(n)).filter(|&i| probe.iter().zip(&stream[i..]).all(|(w, s)| *w == s.norm));
    if let Some(at) = exact.min_by_key(|&i| away(i)) {
        return Some(at);
    }
    let starts = &probe[..n.min(LOCATE_STARTS)];
    let mut best: Option<(usize, usize, usize)> = None;
    for i in 0..stream.len() {
        // A window that starts on a word the slide doesn't begin with does no
        // better than the one at that word.
        if !starts.contains(&stream[i].norm.as_str()) {
            continue;
        }
        let run = common_run(probe, &stream[i..window_end(stream, i, n)]);
        let (Some(first), Some(last)) = (run.first(), run.last()) else { continue };
        let (score, span) = (run.len(), last.1 - first.1);
        let better = best.is_none_or(|(at, s, sp)| {
            score > s || (score == s && (span < sp || (span == sp && away(i) < away(at))))
        });
        if better {
            best = Some((i, score, span));
        }
    }
    best.filter(|&(_, score, _)| (score as f64) / (n as f64) >= 0.6).map(|(at, _, _)| at)
}

/// A little past the slide's length, for words taken out of the slide.
fn window_end(stream: &[StreamWord], at: usize, n: usize) -> usize {
    stream.len().min(at + n + (n / 2).max(2))
}

/// The longest run of words both have in the same order, as index pairs.
fn common_run(target: &[&str], window: &[StreamWord]) -> Vec<(usize, usize)> {
    let (n, m) = (target.len(), window.len());
    let mut table = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            table[i][j] = if target[i] == window[j].norm {
                table[i + 1][j + 1] + 1
            } else {
                table[i + 1][j].max(table[i][j + 1])
            };
        }
    }
    let mut pairs = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if target[i] == window[j].norm {
            pairs.push((i, j));
            i += 1;
            j += 1;
        } else if table[i + 1][j] >= table[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    pairs
}

fn edit_word(
    root: &mut Value,
    sw: &StreamWord,
    new_raw: &str,
    letter_offset: usize,
    symbols: &[String],
) -> Result<bool, String> {
    let line = line_mut(root, sw).ok_or_else(|| ERR_READ.to_string())?;
    let text = line
        .get("text")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .to_string();
    let mut chords = line
        .get("chords")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();
    let toks = chart_tokens(&text);
    let tok = toks.get(sw.tok_index).ok_or_else(|| ERR_READ.to_string())?;
    let hits = assign(&chords, &toks);
    let existing = symbols_of(&hits, sw.tok_index);
    let raw_differs = tok.raw != new_raw;
    if !raw_differs && existing == symbols {
        return Ok(false);
    }
    let remove: Vec<usize> = if existing == symbols {
        Vec::new()
    } else {
        hits.iter()
            .filter(|h| h.tok == sw.tok_index && !h.trailing)
            .map(|h| h.index)
            .collect()
    };
    let old_end = tok.end;
    let place_at = tok.start + letter_offset;
    let delta = utf16_len(new_raw) as i64 - (tok.end - tok.start) as i64;
    if raw_differs && delta != 0 {
        for (i, c) in chords.iter_mut().enumerate() {
            if remove.contains(&i) {
                continue;
            }
            let Some(pos) = c.get("pos").and_then(|p| p.as_f64()) else {
                continue;
            };
            if pos >= old_end as f64 {
                c["pos"] = json!((pos as i64) + delta);
            }
        }
    }
    let mut drop = remove;
    drop.sort_unstable();
    for i in drop.into_iter().rev() {
        if i < chords.len() {
            chords.remove(i);
        }
    }
    if existing != symbols {
        let insert_at = chords
            .iter()
            .position(|c| c.get("pos").and_then(|p| p.as_f64()).unwrap_or(0.0) > place_at as f64)
            .unwrap_or(chords.len());
        for (k, sym) in symbols.iter().enumerate() {
            chords.insert(insert_at + k, chord_value(place_at, sym));
        }
    }
    if raw_differs {
        line["text"] = json!(replace_utf16(&text, tok.start, old_end, new_raw));
    }
    line["chords"] = Value::Array(chords);
    Ok(true)
}

fn build_sections(
    lines: &[BodyLine],
    target_line: usize,
    target_word: usize,
    symbols: &[String],
) -> Vec<CanonSection> {
    let mut sections: Vec<CanonSection> = Vec::new();
    let mut current: Option<usize> = None;
    for (gi, l) in lines.iter().enumerate() {
        if current != Some(l.slide) {
            current = Some(l.slide);
            if sections.last().map(|s| s.label.as_str()) != Some(l.chart_label.as_str()) {
                sections.push(CanonSection {
                    label: l.chart_label.clone(),
                    stanzas: Vec::new(),
                });
            }
            sections.last_mut().unwrap().stanzas.push(Vec::new());
        }
        let mut chords = Vec::new();
        if gi == target_line {
            if let Some(w) = l.words.get(target_word) {
                let pos = w.token_start + w.letter_offset;
                chords.extend(symbols.iter().map(|sym| CanonChord {
                    pos,
                    chord: sym.clone(),
                }));
            }
        }
        sections
            .last_mut()
            .unwrap()
            .stanzas
            .last_mut()
            .unwrap()
            .push(CanonLine {
                text: l.text.clone(),
                chords,
            });
    }
    sections
}

fn slide_section(
    lines: &[BodyLine],
    slide: usize,
    target_line: usize,
    target_word: usize,
    symbols: &[String],
) -> Value {
    let label = lines
        .iter()
        .find(|l| l.slide == slide)
        .map(|l| l.chart_label.clone())
        .unwrap_or_default();
    let mut stanza = Vec::new();
    for (gi, l) in lines.iter().enumerate() {
        if l.slide != slide {
            continue;
        }
        let mut chords = Vec::new();
        if gi == target_line {
            if let Some(w) = l.words.get(target_word) {
                let pos = w.token_start + w.letter_offset;
                chords.extend(symbols.iter().map(|sym| chord_value(pos, sym)));
            }
        }
        stanza.push(json!({ "text": l.text, "chords": chords }));
    }
    json!({ "label": label, "stanzas": [stanza] })
}

fn push_section(root: &mut Value, section: Value) -> Result<(), String> {
    let obj = root.as_object_mut().ok_or_else(|| ERR_READ.to_string())?;
    let sections = obj.entry("sections").or_insert_with(|| json!([]));
    sections
        .as_array_mut()
        .ok_or_else(|| ERR_READ.to_string())?
        .push(section);
    Ok(())
}

fn body_lines(body: &str) -> Vec<BodyLine> {
    song::parse_song(body)
        .slides
        .iter()
        .enumerate()
        .flat_map(|(si, slide)| slide_lines(si, slide.section, slide.order_in_section, &slide.lyrics))
        .collect()
}

fn slide_lines(slide: usize, section: Section, order_in_section: usize, lyrics: &str) -> Vec<BodyLine> {
    lyrics
        .split('\n')
        .enumerate()
        .map(|(li, text)| BodyLine {
            slide,
            section: if order_in_section == 0 && li == 0 { section.label() } else { String::new() },
            chart_label: chart_label(section),
            text: text.to_string(),
            words: edit_words(text),
        })
        .collect()
}

fn chart_label(section: Section) -> String {
    use song::SectionType::*;
    let name = match section.kind {
        Verse => "Verse",
        Chorus => "Chorus",
        Bridge => "Bridge",
        Tag => "Tag",
        Intro => "Intro",
        Outro => "Outro",
        PreChorus => "Pre-Chorus",
        Instrumental => "Instrumental",
        Other => "Other",
    };
    if section.kind == Verse || section.number > 1 {
        format!("{name} {}", section.number)
    } else {
        name.to_string()
    }
}

fn slide_targets(lines: &[BodyLine], slide: usize) -> Vec<Target> {
    lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.slide == slide)
        .flat_map(|(gi, l)| {
            l.words.iter().enumerate().filter_map(move |(wi, w)| {
                Some(Target {
                    global_line: gi,
                    word: wi,
                    norm: chart_norm(&w.text)?,
                    raw: w.text.clone(),
                    letter_offset: w.letter_offset,
                })
            })
        })
        .collect()
}

/// Words a person can tap: whitespace tokens with a letter or digit, as
/// `lineWords` counts them. Offsets are UTF-16 code units.
fn edit_words(text: &str) -> Vec<BodyWord> {
    scan_tokens(text)
        .into_iter()
        .filter_map(|(start, _end, raw)| {
            if !has_word_char(&raw) {
                return None;
            }
            Some(BodyWord {
                text: raw.clone(),
                token_start: start,
                letter_offset: letter_offset(&raw),
                chords: String::new(),
            })
        })
        .collect()
}

fn letter_offset(token: &str) -> usize {
    for (i, unit) in utf16_units(token).into_iter().enumerate() {
        if let Some(c) = char::from_u32(u32::from(unit)) {
            if c.is_ascii_alphanumeric() || c == '\'' {
                return i;
            }
        }
    }
    0
}

fn has_word_char(token: &str) -> bool {
    token
        .chars()
        .any(|c| c.is_ascii_alphanumeric() || c == '\'')
}

fn stream_of(root: &Value) -> Vec<StreamWord> {
    let mut out = Vec::new();
    let Some(sections) = root.get("sections").and_then(|s| s.as_array()) else {
        return out;
    };
    for (si, sec) in sections.iter().enumerate() {
        let Some(stanzas) = sec.get("stanzas").and_then(|s| s.as_array()) else {
            continue;
        };
        for (sti, stanza) in stanzas.iter().enumerate() {
            let Some(stanza) = stanza.as_array() else {
                continue;
            };
            for (li, line) in stanza.iter().enumerate() {
                let text = line.get("text").and_then(|t| t.as_str()).unwrap_or("");
                let toks = chart_tokens(text);
                if toks.is_empty() {
                    continue;
                }
                let hits = assign(
                    line.get("chords")
                        .and_then(|c| c.as_array())
                        .unwrap_or(&Vec::new()),
                    &toks,
                );
                for (ti, tok) in toks.iter().enumerate() {
                    out.push(StreamWord {
                        norm: tok.norm.clone().unwrap_or_default(),
                        section: si,
                        stanza: sti,
                        line: li,
                        tok_index: ti,
                        symbols: symbols_of(&hits, ti),
                    });
                }
            }
        }
    }
    out
}

fn chart_tokens(text: &str) -> Vec<Tok> {
    scan_tokens(text)
        .into_iter()
        .filter_map(|(start, end, raw)| {
            let norm = chart_norm(&raw)?;
            Some(Tok {
                start,
                end,
                norm: Some(norm),
                raw,
            })
        })
        .collect()
}

fn assign(chords: &[Value], toks: &[Tok]) -> Vec<Hit> {
    let mut hits = Vec::new();
    if toks.is_empty() {
        return hits;
    }
    for (index, c) in chords.iter().enumerate() {
        let Some(pos) = c.get("pos").and_then(|p| p.as_f64()).filter(|p| *p >= 0.0) else {
            continue;
        };
        let Some(chord) = c.get("chord").and_then(|c| c.as_str()) else {
            continue;
        };
        let pos_us = pos as usize;
        let mut idx = 0;
        for (i, t) in toks.iter().enumerate() {
            if t.start <= pos_us {
                idx = i;
            }
        }
        if pos_us >= toks[idx].end && idx + 1 < toks.len() {
            idx += 1;
        }
        let trailing = idx + 1 == toks.len() && pos_us >= toks[idx].end;
        hits.push(Hit {
            tok: idx,
            trailing,
            index,
            pos,
            chord: chord.to_string(),
        });
    }
    hits
}

fn symbols_of(hits: &[Hit], tok: usize) -> Vec<String> {
    let mut v: Vec<&Hit> = hits
        .iter()
        .filter(|h| h.tok == tok && !h.trailing)
        .collect();
    v.sort_by(|a, b| {
        a.pos
            .partial_cmp(&b.pos)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.index.cmp(&b.index))
    });
    v.into_iter().map(|h| h.chord.clone()).collect()
}

fn scan_tokens(text: &str) -> Vec<(usize, usize, String)> {
    let units = utf16_units(text);
    let mut out = Vec::new();
    let mut i = 0;
    while i < units.len() {
        if is_js_whitespace(units[i]) {
            i += 1;
            continue;
        }
        let start = i;
        while i < units.len() && !is_js_whitespace(units[i]) {
            i += 1;
        }
        out.push((start, i, chords::from_utf16(&units[start..i])));
    }
    out
}

/// JavaScript's `\s`, so a token's column matches `lineWords`.
fn is_js_whitespace(u: u16) -> bool {
    matches!(
        u,
        0x0009
            | 0x000A
            | 0x000B
            | 0x000C
            | 0x000D
            | 0x0020
            | 0x00A0
            | 0x1680
            | 0x2028
            | 0x2029
            | 0x202F
            | 0x205F
            | 0x3000
            | 0xFEFF
    ) || (0x2000..=0x200A).contains(&u)
}

/// A chart word, or none for a repeat mark or a token with no letters.
/// `tokenize` joined, as `chart.ts` compares words.
fn chart_norm(raw: &str) -> Option<String> {
    if is_repeat_mark(raw) {
        return None;
    }
    let parts = song::tokenize(raw);
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(""))
    }
}

fn is_repeat_mark(raw: &str) -> bool {
    let s = raw.trim().to_lowercase();
    if s == "(repeat)" {
        return true;
    }
    let t = s.strip_prefix('(').unwrap_or(&s);
    let t = t.strip_suffix(')').unwrap_or(t);
    if let Some(rest) = t.strip_prefix('x').or_else(|| t.strip_prefix('×')) {
        let rest = rest.strip_prefix(' ').unwrap_or(rest);
        return !rest.is_empty() && rest.bytes().all(|c| c.is_ascii_digit());
    }
    if let Some(rest) = t.strip_suffix('x') {
        return !rest.is_empty() && rest.bytes().all(|c| c.is_ascii_digit());
    }
    false
}

fn normalize_symbols(symbols: &str) -> Result<Vec<String>, String> {
    let trimmed = symbols.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for part in trimmed.split_whitespace() {
        let norm = normalize_symbol(part);
        if chords::parse_chord(&norm).is_none() && !chords::is_number_token(&norm) {
            return Err(format!(
                "\"{part}\" isn't a chord. Try one like G, Em7, or 4."
            ));
        }
        out.push(norm);
    }
    Ok(out)
}

fn spell_in_key(symbols: &[String], key: Option<&str>) -> Vec<String> {
    let Some(key) = key else {
        return symbols.to_vec();
    };
    symbols
        .iter()
        .map(|s| chords::spell_number_chord(s, key).unwrap_or_else(|| s.clone()))
        .collect()
}

fn normalize_symbol(raw: &str) -> String {
    let chars: Vec<char> = raw
        .trim()
        .chars()
        .map(|c| match c {
            '♯' => '#',
            '♭' => 'b',
            c => c,
        })
        .collect();
    let mut out = String::new();
    for (i, c) in chars.iter().enumerate() {
        if (i == 0 || chars[i - 1] == '/') && ('a'..='g').contains(c) {
            out.push(c.to_ascii_uppercase());
        } else {
            out.push(*c);
        }
    }
    out
}

fn chord_value(pos: usize, chord: &str) -> Value {
    json!({ "pos": pos, "chord": chord })
}

fn line_mut<'a>(
    root: &'a mut Value,
    sw: &StreamWord,
) -> Option<&'a mut serde_json::Map<String, Value>> {
    root.get_mut("sections")?
        .get_mut(sw.section)?
        .get_mut("stanzas")?
        .get_mut(sw.stanza)?
        .as_array_mut()?
        .get_mut(sw.line)?
        .as_object_mut()
}

fn load_chart(json: Option<&str>) -> Result<Option<Value>, String> {
    let Some(raw) = json
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "null")
    else {
        return Ok(None);
    };
    let value: Value = serde_json::from_str(raw).map_err(|_| ERR_READ.to_string())?;
    if !value.is_object() {
        return Err(ERR_READ.to_string());
    }
    match value.get("version") {
        None => {}
        Some(n) if n.as_u64() == Some(1) || n.as_f64() == Some(1.0) => {}
        Some(n) if n.is_number() => return Err(ERR_VERSION.to_string()),
        Some(_) => return Err(ERR_READ.to_string()),
    }
    if matches!(value.get("sections"), Some(s) if !s.is_array()) {
        return Err(ERR_READ.to_string());
    }
    Ok(Some(value))
}

fn has_any_chord(v: &Value) -> bool {
    let Some(sections) = v.get("sections").and_then(|s| s.as_array()) else {
        return false;
    };
    sections
        .iter()
        .flat_map(|s| {
            s.get("stanzas")
                .and_then(|s| s.as_array())
                .into_iter()
                .flatten()
        })
        .flat_map(|st| st.as_array().into_iter().flatten())
        .any(|line| {
            line.get("chords")
                .and_then(|c| c.as_array())
                .is_some_and(|cs| {
                    cs.iter().any(|c| {
                        c.get("chord")
                            .and_then(|x| x.as_str())
                            .is_some_and(|s| !s.is_empty())
                    })
                })
        })
}

fn worth_keeping(v: &Value) -> bool {
    if has_any_chord(v) {
        return true;
    }
    if let Some(s) = v.get("key").and_then(|k| k.as_str()) {
        if !s.trim().is_empty() {
            return true;
        }
    }
    if v.get("tempo").and_then(|t| t.as_f64()).is_some()
        || v.get("time")
            .and_then(|t| t.as_str())
            .is_some_and(|s| !s.is_empty())
    {
        return true;
    }
    v.as_object().is_some_and(|o| {
        o.keys().any(|k| {
            !matches!(
                k.as_str(),
                "version" | "key" | "tempo" | "time" | "sections"
            )
        })
    })
}

/// `f` applied to a chord, inside its brackets when it has them: "(G)" is
/// the chord G played lightly, and moves with the key like any other.
fn in_brackets(part: &str, f: impl Fn(&str) -> Option<String>) -> Option<String> {
    match part.strip_prefix('(').and_then(|p| p.strip_suffix(')')) {
        Some(inner) => f(inner).map(|c| format!("({c})")),
        None => f(part),
    }
}

fn letters_to_numbers(root: &mut Value, key: &str) {
    let Some(sections) = root.get_mut("sections").and_then(|s| s.as_array_mut()) else { return };
    for section in sections {
        let Some(stanzas) = section.get_mut("stanzas").and_then(|s| s.as_array_mut()) else { continue };
        for stanza in stanzas {
            let Some(lines) = stanza.as_array_mut() else { continue };
            for line in lines {
                let Some(chords) = line.get_mut("chords").and_then(|c| c.as_array_mut()) else { continue };
                for placed in chords {
                    let Some(symbol) = placed.get("chord").and_then(|c| c.as_str()).map(str::to_string) else { continue };
                    let numbered = symbol
                        .split_whitespace()
                        .map(|part| {
                            in_brackets(part, |c| {
                                chords::parse_chord(c).is_some().then(|| chords::chord_to_number(c, key))
                            })
                            .unwrap_or_else(|| part.to_string())
                        })
                        .collect::<Vec<_>>()
                        .join(" ");
                    placed["chord"] = json!(numbered);
                }
            }
        }
    }
}

/// The symbol as it will be stored: a letter chord's root capitalized, and a
/// number spelled in `key` when the song has one.
pub fn prepare_symbol(symbol: &str, key: Option<&str>) -> String {
    let norm = normalize_symbol(symbol.trim());
    match key.map(str::trim).filter(|k| chords::parse_chord(k).is_some()) {
        Some(k) => chords::spell_number_chord(&norm, k).unwrap_or(norm),
        None => norm,
    }
}

fn resolve_number_chords(root: &mut Value, key: &str) {
    let Some(sections) = root.get_mut("sections").and_then(|s| s.as_array_mut()) else { return };
    for section in sections {
        let Some(stanzas) = section.get_mut("stanzas").and_then(|s| s.as_array_mut()) else { continue };
        for stanza in stanzas {
            let Some(lines) = stanza.as_array_mut() else { continue };
            for line in lines {
                let Some(chords) = line.get_mut("chords").and_then(|c| c.as_array_mut()) else { continue };
                for placed in chords {
                    let Some(symbol) = placed.get("chord").and_then(|c| c.as_str()).map(str::to_string) else { continue };
                    let letters = symbol
                        .split_whitespace()
                        .map(|part| {
                            in_brackets(part, |c| chords::spell_number_chord(c, key))
                                .unwrap_or_else(|| part.to_string())
                        })
                        .collect::<Vec<_>>()
                        .join(" ");
                    placed["chord"] = json!(letters);
                }
            }
        }
    }
}

/// The key written in a chart, if it names one.
pub fn chart_key(chart_json: Option<&str>) -> Option<String> {
    let root = load_chart(chart_json).ok()??;
    let key = root.get("key")?.as_str()?.trim();
    (!key.is_empty()).then(|| key.to_string())
}

/// The chart with its written key set or cleared. None when nothing is left
/// to keep. A key on a song that has no chart yet is a chart of its own.
pub fn chart_with_key(chart_json: Option<&str>, key: Option<&str>) -> Result<Option<String>, String> {
    let key = key.map(str::trim).filter(|k| !k.is_empty());
    if let Some(k) = key {
        if !crate::setlists::is_key_name(k) {
            return Err("That isn't a key. Try one like G, Em or Bb.".into());
        }
    }
    let Some(mut root) = load_chart(chart_json)? else {
        let Some(k) = key else { return Ok(None) };
        return Ok(Some(
            json!({"version": 1, "key": k, "tempo": null, "time": null, "sections": []}).to_string(),
        ));
    };
    match key {
        Some(k) => {
            let old = root
                .get("key")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty() && *s != k && chords::keys_transpose(s, k))
                .map(str::to_string);
            if let Some(old) = old {
                letters_to_numbers(&mut root, &old);
            }
            root["key"] = json!(k);
            resolve_number_chords(&mut root, k);
        }
        None => {
            let old = root
                .get("key")
                .and_then(|k| k.as_str())
                .filter(|k| !k.is_empty())
                .map(str::to_string);
            if let Some(old) = old {
                letters_to_numbers(&mut root, &old);
            }
            let keep_numbers = has_any_chord(&root);
            if let Some(obj) = root.as_object_mut() {
                obj.insert("key".into(), Value::Null);
                if keep_numbers {
                    obj.insert("notation".into(), json!("numbers"));
                }
            }
        }
    }
    if !worth_keeping(&root) {
        return Ok(None);
    }
    Ok(Some(root.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chords::{chord_segments, render_chord_rows, ChartLine};

    #[test]
    fn a_major_to_minor_key_change_renames_the_key_and_keeps_the_chords() {
        let chart = r#"{"version":1,"key":"G","sections":[{"label":"Verse 1","stanzas":[[{"text":"Amazing grace","chords":[{"pos":0,"chord":"Em"},{"pos":8,"chord":"D/F#"}]}]]}]}"#;
        let chords = |json: &str| -> Vec<String> {
            let v: Value = serde_json::from_str(json).unwrap();
            v["sections"][0]["stanzas"][0][0]["chords"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["chord"].as_str().unwrap().to_string())
                .collect()
        };
        let relabelled = chart_with_key(Some(chart), Some("Em")).unwrap().unwrap();
        assert_eq!(chart_key(Some(&relabelled)).as_deref(), Some("Em"));
        assert_eq!(chords(&relabelled), ["Em", "D/F#"]);
        let moved = chart_with_key(Some(chart), Some("A")).unwrap().unwrap();
        assert_eq!(chords(&moved), ["F#m", "E/G#"]);
    }

    #[test]
    fn bracketed_chords_move_with_the_key() {
        let chart = r#"{"version":1,"key":"C","sections":[{"label":"Verse 1","stanzas":[[{"text":"Carry the lantern home","chords":[{"pos":0,"chord":"C"},{"pos":6,"chord":"(G)"},{"pos":10,"chord":"(Am) F"}]}]]}]}"#;
        let chords = |c: &str| -> Vec<String> {
            let v: Value = serde_json::from_str(c).unwrap();
            v["sections"][0]["stanzas"][0][0]["chords"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["chord"].as_str().unwrap().to_string())
                .collect()
        };
        let in_g = chart_with_key(Some(chart), Some("G")).unwrap().unwrap();
        assert_eq!(chords(&in_g), ["G", "(D)", "(Em) C"]);
        let cleared = chart_with_key(Some(chart), None).unwrap().unwrap();
        assert_eq!(chords(&cleared), ["1", "(5)", "(6) 4"]);
    }

    #[test]
    fn a_long_song_is_found_and_a_huge_one_is_refused_plainly() {
        // 1,500 words in slides of 30: placed and read back.
        let slides: Vec<String> = (0..50)
            .map(|s| (0..30).map(|w| format!("w{s}x{w}")).collect::<Vec<_>>().join(" "))
            .collect();
        let body = format!("[Verse 1]\n{}", slides.join("\n\n"));
        let placed = place_word_chord(&body, None, 0, 0, "G").unwrap();
        let again = place_word_chord(&body, placed.as_deref(), 40, 20, "D").unwrap().unwrap();
        let lines = chord_edit_lines(&body, Some(&again)).unwrap();
        assert_eq!(lines[40].words[20].chords, "D");
        assert_eq!(lines[0].words[0].chords, "G");
        // One slide far longer than anything sung: refused, not a freeze.
        let huge = format!("[Verse 1]\n{}", (0..20_000).map(|i| format!("w{i}")).collect::<Vec<_>>().join(" "));
        assert_eq!(chord_edit_lines(&huge, Some(&again)).unwrap_err(), ERR_TOO_LONG);
        assert_eq!(place_word_chord(&huge, None, 0, 0, "G").unwrap_err(), ERR_TOO_LONG);
    }

    #[test]
    fn a_chart_whose_words_were_edited_is_shown_on_the_new_words() {
        let body = "[Verse 1]\nO holy night the stars are brightly shining";
        let chart = r#"{"version":1,"key":"G","sections":[{"label":"Verse 1","stanzas":[[{"text":"O holy night the stars are brightly shining","chords":[{"pos":0,"chord":"G"},{"pos":27,"chord":"D"}]}]]}]}"#;
        assert_eq!(chart_on_words(body, Some(chart)), None, "words still match: shown as stored");
        let edited = "[Verse 1]\nO holy night the stars are so brightly shining now";
        let shown: Value = serde_json::from_str(&chart_on_words(edited, Some(chart)).unwrap()).unwrap();
        let line = &shown["sections"][0]["stanzas"][0][0];
        assert_eq!(line["text"], "O holy night the stars are so brightly shining now");
        assert_eq!(line["chords"][0]["chord"], "G");
        assert_eq!(line["chords"][1]["chord"], "D");
        assert_eq!(line["chords"][1]["pos"], 30, "D stays on 'brightly'");
        assert_eq!(shown["key"], "G");
    }

    fn cases() -> Value {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../data/fixtures/chord_edit.json"
        );
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn chart_of(case: &Value) -> Option<&str> {
        case["chart"].as_str()
    }

    #[test]
    fn removing_a_slash_chord_clears_that_word() {
        let body = "[Verse 1]\nCarry the lantern\n[Chorus]\nLight the road";
        let stored = r#"{"version":1,"key":"G","tempo":null,"time":null,"sections":[{"label":"Verse 1","stanzas":[[{"text":"Carry the lantern","chords":[{"pos":10,"chord":"D/F#"}]}]]},{"label":"Chorus","stanzas":[[{"text":"Light the road","chords":[]}]]}]}"#;
        assert_eq!(chord_edit_lines(body, Some(stored)).unwrap()[0].words[2].chords, "D/F#");
        let cleared = place_word_chord(body, Some(stored), 0, 2, "").unwrap().unwrap();
        assert_eq!(chord_edit_lines(body, Some(&cleared)).unwrap()[0].words[2].chords, "", "{cleared}");
    }

    #[test]
    fn a_key_is_chosen_and_can_be_cleared() {
        let keyed = chart_with_key(None, Some("Bb")).unwrap().unwrap();
        assert_eq!(chart_key(Some(&keyed)).as_deref(), Some("Bb"));
        assert!(chart_with_key(None, Some("H")).is_err());
        let placed = place_word_chord("[Verse 1]\nAmazing grace", None, 0, 0, "G").unwrap().unwrap();
        assert_eq!(chart_key(Some(&placed)), None);
        let with_chord = chart_with_key(Some(&placed), Some("D")).unwrap().unwrap();
        assert_eq!(chart_key(Some(&with_chord)).as_deref(), Some("D"));
        assert!(chart_with_key(Some(&keyed), None).unwrap().is_none());
        let in_g = chart_with_key(Some(&placed), Some("G")).unwrap().unwrap();
        let cleared = chart_with_key(Some(&in_g), None).unwrap().unwrap();
        assert_eq!(chart_key(Some(&cleared)), None);
        assert!(cleared.contains("\"1\""));
        assert_eq!(prepare_symbol("em", None), "Em");
        assert_eq!(prepare_symbol("4", Some("C")), "F");
    }

    #[test]
    fn matches_the_typescript_chord_edit_cases() {
        let all = cases();
        for case in all["lines"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let got = chord_edit_lines(case["body"].as_str().unwrap(), chart_of(case));
            if let Some(err) = case.get("error").and_then(|e| e.as_str()) {
                assert_eq!(got.unwrap_err(), err, "{name}");
                continue;
            }
            let got = got.unwrap();
            let want = case["out"].as_array().unwrap();
            assert_eq!(got.len(), want.len(), "{name}");
            for (g, w) in got.iter().zip(want) {
                assert_eq!(g.section, w["section"].as_str().unwrap(), "{name}");
                let words = w["words"].as_array().unwrap();
                assert_eq!(g.words.len(), words.len(), "{name}");
                for (gw, ww) in g.words.iter().zip(words) {
                    assert_eq!(gw.text, ww["text"].as_str().unwrap(), "{name}");
                    assert_eq!(gw.chords, ww["chords"].as_str().unwrap(), "{name}");
                }
            }
        }
        for case in all["place"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let got = place_word_chord(
                case["body"].as_str().unwrap(),
                chart_of(case),
                case["line"].as_u64().unwrap() as u32,
                case["word"].as_u64().unwrap() as u32,
                case["symbols"].as_str().unwrap(),
            );
            if let Some(err) = case.get("error").and_then(|e| e.as_str()) {
                assert_eq!(got.unwrap_err(), err, "{name}");
                continue;
            }
            let got = got.unwrap();
            if case["out"].is_null() {
                assert!(got.is_none(), "{name}: {got:?}");
                continue;
            }
            let want = case["out"].as_str().unwrap();
            if case.get("exact").and_then(|e| e.as_bool()) == Some(true) {
                assert_eq!(got.as_deref(), Some(want), "{name}");
            } else {
                let parsed: Value = serde_json::from_str(got.as_deref().unwrap()).unwrap();
                let expected: Value = serde_json::from_str(want).unwrap();
                assert_eq!(parsed, expected, "{name}");
            }
        }
        for case in all["rows"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let line: ChartLine = serde_json::from_value(case["line"].clone()).unwrap();
            let (chords, lyrics) = render_chord_rows(&line);
            assert_eq!(chords, case["rows"]["chords"].as_str().unwrap(), "{name}");
            assert_eq!(lyrics, case["rows"]["lyrics"].as_str().unwrap(), "{name}");
            let want: Vec<(Option<String>, String)> = case["segments"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| {
                    (
                        s["chord"].as_str().map(str::to_string),
                        s["text"].as_str().unwrap().to_string(),
                    )
                })
                .collect();
            assert_eq!(chord_segments(&line), want, "{name}");
        }
    }
}
