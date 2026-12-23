//! Listen, on the phone's practice chart (docs/roadmap/PRACTICE_LISTENING.md):
//! where to connect, the songs' words as the listener counts them, and where
//! each of those words is on the chart shown.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use church_slides_core::{account, charts, chord_edit, chords, heard_keys, live, setlists, song, song_edit_order};

use church_slides_core::song_edit_order::OrderedSlide;

use crate::{Account, CoreError, Library};

/// Where to connect, or why there's nowhere to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PracticeTicket {
    /// Works once, within two minutes: ask again for every connection.
    pub url: Option<String>,
    /// The server said no, and asking again won't change it.
    pub refused: Option<String>,
}

/// One song the listener may hear.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PracticeSong {
    /// Its place in the service; the song's own id when it's on its own.
    pub item_id: String,
    pub song_id: String,
    pub title: String,
    /// Each slide's words, in the order they're sung.
    pub slides: Vec<Vec<String>>,
    /// `verse:1`, one for each slide.
    pub sections: Vec<String>,
    /// How often its chart writes each chord. None without a chart.
    pub chords: Option<Vec<u32>>,
}

/// A key to offer: "Sounds like you're in C".
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct KeyOffer {
    pub key: String,
    /// Semitones up from the written key, 0 to 11.
    pub shift: i32,
}

/// Which key to offer someone practising (`heard_keys` in the core): what
/// Listen has heard, and what's been answered, while a chart is open. `item`
/// is a `PracticeSong`'s; `shown` and `chords` are its chart's now.
#[derive(Default, uniffi::Object)]
pub struct HeardKeys(Mutex<heard_keys::HeardKeys>);

#[uniffi::export]
impl HeardKeys {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::default()
    }

    /// Listening starts afresh. What was answered stays answered.
    pub fn start(&self) {
        self.0.lock().unwrap().start();
    }

    /// The server's `key` message. `chords`: the counts it was sent.
    pub fn hear(&self, item: String, shift: i32, shown: i32, chords: Option<Vec<u32>>) {
        self.0.lock().unwrap().hear(&item, shift, shown, chords);
    }

    /// The key to offer, or None. `written`: the chart's own key.
    pub fn offer(&self, item: String, written: String, shown: i32, chords: Vec<u32>) -> Option<KeyOffer> {
        let shift = i32::from(self.0.lock().unwrap().offer(&item, shown, Some(&chords))?);
        Some(KeyOffer { key: chords::transpose_key(&written, shift), shift })
    }

    /// The offer was taken or turned down.
    pub fn answer(&self, item: String, shift: i32) {
        self.0.lock().unwrap().answer(&item, shift);
    }

    /// Another key is about to be picked by hand.
    pub fn picked(&self, item: String, shown: i32, chords: Vec<u32>) {
        self.0.lock().unwrap().picked(&item, shown, Some(&chords));
    }
}

/// A sung line: the words it covers, counted through the song as it's sung,
/// and where it is on the screen.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SungLine {
    pub from: u32,
    pub to: u32,
    /// In the words view: the slide, and which of its lines.
    pub slide: u32,
    pub line: u32,
    pub slide_lines: u32,
    /// On the chart: section, stanza and line. None when the chart hasn't it.
    pub chart: Option<ChartPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct ChartPlace {
    pub section: u32,
    pub stanza: u32,
    pub line: u32,
}

#[uniffi::export(async_runtime = "tokio")]
impl Account {
    /// Whether this organization's members can use Listen. None when the
    /// server couldn't be asked.
    pub async fn practice_on(&self, org_id: String) -> Option<bool> {
        let v = account::api(&self.app_data, "GET", &format!("/orgs/{org_id}/live"), None)
            .await
            .ok()?;
        Some(v.get("practice").and_then(serde_json::Value::as_bool).unwrap_or(false))
    }

