//! Church Slides' core for the phone apps (docs/roadmap/NATIVE_MOBILE.md):
//! `church_slides_core` behind an interface UniFFI turns into Swift (and
//! later Kotlin). Only what the apps need is exposed, in plain records, so
//! the core can change inside without the apps noticing.

use std::path::Path;
use std::sync::Arc;

use church_slides_core::{charts, chords, db::Db, service_list, setlists, song};

uniffi::setup_scaffolding!();

/// What went wrong, in words the app can show.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    #[error("{message}")]
    Failed { message: String },
}

impl From<anyhow::Error> for CoreError {
    fn from(e: anyhow::Error) -> Self {
        CoreError::Failed { message: format!("{e:#}") }
    }
}

/// A song in a list: enough to show and pick it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongSummary {
    pub id: String,
    pub title: String,
    pub author: Option<String>,
    pub updated_at: i64,
}

/// A song with its words.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Song {
    pub id: String,
    pub title: String,
    pub body_text: String,
    pub author: Option<String>,
    pub ccli: Option<String>,
    pub copyright: Option<String>,
    pub slide_order: Option<String>,
}

/// One slide of a song: its section and words.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongSlide {
    /// "verse 1", "chorus".
    pub section: String,
    /// verse, chorus, bridge, tag, intro, outro, pre-chorus, instrumental, other.
    pub section_kind: String,
    /// The first slide of its section.
    pub starts_section: bool,
    pub lyrics: String,
}

/// One line of a chart: chords over words, as two rows of characters for a
/// fixed-width font (chords pushed apart so they never run together).
#[derive(Debug, Clone, uniffi::Record)]
pub struct ChartLineRows {
    /// Empty when the line has no chords.
    pub chords: String,
    /// Empty for a chords-only line (an intro, a turnaround).
    pub lyrics: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ChartSectionRows {
    /// As the sheet writes it: "Verse 1", "Chorus".
    pub label: String,
    /// verse, chorus, bridge… (read from the label, for its colour).
    pub kind: String,
    pub stanzas: Vec<Vec<ChartLineRows>>,
}

/// A key a song can be moved to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct KeyChoice {
    /// Spelled as a band writes it (minor for a minor song).
    pub key: String,
    /// Semitones from the written key, the nearest way.
    pub semitones: i32,
}

/// A song's chord chart in the key it's shown in.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongChart {
    /// The key the chart is written in, if known.
    pub written_key: Option<String>,
    /// The key the chords are in as shown. None when the written key isn't
    /// known: the chords can't be moved then.
    pub shown_key: Option<String>,
    /// Keys to move to, lowest first; empty when the written key isn't known.
    pub key_choices: Vec<KeyChoice>,
    pub sections: Vec<ChartSectionRows>,
}

/// The colour family of a key (0 = C … 11 = B; a minor key takes its
/// relative major's), for the per-key colours every app uses. None if it
/// can't be read.
#[uniffi::export]
pub fn key_family(key: String) -> Option<u8> {
    chords::key_family(&key)
}

/// What a service holds, in order.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceItem {
    pub id: String,
    /// "song", "scripture" or "text".
    pub kind: String,
    /// The song's title, or the passage's reference, or the text's title.
    pub title: String,
    pub song_id: Option<String>,
    /// The key the song is played in for this service, if set.
    pub key: Option<String>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceDetail {
    pub id: String,
    pub name: String,
    pub service_date: Option<String>,
    pub items: Vec<ServiceItem>,
}

/// A service in a list.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceSummary {
    pub id: String,
    pub name: String,
    /// The day it's for, `YYYY-MM-DD`, if set.
    pub service_date: Option<String>,
    /// Its items' names, in order.
    pub item_names: Vec<String>,
    /// Beside the name: its date ("Sun 6 Dec", or the year when the name says
    /// the day), else "used 3 days ago" / "created 1 hr ago"; as on the web.
    pub date_label: Option<String>,
    /// The second line: "5 songs · A · B", or "No songs yet".
    pub items_line: String,
}

/// Services as every app lists them.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceGroups {
    /// Coming up, soonest first.
    pub upcoming: Vec<ServiceSummary>,
    /// Past, latest first.
    pub past: Vec<ServiceSummary>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn service_summary(s: setlists::SetlistRow, offset_min: i32) -> ServiceSummary {
    let date_label = service_list::row_date(&s, now_ms(), offset_min);
    let items_line = service_list::row_items(&s);
    ServiceSummary { id: s.id, name: s.name, service_date: s.service_date, item_names: s.song_titles, date_label, items_line }
}

/// One library: a SQLite file on the device (the phone's own, or an
/// organization's copy).
#[derive(uniffi::Object)]
pub struct Library {
    db: Arc<Db>,
}

