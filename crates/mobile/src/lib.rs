//! Church Slides' core for the phone apps (docs/roadmap/NATIVE_MOBILE.md):
//! `church_slides_core` behind an interface UniFFI turns into Swift (and
//! later Kotlin). Only what the apps need is exposed, in plain records, so
//! the core can change inside without the apps noticing.

use std::path::Path;
use std::sync::Arc;

use church_slides_core::{db::Db, setlists};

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

/// A service in a list.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceSummary {
    pub id: String,
    pub name: String,
    /// The day it's for, `YYYY-MM-DD`, if set.
    pub service_date: Option<String>,
    /// Its items' names, in order.
    pub item_names: Vec<String>,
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

    pub fn services(&self) -> Result<Vec<ServiceSummary>, CoreError> {
        Ok(setlists::list_setlists(&self.db)?
            .into_iter()
            .map(|s| ServiceSummary { id: s.id, name: s.name, service_date: s.service_date, item_names: s.song_titles })
            .collect())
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
    }
}