    /// A one-use address to have a practice followed. An error is worth
    /// trying again; a refusal isn't.
    pub async fn practice_ticket(&self, org_id: String) -> Result<PracticeTicket, CoreError> {
        let refused = |why: String| PracticeTicket { url: None, refused: Some(why) };
        let off = || refused("Listening isn't available now.".into());
        match account::api(&self.app_data, "POST", &format!("/orgs/{org_id}/practice/ticket"), None).await {
            Ok(v) => match v.get("url").and_then(serde_json::Value::as_str) {
                Some(url) => Ok(PracticeTicket { url: Some(url.to_string()), refused: None }),
                None => Err(CoreError::Failed { message: "The server didn't say where to connect.".into() }),
            },
            Err(e) if e.is::<account::SignedOut>() => Ok(off()),
            Err(e) => match e.downcast_ref::<account::ServerRefused>() {
                // Today's allowance: the server says so in its own words.
                Some(r) if r.status == 429 => Ok(refused(r.message.clone())),
                Some(r) if (400..500).contains(&r.status) && r.status != 408 => Ok(off()),
                _ => Err(e.into()),
            },
        }
    }
}

#[uniffi::export]
impl Library {
    /// What the listener may hear: a service's songs in order, or the one
    /// song when it's opened on its own.
    pub fn practice_songs(&self, song_id: String, service_id: Option<String>) -> Result<Vec<PracticeSong>, CoreError> {
        let mut out = Vec::new();
        match service_id {
            Some(service) => {
                let Some(d) = setlists::get_setlist(&self.db, &service)? else {
                    return Ok(out);
                };
                let ids: Vec<String> = d.items.iter().filter_map(|it| it.item.song_id.clone()).collect();
                let counts = self.chord_counts(&ids)?;
                for it in d.items {
                    if let Some(s) = it.song {
                        let slides = song_edit_order::sung_slides(&s.body_text, s.slide_order.as_deref(), it.item.slides_override.as_deref());
                        let chords = counts.get(&s.id).cloned();
                        out.push(practice_song(it.item.id, s.id, s.title, slides, chords));
                    }
                }
            }
            None => {
                if let Some(s) = self.db.get_song(&song_id)? {
                    let slides = song_edit_order::resolve_slides(&s.body_text, s.slide_order.as_deref());
                    let chords = self.chord_counts(std::slice::from_ref(&s.id))?.remove(&s.id);
                    out.push(practice_song(s.id.clone(), s.id, s.title, slides, chords));
                }
            }
        }
        Ok(out)
    }

    /// Where each sung line is on the screen. `item_id`: its place in a
    /// service, which may have slides of its own.
    pub fn sung_lines(&self, song_id: String, item_id: Option<String>) -> Result<Vec<SungLine>, CoreError> {
        let Some(s) = self.db.get_song(&song_id)? else {
            return Ok(Vec::new());
        };
        let stored = charts::get_charts(&self.db, std::slice::from_ref(&song_id))?.remove(&song_id);
        let own = self.own_slides(item_id)?;
        let chart = stored.and_then(|row| shown_chart(&s.body_text, own.as_deref(), &row.chart_json));
        let slides = song_edit_order::sung_slides(&s.body_text, s.slide_order.as_deref(), own.as_deref());
        let mut lines = sung_lines(&slides, chart.as_ref());
        if let (Some(chart), true) = (&chart, own.as_deref().and_then(song_edit_order::own_slides).is_some()) {
            // Drawn on these very slides (`chart_on_slides`): a stanza each,
            // with the lines of chords alone between them.
            let chords_alone = |st: &Vec<chords::ChartLine>| {
                st.iter().all(|l| l.text.trim().is_empty()) && st.iter().any(|l| !l.chords.is_empty())
            };
            let places: Vec<(u32, u32)> = chart
                .sections
                .iter()
                .enumerate()
                .flat_map(|(i, sec)| sec.stanzas.iter().enumerate().map(move |(j, st)| (i as u32, j as u32, st)))
                .filter(|(_, _, st)| !chords_alone(st))
                .map(|(section, stanza, _)| (section, stanza))
                .collect();
            for l in &mut lines {
                l.chart = places.get(l.slide as usize).map(|&(section, stanza)| ChartPlace { section, stanza, line: l.line });
            }
        }
        Ok(lines)
    }
}

/// How often a stored chart writes each chord; None when it can't be read.
pub(crate) fn chord_counts(chart_json: &str) -> Option<Vec<u32>> {
    chords::parse_stored_chart(Some(chart_json)).map(|c| chords::chord_counts(&c))
}