#[uniffi::export]
impl Library {
    /// Open (or make) the library at `path`. A new one starts with the
    /// public-domain example hymns, as on the desktop.
    #[uniffi::constructor]
    pub fn open(path: String) -> Result<Arc<Self>, CoreError> {
        Ok(Arc::new(Self { db: Arc::new(Db::open(Path::new(&path))?) }))
    }

    pub fn songs(&self) -> Result<Vec<SongSummary>, CoreError> {
        Ok(self.db.list_songs()?.into_iter().map(summary).collect())
    }

    /// Songs whose title or words match `query`.
    pub fn search_songs(&self, query: String) -> Result<Vec<SongSummary>, CoreError> {
        Ok(self.db.search_songs(&query)?.into_iter().map(summary).collect())
    }

    pub fn song(&self, id: String) -> Result<Option<Song>, CoreError> {
        Ok(self.db.get_song(&id)?.map(|s| Song {
            id: s.id,
            title: s.title,
            body_text: s.body_text,
            author: s.author,
            ccli: s.ccli,
            copyright: s.copyright,
            slide_order: s.slide_order,
        }))
    }

    /// A song's slides, in the order its words are written.
    pub fn song_slides(&self, id: String) -> Result<Vec<SongSlide>, CoreError> {
        let Some(s) = self.db.get_song(&id)? else { return Ok(Vec::new()) };
        Ok(song::parse_song(&s.body_text)
            .slides
            .into_iter()
            .map(|sl| SongSlide {
                section: sl.section.label(),
                section_kind: sl.section.kind.name().to_string(),
                starts_section: sl.order_in_section == 0,
                lyrics: sl.lyrics,
            })
            .collect())
    }

    /// A song's chord chart, moved to `key` (a service's key) when given, or
    /// None if the song has no chart.
    pub fn song_chart(&self, id: String, key: Option<String>) -> Result<Option<SongChart>, CoreError> {
        let Some(row) = charts::get_charts(&self.db, std::slice::from_ref(&id))?.remove(&id) else { return Ok(None) };
        let Some(mut chart) = chords::parse_stored_chart(Some(&row.chart_json)) else { return Ok(None) };
        // a chart with no chords placed is only words (`chartHasChords`, as on the web)
        if !chart.sections.iter().flat_map(|s| &s.stanzas).flatten().any(|l| !l.chords.is_empty()) {
            return Ok(None);
        }
        // the key kept beside the chart, when the chart itself has none
        let written = row.original_key.clone().or_else(|| chart.key.clone());
        if chart.key.is_none() {
            chart.key = written.clone();
        }
        // Without a written key nothing can move, whatever key is asked for.
        let key = key.filter(|k| !k.trim().is_empty() && written.is_some());
        let semitones = chords::service_transpose(chart.key.as_deref(), key.as_deref());
        let shown = chords::transpose_chart(&chart, semitones, key.as_deref().or(chart.key.as_deref()));
        let key_choices = written
            .as_deref()
            .map(|w| chords::key_choices(w).into_iter().map(|(key, semitones)| KeyChoice { key, semitones }).collect())
            .unwrap_or_default();
        let sections = shown
            .sections
            .iter()
            .map(|sec| ChartSectionRows {
                label: sec.label.clone(),
                kind: song::parse_section_tag(&sec.label).kind.name().to_string(),
                stanzas: sec
                    .stanzas
                    .iter()
                    .map(|st| {
                        st.iter()
                            .map(|l| {
                                let (chords, lyrics) = chords::render_chord_rows(l);
                                ChartLineRows { chords: chords.trim_end().to_string(), lyrics }
                            })
                            .collect()
                    })
                    .collect(),
            })
            .collect();
        Ok(Some(SongChart { written_key: written, shown_key: shown.key, key_choices, sections }))
    }

    /// A service with its items, or None if it's gone.
    pub fn service(&self, id: String) -> Result<Option<ServiceDetail>, CoreError> {
        let Some(d) = setlists::get_setlist(&self.db, &id)? else { return Ok(None) };
        let items = d
            .items
            .into_iter()
            .map(|it| {
                let title = match (&it.song, &it.item.content) {
                    (Some(song), _) => song.title.clone(),
                    (None, Some(c)) => setlists::item_label(c).unwrap_or_default(),
                    (None, None) => String::new(),
                };
                ServiceItem { id: it.item.id, kind: it.item.kind, title, song_id: it.item.song_id, key: it.item.song_key }
            })
            .collect();
        Ok(Some(ServiceDetail { id: d.setlist.id, name: d.setlist.name, service_date: d.setlist.service_date, items }))
    }

    pub fn services(&self) -> Result<Vec<ServiceSummary>, CoreError> {
        Ok(setlists::list_setlists(&self.db)?.into_iter().map(|s| service_summary(s, 0)).collect())
    }

