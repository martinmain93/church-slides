//! Services as every app lists them: coming ones first, soonest at the top;
//! then past ones, latest first. And how a new or copied service is named
//! and dated (`newService`, `copiedService`, `nameForDate`; the shared cases
//! in `data/fixtures/service_naming.json`). The same rules as `src/lib/setlistName.ts`
//! (`groupServices`, `serviceDay`, `isDateName`), held to the shared cases in
//! `data/fixtures/service_groups.json`.
//!
//! Days are `YYYY-MM-DD` in the planner's own time zone. A service made
//! before services had dates takes its day from its name ("Sunday 22 Nov"),
//! else it's coming up until it's run, or two weeks old.

use crate::setlists::SetlistRow;

const WEEKDAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS: i64 = 86_400_000;
/** How long an undated, never-run service counts as coming up. */
const UNDATED_FRESH_MS: i64 = 14 * DAY_MS;

/// Days since 1970-01-01 to (year, month 1-12, day). Howard Hinnant's
/// civil-from-days.
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn iso(y: i64, m: u32, d: u32) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

/// The local day of a moment (ms since 1970), `offset_min` east of UTC.
fn local_day(ms: i64, offset_min: i32) -> String {
    let (y, m, d) = civil((ms + i64::from(offset_min) * 60_000).div_euclid(DAY_MS));
    iso(y, m, d)
}

fn local_month_year(ms: i64, offset_min: i32) -> (i64, u32) {
    let (y, m, _) = civil((ms + i64::from(offset_min) * 60_000).div_euclid(DAY_MS));
    (y, m)
}

/// Whether `name` is still a date name ("Sunday 6 Dec", perhaps "(2)").
pub fn is_date_name(name: &str) -> bool {
    parse_date_name(name).is_some()
}

/// (day of month, month 1-12) of a date name.
fn parse_date_name(name: &str) -> Option<(u32, u32)> {
    let mut parts = name.trim().splitn(4, ' ');
    let (weekday, day, month) = (parts.next()?, parts.next()?, parts.next()?);
    if let Some(rest) = parts.next() {
        let n = rest.strip_prefix('(')?.strip_suffix(')')?;
        if n.is_empty() || !n.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
    }
    if !WEEKDAYS.contains(&weekday) || day.is_empty() || day.len() > 2 || !day.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let month = MONTHS.iter().position(|m| *m == month)? as u32 + 1;
    Some((day.parse().ok()?, month))
}

/// A real calendar day, else None (31 Feb).
fn valid_day(y: i64, m: u32, d: u32) -> Option<String> {
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let len = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][(m - 1) as usize];
    (d >= 1 && d <= len).then(|| iso(y, m, d))
}

/// A service's day: its date, or the day its name says, in the year near
/// when it was made.
pub fn service_day(s: &SetlistRow, offset_min: i32) -> Option<String> {
    if let Some(d) = s.service_date.as_deref().filter(|d| !d.is_empty()) {
        return Some(d.to_string());
    }
    let (day, month) = parse_date_name(&s.name)?;
    let (mut year, made_month) = local_month_year(s.created_at, offset_min);
    // December's service made in January belongs to the year before,
    // January's made in December to the next.
    if month as i64 - made_month as i64 > 6 {
        year -= 1;
    }
    if made_month as i64 - month as i64 > 6 {
        year += 1;
    }
    valid_day(year, month, day)
}

/// Coming services (soonest first) and past ones (latest first). `today` is
/// `YYYY-MM-DD`, local; `offset_min` is the local offset from UTC, for the
/// times services were made and run.
pub fn group_services(services: Vec<SetlistRow>, today: &str, offset_min: i32) -> (Vec<SetlistRow>, Vec<SetlistRow>) {
    let ran = |s: &SetlistRow| s.last_used_at.map(|t| local_day(t, offset_min));
    // midday today, as the TypeScript measures "two weeks old"
    let today_ms = day_ms(today) + 12 * 3_600_000 - i64::from(offset_min) * 60_000;
    let is_past = |s: &SetlistRow| match service_day(s, offset_min) {
        Some(day) => day.as_str() < today,
        None => ran(s).is_some() || today_ms - s.created_at > UNDATED_FRESH_MS,
    };
    let (past, mut upcoming): (Vec<_>, Vec<_>) = services.into_iter().partition(is_past);
    let soon = |s: &SetlistRow| service_day(s, offset_min).unwrap_or_else(|| "9999".into());
    upcoming.sort_by(|a, b| soon(a).cmp(&soon(b)).then(b.created_at.cmp(&a.created_at)));
    let day = |s: &SetlistRow| service_day(s, offset_min).or_else(|| ran(s)).unwrap_or_else(|| local_day(s.created_at, offset_min));
    let mut past = past;
    past.sort_by(|a, b| day(b).cmp(&day(a)).then(b.created_at.cmp(&a.created_at)));
    (upcoming, past)
}

