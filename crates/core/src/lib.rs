//! Church Slides' shared core: what every app does the same way, with no
//! interface or platform in it. The desktop app uses it directly; the phone
//! apps through generated bindings (docs/roadmap/NATIVE_MOBILE.md).
//!
//! - `db`: the library database (one SQLite file per library) and its
//!   migrations.
//! - songs and services: `setlists`, `services`, `charts`, `references`,
//!   `scriptures`, `library_look`, `seed_hymns`.
//! - `account`: signing in to a server (OAuth with PKCE) and calling its API;
//!   each app does the browser step and keeps the refresh token safe.
//! - `library_sync`: records and sync with an organization's server.

pub mod account;
pub mod arrange_lyrics;
pub mod band_link;
pub mod bible_books;
pub mod charts;
pub mod chord_edit;
pub mod chord_palette;
pub mod chords;
pub mod db;
pub mod feedback;
pub mod fits_next;
pub mod heard_keys;
pub mod library_look;
pub mod library_sync;
pub mod live;
pub mod peer;
pub mod plan_edit;
pub mod references;
pub mod roles;
pub mod scriptures;
pub mod seed_hymns;
pub mod service_copy;
pub mod service_items;
pub mod service_list;
pub mod services;
pub mod setlists;
pub mod song;
pub mod song_edit;
pub mod song_edit_order;
pub mod song_copies;
pub mod song_keys;
