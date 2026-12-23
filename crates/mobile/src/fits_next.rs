//! "Fits next" on the phone: a few library songs that would follow another
//! well (`fits_next` in the core), after a song practised on its own and when
//! adding to a service.

use std::collections::HashSet;

use church_slides_core::{fits_next, setlists};

use crate::{CoreError, Library, SongSummary};

/// How many are suggested.
const SUGGESTIONS: usize = 3;

/// A song that would sit well next.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongFit {
    /// As in a list, with the key it would be played in: its own, or the one
    /// it's moved to.
    pub song: SongSummary,
    /// "Same key, similar tempo".
    pub reason: String,
    /// It would be played in another key than it's written in.
    pub moved: bool,
}

#[uniffi::export]
impl Library {
    /// What would follow a song well, played in `key` (None: as written).
    pub fn fits_after_song(&self, song_id: String, key: Option<String>) -> Result<Vec<SongFit>, CoreError> {
        let leave_out = HashSet::from([song_id.clone()]);
        self.fits_after(&song_id, key, leave_out)
    }

    /// What would follow a service's last song well, in its key that day.
    pub fn fits_after_service(&self, service_id: String) -> Result<Vec<SongFit>, CoreError> {
        let Some(service) = setlists::get_setlist(&self.db, &service_id)? else {
            return Ok(Vec::new());
        };
        let songs: Vec<_> = service
            .items
            .into_iter()
            .filter_map(|it| Some((it.item.song_id?, it.item.song_key)))
            .collect();
        let Some((last, key)) = songs.last().cloned() else {
            return Ok(Vec::new());
        };
        self.fits_after(&last, key, songs.into_iter().map(|(id, _)| id).collect())
    }
}

impl Library {
    fn fits_after(&self, song_id: &str, key: Option<String>, leave_out: HashSet<String>) -> Result<Vec<SongFit>, CoreError> {
        let library = fits_next::fit_songs(&self.db)?;
        let Some(mut now) = library.iter().find(|s| s.id == song_id).map(|s| s.meta.clone()) else {
            return Ok(Vec::new());
        };
        now.key = key.or(now.key);
        let fits = fits_next::fits_after(&now, &library, &leave_out, SUGGESTIONS);
        let mut songs = Vec::new();
        for fit in &fits {
            songs.extend(self.db.get_song(&fit.song_id)?.map(crate::summary));
        }
        Ok(self
            .with_keys(songs)
            .into_iter()
            .zip(fits)
            .map(|(mut song, fit)| {
                song.key = fit.key;
                SongFit { song, reason: fit.reason, moved: fit.semitones != 0 }
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggests_after_a_song_and_after_a_services_last_one() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let ids: Vec<String> = lib.songs().unwrap().into_iter().map(|s| s.id).collect();
        assert!(ids.len() >= 4);
        {
            let conn = lib.db.conn().lock().unwrap();
            conn.execute("DELETE FROM song_charts", []).unwrap();
            for (id, key, tempo) in [(&ids[0], "G", 72), (&ids[1], "G", 74), (&ids[2], "A", 72)] {
                let chart = format!(
                    r#"{{"version":1,"key":"{key}","tempo":{tempo},"time":"4/4","sections":[{{"label":"V","stanzas":[[{{"text":"La","chords":[{{"pos":0,"chord":"{key}"}}]}}]]}}]}}"#
                );
                conn.execute(
                    "INSERT INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, ?2, ?3, 0)",
                    [id.as_str(), chart.as_str(), key],
                )
                .unwrap();
            }
        }
        let said = |fits: Vec<SongFit>| fits.into_iter().map(|f| (f.song.id, f.song.key.unwrap(), f.reason, f.moved)).collect::<Vec<_>>();
        let row = |id: &str, key: &str, reason: &str, moved: bool| (id.to_string(), key.to_string(), reason.to_string(), moved);
        assert_eq!(
            said(lib.fits_after_song(ids[0].clone(), None).unwrap()),
            [
                row(&ids[1], "G", "Same key, same tempo, also 4/4", false),
                row(&ids[2], "G", "Play in G (-2), same tempo, also 4/4", true),
            ]
        );
        // Played in A, the one written in A comes first, as it is.
        assert_eq!(lib.fits_after_song(ids[0].clone(), Some("A".into())).unwrap()[0].song.id, ids[2]);
        // Nothing to go on, nothing to say.
        assert!(lib.fits_after_song(ids[3].clone(), None).unwrap().is_empty());

        let service = lib.new_service("2026-12-29".into(), 0).unwrap();
        assert!(lib.fits_after_service(service.clone()).unwrap().is_empty());
        lib.add_song_to_service(service.clone(), ids[1].clone()).unwrap();
        let item = lib.add_song_to_service(service.clone(), ids[0].clone()).unwrap();
        lib.add_text(service.clone(), "Notices".into()).unwrap();
        lib.set_service_key(service.clone(), item, Some("B".into())).unwrap();
        // After the last song (not the text slide), in that day's key,
        // without the songs already in.
        assert_eq!(
            said(lib.fits_after_service(service).unwrap()),
            [row(&ids[2], "B", "Play in B (+2), same tempo, also 4/4", true)]
        );
    }
}
