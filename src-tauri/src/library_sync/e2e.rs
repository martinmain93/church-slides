//! Two computers syncing through a real server running locally with its
//! test sign-in. Skipped unless asked for:
//!
//! ```text
//! (church-slides-server) pnpm dev:test-sign-in
//! CHURCH_SLIDES_SERVER=http://localhost:8787 cargo test --lib library_sync::e2e -- --ignored
//! ```
//!
//! Both computers are signed in as the same person (tests keep one sign-in
//! in memory); they're two copies of the library, so two devices.

use std::path::Path;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::db::{Db, NewSong};
use crate::{account, setlists};

struct Computer {
    dir: tempfile::TempDir,
    db: Arc<Db>,
}

impl Computer {
    fn new(org: &str, account_from: Option<&Path>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        if let Some(from) = account_from {
            std::fs::copy(from.join("account.json"), dir.path().join("account.json")).unwrap();
        }
        let db = Arc::new(Db::open(&dir.path().join("library.db")).unwrap());
        db.switch_to(&dir.path().join("orgs").join(org).join("library.db")).unwrap();
        Computer { dir, db }
    }

    async fn sync(&self, org: &str) -> Option<(String, String)> {
        super::cycle(&self.db, org, &super::DesktopServer { app_data: self.dir.path() }, &|| {}).await.unwrap()
    }

    fn words(&self, id: &str) -> Option<String> {
        self.db.get_song(id).unwrap().map(|s| s.body_text)
    }
}

fn song(title: &str, words: &str) -> NewSong {
    NewSong { title: title.into(), body_text: words.into(), ccli: None, author: None, copyright: None, default_tempo_wps: None, slide_order: None }
}

#[tokio::test]
#[ignore = "needs the server running locally: see the module comment"]
async fn two_computers_through_a_local_server() {
    assert!(account::server_url().starts_with("http://localhost"), "set CHURCH_SLIDES_SERVER=http://localhost:8787");
    let first = tempfile::tempdir().unwrap();
    // The test sign-in approves at once; following its redirects reaches the
    // app's own loopback listener.
    account::sign_in(first.path(), None, |url| {
        let url = url.to_string();
        tokio::spawn(async move {
            let _ = reqwest::Client::new().get(url).send().await;
        });
        Ok(())
    })
    .await
    .unwrap();
    let made = account::api(first.path(), "POST", "/orgs", Some(json!({ "name": "Sync test" }))).await.unwrap();
    let org = made.pointer("/org/id").or_else(|| made.get("id")).and_then(Value::as_str).unwrap_or_else(|| panic!("{made}")).to_string();

    let a = Computer::new(&org, Some(first.path()));
    let b = Computer::new(&org, Some(first.path()));

    // A builds a library; B downloads it.
    let grace = a.db.create_song(song("Amazing Grace", "[Verse 1]\nAmazing grace")).unwrap();
    let other = a.db.create_song(song("Other", "x")).unwrap();
    let list = setlists::create_setlist(&a.db, "Sunday", None).unwrap();
    setlists::add_setlist_item(&a.db, &list, &grace).unwrap();
    assert_eq!(a.sync(&org).await, None);
    b.sync(&org).await;
    assert_eq!(b.words(&grace).as_deref(), Some("[Verse 1]\nAmazing grace"));
    assert_eq!(setlists::get_setlist(&b.db, &list).unwrap().unwrap().items.len(), 1);

    // Both offline: A changes the title, then the words; B changes the words too.
    a.db.update_song(&grace, song("Amazing Grace (My Chains)", "[Verse 1]\nfrom A")).unwrap();
    b.db.update_song(&grace, song("Amazing Grace", "[Verse 1]\nfrom B")).unwrap();
    a.sync(&org).await;
    b.sync(&org).await;
    a.sync(&org).await;
    for c in [&a, &b] {
        let s = c.db.get_song(&grace).unwrap().unwrap();
        assert_eq!(s.body_text, "[Verse 1]\nfrom B");
    }
    let revisions =
        account::api(first.path(), "GET", &format!("/orgs/{org}/sync/revisions?type=song&id={grace}"), None).await.unwrap();
    assert_eq!(revisions["revisions"].as_array().map(Vec::len), Some(1), "A's words were kept: {revisions}");

    // A deletes a song; it goes from B too. The song in a service can't go.
    a.db.delete_song(&other).unwrap();
    a.sync(&org).await;
    b.sync(&org).await;
    assert!(b.words(&other).is_none());

    // The change-notice ticket works for a member.
    let ticket = account::api(first.path(), "POST", &format!("/orgs/{org}/sync/ticket"), None).await.unwrap();
    assert!(ticket["url"].as_str().is_some_and(|u| u.contains("ticket=css_")), "{ticket}");

    // Nothing waits on either computer.
    for c in [&a, &b] {
        assert_eq!(super::local::waiting(&c.db.conn().lock().unwrap()).unwrap(), 0);
    }
}

