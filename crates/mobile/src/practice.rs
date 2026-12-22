//! Listen, on the phone's practice chart (docs/roadmap/PRACTICE_LISTENING.md):
//! where to connect, the songs' words as the listener counts them, and where
//! each of those words is on the chart shown.

use church_slides_core::{account, charts, chord_edit, chords, live, setlists, song, song_edit_order};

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
                for it in d.items {
                    if let Some(s) = it.song {
                        let slides = song_edit_order::sung_slides(&s.body_text, s.slide_order.as_deref(), it.item.slides_override.as_deref());
                        out.push(practice_song(it.item.id, s.id, s.title, slides));
                    }
                }
            }
            None => {
                if let Some(s) = self.db.get_song(&song_id)? {
                    let slides = song_edit_order::resolve_slides(&s.body_text, s.slide_order.as_deref());
                    out.push(practice_song(s.id.clone(), s.id, s.title, slides));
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
        // The chart as `song_chart` shows it: on the song's own words.
        let chart = stored.and_then(|row| {
            let redrawn = chord_edit::chart_on_words(&s.body_text, Some(&row.chart_json));
            chords::parse_stored_chart(Some(redrawn.as_deref().unwrap_or(&row.chart_json)))
        });
        let slides = song_edit_order::sung_slides(&s.body_text, s.slide_order.as_deref(), self.own_slides(item_id)?.as_deref());
        Ok(sung_lines(&slides, chart.as_ref()))
    }
}

impl Library {
    /// The slides a service gave this item, as stored.
    pub(crate) fn own_slides(&self, item_id: Option<String>) -> Result<Option<String>, CoreError> {
        Ok(match item_id {
            Some(id) => setlists::slides_override(&self.db, &id)?,
            None => None,
        })
    }
}

fn practice_song(item_id: String, song_id: String, title: String, slides: Vec<OrderedSlide>) -> PracticeSong {
    PracticeSong {
        item_id,
        song_id,
        title,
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
        let song = practice_song("i".into(), "s".into(), "T".into(), song_edit_order::resolve_slides(BODY, Some("V1, C, V2, C")));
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
}
