//! Planning on the phone (docs/roadmap/NATIVE_MOBILE.md, step 2): making
//! and changing services in the open library. The rules are the core's (the
//! same as every app's); writes to an organization's library are synced by
//! its triggers like any other change.

use church_slides_core::bible_books::{self, CheckedReference};
use church_slides_core::{plan_edit, roles, service_copy, service_items, service_list, setlists, song_keys};

use crate::{CoreError, Library};

/// What the person may change in the open library.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Permissions {
    pub edit_songs: bool,
    pub edit_services: bool,
}

/// What a role may change; None for this device's own library (everything).
#[uniffi::export]
pub fn permissions_for(role: Option<String>) -> Permissions {
    let p = role.as_deref().map_or(roles::ALL, roles::role_permissions);
    Permissions {
        edit_songs: p.edit_songs,
        edit_services: p.edit_services,
    }
}

/// A typed Bible reference, tidied ("ps 23" -> "Psalm 23"), or what's
/// wrong with it in one line. One of the two is set.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ReferenceCheck {
    pub reference: Option<String>,
    pub problem: Option<String>,
}

#[uniffi::export]
pub fn check_reference(typed: String) -> ReferenceCheck {
    match bible_books::check_reference(&typed) {
        CheckedReference::Reference(r) => ReferenceCheck {
            reference: Some(r),
            problem: None,
        },
        CheckedReference::Problem(p) => ReferenceCheck {
            reference: None,
            problem: Some(p),
        },
    }
}

/// A reading saved to the library (a creed, a liturgy): added to a service
/// as a text item.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Reading {
    pub id: String,
    pub title: String,
    pub first_line: Option<String>,
    pub in_service: bool,
}

fn failed(message: &str) -> CoreError {
    CoreError::Failed {
        message: message.into(),
    }
}

fn text_item_row(
    db: &std::sync::Arc<church_slides_core::db::Db>,
    service_id: &str,
    item_id: &str,
) -> Result<setlists::SetlistItemRow, CoreError> {
    let detail = setlists::get_setlist(db, service_id)?.ok_or_else(|| failed("This service was deleted."))?;
    let found = detail
        .items
        .into_iter()
        .find(|i| i.item.id == item_id)
        .ok_or_else(|| failed("That isn't in this service."))?;
    if found.item.kind != "text" {
        return Err(failed("That isn't a text slide."));
    }
    Ok(found.item)
}

/// A service item taken out, kept so Undo can put that same row back.
#[derive(Debug, Clone, uniffi::Record)]
pub struct HeldServiceItem {
    pub id: String,
    pub kind: String,
    pub song_id: Option<String>,
    pub slides_override: Option<String>,
    pub content: Option<String>,
    pub look: Option<String>,
    pub song_key: Option<String>,
}

fn held_from(item: setlists::HeldItem) -> HeldServiceItem {
    HeldServiceItem {
        id: item.id,
        kind: item.kind,
        song_id: item.song_id,
        slides_override: item.slides_override,
        content: item.content,
        look: item.look,
        song_key: item.song_key,
    }
}

fn held_to(item: &HeldServiceItem) -> setlists::HeldItem {
    setlists::HeldItem {
        id: item.id.clone(),
        kind: item.kind.clone(),
        song_id: item.song_id.clone(),
        slides_override: item.slides_override.clone(),
        content: item.content.clone(),
        look: item.look.clone(),
        song_key: item.song_key.clone(),
    }
}

#[uniffi::export]
impl Library {
    /// A new service on the first free Sunday from `today`, named after it.
    /// Its id.
    pub fn new_service(&self, today: String, utc_offset_minutes: i32) -> Result<String, CoreError> {
        let existing = setlists::list_setlists(&self.db)?;
        let (name, date) = service_list::new_service(&existing, &today, utc_offset_minutes);
        Ok(setlists::create_setlist(&self.db, &name, Some(&date))?)
    }

