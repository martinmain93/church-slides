//! Church Slides' shared core: what every app does the same way, with no
//! interface or platform in it. The desktop app uses it directly; the phone
//! apps through generated bindings (docs/roadmap/NATIVE_MOBILE.md).
//!
//! - `db`: the library database (one SQLite file per library) and its
//!   migrations.
//! - songs and services: `setlists`, `services`, `charts`, `references`,
//!   `scriptures`, `library_look`, `seed_hymns`.
//! - `library_sync`: records and sync with an organization's server.

pub mod charts;
pub mod chords;
pub mod db;
pub mod library_look;
pub mod library_sync;
pub mod references;
pub mod scriptures;
pub mod seed_hymns;
pub mod service_list;
pub mod services;
pub mod setlists;
pub mod song;