impl Library {
    /// How often each song's chart writes each chord, for those with a chart.
    fn chord_counts(&self, songs: &[String]) -> Result<HashMap<String, Vec<u32>>, CoreError> {
        Ok(charts::get_charts(&self.db, songs)?
            .into_iter()
            .filter_map(|(id, row)| Some((id, chord_counts(&row.chart_json)?)))
            .collect())
    }

    /// The slides a service gave this item, as stored.
    pub(crate) fn own_slides(&self, item_id: Option<String>) -> Result<Option<String>, CoreError> {
        Ok(match item_id {
            Some(id) => setlists::slides_override(&self.db, &id)?,
            None => None,
        })
    }
}

/// The chart as it's shown: on a service's own slides (`own`) when it has
/// them, else on the song's words, as the computer's song view does.
pub(crate) fn shown_chart(body: &str, own: Option<&str>, chart_json: &str) -> Option<chords::ChordChart> {
    if let Some(slides) = own.and_then(song_edit_order::own_slides) {
        return chords::parse_stored_chart(Some(&chord_edit::chart_on_slides(&slides, Some(chart_json))?));
    }
    let redrawn = chord_edit::chart_on_words(body, Some(chart_json));
    chords::parse_stored_chart(Some(redrawn.as_deref().unwrap_or(chart_json)))
}

fn practice_song(item_id: String, song_id: String, title: String, slides: Vec<OrderedSlide>, chords: Option<Vec<u32>>) -> PracticeSong {
    PracticeSong {
        item_id,
        song_id,
        title,
        chords,
        sections: slides
            .iter()
            .map(|s| format!("{}:{}", s.section.kind.name(), s.section.number))
            .collect(),
        slides: slides.iter().map(|s| song::tokenize(&s.lyrics)).collect(),
    }
}

/// How many of `line`'s words are in `on`, in order.
fn shared(line: &[String], on: &[String]) -> usize {
    let mut at = 0;
    let mut n = 0;
    for w in line {
        if let Some(i) = on[at..].iter().position(|x| x == w) {
            at += i + 1;
            n += 1;
        }
    }
    n
}