/// "Sunday 6 Dec": the name a service on `date` starts with.
pub fn service_date_name(date: &str) -> String {
    let days = day_ms(date).div_euclid(DAY_MS);
    let (_, m, d) = civil(days);
    format!("{} {d} {}", WEEKDAYS[(days + 4).rem_euclid(7) as usize], MONTHS[(m - 1) as usize])
}

fn year_of(date: &str) -> i64 {
    date.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0)
}

/// "Sun 6 Dec", with the year when it isn't `now`'s.
fn short_service_date(date: &str, now_year: i64) -> String {
    let days = day_ms(date).div_euclid(DAY_MS);
    let (y, m, d) = civil(days);
    let year = if y == now_year { String::new() } else { format!(" {y}") };
    format!("{} {d} {}{year}", &WEEKDAYS[(days + 4).rem_euclid(7) as usize][..3], MONTHS[(m - 1) as usize])
}

/// How long ago, as a list says it: "just now", "25 min ago", "3 days ago",
/// then the day ("20 Nov", "8 Jun 2025").
pub fn format_relative(ms: i64, now_ms: i64, offset_min: i32) -> String {
    let sec = (now_ms - ms).div_euclid(1000);
    if sec < 60 {
        return "just now".into();
    }
    let min = sec / 60;
    if min < 60 {
        return format!("{min} min ago");
    }
    let hr = min / 60;
    if hr < 24 {
        return format!("{hr} hr ago");
    }
    let day = hr / 24;
    if day < 7 {
        return format!("{day} day{} ago", if day == 1 { "" } else { "s" });
    }
    let (y, m) = local_month_year(ms, offset_min);
    let d: u32 = local_day(ms, offset_min)[8..].parse().unwrap_or(1);
    let (now_y, _) = local_month_year(now_ms, offset_min);
    let year = if y == now_y { String::new() } else { format!(" {y}") };
    format!("{d} {}{year}", MONTHS[(m - 1) as usize])
}

/// What a service's row says beside its name: its date (or only the year,
/// when the name says the rest), else when it was used or made.
pub fn row_date(s: &SetlistRow, now_ms: i64, offset_min: i32) -> Option<String> {
    let now_year = local_month_year(now_ms, offset_min).0;
    if let Some(date) = s.service_date.as_deref().filter(|d| !d.is_empty()) {
        // The name already says the day ("Sunday 6 Dec", "Youth - Sunday 6 Dec").
        if s.name.contains(&service_date_name(date)) {
            let y = year_of(date);
            return (y != now_year).then(|| y.to_string());
        }
        return Some(short_service_date(date, now_year));
    }
    Some(match s.last_used_at {
        Some(used) => format!("used {}", format_relative(used, now_ms, offset_min)),
        None => format!("created {}", format_relative(s.created_at, now_ms, offset_min)),
    })
}

/// A service's row's second line: "5 songs · A · B", "2 items · Psalm 23 ·
/// Notices" with no songs, or "No songs yet".
pub fn row_items(s: &SetlistRow) -> String {
    if s.song_titles.is_empty() {
        return "No songs yet".into();
    }
    // `list_setlists` fills `song_count`; the other items are passages and text
    let all = s.song_titles.len();
    let songs = s.song_count;
    if songs == 0 {
        return format!("{all} item{} · {}", if all == 1 { "" } else { "s" }, s.song_titles.join(" · "));
    }
    let label = format!("{songs} song{}", if songs == 1 { "" } else { "s" });
    let label = if all > songs { format!("{label} + {} more", all - songs) } else { label };
    format!("{label} · {}", s.song_titles.join(" · "))
}

