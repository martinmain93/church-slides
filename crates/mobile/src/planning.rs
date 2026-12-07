//! Planning on the phone (docs/roadmap/NATIVE_MOBILE.md, step 2): making
//! and changing services in the open library. The rules are the core's (the
//! same as every app's); writes to an organization's library are synced by
//! its triggers like any other change.


use church_slides_core::{roles, service_list, setlists};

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
    Permissions { edit_songs: p.edit_songs, edit_services: p.edit_services }
}

fn failed(message: &str) -> CoreError {
    CoreError::Failed { message: message.into() }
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

    /// A copy of the last service (today's, else the latest past one) for
    /// the week after it; None when there's none to copy. Its id.
    pub fn copy_last_service(&self, today: String, utc_offset_minutes: i32) -> Result<Option<String>, CoreError> {
        let existing = setlists::list_setlists(&self.db)?;
        let Some(source) = service_list::last_service(&existing, &today, utc_offset_minutes) else { return Ok(None) };
        let (name, date) = service_list::copied_service(&source, &existing, &today, utc_offset_minutes);
        Ok(Some(setlists::duplicate_setlist(&self.db, &source.id, &name, Some(&date))?))
    }

    /// The service the "Copy last service" button would copy, by name.
    pub fn last_service_name(&self, today: String, utc_offset_minutes: i32) -> Result<Option<String>, CoreError> {
        let existing = setlists::list_setlists(&self.db)?;
        Ok(service_list::last_service(&existing, &today, utc_offset_minutes).map(|s| s.name))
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
        let all = setlists::list_setlists(&self.db)?;
        let Some(service) = all.iter().find(|s| s.id == id) else { return Err(failed("This service was deleted.")) };
        let taken: Vec<String> = all.iter().filter(|s| s.id != id).map(|s| s.name.clone()).collect();
        let name = service_list::name_for_date(&service.name, &date, &taken);
        setlists::update_setlist_date(&self.db, &id, Some(&date))?;
        if name != service.name {
            setlists::update_setlist_name(&self.db, &id, &name)?;
        }
        Ok(())
    }

    pub fn delete_service(&self, id: String) -> Result<(), CoreError> {
        Ok(setlists::delete_setlist(&self.db, &id)?)
    }

    /// Add a song at the end of a service. The new item's id.
    pub fn add_song_to_service(&self, service_id: String, song_id: String) -> Result<String, CoreError> {
        Ok(setlists::add_setlist_item(&self.db, &service_id, &song_id)?)
    }

    pub fn remove_from_service(&self, service_id: String, item_id: String) -> Result<(), CoreError> {
        Ok(setlists::remove_setlist_item(&self.db, &service_id, &item_id)?)
    }

    /// Put a service's items in this order (every item's id, once).
    pub fn reorder_service(&self, service_id: String, item_ids: Vec<String>) -> Result<(), CoreError> {
        Ok(setlists::reorder_setlist(&self.db, &service_id, &item_ids)?)
    }

    /// Play a song in `key` for this service, or None for its written key.
    pub fn set_service_key(&self, service_id: String, item_id: String, key: Option<String>) -> Result<(), CoreError> {
        Ok(setlists::set_setlist_item_key(&self.db, &service_id, &item_id, key.as_deref())?)
    }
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
        assert_eq!((s.name.as_str(), s.service_date.as_deref()), ("Sunday 6 Dec", Some("2026-12-06")));
        let second = lib.new_service("2026-12-03".into(), 0).unwrap();
        assert_eq!(lib.service(second.clone()).unwrap().unwrap().name, "Sunday 13 Dec", "the next free Sunday");

        let songs = lib.songs().unwrap();
        let a = lib.add_song_to_service(id.clone(), songs[0].id.clone()).unwrap();
        let b = lib.add_song_to_service(id.clone(), songs[1].id.clone()).unwrap();
        lib.reorder_service(id.clone(), vec![b.clone(), a.clone()]).unwrap();
        lib.set_service_key(id.clone(), a.clone(), Some("D".into())).unwrap();
        let s = lib.service(id.clone()).unwrap().unwrap();
        assert_eq!(s.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [b.as_str(), a.as_str()]);
        assert_eq!(s.items[1].key.as_deref(), Some("D"));
        lib.remove_from_service(id.clone(), b).unwrap();
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().items.len(), 1);

        // A date name follows the day; a typed name stays.
        lib.set_service_date(id.clone(), "2026-12-20".into()).unwrap();
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().name, "Sunday 20 Dec");
        lib.rename_service(id.clone(), "Carols".into()).unwrap();
        lib.set_service_date(id.clone(), "2026-12-24".into()).unwrap();
        assert_eq!(lib.service(id.clone()).unwrap().unwrap().name, "Carols");
        assert!(lib.rename_service(id.clone(), "  ".into()).is_err());

        // On Christmas Eve, "Carols" is today's: the copy is a week later, keeping its name.
        assert_eq!(lib.last_service_name("2026-12-24".into(), 0).unwrap().as_deref(), Some("Carols"));
        let copy = lib.copy_last_service("2026-12-24".into(), 0).unwrap().unwrap();
        let c = lib.service(copy).unwrap().unwrap();
        assert_eq!((c.name.as_str(), c.service_date.as_deref(), c.items.len()), ("Carols (2)", Some("2026-12-31"), 1));

        lib.delete_service(second.clone()).unwrap();
        assert!(lib.service(second).unwrap().is_none());
        assert!(permissions_for(Some("set_leader".into())).edit_services && !permissions_for(Some("set_leader".into())).edit_songs);
        assert!(permissions_for(None).edit_songs);
    }
}