#[tokio::test]
#[ignore = "needs the server running locally: see the module comment"]
async fn moving_a_library_in_reaches_a_second_computer() {
    assert!(account::server_url().starts_with("http://localhost"), "set CHURCH_SLIDES_SERVER=http://localhost:8787");
    let first = tempfile::tempdir().unwrap();
    account::sign_in(first.path(), None, |url| {
        let url = url.to_string();
        tokio::spawn(async move {
            let _ = reqwest::Client::new().get(url).send().await;
        });
        Ok(())
    })
    .await
    .unwrap();
    let made = account::api(first.path(), "POST", "/orgs", Some(json!({ "name": "Move test" }))).await.unwrap();
    let org = made.pointer("/org/id").and_then(Value::as_str).unwrap().to_string();

    // The slides computer: its own library, with a look and learned timing.
    let slides = tempfile::tempdir().unwrap();
    std::fs::copy(first.path().join("account.json"), slides.path().join("account.json")).unwrap();
    let db = Arc::new(Db::open(&slides.path().join("library.db")).unwrap());
    let ours = db.create_song(song("Our Song", "[Verse 1]\nours")).unwrap();
    crate::library_look::set(&db, &crate::library_look::LibraryLook { display: Some(r#"{"theme":"light"}"#.into()), scripture: None }).unwrap();
    {
        let conn = rusqlite::Connection::open(slides.path().join("learning.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE performances (id TEXT PRIMARY KEY, song_id TEXT NOT NULL, started_at_ms INTEGER NOT NULL,
               provenance TEXT NOT NULL, weight REAL NOT NULL, final INTEGER NOT NULL, data_json TEXT NOT NULL, updated_at_ms INTEGER NOT NULL);",
        )
        .unwrap();
        conn.execute("INSERT INTO performances VALUES ('perf1', ?1, 1, 'live', 1.0, 1, '{\"x\":1}', 1)", [&ours]).unwrap();
    }
    let songs: i64 = db.conn().lock().unwrap().query_row("SELECT COUNT(*) FROM songs", [], |r| r.get(0)).unwrap();
    crate::libraries::move_home_into(&db, &org, "Move test").unwrap();
    assert_eq!(super::cycle(&db, &org, &super::DesktopServer { app_data: slides.path() }, &|| {}).await.unwrap(), None);
    assert_eq!(super::local::waiting(&db.conn().lock().unwrap()).unwrap(), 0);

    // A second computer gets all of it.
    let b = Computer::new(&org, Some(first.path()));
    b.sync(&org).await;
    let got: i64 = b.db.conn().lock().unwrap().query_row("SELECT COUNT(*) FROM songs", [], |r| r.get(0)).unwrap();
    assert_eq!(got, songs);
    assert_eq!(b.words(&ours).as_deref(), Some("[Verse 1]\nours"));
    assert_eq!(crate::library_look::get(&b.db).unwrap().and_then(|l| l.display).as_deref(), Some(r#"{"theme":"light"}"#));
    let learned = rusqlite::Connection::open(super::local::learning_path(&b.db.open_path()))
        .unwrap()
        .query_row("SELECT data_json FROM performances WHERE id = 'perf1'", [], |r| r.get::<_, String>(0))
        .unwrap();
    assert_eq!(learned, r#"{"x":1}"#);
}

/// Another computer edits a song in a running app's organization, so the app
/// can be watched picking it up:
/// `SYNC_E2E_ORG=<org> SYNC_E2E_SONG=<song id> CHURCH_SLIDES_SERVER=… cargo test --lib library_sync::e2e::another_computer_edits -- --ignored`
#[tokio::test]
#[ignore = "drives a running app's organization: see the doc comment"]
async fn another_computer_edits() {
    let (Ok(org), Ok(song_id)) = (std::env::var("SYNC_E2E_ORG"), std::env::var("SYNC_E2E_SONG")) else {
        panic!("set SYNC_E2E_ORG and SYNC_E2E_SONG");
    };
    let first = tempfile::tempdir().unwrap();
    account::sign_in(first.path(), None, |url| {
        let url = url.to_string();
        tokio::spawn(async move {
            let _ = reqwest::Client::new().get(url).send().await;
        });
        Ok(())
    })
    .await
    .unwrap();
    let c = Computer::new(&org, Some(first.path()));
    c.sync(&org).await;
    let mut s = c.db.get_song(&song_id).unwrap().expect("the song came down");
    s.body_text = format!("{}\n\n[Chorus]\nEdited on another computer", s.body_text);
    c.db.update_song(&song_id, song(&s.title, &s.body_text)).unwrap();
    c.sync(&org).await;
}

/// A service planned in the web app (`src/web`) arrives on a computer as it
/// was made, and the computer's change goes back. Plan one in the web app on
/// the local server first, then:
/// `SYNC_E2E_ORG_NAME=<organization> SYNC_E2E_SETLIST_NAME=<service> CHURCH_SLIDES_SERVER=… cargo test --lib library_sync::e2e::a_service_planned_on_the_web -- --ignored --nocapture`
#[tokio::test]
#[ignore = "needs a service planned in the web app on a local server: see the doc comment"]
async fn a_service_planned_on_the_web() {
    let (Ok(org_name), Ok(list_name)) = (std::env::var("SYNC_E2E_ORG_NAME"), std::env::var("SYNC_E2E_SETLIST_NAME")) else {
        panic!("set SYNC_E2E_ORG_NAME and SYNC_E2E_SETLIST_NAME");
    };
    let first = tempfile::tempdir().unwrap();
    account::sign_in(first.path(), None, |url| {
        let url = url.to_string();
        tokio::spawn(async move {
            let _ = reqwest::Client::new().get(url).send().await;
        });
        Ok(())
    })
    .await
    .unwrap();
    let me = account::api(first.path(), "GET", "/me", None).await.unwrap();
    let org = me["memberships"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["orgName"] == org_name.as_str())
        .and_then(|m| m["orgId"].as_str())
        .unwrap_or_else(|| panic!("not in {org_name}: {me}"))
        .to_string();

    let c = Computer::new(&org, Some(first.path()));
    assert_eq!(c.sync(&org).await, None);
    let list = setlists::list_setlists(&c.db).unwrap().into_iter().find(|s| s.name == list_name).expect("the service came down");
    let detail = setlists::get_setlist(&c.db, &list.id).unwrap().unwrap();
    println!("date {:?}", detail.setlist.service_date);
    if let Ok(date) = std::env::var("SYNC_E2E_SETLIST_DATE") {
        assert_eq!(detail.setlist.service_date.as_deref(), Some(date.as_str()));
    }
    for i in &detail.items {
        println!(
            "{} {:<9} key={:<4} song={:<20} content={:?} slides={:?}",
            i.item.position,
            i.item.kind,
            i.item.song_key.as_deref().unwrap_or("-"),
            i.song.as_ref().map(|s| s.title.as_str()).unwrap_or("-"),
            i.item.content,
            i.item.slides_override
        );
    }
    let positions: Vec<i64> = detail.items.iter().map(|i| i.item.position).collect();
    assert_eq!(positions, (0..detail.items.len() as i64).collect::<Vec<_>>());
    let song = detail.items.iter().find(|i| i.item.kind == "song").expect("a song item");
    let song_id = song.song.as_ref().expect("its library song came down").id.clone();
    let charts = crate::charts::get_charts(&c.db, &[song_id.clone()]).unwrap();
    println!("chart for {song_id}: key {:?}", charts.get(&song_id).map(|c| c.original_key.clone()));

    // The computer adds the song again (a reprise); the web app should show it.
    setlists::add_setlist_item(&c.db, &list.id, &song_id).unwrap();
    assert_eq!(c.sync(&org).await, None);
    assert_eq!(super::local::waiting(&c.db.conn().lock().unwrap()).unwrap(), 0);
}

/// Two devices each add a song before the second has pulled. Both songs stay.
/// Needs the local server (`pnpm dev:test-sign-in` in church-slides-server).
#[tokio::test]
#[ignore = "needs the server running locally: see the module comment"]
async fn two_devices_appending_keep_both_items() {
    assert!(
        account::server_url().starts_with("http://localhost"),
        "set CHURCH_SLIDES_SERVER=http://localhost:8787"
    );
    let first = tempfile::tempdir().unwrap();
    account::sign_in(first.path(), None, |url| {
        let url = url.to_string();
        tokio::spawn(async move {
            let _ = reqwest::Client::new().get(url).send().await;
        });
        Ok(())
    })
    .await
    .unwrap();
    let made = account::api(
        first.path(),
        "POST",
        "/orgs",
        Some(json!({ "name": "Append test" })),
    )
    .await
    .unwrap();
    let org = made
        .pointer("/org/id")
        .and_then(Value::as_str)
        .unwrap()
        .to_string();

    let a = Computer::new(&org, Some(first.path()));
    let b = Computer::new(&org, Some(first.path()));
    let hymn = |title: &str| song(title, &format!("[Verse 1]\n{title}"));
    let s1 = a.db.create_song(hymn("Morning Hymn")).unwrap();
    let s2 = a.db.create_song(hymn("Second Hymn")).unwrap();
    let s3 = a.db.create_song(hymn("Third Hymn")).unwrap();
    let list = setlists::create_setlist(&a.db, "Sunday", None).unwrap();
    setlists::add_setlist_item(&a.db, &list, &s1).unwrap();
    assert_eq!(a.sync(&org).await, None);
    b.sync(&org).await;

    setlists::add_setlist_item(&a.db, &list, &s2).unwrap();
    setlists::add_setlist_item(&b.db, &list, &s3).unwrap();
    assert_eq!(a.sync(&org).await, None);
    assert_eq!(b.sync(&org).await, None);
    a.sync(&org).await;

    for c in [&a, &b] {
        let ids: Vec<String> = setlists::get_setlist(&c.db, &list)
            .unwrap()
            .unwrap()
            .items
            .into_iter()
            .filter_map(|i| i.item.song_id)
            .collect();
        assert!(
            ids.contains(&s1) && ids.contains(&s2) && ids.contains(&s3),
            "{ids:?}"
        );
        assert_eq!(
            super::local::waiting(&c.db.conn().lock().unwrap()).unwrap(),
            0
        );
    }
}
