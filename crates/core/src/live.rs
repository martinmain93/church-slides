//! Following a service live: the room's messages (docs/server-protocol,
//! "Live set"; shapes in `src/lib/band/protocol.ts`) read into what a phone
//! shows. The connection itself is the app's; it hands each text frame to
//! `LiveRoom::receive`.

use serde::Deserialize;
use serde_json::Value;

use crate::chords::{self, ChordChart};
use crate::song::{parse_section_tag, Section, SectionType};

#[derive(Debug, Clone, Deserialize)]
struct WireSlide {
    section: WireSection,
    lyrics: String,
}

#[derive(Debug, Clone, Deserialize)]
struct WireSection {
    #[serde(rename = "type")]
    kind: String,
    number: u32,
}

#[derive(Debug, Clone)]
pub struct LiveSong {
    pub item_id: String,
    pub title: String,
    pub author: Option<String>,
    pub slides: Vec<(Section, String)>,
    pub chart: Option<ChordChart>,
    /// Semitones the band moves the song from its written key.
    pub transpose: i32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LivePosition {
    pub item_idx: usize,
    pub slide_idx: usize,
    pub item_id: Option<String>,
    /// "none", "black" or "white".
    pub blank: String,
}

/// What the room has said: the set, the slide, or that nothing is live.
#[derive(Debug, Clone, Default)]
pub struct LiveRoom {
    pub name: Option<String>,
    pub songs: Vec<LiveSong>,
    pub position: Option<LivePosition>,
    /// No service is live (or it ended).
    pub idle: bool,
}

fn section_kind(name: &str) -> SectionType {
    parse_section_tag(name).kind
}

fn song_from(v: &Value) -> Option<LiveSong> {
    let slides: Vec<WireSlide> = serde_json::from_value(v.get("slides")?.clone()).ok()?;
    let chart = v.get("chart").filter(|c| !c.is_null()).and_then(|c| chords::parse_stored_chart(Some(&c.to_string())));
    Some(LiveSong {
        item_id: v.get("itemId")?.as_str()?.to_string(),
        title: v.get("title").and_then(Value::as_str).unwrap_or_default().to_string(),
        author: v.get("author").and_then(Value::as_str).map(str::to_string),
        slides: slides
            .into_iter()
            .map(|s| (Section { kind: section_kind(&s.section.kind), number: s.section.number.max(1) }, s.lyrics))
            .collect(),
        chart,
        transpose: v.get("transpose").and_then(Value::as_f64).map_or(0, |t| t.round() as i32),
    })
}

impl LiveRoom {
    /// Read one text frame from the room. True when what's shown changed.
    pub fn receive(&mut self, text: &str) -> bool {
        let Ok(msg) = serde_json::from_str::<Value>(text) else { return false };
        match msg.get("type").and_then(Value::as_str) {
            Some("setlist") => {
                let data = &msg["data"];
                self.name = data.get("name").and_then(Value::as_str).map(str::to_string);
                self.songs = data.get("songs").and_then(Value::as_array).map(|s| s.iter().filter_map(song_from).collect()).unwrap_or_default();
                self.idle = false;
                true
            }
            Some("position") => {
                let d = &msg["data"];
                let position = LivePosition {
                    item_idx: d.get("itemIdx").and_then(Value::as_u64).unwrap_or(0) as usize,
                    slide_idx: d.get("slideIdx").and_then(Value::as_u64).unwrap_or(0) as usize,
                    item_id: d.get("itemId").and_then(Value::as_str).map(str::to_string),
                    blank: d.get("blankMode").and_then(Value::as_str).unwrap_or("none").to_string(),
                };
                let changed = self.position.as_ref() != Some(&position) || self.idle;
                self.position = Some(position);
                self.idle = false;
                changed
            }
            Some("idle") | Some("close") => {
                let changed = !self.idle;
                *self = LiveRoom { idle: true, ..Default::default() };
                changed
            }
            _ => false,
        }
    }