    /// A copy of the last service that has anything in it (today's, else the
    /// latest past one) for the week after it. An empty draft isn't copied.
    /// The name and the day still account for every service. None when
    /// there's none to copy. Its id.
    pub fn copy_last_service(
        &self,
        today: String,
        utc_offset_minutes: i32,
    ) -> Result<Option<String>, CoreError> {
        let existing = setlists::list_setlists(&self.db)?;
        let Some(source) = service_copy::copy_source(&existing, &today, utc_offset_minutes) else {
            return Ok(None);
        };
        let (name, date) =
            service_list::copied_service(&source, &existing, &today, utc_offset_minutes);
        Ok(Some(setlists::duplicate_setlist(
            &self.db,
            &source.id,
            &name,
            Some(&date),
        )?))
    }

    /// The service the "Copy last service" button would copy, by name.
    /// Empty drafts aren't offered.
    pub fn last_service_name(
        &self,
        today: String,
        utc_offset_minutes: i32,
    ) -> Result<Option<String>, CoreError> {
        let existing = setlists::list_setlists(&self.db)?;
        Ok(
            service_copy::copy_source(&existing, &today, utc_offset_minutes)
                .map(|service| service.name),
        )
    }

    /// Delete a service this phone just created, and only if it is still that
    /// empty draft: same name, same day, nothing added. False when it isn't.
    pub fn delete_unchanged_service(
        &self,
        id: String,
        name: String,
        date: String,
    ) -> Result<bool, CoreError> {
        Ok(setlists::delete_setlist_if_unchanged(
            &self.db, &id, &name, &date,
        )?)
    }