fn sung_lines(slides: &[OrderedSlide], chart: Option<&chords::ChordChart>) -> Vec<SungLine> {
    // The chart's lines with their words, section by section.
    let on_chart: Vec<Vec<(ChartPlace, Vec<String>)>> = chart
        .map(|c| {
            c.sections
                .iter()
                .enumerate()
                .map(|(section, sec)| {
                    sec.stanzas
                        .iter()
                        .enumerate()
                        .flat_map(|(stanza, st)| st.iter().enumerate().map(move |(line, l)| (stanza, line, l)))
                        .map(|(stanza, line, l)| {
                            let place = ChartPlace { section: section as u32, stanza: stanza as u32, line: line as u32 };
                            (place, song::tokenize(&l.text))
                        })
                        .collect()
                })
                .collect()
        })
        .unwrap_or_default();

    let mut out = Vec::new();
    let mut word = 0u32;
    // How far down its chart section the singing has got: a line sung twice
    // in a chorus is its second copy the second time.
    let mut after = 0usize;
    for (si, slide) in slides.iter().enumerate() {
        if slide.order_in_section == 0 {
            after = 0;
        }
        let section = chart.and_then(|c| live::chart_section_for(c, slide.section));
        let count = slide.lyrics.split('\n').count() as u32;
        for (li, text) in slide.lyrics.split('\n').enumerate() {
            let words = song::tokenize(text);
            if words.is_empty() {
                continue;
            }
            let from = word;
            word += words.len() as u32;
            let mut place = None;
            if let Some(lines) = section.and_then(|s| on_chart.get(s)) {
                // The nearest line from here on that holds its words, else one above.
                let best = |range: std::ops::Range<usize>| {
                    let mut best: Option<(usize, usize)> = None;
                    for i in range {
                        let n = shared(&words, &lines[i].1);
                        if n * 5 >= words.len() * 3 && best.map_or(true, |(b, _)| n > b) {
                            best = Some((n, i));
                        }
                    }
                    best.map(|(_, i)| i)
                };
                if let Some(i) = best(after..lines.len()).or_else(|| best(0..after)) {
                    place = Some(lines[i].0);
                    // The sheet may put two sung lines on one of its own.
                    after = if lines[i].1.len() >= words.len() * 2 { i } else { i + 1 };
                }
            }
            // Under another heading on the sheet: only the very same line.
            if place.is_none() {
                place = on_chart.iter().flatten().find(|(_, w)| *w == words).map(|(p, _)| *p);
            }
            out.push(SungLine { from, to: word, slide: si as u32, line: li as u32, slide_lines: count, chart: place });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = "[Verse 1]\nMorning light is breaking\nOver field and stream\n\n[Chorus]\nSing it out\nSing it out\n\nAll the earth will ring\n\n[Verse 2]\nEvening bells are calling";

    fn chart(json: &str) -> chords::ChordChart {
        chords::parse_stored_chart(Some(json)).unwrap()
    }

    fn places(lines: &[SungLine]) -> Vec<Option<(u32, u32, u32)>> {
        lines.iter().map(|l| l.chart.map(|p| (p.section, p.stanza, p.line))).collect()
    }

    #[test]
    fn every_sung_line_finds_its_place_each_time_its_sung() {
        let c = chart(
            r#"{"version":1,"key":"G","sections":[
              {"label":"Intro","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"G"}]}]]},
              {"label":"Verse 1","stanzas":[[{"text":"Morning light is breaking","chords":[]},{"text":"Over field and stream","chords":[]}]]},
              {"label":"Chorus","stanzas":[[{"text":"Sing it out","chords":[]},{"text":"Sing it out","chords":[]}],[{"text":"All the earth will ring","chords":[]}]]},
              {"label":"Verse 2","stanzas":[[{"text":"Evening bells are calling","chords":[]}]]}]}"#,
        );
        let lines = sung_lines(&song_edit_order::resolve_slides(BODY, Some("V1, C, V2, C")), Some(&c));
        let chorus = [Some((2, 0, 0)), Some((2, 0, 1)), Some((2, 1, 0))];
        let mut want = vec![Some((1, 0, 0)), Some((1, 0, 1))];
        want.extend(chorus);
        want.push(Some((3, 0, 0)));
        want.extend(chorus);
        assert_eq!(places(&lines), want);
        // Words are counted without a gap, as the listener counts them.
        assert_eq!((lines[0].from, lines[0].to, lines[1].from), (0, 4, 4));
        let song = practice_song("i".into(), "s".into(), "T".into(), song_edit_order::resolve_slides(BODY, Some("V1, C, V2, C")), None);
        assert_eq!(lines.last().unwrap().to as usize, song.slides.iter().map(Vec::len).sum::<usize>());
        assert_eq!(song.sections[..3], ["verse:1", "chorus:1", "chorus:1"]);
    }

    #[test]
    fn a_sheet_laid_out_differently_still_follows() {
        // Two sung lines on one of the sheet's; a verse it doesn't have.
        let c = chart(
            r#"{"version":1,"sections":[
              {"label":"Verse 1","stanzas":[[{"text":"Morning light is breaking over field and stream","chords":[]}]]},
              {"label":"Refrain","stanzas":[[{"text":"Sing it out","chords":[]}]]}]}"#,
        );
        let lines = sung_lines(&song_edit_order::resolve_slides(BODY, None), Some(&c));
        assert_eq!(
            places(&lines),
            vec![Some((0, 0, 0)), Some((0, 0, 0)), Some((1, 0, 0)), Some((1, 0, 0)), None, None]
        );
        assert!(sung_lines(&song_edit_order::resolve_slides(BODY, None), None).iter().all(|l| l.chart.is_none()));
    }

    #[test]
    fn a_service_is_heard_in_its_order_and_a_song_on_its_own() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let songs = lib.songs().unwrap();
        let service = lib.new_service("2026-12-22".into(), 0).unwrap();
        for s in songs.iter().take(2) {
            lib.add_song_to_service(service.clone(), s.id.clone()).unwrap();
        }
        let set = lib.practice_songs(songs[1].id.clone(), Some(service)).unwrap();
        assert_eq!(set.iter().map(|s| &s.song_id).collect::<Vec<_>>(), [&songs[0].id, &songs[1].id]);
        let one = lib.practice_songs(songs[1].id.clone(), None).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].item_id, songs[1].id);
        assert_eq!(one[0].slides.len(), one[0].sections.len());

        // A service's own words and order are what's heard, shown and followed.
        let own = r#"[{"section":{"type":"chorus","number":1},"lyrics":"Sing it out"},{"section":{"type":"chorus","number":1},"lyrics":"Sing it loud"},{"section":{"type":"verse","number":1},"lyrics":"Then be still"}]"#;
        let service = lib.new_service("2026-12-29".into(), 0).unwrap();
        lib.add_song_to_service(service.clone(), songs[0].id.clone()).unwrap();
        let item = lib.practice_songs(songs[0].id.clone(), Some(service.clone())).unwrap()[0].item_id.clone();
        setlists::set_setlist_item_slides(&lib.db, &service, &item, Some(own)).unwrap();
        let heard = &lib.practice_songs(songs[0].id.clone(), Some(service)).unwrap()[0];
        assert_eq!(heard.sections, ["chorus:1", "chorus:1", "verse:1"]);
        assert_eq!(heard.slides[1], ["sing", "it", "loud"]);
        let shown = lib.song_slides(songs[0].id.clone(), Some(item.clone())).unwrap();
        assert_eq!(shown.iter().map(|s| s.starts_section).collect::<Vec<_>>(), [true, false, true]);
        assert_eq!(lib.sung_lines(songs[0].id.clone(), Some(item)).unwrap().last().unwrap().to, 9);
        assert_ne!(lib.song_slides(songs[0].id.clone(), None).unwrap().len(), 0);
    }

    #[test]
    fn a_services_own_words_are_on_its_chart_and_followed_there() {
        let chart = r#"{"version":1,"key":"G","sections":[
            {"label":"Intro","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"D"}]}]]},
            {"label":"Verse 1","stanzas":[[{"text":"Morning light is breaking","chords":[{"pos":0,"chord":"G"}]}]]},
            {"label":"Interlude","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"Em"},{"pos":4,"chord":"C"}]}]]},
            {"label":"Chorus","stanzas":[[{"text":"Sing it out","chords":[{"pos":0,"chord":"C"}]}]]}]}"#;
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let song = lib.songs().unwrap()[0].id.clone();
        let put = "INSERT OR REPLACE INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, ?2, 'G', 0)";
        lib.db.conn().lock().unwrap().execute(put, [song.as_str(), chart]).unwrap();
        let service = lib.new_service("2026-12-29".into(), 0).unwrap();
        lib.add_song_to_service(service.clone(), song.clone()).unwrap();
        let item = lib.service(service.clone()).unwrap().unwrap().items[0].clone();
        assert!(!item.own_version);
        // The chorus first and again after the verse, which gained a line.
        let own = r#"[{"section":{"type":"chorus","number":1},"lyrics":"Sing it out"},{"section":{"type":"verse","number":1},"lyrics":"Quietly we gather\nMorning light is breaking"},{"section":{"type":"chorus","number":1},"lyrics":"Sing it out"}]"#;
        setlists::set_setlist_item_slides(&lib.db, &service, &item.id, Some(own)).unwrap();
        assert!(lib.service(service).unwrap().unwrap().items[0].own_version);
        let shown = lib.song_chart(song.clone(), Some(item.id.clone()), None).unwrap().unwrap();
        let text = |s: usize, l: usize| (shown.sections[s].stanzas[0][l].lyrics.trim().to_string(), shown.sections[s].stanzas[0][l].chords.clone());
        // The intro first, and the interlude still after the verse.
        assert_eq!(shown.sections.len(), 5);
        assert_eq!(text(0, 0), ("".into(), "D".into()));
        assert_eq!(text(1, 0), ("Sing it out".into(), "C".into()));
        assert_eq!(text(2, 0), ("Quietly we gather".into(), "".into()));
        assert_eq!(text(2, 1), ("Morning light is breaking".into(), "G".into()));
        assert_eq!(shown.sections[3].stanzas[0][0].chords.split_whitespace().collect::<Vec<_>>(), ["Em", "C"]);
        assert_eq!(text(4, 0), ("Sing it out".into(), "C".into()));
        let lines = lib.sung_lines(song.clone(), Some(item.id)).unwrap();
        assert_eq!(places(&lines), [Some((1, 0, 0)), Some((2, 0, 0)), Some((2, 0, 1)), Some((4, 0, 0))]);
        // The library's own is as it was.
        assert_eq!(lib.song_chart(song, None, None).unwrap().unwrap().sections.len(), 4);
    }

    #[test]
    fn the_listener_is_sent_each_charts_chords_and_offers_come_by_name() {
        let chart = r#"{"version":1,"key":"G","sections":[{"label":"Verse 1","stanzas":[[{"text":"Morning light","chords":[{"pos":0,"chord":"G"},{"pos":3,"chord":"(Em7)"},{"pos":8,"chord":"G/B"}]}]]}]}"#;
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let songs = lib.songs().unwrap();
        let (song, plain) = (songs[0].id.clone(), songs[1].id.clone());
        lib.db.conn().lock().unwrap().execute("DELETE FROM song_charts", []).unwrap();
        let put = "INSERT INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, ?2, 'G', 0)";
        lib.db.conn().lock().unwrap().execute(put, [song.as_str(), chart]).unwrap();
        let service = lib.new_service("2026-12-29".into(), 0).unwrap();
        for id in [&song, &plain] {
            lib.add_song_to_service(service.clone(), id.clone()).unwrap();
        }
        let set = lib.practice_songs(song.clone(), Some(service)).unwrap();
        let counts = set[0].chords.clone().unwrap();
        assert_eq!((counts[14], counts[9], counts.iter().sum::<u32>()), (2, 1, 3), "G twice, Em once");
        assert_eq!(set[1].chords, None);
        assert_eq!(lib.practice_songs(song.clone(), None).unwrap()[0].chords, set[0].chords);

        // Shown in E, three down; played in C.
        let shown = lib.song_chart(song, None, Some("E".into())).unwrap().unwrap();
        assert_eq!((shown.shift, &shown.chord_counts), (-3, &counts));
        let keys = HeardKeys::new();
        let item = set[0].item_id.clone();
        keys.hear(item.clone(), 5, shown.shift, set[0].chords.clone());
        let offer = keys.offer(item.clone(), "G".into(), shown.shift, shown.chord_counts.clone());
        assert_eq!(offer, Some(KeyOffer { key: "C".into(), shift: 5 }));
        keys.answer(item.clone(), 5);
        assert_eq!(keys.offer(item, "G".into(), shown.shift, shown.chord_counts), None);
    }

    #[test]
    fn a_reworded_slide_keeps_its_own_chord_and_the_interlude_after_it() {
        let chart = r#"{"version":1,"key":"G","sections":[
            {"label":"Verse 1","stanzas":[[{"text":"Morning comes over the water","chords":[{"pos":0,"chord":"G"}]},{"text":"And still the harbour waits","chords":[{"pos":0,"chord":"C"}]}]]},
            {"label":"Interlude","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"Em"}]}]]},
            {"label":"Bridge","stanzas":[[{"text":"And we will walk the shore","chords":[{"pos":0,"chord":"Am"}]}]]}]}"#;
        let shown = |own: &str| {
            let c = shown_chart("", Some(own), chart).unwrap();
            c.sections
                .iter()
                .map(|s| (s.label.clone(), s.stanzas.iter().flatten().flat_map(|l| &l.chords).map(|c| c.chord.clone()).collect::<Vec<_>>().join(" ")))
                .collect::<Vec<_>>()
        };
        let row = |label: &str, chords: &str| (label.to_string(), chords.to_string());
        // The bridge by itself: its "And" isn't the verse's.
        let bridge = r#"[{"section":{"type":"bridge","number":1},"lyrics":"And we will walk the shore"}]"#;
        assert_eq!(shown(bridge), [row("Bridge", "Am")]);
        // The verse's last line rewritten.
        let verse = r#"[{"section":{"type":"verse","number":1},"lyrics":"Morning comes over the water\nWe gather singing here"},{"section":{"type":"bridge","number":1},"lyrics":"And we will walk the shore"}]"#;
        assert_eq!(shown(verse), [row("Verse 1", "G"), row("Interlude", "Em"), row("Bridge", "Am")]);
    }
}
