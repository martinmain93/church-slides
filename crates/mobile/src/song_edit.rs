//! The phone's song editor (docs/roadmap/NATIVE_MOBILE.md, step 2): read a
//! song and save an edit. The rules are the core's; a write is an ordinary
//! library write, so an organization's sync triggers carry it.

use church_slides_core::arrange_lyrics::arrange_pasted_lyrics as arrange_in_core;
use church_slides_core::song_edit::{self, EditableSong as CoreSong};

use crate::{CoreError, Library};

/// A song as the editor reads and writes it. `id` is none for a new song.
/// Empty credits and order mean none. `chart_json` is the chart's original
/// text, even when it isn't a chart this version understands; none means the
/// song has no chart.
#[derive(Debug, Clone, uniffi::Record)]
pub struct EditableSong {
    pub id: Option<String>,
    pub title: String,
    pub body_text: String,
    pub slide_order: String,
    pub author: String,
    pub copyright: String,
    pub ccli: String,
    pub chart_json: Option<String>,
}

fn to_core(s: EditableSong) -> CoreSong {
    CoreSong {
        id: s.id,
        title: s.title,
        body_text: s.body_text,
        slide_order: s.slide_order,
        author: s.author,
        copyright: s.copyright,
        ccli: s.ccli,
        chart_json: s.chart_json,
    }
}

fn from_core(s: CoreSong) -> EditableSong {
    EditableSong {
        id: s.id,
        title: s.title,
        body_text: s.body_text,
        slide_order: s.slide_order,
        author: s.author,
        copyright: s.copyright,
        ccli: s.ccli,
        chart_json: s.chart_json,
    }
}

#[uniffi::export]
impl Library {
    /// The song for the editor. An error if it isn't there.
    pub fn editable_song(&self, id: String) -> Result<EditableSong, CoreError> {
        Ok(from_core(song_edit::editable_song(&self.db, &id)?))
    }

    /// Save an edit. `original` is the song as the editor opened it (an empty
    /// song for a new one); `draft` is what's there now. A new song
    /// (`draft.id` none) needs a title or some words. Returns the song's id.
    ///
    /// Only fields that differ from `original` are written, so a change
    /// another device made to a field left alone here stays. A field both
    /// changed is refused and nothing is written. The chart is saved with the
    /// words, or left as it is when `chart_json` didn't change; none deletes it.
    pub fn save_edited_song(
        &self,
        original: EditableSong,
        draft: EditableSong,
    ) -> Result<String, CoreError> {
        Ok(song_edit::save_edited_song(
            &self.db,
            &to_core(original),
            &to_core(draft),
        )?)
    }
}

/// Lyrics pasted into a new song: slides, and a chorus or bridge when the lines show one.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ArrangedLyrics {
    pub body: String,
    pub slide_order: String,
    pub changed: bool,
}

#[uniffi::export]
pub fn arrange_pasted_lyrics(text: String) -> ArrangedLyrics {
    let arranged = arrange_in_core(&text);
    ArrangedLyrics {
        body: arranged.body,
        slide_order: arranged.slide_order,
        changed: arranged.changed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank() -> EditableSong {
        EditableSong {
            id: None,
            title: String::new(),
            body_text: String::new(),
            slide_order: String::new(),
            author: String::new(),
            copyright: String::new(),
            ccli: String::new(),
            chart_json: None,
        }
    }

    #[test]
    fn saving_a_song_exposes_its_raw_chart_and_sung_order() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let err = lib.save_edited_song(blank(), blank()).unwrap_err();
        assert!(err.to_string().contains("title or some words"), "{err}");

        let mut draft = blank();
        draft.title = "Amazing Grace".into();
        draft.body_text = "[Verse 1]\nAmazing grace\n\n[Chorus]\nHow sweet the sound\n".into();
        draft.slide_order = "C, V1".into();
        let id = lib.save_edited_song(blank(), draft).unwrap();
        let slides = lib.song_slides(id.clone(), None).unwrap();
        let shown: Vec<_> = slides
            .iter()
            .map(|s| {
                (
                    s.section.as_str(),
                    s.section_kind.as_str(),
                    s.starts_section,
                    s.lyrics.as_str(),
                )
            })
            .collect();
        assert_eq!(
            shown,
            [
                ("chorus", "chorus", true, "How sweet the sound"),
                ("verse 1", "verse", true, "Amazing grace"),
            ]
        );

        let original = lib.editable_song(id.clone()).unwrap();
        let mut with_chart = original.clone();
        with_chart.chart_json = Some("{not-json".into());
        lib.save_edited_song(original, with_chart).unwrap();
        assert_eq!(
            lib.editable_song(id.clone()).unwrap().chart_json.as_deref(),
            Some("{not-json")
        );

        let original = lib.editable_song(id.clone()).unwrap();
        lib.db
            .conn()
            .lock()
            .unwrap()
            .execute("UPDATE songs SET title = 'Theirs' WHERE id = ?1", [&id])
            .unwrap();
        let mut mine = original.clone();
        mine.title = "Mine".into();
        let err = lib.save_edited_song(original, mine).unwrap_err();
        assert!(err.to_string().contains("another device"), "{err}");
        assert_eq!(lib.editable_song(id).unwrap().title, "Theirs");
        assert!(lib.editable_song("song_missing".into()).is_err());
    }
}