fn add_days(day: &str, n: i64) -> String {
    let (y, m, d) = civil(day_ms(day).div_euclid(DAY_MS) + n);
    iso(y, m, d)
}

/// The coming Sunday, or today when it's Sunday (`today` is `YYYY-MM-DD`).
pub fn next_service_date(today: &str) -> String {
    let weekday = (day_ms(today).div_euclid(DAY_MS) + 4).rem_euclid(7);
    add_days(today, (7 - weekday) % 7)
}

/// `base`, or `base (2)`, `base (3)`… whichever isn't taken (ignoring case).
pub fn unique_name(base: &str, taken: &[String]) -> String {
    let names: std::collections::HashSet<String> = taken.iter().map(|n| n.trim().to_lowercase()).collect();
    if !names.contains(&base.to_lowercase()) {
        return base.to_string();
    }
    (2..).map(|n| format!("{base} ({n})")).find(|next| !names.contains(&next.to_lowercase())).unwrap_or_default()
}

/// `from`, or the same weekday a week later, and so on: the first day no
/// service in `existing` is on.
pub fn free_date(existing: &[SetlistRow], from: &str, offset_min: i32) -> String {
    let taken: std::collections::HashSet<String> = existing.iter().filter_map(|s| service_day(s, offset_min)).collect();
    let mut d = from.to_string();
    while taken.contains(&d) {
        d = add_days(&d, 7);
    }
    d
}

fn names(existing: &[SetlistRow]) -> Vec<String> {
    existing.iter().map(|s| s.name.clone()).collect()
}

/// A new service: the first free Sunday from today, named after it. (name, date)
pub fn new_service(existing: &[SetlistRow], today: &str, offset_min: i32) -> (String, String) {
    let date = free_date(existing, &next_service_date(today), offset_min);
    (unique_name(&service_date_name(&date), &names(existing)), date)
}

/// A copy of `source`: the week after it (or the next free Sunday when that's
/// past or taken), named after its date unless it was named by hand. (name, date)
pub fn copied_service(source: &SetlistRow, existing: &[SetlistRow], today: &str, offset_min: i32) -> (String, String) {
    let soonest = next_service_date(today);
    let week_after = source.service_date.as_deref().filter(|d| !d.is_empty()).map_or_else(|| soonest.clone(), |d| add_days(d, 7));
    let date = free_date(existing, if week_after >= soonest { &week_after } else { &soonest }, offset_min);
    let base = if is_date_name(&source.name) || source.name.trim().is_empty() { service_date_name(&date) } else { source.name.trim().to_string() };
    (unique_name(&base, &names(existing)), date)
}

/// The name a service gets when its date changes: a date name follows the
/// new date; a name someone typed stays.
pub fn name_for_date(name: &str, new_date: &str, taken: &[String]) -> String {
    if is_date_name(name) {
        unique_name(&service_date_name(new_date), taken)
    } else {
        name.to_string()
    }
}

/// The service to copy for "Copy last service": today's, else the latest past one.
pub fn last_service(services: &[SetlistRow], today: &str, offset_min: i32) -> Option<SetlistRow> {
    let (upcoming, past) = group_services(services.to_vec(), today, offset_min);
    upcoming.into_iter().find(|s| s.service_date.as_deref() == Some(today)).or_else(|| past.into_iter().next())
}

