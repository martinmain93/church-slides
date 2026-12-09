//! Which service "Copy last" offers. An empty draft isn't one: copying it
//! would clone nothing. The name and the day are chosen later, against every
//! service, so an empty Sunday still keeps its name.

use crate::service_list::last_service;
use crate::setlists::SetlistRow;

/// Today's service if it has anything in it, else the latest past one that
/// does. A service planned for later isn't it, same as `last_service`.
pub fn copy_source(services: &[SetlistRow], today: &str, offset_min: i32) -> Option<SetlistRow> {
    let populated: Vec<SetlistRow> = services
        .iter()
        .filter(|service| !service.song_titles.is_empty())
        .cloned()
        .collect();
    last_service(&populated, today, offset_min)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, name: &str, date: &str, titles: &[&str]) -> SetlistRow {
        SetlistRow {
            id: id.into(),
            name: name.into(),
            service_date: Some(date.into()),
            created_at: 0,
            last_used_at: None,
            song_titles: titles.iter().map(|title| (*title).to_string()).collect(),
            song_count: titles.len(),
        }
    }

    #[test]
    fn an_empty_service_is_not_what_copy_offers() {
        let today = row("today", "Sunday 6 Dec", "2026-12-06", &[]);
        let past = row("past", "Sunday 29 Nov", "2026-11-29", &["Abide"]);
        let later = row("later", "Carols", "2026-12-24", &["Carols"]);
        let services = [today.clone(), past.clone(), later];
        assert_eq!(copy_source(&services, "2026-12-06", 0).unwrap().id, "past");
        // Today, once it has a song, is the one to copy. The later plan isn't.
        let mut filled = today;
        filled.song_titles = vec!["Abide".into()];
        filled.song_count = 1;
        assert_eq!(
            copy_source(&[filled, past], "2026-12-06", 0).unwrap().id,
            "today"
        );
        assert!(copy_source(
            &[row("empty", "Sunday 6 Dec", "2026-12-06", &[])],
            "2026-12-06",
            0
        )
        .is_none());
    }
}