    pub fn rename_service(&self, id: String, name: String) -> Result<(), CoreError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(failed("A service needs a name."));
        }
        Ok(setlists::update_setlist_name(&self.db, &id, name)?)
    }

    /// Change the day (`YYYY-MM-DD`): a name that's a date follows it.
    pub fn set_service_date(&self, id: String, date: String) -> Result<(), CoreError> {
        Ok(setlists::reschedule_setlist(&self.db, &id, &date)?)
    }

    pub fn delete_service(&self, id: String) -> Result<(), CoreError> {
        Ok(setlists::delete_setlist(&self.db, &id)?)
    }

    /// Add a song at the end of a service. The new item's id.
    pub fn add_song_to_service(
        &self,
        service_id: String,
        song_id: String,
    ) -> Result<String, CoreError> {
        Ok(setlists::add_setlist_item(&self.db, &service_id, &song_id)?)
    }

    pub fn remove_from_service(
        &self,
        service_id: String,
        item_id: String,
    ) -> Result<(), CoreError> {
        Ok(setlists::remove_setlist_item(
            &self.db,
            &service_id,
            &item_id,
        )?)
    }

    /// Remove these items and hand them back for Undo, in service order.
    /// Slides, words, look and key come with each one. All of them, or none.
    pub fn take_service_items(
        &self,
        service_id: String,
        item_ids: Vec<String>,
    ) -> Result<Vec<HeldServiceItem>, CoreError> {
        Ok(
            setlists::take_setlist_items(&self.db, &service_id, &item_ids)?
                .into_iter()
                .map(held_from)
                .collect(),
        )
    }

    /// Put Undo's items back with the same ids, beside the neighbours that
    /// are still there. `before` is the id order from before the removal.
    pub fn restore_service_items(
        &self,
        service_id: String,
        items: Vec<HeldServiceItem>,
        before: Vec<String>,
    ) -> Result<(), CoreError> {
        let held: Vec<setlists::HeldItem> = items.iter().map(held_to).collect();
        Ok(setlists::restore_setlist_items(
            &self.db,
            &service_id,
            &held,
            &before,
        )?)
    }

    /// Put a service's items in this order (every item's id, once).
    pub fn reorder_service(
        &self,
        service_id: String,
        item_ids: Vec<String>,
    ) -> Result<(), CoreError> {
        Ok(setlists::reorder_setlist(&self.db, &service_id, &item_ids)?)
    }

    /// Add a Bible passage at the end of a service, by the reference typed;
    /// the slides computer fills in its verses. The new item's id, or the
    /// problem with the reference.
    pub fn add_passage(&self, service_id: String, typed: String) -> Result<String, CoreError> {
        match bible_books::check_reference(&typed) {
            CheckedReference::Reference(r) => {
                let content = service_items::scripture_item(&r);
                Ok(setlists::add_service_item(
                    &self.db,
                    &service_id,
                    "scripture",
                    &content,
                    None,
                    None,
                )?)
            }
            CheckedReference::Problem(p) => Err(failed(&p)),
        }
    }

    /// Add a text slide at the end of a service: its title as the slide.
    /// The first letter is a capital, so a slide reads "Notices".
    pub fn add_text(&self, service_id: String, title: String) -> Result<String, CoreError> {
        let title = plan_edit::sentence_case(&title);
        let (content, slides) = service_items::text_item(&title, None);
        Ok(setlists::add_service_item(
            &self.db,
            &service_id,
            "text",
            &content,
            Some(&slides),
            None,
        )?)
    }

    /// The library's saved readings whose title or words hold `query`.
    pub fn readings(&self, service_id: String, query: String) -> Result<Vec<Reading>, CoreError> {
        let q = query.trim().to_lowercase();
        // A saved reading lands as a snapshot, not an id. A one-line text
        // slide with the same title is not the reading.
        let conn = self.db.conn().lock().unwrap();
        let mut stmt = conn.prepare("SELECT content,slides_override FROM setlist_items WHERE setlist_id=?1 AND kind='text'")
            .map_err(anyhow::Error::from)?;
        let mut in_set = std::collections::HashMap::<String, Vec<serde_json::Value>>::new();
        for row in stmt
            .query_map([service_id], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                ))
            })
            .map_err(anyhow::Error::from)?
        {
            let (content, slides) = row.map_err(anyhow::Error::from)?;
            if let (Some(title), Some(slides)) = (
                content.as_deref().and_then(setlists::item_label),
                slides.and_then(|s| serde_json::from_str(&s).ok()),
            ) {
                in_set.entry(title).or_default().push(slides);
            }
        }
        drop(stmt);
        drop(conn);
        Ok(setlists::list_readings(&self.db)?
            .into_iter()
            .filter(|r| {
                q.is_empty()
                    || r.title.to_lowercase().contains(&q)
                    || r.body_text.to_lowercase().contains(&q)
            })
            .map(|r| {
                let in_service = in_set.get(&r.title).is_some_and(|copies| {
                    let (_, slides) = service_items::text_item(&r.title, Some(&r.body_text));
                    serde_json::from_str(&slides).is_ok_and(|value| copies.contains(&value))
                });
                Reading {
                    first_line: crate::first_line(&r.body_text),
                    id: r.id,
                    title: r.title,
                    in_service,
                }
            })
            .collect())
    }

    /// Add a saved reading at the end of a service, as a text item.
    pub fn add_reading(&self, service_id: String, reading_id: String) -> Result<String, CoreError> {
        let Some(r) = setlists::list_readings(&self.db)?
            .into_iter()
            .find(|r| r.id == reading_id)
        else {
            return Err(failed("This reading was deleted."));
        };
        let (content, slides) = service_items::text_item(&r.title, Some(&r.body_text));
        Ok(setlists::add_service_item(
            &self.db,
            &service_id,
            "text",
            &content,
            Some(&slides),
            None,
        )?)
    }

    /// The words of a text slide: its slides, one block apart. Empty when it
    /// has none.
    pub fn text_words(&self, service_id: String, item_id: String) -> Result<String, CoreError> {
        let item = text_item_row(&self.db, &service_id, &item_id)?;
        Ok(item
            .slides_override
            .as_deref()
            .map(service_items::text_slide_words)
            .unwrap_or_default())
    }

    /// Change a text slide's name and words. A blank line starts a new slide.
    /// With no words, the name is the slide.
    pub fn update_text_item(
        &self,
        service_id: String,
        item_id: String,
        title: String,
        words: String,
    ) -> Result<(), CoreError> {
        let _ = text_item_row(&self.db, &service_id, &item_id)?;
        let words = words.trim();
        let title = match plan_edit::sentence_case(&title) {
            t if t.is_empty() => words.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("Text").to_string(),
            t => t,
        };
        let (content, slides) = if words.is_empty() || words == title {
            service_items::text_item(&title, None)
        } else {
            service_items::text_item(&title, Some(words))
        };
        setlists::set_setlist_item_content(&self.db, &service_id, &item_id, &content)?;
        setlists::set_setlist_item_slides(&self.db, &service_id, &item_id, Some(&slides))?;
        Ok(())
    }

    /// Change a passage's reference. The slides computer fills in the new
    /// verses; a passage it had already filled is looked up again.
    pub fn update_passage(
        &self,
        service_id: String,
        item_id: String,
        typed: String,
    ) -> Result<(), CoreError> {
        let detail = setlists::get_setlist(&self.db, &service_id)?.ok_or_else(|| failed("This service was deleted."))?;
        let item = detail
            .items
            .iter()
            .find(|i| i.item.id == item_id)
            .ok_or_else(|| failed("That isn't in this service."))?;
        if item.item.kind != "scripture" {
            return Err(failed("That isn't a passage."));
        }
        let reference = match bible_books::check_reference(&typed) {
            CheckedReference::Reference(reference) => reference,
            CheckedReference::Problem(problem) => return Err(failed(&problem)),
        };
        let content = service_items::scripture_item(&reference);
        setlists::set_setlist_item_content(&self.db, &service_id, &item_id, &content)?;
        setlists::set_setlist_item_slides(&self.db, &service_id, &item_id, None)?;
        Ok(())
    }

    /// A song's usual key, the keys it's been played in, and its keys that
    /// work (docs/roadmap/SONG_KEYS.md).
    pub fn song_keys(&self, song_id: String) -> Result<SongKeyInfo, CoreError> {
        let k = song_keys::song_keys(&self.db, &song_id)?;
        Ok(SongKeyInfo {
            usual_key: k.usual_key,
            played: k
                .played
                .into_iter()
                .map(|p| PlayedKeyInfo { key: p.key, count: p.count, last_at: p.last_at })
                .collect(),
            key_range: k.key_range,
            written_key: k.written_key,
        })
    }

    /// Set (or clear, with None) a song's keys that work: "G-Bb", or "A".
    pub fn set_key_range(&self, song_id: String, range: Option<String>) -> Result<(), CoreError> {
        Ok(song_keys::set_key_range(&self.db, &song_id, range.as_deref())?)
    }

    /// Play a song in `key` for this service, or None for its written key.
    pub fn set_service_key(
        &self,
        service_id: String,
        item_id: String,
        key: Option<String>,
    ) -> Result<(), CoreError> {
        Ok(setlists::set_setlist_item_key(
            &self.db,
            &service_id,
            &item_id,
            key.as_deref(),
        )?)
    }
}