/// Midnight UTC of a `YYYY-MM-DD` day, in ms (days-from-civil).
fn day_ms(day: &str) -> i64 {
    let mut it = day.split('-').map(|p| p.parse::<i64>().unwrap_or(0));
    let (y, m, d) = (it.next().unwrap_or(1970), it.next().unwrap_or(1), it.next().unwrap_or(1));
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468) * DAY_MS
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn days_round_trip() {
        for day in ["1970-01-01", "2026-02-28", "2028-02-29", "2026-12-31", "2000-03-01"] {
            assert_eq!(local_day(day_ms(day), 0), day);
        }
        assert_eq!(local_day(day_ms("2026-12-06") + 23 * 3_600_000, -240), "2026-12-06");
        assert_eq!(local_day(day_ms("2026-12-06") + 23 * 3_600_000, 120), "2026-12-07");
    }

    #[test]
    fn date_names() {
        assert!(is_date_name("Sunday 6 Dec"));
        assert!(is_date_name(" Sunday 13 Dec (2) "));
        assert!(!is_date_name("Sunday 6 December"));
        assert!(!is_date_name("Open Doors Worship 25 Nov"));
        assert!(!is_date_name("Sunday 123 Dec"));
    }

    #[test]
    fn rows_say_what_the_web_says() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/service_rows.json");
        let all: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let now = all["now"].as_i64().unwrap();
        for r in all["rows"].as_array().unwrap() {
            let s = &r["service"];
            let titles: Vec<String> = s["song_titles"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().to_string()).collect();
            let row = SetlistRow {
                id: "x".into(),
                name: s["name"].as_str().unwrap().into(),
                service_date: s["service_date"].as_str().map(Into::into),
                created_at: s["created_at"].as_i64().unwrap(),
                last_used_at: s["last_used_at"].as_i64(),
                song_count: s["song_count"].as_u64().map_or(titles.len(), |n| n as usize),
                song_titles: titles,
            };
            assert_eq!(row_date(&row, now, 0).as_deref(), r["date"].as_str(), "{r}");
            assert_eq!(row_items(&row), r["items"].as_str().unwrap(), "{r}");
        }
    }

    #[test]
    fn matches_the_apps_on_every_shared_case() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/service_groups.json");
        let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let rows: Vec<SetlistRow> = case["services"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| SetlistRow {
                    id: s["id"].as_str().unwrap().into(),
                    name: s["name"].as_str().unwrap().into(),
                    service_date: s["service_date"].as_str().map(Into::into),
                    created_at: s["created_at"].as_i64().unwrap(),
                    last_used_at: s["last_used_at"].as_i64(),
                    song_titles: vec![],
                    song_count: 0,
                })
                .collect();
            let (up, past) = group_services(rows, case["today"].as_str().unwrap(), 0);
            let ids = |v: &[SetlistRow]| v.iter().map(|s| Value::from(s.id.clone())).collect::<Vec<_>>();
            assert_eq!(ids(&up), case["upcoming"].as_array().unwrap().clone(), "{}", case["name"]);
            assert_eq!(ids(&past), case["past"].as_array().unwrap().clone(), "{}", case["name"]);
        }
    }

    #[test]
    fn names_and_dates_new_and_copied_services_as_the_interface_does() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/service_naming.json");
        let f: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let services: Vec<SetlistRow> = serde_json::from_value(f["services"].clone()).unwrap();
        let today = f["today"].as_str().unwrap();
        for c in f["next"].as_array().unwrap() {
            assert_eq!(next_service_date(c["today"].as_str().unwrap()), c["next"], "{c}");
        }
        for c in f["unique"].as_array().unwrap() {
            let taken: Vec<String> = c["taken"].as_array().unwrap().iter().map(|t| t.as_str().unwrap().into()).collect();
            assert_eq!(unique_name(c["base"].as_str().unwrap(), &taken), c["out"]);
        }
        let (name, date) = new_service(&services, today, 0);
        assert_eq!((name.as_str(), date.as_str()), (f["created"]["name"].as_str().unwrap(), f["created"]["date"].as_str().unwrap()));
        for c in f["copies"].as_array().unwrap() {
            let source = services.iter().find(|s| s.id == c["source"]).unwrap();
            let (name, date) = copied_service(source, &services, today, 0);
            assert_eq!((name.as_str(), date.as_str()), (c["copy"]["name"].as_str().unwrap(), c["copy"]["date"].as_str().unwrap()), "{c}");
        }
        let taken = names(&services);
        for c in f["renamed"].as_array().unwrap() {
            let t: &[String] = if c["name"] == "Carols" { &[] } else { &taken };
            assert_eq!(name_for_date(c["name"].as_str().unwrap(), c["date"].as_str().unwrap(), t), c["out"]);
        }
        assert_eq!(last_service(&services, today, 0).map(|s| s.id), f["last"].as_str().map(Into::into));
        assert_eq!(last_service(&services, "2026-12-06", 0).map(|s| s.id), f["lastOnTheDay"].as_str().map(Into::into));
    }
}