    /// Services, coming and past, as every app lists them. `today` is
    /// `YYYY-MM-DD` on this device; `utc_offset_minutes` its offset from UTC.
    pub fn services_grouped(&self, today: String, utc_offset_minutes: i32) -> Result<ServiceGroups, CoreError> {
        let (upcoming, past) = service_list::group_services(setlists::list_setlists(&self.db)?, &today, utc_offset_minutes);
        Ok(ServiceGroups {
            upcoming: upcoming.into_iter().map(|s| service_summary(s, utc_offset_minutes)).collect(),
            past: past.into_iter().map(|s| service_summary(s, utc_offset_minutes)).collect(),
        })
    }
}

fn summary(s: church_slides_core::db::SongRow) -> SongSummary {
    SongSummary { id: s.id, title: s.title, author: s.author, updated_at: s.updated_at }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_library_has_the_example_hymns_and_finds_them() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let songs = lib.songs().unwrap();
        assert!(!songs.is_empty(), "seeded with public-domain hymns");
        let first = &songs[0];
        let found = lib.search_songs(first.title.clone()).unwrap();
        assert!(found.iter().any(|s| s.id == first.id));
        assert_eq!(lib.song(first.id.clone()).unwrap().unwrap().title, first.title);
        assert!(lib.services().unwrap().is_empty());
        let slides = lib.song_slides(first.id.clone()).unwrap();
        assert!(!slides.is_empty() && slides[0].starts_section);
    }

    #[test]
    fn a_chart_comes_in_the_services_key() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let song = lib.songs().unwrap().remove(0);
        let json = r#"{"version":1,"key":"G","tempo":null,"time":null,"sections":[{"label":"Verse 1","stanzas":[[{"text":"Abide with me","chords":[{"pos":0,"chord":"G"},{"pos":6,"chord":"D/F#"}]}]]},{"label":"Chorus","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"C"}]}]]}]}"#;
        let put = |id: &str, json: &str, key: Option<&str>| {
            lib.db.conn().lock().unwrap().execute(
                "INSERT OR REPLACE INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, ?2, ?3, 0)",
                rusqlite::params![id, json, key],
            ).unwrap();
        };
        put(&song.id, json, None);
        let written = lib.song_chart(song.id.clone(), None).unwrap().unwrap();
        assert_eq!((written.written_key.as_deref(), written.shown_key.as_deref()), (Some("G"), Some("G")));
        assert_eq!(written.sections[0].stanzas[0][0].chords, "G     D/F#");
        let in_a = lib.song_chart(song.id.clone(), Some("A".into())).unwrap().unwrap();
        assert_eq!(in_a.shown_key.as_deref(), Some("A"));
        assert_eq!(in_a.sections[0].stanzas[0][0].chords, "A     E/G#");
        assert_eq!(in_a.sections[0].stanzas[0][0].lyrics, "Abide with me");
        assert_eq!((in_a.sections[1].kind.as_str(), in_a.sections[1].stanzas[0][0].chords.as_str()), ("chorus", "D"));
        assert!(lib.song_chart("nope".into(), None).unwrap().is_none());
        assert_eq!(written.key_choices.len(), 12);
        assert_eq!(key_family("Em".into()), Some(7));

        // No written key: the chords can't move, and no key is claimed.
        let unkeyed = json.replace(r#""key":"G""#, r#""key":null"#);
        put(&song.id, &unkeyed, None);
        let c = lib.song_chart(song.id.clone(), Some("A".into())).unwrap().unwrap();
        assert_eq!((c.shown_key, c.key_choices.len()), (None, 0));
        assert_eq!(c.sections[0].stanzas[0][0].chords, "G     D/F#");

        // A minor song offers minor keys; a major key name moves it to the relative minor.
        put(&song.id, &json.replace(r#""key":"G""#, r#""key":"Em""#), None);
        let c = lib.song_chart(song.id.clone(), Some("A".into())).unwrap().unwrap();
        assert!(c.key_choices.iter().any(|k| k.key == "F#m"));
        assert_eq!(c.shown_key.as_deref(), Some("F#m"));

        // A chart with no chords placed is only words.
        put(&song.id, r#"{"key":"G","sections":[{"label":"V","stanzas":[[{"text":"x","chords":[]}]]}]}"#, None);
        assert!(lib.song_chart(song.id.clone(), None).unwrap().is_none());
    }

    #[test]
    fn a_service_lists_its_items_with_their_keys() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let song = lib.songs().unwrap().remove(0);
        let id = setlists::create_setlist(&lib.db, "Sunday", Some("2026-12-06")).unwrap();
        let item = setlists::add_setlist_item(&lib.db, &id, &song.id).unwrap();
        setlists::set_setlist_item_key(&lib.db, &id, &item, Some("G")).unwrap();
        let s = lib.service(id).unwrap().unwrap();
        assert_eq!((s.name.as_str(), s.service_date.as_deref()), ("Sunday", Some("2026-12-06")));
        assert_eq!(s.items.len(), 1);
        assert_eq!((s.items[0].title.as_str(), s.items[0].key.as_deref()), (song.title.as_str(), Some("G")));
        assert!(lib.service("nope".into()).unwrap().is_none());
    }
}