    /// The song the band is on: by its id when the set was reordered.
    pub fn current_song(&self) -> Option<(usize, &LiveSong)> {
        let p = self.position.as_ref()?;
        if let Some(id) = &p.item_id {
            if let Some(found) = self.songs.iter().enumerate().find(|(_, s)| &s.item_id == id) {
                return Some(found);
            }
        }
        self.songs.get(p.item_idx).map(|s| (p.item_idx, s))
    }
}

/// A song's chart in the key the band plays it in, and the key's name.
pub fn chart_in_band_key(song: &LiveSong) -> Option<(ChordChart, Option<String>)> {
    let chart = song.chart.as_ref()?;
    let key = chart.key.as_deref().map(|k| chords::transpose_key(k, song.transpose));
    Some((chords::transpose_chart(chart, song.transpose, key.as_deref()), key))
}

/// Which of a chart's sections a slide's section is: the same kind and number
/// ("Verse 2" for verse 2), else the first of its kind, else none.
pub fn chart_section_for(chart: &ChordChart, section: Section) -> Option<usize> {
    let parsed: Vec<Section> = chart.sections.iter().map(|s| parse_section_tag(&s.label)).collect();
    parsed.iter().position(|s| *s == section).or_else(|| parsed.iter().position(|s| s.kind == section.kind))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn set() -> String {
        json!({ "type": "setlist", "data": { "setlistId": "s1", "name": "Sunday", "canAddSongs": false, "songs": [
            { "itemId": "i1", "songId": "a", "title": "Abide With Me", "author": "H. F. Lyte", "transpose": 2,
              "slides": [ { "section": { "type": "other", "number": 1 }, "lyrics": "" },
                          { "section": { "type": "verse", "number": 1 }, "lyrics": "Abide with me" },
                          { "section": { "type": "chorus", "number": 1 }, "lyrics": "Fast falls" } ],
              "chart": { "version": 1, "key": "G", "tempo": null, "time": null, "sections": [
                  { "label": "Verse 1", "stanzas": [[ { "text": "Abide with me", "chords": [ { "pos": 0, "chord": "G" } ] } ]] },
                  { "label": "Chorus", "stanzas": [[ { "text": "Fast falls", "chords": [ { "pos": 0, "chord": "D/F#" } ] } ]] } ] } },
            { "itemId": "i2", "songId": "b", "title": "Be Thou My Vision", "author": null, "transpose": 0,
              "slides": [ { "section": { "type": "verse", "number": 1 }, "lyrics": "Be thou my vision" } ], "chart": null } ] } })
        .to_string()
    }

    #[test]
    fn follows_the_set_and_the_slide() {
        let mut room = LiveRoom::default();
        assert!(room.receive(&set()));
        assert!(room.current_song().is_none(), "no position yet");
        assert!(room.receive(r#"{"type":"position","data":{"itemIdx":0,"slideIdx":2,"itemId":"i1","blankMode":"none"}}"#));
        assert!(!room.receive(r#"{"type":"position","data":{"itemIdx":0,"slideIdx":2,"itemId":"i1","blankMode":"none"}}"#), "nothing new");
        let (_, song) = room.current_song().unwrap();
        assert_eq!(song.title, "Abide With Me");
        assert_eq!(song.slides[2].0, Section { kind: SectionType::Chorus, number: 1 });

        let (chart, key) = chart_in_band_key(song).unwrap();
        assert_eq!(key.as_deref(), Some("A"));
        assert_eq!(chart.sections[1].stanzas[0][0].chords[0].chord, "E/G#");
        assert_eq!(chart_section_for(&chart, song.slides[2].0), Some(1));
        assert_eq!(chart_section_for(&chart, Section { kind: SectionType::Verse, number: 3 }), Some(0), "first verse when there's no third");

        // Reordered: the item id wins over the index.
        assert!(room.receive(r#"{"type":"position","data":{"itemIdx":0,"slideIdx":0,"itemId":"i2","blankMode":"black"}}"#));
        assert_eq!(room.current_song().unwrap().1.title, "Be Thou My Vision");
        assert_eq!(room.position.as_ref().unwrap().blank, "black");

        assert!(room.receive(r#"{"type":"idle"}"#));
        assert!(room.idle && room.songs.is_empty() && room.current_song().is_none());
        assert!(!room.receive("pong"));
        assert!(!room.receive(r#"{"type":"lan","data":{}}"#));
    }
}