/// What the library knows about one song's keys.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongKeyInfo {
    /// The key it's usually played in: most used in its last services, else its chart's.
    pub usual_key: Option<String>,
    /// Every key it's been played in, most used first.
    pub played: Vec<PlayedKeyInfo>,
    /// Keys that work, as stored ("G-Bb", "A"), or None.
    pub key_range: Option<String>,
    /// The key its chords are written in, or None without a chart.
    pub written_key: Option<String>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct PlayedKeyInfo {
    pub key: String,
    pub count: u32,
    /// When it was last played in this key (unix ms).
    pub last_at: i64,
}

/// Whether `key` is in a song's keys that work ("G-Bb"). False when the
/// range can't be read.
#[uniffi::export]
pub fn key_in_range(range: String, key: String) -> bool {
    song_keys::KeyRange::parse(&range).is_some_and(|r| r.contains(&key))
}

/// A typed range as it would be stored ("G – Bb" → "G-Bb"), or None if it
/// isn't one.
#[uniffi::export]
pub fn stored_key_range(low: String, high: String) -> Option<String> {
    song_keys::KeyRange::parse(&format!("{low}-{high}")).map(|r| r.stored())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_a_service_from_new_to_copied() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        // Thursday 3 Dec 2026: the service is for Sunday 6 Dec.
        let id = lib.new_service("2026-12-03".into(), 0).unwrap();
        let s = lib.service(id.clone()).unwrap().unwrap();
        assert_eq!(
            (s.name.as_str(), s.service_date.as_deref()),
            ("Sunday 6 Dec", Some("2026-12-06"))
        );
        let second = lib.new_service("2026-12-03".into(), 0).unwrap();
        assert_eq!(
            lib.service(second.clone()).unwrap().unwrap().name,
            "Sunday 13 Dec",
            "the next free Sunday"
        );

        let songs = lib.songs().unwrap();
        let a = lib
            .add_song_to_service(id.clone(), songs[0].id.clone())
            .unwrap();
        let b = lib
            .add_song_to_service(id.clone(), songs[1].id.clone())
            .unwrap();
        lib.reorder_service(id.clone(), vec![b.clone(), a.clone()])
            .unwrap();
        lib.set_service_key(id.clone(), a.clone(), Some("D".into()))
            .unwrap();
        let s = lib.service(id.clone()).unwrap().unwrap();
        assert_eq!(
            s.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
            [b.as_str(), a.as_str()]
        );
        assert_eq!(s.items[1].key.as_deref(), Some("D"));
        lib.remove_from_service(id.clone(), b).unwrap();
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().items.len(), 1);

        // A date name follows the day; a typed name stays.
        lib.set_service_date(id.clone(), "2026-12-20".into())
            .unwrap();
        assert_eq!(
            lib.service(id.clone()).unwrap().unwrap().name,
            "Sunday 20 Dec"
        );
        lib.rename_service(id.clone(), "Carols".into()).unwrap();
        lib.set_service_date(id.clone(), "2026-12-24".into())
            .unwrap();
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().name, "Carols");
        assert!(lib.rename_service(id.clone(), "  ".into()).is_err());

        // On Christmas Eve, "Carols" is today's: the copy is a week later, keeping its name.
        assert_eq!(
            lib.last_service_name("2026-12-24".into(), 0)
                .unwrap()
                .as_deref(),
            Some("Carols")
        );
        let copy = lib
            .copy_last_service("2026-12-24".into(), 0)
            .unwrap()
            .unwrap();
        let c = lib.service(copy).unwrap().unwrap();
        assert_eq!(
            (c.name.as_str(), c.service_date.as_deref(), c.items.len()),
            ("Carols (2)", Some("2026-12-31"), 1)
        );

        // A passage by what was typed, tidied; a text slide; a saved reading.
        assert!(lib.add_passage(id.clone(), "Hezekiah 4".into()).is_err());
        lib.add_passage(id.clone(), "ps 23".into()).unwrap();
        lib.add_text(id.clone(), "Notices".into()).unwrap();
        setlists::save_reading(
            &lib.db,
            "Apostles' Creed",
            "I believe in God\n\nthe Father almighty",
        )
        .unwrap();
        let creed = lib.readings(id.clone(), "father".into()).unwrap();
        assert_eq!(creed.len(), 1);
        assert!(lib
            .readings(id.clone(), "nothing like it".into())
            .unwrap()
            .is_empty());
        assert!(!creed[0].in_service);
        lib.add_reading(id.clone(), creed[0].id.clone()).unwrap();
        assert!(lib.readings(id.clone(), "father".into()).unwrap()[0].in_service);
        let items = lib.service(id.clone()).unwrap().unwrap().items;
        let added: Vec<_> = items[1..]
            .iter()
            .map(|i| (i.kind.as_str(), i.title.as_str()))
            .collect();
        assert_eq!(
            added,
            [
                ("scripture", "Psalm 23"),
                ("text", "Notices"),
                ("text", "Apostles' Creed")
            ]
        );

        lib.delete_service(second.clone()).unwrap();
        assert!(lib.service(second).unwrap().is_none());
        assert!(
            permissions_for(Some("set_leader".into())).edit_services
                && !permissions_for(Some("set_leader".into())).edit_songs
        );
        assert!(permissions_for(None).edit_songs);
    }

    #[test]
    fn copy_skips_an_empty_service_but_names_around_every_service() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        // Thursday 26 Nov 2026: a service for Sunday 29 Nov, with a song in it.
        let past = lib.new_service("2026-11-26".into(), 0).unwrap();
        let songs = lib.songs().unwrap();
        lib.add_song_to_service(past, songs[0].id.clone()).unwrap();
        // Sunday 6 Dec is empty. It still occupies that day and that name.
        let empty = lib.new_service("2026-12-06".into(), 0).unwrap();
        let empty = lib.service(empty).unwrap().unwrap();
        assert_eq!(
            (
                empty.name.as_str(),
                empty.service_date.as_deref(),
                empty.items.len()
            ),
            ("Sunday 6 Dec", Some("2026-12-06"), 0)
        );

        assert_eq!(
            lib.last_service_name("2026-12-06".into(), 0)
                .unwrap()
                .as_deref(),
            Some("Sunday 29 Nov"),
            "an empty Sunday is not what Copy offers"
        );
        let copy = lib
            .copy_last_service("2026-12-06".into(), 0)
            .unwrap()
            .unwrap();
        let copied = lib.service(copy).unwrap().unwrap();
        assert_eq!(
            (
                copied.name.as_str(),
                copied.service_date.as_deref(),
                copied.items.len()
            ),
            ("Sunday 13 Dec", Some("2026-12-13"), 1),
            "the empty Sunday keeps 6 Dec, so the copy takes the next free one"
        );
    }

    #[test]
    fn undo_restores_the_same_item_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let id = lib.new_service("2026-12-03".into(), 0).unwrap();
        let songs = lib.songs().unwrap();
        let a = lib
            .add_song_to_service(id.clone(), songs[0].id.clone())
            .unwrap();
        let b = lib
            .add_song_to_service(id.clone(), songs[1].id.clone())
            .unwrap();
        let c = lib.add_text(id.clone(), "Notices".into()).unwrap();
        lib.set_service_key(id.clone(), a.clone(), Some("A".into()))
            .unwrap();
        setlists::set_setlist_item_slides(&lib.db, &id, &b, Some(r#"["kept slide"]"#)).unwrap();
        setlists::set_setlist_item_look(&lib.db, &id, &b, Some(r#"{"size":"large"}"#)).unwrap();

        let before: Vec<String> = lib
            .service(id.clone())
            .unwrap()
            .unwrap()
            .items
            .iter()
            .map(|item| item.id.clone())
            .collect();
        // Two swipes: the ends go, then both come back in one Undo.
        let first = lib.take_service_items(id.clone(), vec![a.clone()]).unwrap();
        let second = lib.take_service_items(id.clone(), vec![c.clone()]).unwrap();
        assert_eq!(
            lib.service(id.clone())
                .unwrap()
                .unwrap()
                .items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            [b.as_str()]
        );
        let kept = first
            .iter()
            .chain(&second)
            .find(|item| item.id == c)
            .unwrap()
            .content
            .clone();
        let mut taken = first;
        taken.extend(second);
        lib.restore_service_items(id.clone(), taken, before)
            .unwrap();

        let detail = setlists::get_setlist(&lib.db, &id).unwrap().unwrap();
        assert_eq!(
            detail
                .items
                .iter()
                .map(|item| item.item.id.as_str())
                .collect::<Vec<_>>(),
            [a.as_str(), b.as_str(), c.as_str()]
        );
        assert_eq!(detail.items[0].item.song_key.as_deref(), Some("A"));
        assert_eq!(
            detail.items[1].item.slides_override.as_deref(),
            Some(r#"["kept slide"]"#)
        );
        assert_eq!(
            detail.items[1].item.look.as_deref(),
            Some(r#"{"size":"large"}"#)
        );
        assert_eq!(detail.items[2].item.kind, "text");
        assert_eq!(detail.items[2].item.content, kept);
        assert!(kept.as_deref().unwrap().contains("Notices"));
    }

    #[test]
    fn an_untouched_new_service_can_be_dropped_and_a_changed_one_cannot() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let id = lib.new_service("2026-12-03".into(), 0).unwrap();
        let made = lib.service(id.clone()).unwrap().unwrap();
        let name = made.name.clone();
        let date = made.service_date.clone().unwrap();

        lib.rename_service(id.clone(), "Carols".into()).unwrap();
        assert!(!lib
            .delete_unchanged_service(id.clone(), name.clone(), date.clone())
            .unwrap());
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().name, "Carols");
        lib.rename_service(id.clone(), name.clone()).unwrap();

        let songs = lib.songs().unwrap();
        let item = lib
            .add_song_to_service(id.clone(), songs[0].id.clone())
            .unwrap();
        assert!(!lib
            .delete_unchanged_service(id.clone(), name.clone(), date.clone())
            .unwrap());
        lib.remove_from_service(id.clone(), item).unwrap();
        // Empty again, so it is the draft it was.
        assert!(lib
            .delete_unchanged_service(id.clone(), name.clone(), date.clone())
            .unwrap());
        assert!(lib.service(id.clone()).unwrap().is_none());

        let moved = lib.new_service("2026-12-03".into(), 0).unwrap();
        let moved_row = lib.service(moved.clone()).unwrap().unwrap();
        let moved_name = moved_row.name.clone();
        let moved_date = moved_row.service_date.clone().unwrap();
        lib.set_service_date(moved.clone(), "2026-12-20".into())
            .unwrap();
        assert!(!lib
            .delete_unchanged_service(moved.clone(), moved_name, moved_date)
            .unwrap());
        assert!(lib.service(moved).unwrap().is_some());

        let fresh = lib.new_service("2026-12-03".into(), 0).unwrap();
        let fresh_row = lib.service(fresh.clone()).unwrap().unwrap();
        assert!(lib
            .delete_unchanged_service(
                fresh.clone(),
                fresh_row.name,
                fresh_row.service_date.unwrap()
            )
            .unwrap());
        assert!(lib.service(fresh).unwrap().is_none());
    }

    #[test]
    fn a_new_text_slide_starts_with_a_capital() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let id = lib.new_service("2026-12-03".into(), 0).unwrap();
        lib.add_text(id.clone(), "  hello there".into()).unwrap();
        let items = lib.service(id).unwrap().unwrap().items;
        assert_eq!(items[0].title, "Hello there");
    }

    #[test]
    fn a_text_slide_and_a_passage_can_be_corrected() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let id = lib.new_service("2026-12-03".into(), 0).unwrap();
        let text = lib.add_text(id.clone(), "Welcome".into()).unwrap();
        lib.update_text_item(id.clone(), text, "Creed".into(), "We believe\n\nIn one God".into())
            .unwrap();
        let shown = lib.service(id.clone()).unwrap().unwrap().items.remove(0);
        assert_eq!(shown.title, "Creed");
        assert_eq!(shown.first_line.as_deref(), Some("We believe"));
        assert_eq!(
            lib.text_words(id.clone(), shown.id.clone()).unwrap(),
            "We believe\n\nIn one God"
        );
        let passage = lib.add_passage(id.clone(), "ps 23".into()).unwrap();
        lib.update_passage(id.clone(), passage.clone(), "jn 3:16".into()).unwrap();
        let items = lib.service(id.clone()).unwrap().unwrap().items;
        assert_eq!(items[1].title, "John 3:16");
        let err = lib.update_passage(id, passage, "notabook 1".into()).unwrap_err();
        assert!(err.to_string().contains("book"), "{err}");
    }
}
