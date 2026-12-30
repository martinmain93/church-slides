//! ProPresenter on this computer: whether it's running, the words on its
//! screen, its playlist, and going to a slide of it.
//!
//! Its network interface has no password, and picks its own port. A Mac keeps
//! the port in ProPresenter's settings; elsewhere we ask the system which ports
//! ProPresenter is listening on. Only this computer's copy is ever spoken to.
//!
//! Nothing here is an error to the operator: with ProPresenter closed, or its
//! network off, there's just nothing to follow. The words go to the operator
//! window, to be matched with the songs there; they aren't kept or logged.

use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;

const STATE_EVENT: &str = "propresenter://state";
const TEXT_EVENT: &str = "propresenter://text";
const LOOK_EVERY: Duration = Duration::from_secs(2);
/// It says what's up as soon as we connect, or nothing if nothing is.
const AT_ONCE: Duration = Duration::from_millis(500);
/// A slide's words are a few hundred bytes; more than this isn't one.
const MAX_MESSAGE: usize = 1 << 20;

/// What's on its screen now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Slide {
    /// Empty for a blank slide; none when nothing's up at all (cleared).
    text: Option<String>,
    /// The words that come after it, which tell a repeated part from the
    /// other times it's sung.
    next: Option<String>,
    /// Already up when we connected, so nobody has just moved it.
    first: bool,
}

/// The playlist it's working from, as its slides are shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Playlist {
    id: String,
    items: Vec<PlaylistItem>,
    /// The item and the slide that are up, if they're from this playlist.
    at: Option<(usize, usize)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct PlaylistItem {
    index: usize,
    slides: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
struct Status {
    running: bool,
    /// It's answering, so its slides can be read and moved.
    connected: bool,
}

pub struct ProPresenter {
    /// Whether it's wanted, and how many times that's been asked for.
    watch: watch::Sender<(bool, u64)>,
    started: Mutex<bool>,
    port: Mutex<Option<u16>>,
    /// Someone chose, for this service, that we move its slides. Checked right
    /// before anything is moved.
    control: std::sync::atomic::AtomicBool,
    client: reqwest::Client,
}

impl Default for ProPresenter {
    fn default() -> Self {
        ProPresenter {
            watch: watch::channel((false, 0)).0,
            started: Mutex::new(false),
            port: Mutex::new(None),
            control: Default::default(),
            client: reqwest::Client::builder()
                .no_proxy()
                .connect_timeout(Duration::from_secs(1))
                .build()
                .unwrap_or_default(),
        }
    }
}

/// Watch for ProPresenter, and read its slides, while a service runs.
#[tauri::command]
pub fn propresenter_watch(app: AppHandle, pp: tauri::State<'_, ProPresenter>, on: bool) {
    if !on {
        pp.control.store(false, Ordering::SeqCst);
    }
    pp.watch.send_modify(|w| *w = (on, w.1 + 1));
    let mut started = pp.started.lock().unwrap();
    if on && !*started {
        *started = true;
        tauri::async_runtime::spawn(run(app.clone(), pp.watch.subscribe()));
    }
}

impl ProPresenter {
    async fn ask(&self, path: &str) -> Option<reqwest::Response> {
        let port = (*self.port.lock().unwrap())?;
        let url = format!("http://127.0.0.1:{port}/v1/{path}");
        let res = self.client.get(url).timeout(Duration::from_secs(2)).send().await.ok()?;
        res.status().is_success().then_some(res)
    }

    async fn read(&self, path: &str) -> Option<Value> {
        self.ask(path).await?.json().await.ok()
    }

    async fn show(&self, playlist: &str, item: usize, slide: usize, text: &str, expect: &[String], within: Option<u64>) -> Shown {
        if !is_id(playlist) {
            return Shown::Stale;
        }
        match self.still_there(playlist, item, slide, text).await {
            Some(true) => {}
            Some(false) => return Shown::Stale,
            None => return Shown::Missed,
        }
        let Some(up) = self.read("status/slide").await else { return Shown::Missed };
        let words = |which: &str| up[which]["text"].as_str().map(str::to_string);
        let (now, next) = (words("current"), words("next"));
        // A picture has no words, like a song's own blank: the item tells.
        let elsewhere = match within {
            Some(item) => self.item_up().await != Some((playlist.to_string(), item)),
            None => false,
        };
        if elsewhere || !now.as_ref().is_some_and(|now| expect.contains(now)) {
            return Shown::Moved { text: now, next };
        }
        if !self.control.load(Ordering::SeqCst) {
            return Shown::Missed;
        }
        if self.ask(&format!("playlist/{playlist}/{item}/{slide}/trigger")).await.is_none() {
            return Shown::Missed;
        }
        for _ in 0..8 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let up = self.read("status/slide").await.unwrap_or_default();
            if up["current"]["text"].as_str() == Some(text) {
                return Shown::There;
            }
        }
        Shown::Missed
    }

    /// The playlist and the item that are up.
    async fn item_up(&self) -> Option<(String, u64)> {
        let up = self.read("playlist/active").await?;
        let up = &up["presentation"];
        Some((up["playlist"]["uuid"].as_str()?.to_string(), up["item"]["index"].as_u64()?))
    }

    /// Whether that slide of the playlist says `text` right now, or none if it
    /// doesn't answer.
    async fn still_there(&self, playlist: &str, item: usize, slide: usize, text: &str) -> Option<bool> {
        let list = self.read(&format!("playlist/{playlist}")).await?;
        let Some(info) = list["items"]
            .as_array()
            .and_then(|items| items.iter().find(|i| i["id"]["index"].as_u64() == Some(item as u64)))
            .map(|i| &i["presentation_info"])
        else {
            return Some(false);
        };
        let Some(song) = info["presentation_uuid"].as_str().filter(|id| is_id(id)) else { return Some(false) };
        let found = self.read(&format!("presentation/{song}")).await?;
        Some(arranged(&found["presentation"], info["arrangement_uuid"].as_str()).get(slide).is_some_and(|t| t == text))
    }
}

/// What's set up for the two to keep in step (`setup.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
pub struct Setup {
    running: bool,
    network: bool,
    answering: bool,
    projecting: bool,
    projector: bool,
}

/// How far its setup is, asked again while someone does it. Without `all`, only
/// whether it's open, and nothing is sent to it.
#[tauri::command]
pub async fn propresenter_setup(app: AppHandle, pp: tauri::State<'_, ProPresenter>, all: bool) -> Result<Setup, String> {
    use tauri::Manager;
    if !tauri::async_runtime::spawn_blocking(is_running).await.unwrap_or(false) {
        return Ok(Setup::default());
    }
    if !all {
        return Ok(Setup { running: true, ..Setup::default() });
    }
    let port = find_port(&pp.client).await;
    let answering = match port {
        Some(port) => {
            // Its playlist is asked for next, with no service running to know the port.
            *pp.port.lock().unwrap() = Some(port);
            pp.read("status/slide").await.is_some()
        }
        None => false,
    };
    let (projector, projecting) = app
        .get_webview_window("main")
        .and_then(|main| {
            let here = main.current_monitor().ok().flatten().map(|m| *m.position());
            let others: Vec<_> = main.available_monitors().ok()?.into_iter().filter(|m| Some(*m.position()) != here).collect();
            Some((!others.is_empty(), others.iter().any(is_showing_on)))
        })
        .unwrap_or_default();
    Ok(Setup { running: true, network: port.is_some(), answering, projecting, projector })
}

/// Let us move its slides, or stop that at once.
#[tauri::command]
pub fn propresenter_control(pp: tauri::State<'_, ProPresenter>, on: bool) {
    pp.control.store(on, Ordering::SeqCst);
}

/// Which item of its playlist is up; none if it isn't on one from a playlist.
#[tauri::command]
pub async fn propresenter_item(pp: tauri::State<'_, ProPresenter>) -> Result<Option<u64>, String> {
    Ok(pp.item_up().await.map(|(_, item)| item))
}

/// The playlist that's up, or the one selected in its window. Its slides are
/// read afresh each time: they can be edited meanwhile, and it takes
/// milliseconds.
#[tauri::command]
pub async fn propresenter_playlist(pp: tauri::State<'_, ProPresenter>) -> Result<Option<Playlist>, String> {
    let up = pp.read("playlist/active").await.unwrap_or_default();
    let up = &up["presentation"];
    let live = up["playlist"]["uuid"].as_str().map(str::to_string);
    let id = match &live {
        Some(id) => Some(id.clone()),
        None => pp.read("playlist/focused").await.and_then(|f| f["playlist"]["uuid"].as_str().map(str::to_string)),
    };
    let Some(id) = id.filter(|id| is_id(id)) else { return Ok(None) };
    let Some(list) = pp.read(&format!("playlist/{id}")).await else { return Ok(None) };
    let mut items = Vec::new();
    for item in list["items"].as_array().into_iter().flatten() {
        let info = &item["presentation_info"];
        let (Some(index), Some(song)) = (item["id"]["index"].as_u64(), info["presentation_uuid"].as_str()) else { continue };
        if !is_id(song) {
            continue;
        }
        // Not on to the next: if it's struggling, one question was enough.
        let Some(found) = pp.read(&format!("presentation/{song}")).await else { return Ok(None) };
        let slides = arranged(&found["presentation"], info["arrangement_uuid"].as_str());
        items.push(PlaylistItem { index: index as usize, slides });
    }
    let at = match (&live, up["item"]["index"].as_u64()) {
        (Some(_), Some(item)) => pp
            .read("presentation/slide_index")
            .await
            .and_then(|v| v["presentation_index"]["index"].as_u64())
            .map(|slide| (item as usize, slide as usize)),
        _ => None,
    };
    Ok(Some(Playlist { id, items, at }))
}

/// What came of `propresenter_show`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Shown {
    There,
    /// It wasn't on a slide in `expect`, so someone has just moved it.
    Moved { text: Option<String>, next: Option<String> },
    /// The slide isn't where we thought, so we didn't go.
    Stale,
    /// It didn't answer, or didn't go there.
    Missed,
}

/// Go to a slide of the playlist, if ProPresenter is still where we think it
/// is, and the slide there still says `text`: the playlist may have been read
/// a while ago, and edited since.
#[tauri::command]
pub async fn propresenter_show(
    pp: tauri::State<'_, ProPresenter>,
    playlist: String,
    item: usize,
    slide: usize,
    text: String,
    expect: Vec<String>,
    within: Option<u64>,
) -> Result<Shown, String> {
    Ok(pp.show(&playlist, item, slide, &text, &expect, within).await)
}

/// Its ids go into addresses.
fn is_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// A song's slides in the order the playlist has them: an arrangement can
/// leave parts out, and repeat them.
fn arranged(song: &Value, arrangement: Option<&str>) -> Vec<String> {
    let none = Vec::new();
    let groups = song["groups"].as_array().unwrap_or(&none);
    let order = song["arrangements"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|a| arrangement.is_some() && a["id"]["uuid"].as_str() == arrangement)
        .and_then(|a| a["groups"].as_array());
    let shown: Vec<&Value> = match order {
        Some(order) => order.iter().filter_map(|id| groups.iter().find(|g| g["uuid"] == *id)).collect(),
        None => groups.iter().collect(),
    };
    shown
        .iter()
        .flat_map(|g| g["slides"].as_array().into_iter().flatten())
        .map(|s| s["text"].as_str().unwrap_or_default().to_string())
        .collect()
}

/// ProPresenter's next or previous slide. False if it didn't take it.
#[tauri::command]
pub async fn propresenter_move(pp: tauri::State<'_, ProPresenter>, next: bool) -> Result<bool, String> {
    if !pp.control.load(Ordering::SeqCst) {
        return Ok(false);
    }
    let which = if next { "next" } else { "previous" };
    Ok(pp.ask(&format!("trigger/{which}")).await.is_some())
}

/// The one watcher, for as long as the app runs; asleep between services.
async fn run(app: AppHandle, mut watch: watch::Receiver<(bool, u64)>) {
    use tauri::Manager;
    let mut told = None;
    let tell = |told: &mut Option<Status>, now: Status| {
        if *told != Some(now) {
            *told = Some(now);
            let _ = app.emit_to("main", STATE_EVENT, now);
        }
    };
    let mut asked = 0;
    loop {
        let (on, ask) = *watch.borrow_and_update();
        if ask != asked {
            // Whoever just asked hasn't been told anything.
            asked = ask;
            told = None;
        }
        if !on {
            if watch.changed().await.is_err() {
                return;
            }
            continue;
        }
        let running = tauri::async_runtime::spawn_blocking(is_running).await.unwrap_or(false);
        let pp = app.state::<ProPresenter>();
        if running {
            if let Some(port) = find_port(&pp.client).await {
                *pp.port.lock().unwrap() = Some(port);
                let mut since: Option<std::time::Instant> = None;
                tokio::select! {
                    _ = read_slides(&pp.client, port, |up| {
                        tell(&mut told, Status { running: true, connected: true });
                        let since = *since.get_or_insert_with(std::time::Instant::now);
                        if let Some((text, next)) = up {
                            let _ = app.emit_to("main", TEXT_EVENT, Slide { text, next, first: since.elapsed() < AT_ONCE });
                        }
                    }) => {}
                    _ = watch.changed() => {}
                }
                *pp.port.lock().unwrap() = None;
                // Asked again, or not wanted: look again at once.
                if watch.borrow().1 != asked {
                    continue;
                }
                let running = tauri::async_runtime::spawn_blocking(is_running).await.unwrap_or(false);
                tell(&mut told, Status { running, connected: false });
                tokio::time::sleep(Duration::from_millis(500)).await;
                continue;
            }
        }
        tell(&mut told, Status { running, connected: false });
        tokio::select! {
            _ = tokio::time::sleep(LOOK_EVERY) => {}
            _ = watch.changed() => {}
        }
    }
}

/// None once it answers, then each slide's words as they come up, the one
/// that's up first, until the connection ends.
async fn read_slides(client: &reqwest::Client, port: u16, mut slide: impl FnMut(Option<Words>)) {
    let url = format!("http://127.0.0.1:{port}/v1/status/slide?chunked=true");
    // No time limit on the whole of it, which lasts as long as the service.
    let Ok(Ok(mut res)) = tokio::time::timeout(Duration::from_secs(3), client.get(url).send()).await else { return };
    if !res.status().is_success() {
        return;
    }
    slide(None);
    let mut buf = Vec::new();
    while let Ok(Some(chunk)) = res.chunk().await {
        buf.extend_from_slice(&chunk);
        for text in take_slides(&mut buf) {
            slide(Some(text));
        }
        if buf.len() > MAX_MESSAGE {
            return;
        }
    }
}

/// A slide's words, and the next one's.
type Words = (Option<String>, Option<String>);

/// The complete messages at the front of `buf`: JSON objects with blank lines
/// between them. None is nothing showing.
fn take_slides(buf: &mut Vec<u8>) -> Vec<Words> {
    let mut out = Vec::new();
    let mut stream = serde_json::Deserializer::from_slice(buf).into_iter::<Value>();
    let mut read = 0;
    while let Some(Ok(v)) = stream.next() {
        read = stream.byte_offset();
        let words = |which: &str| v[which]["text"].as_str().map(str::to_string);
        out.push((words("current"), words("next")));
    }
    buf.drain(..read);
    out
}

/// Make sure ProPresenter is showing on the display at `at` (left, top, width,
/// height), turning its audience screens on if it isn't. False if the room
/// would see a bare desktop.
#[cfg(target_os = "macos")]
pub async fn ensure_output(app: &AppHandle, at: (f64, f64, f64, f64)) -> bool {
    if covers(at) {
        return true;
    }
    turn_on_output(app).await;
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if covers(at) {
            return true;
        }
    }
    false
}

/// Its Screens > Audience switch, if its network is on.
#[cfg(target_os = "macos")]
pub async fn turn_on_output(app: &AppHandle) {
    use tauri::Manager;
    let client = &app.state::<ProPresenter>().client;
    let Some(port) = find_port(client).await else { return };
    let url = format!("http://127.0.0.1:{port}/v1/status/audience_screens");
    let _ = client.put(url).json(&true).timeout(Duration::from_secs(2)).send().await;
}

/// Whether ProPresenter's output is on that display.
pub fn is_showing_on(m: &tauri::Monitor) -> bool {
    #[cfg(target_os = "macos")]
    {
        let (at, size) = (m.position().to_logical::<f64>(m.scale_factor()), m.size().to_logical::<f64>(m.scale_factor()));
        covers((at.x, at.y, size.width, size.height))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = m;
        false
    }
}

/// Whether ProPresenter has a window over nearly all of that display. The
/// system says where windows are without any permission; not what's in them.
#[cfg(target_os = "macos")]
fn covers(at: (f64, f64, f64, f64)) -> bool {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use core_graphics::geometry::CGRect;
    use core_graphics::window as w;

    let pids: Vec<i32> = running_copies().iter().map(|a| a.processIdentifier()).collect();
    let Some(windows) = w::copy_window_info(w::kCGWindowListOptionOnScreenOnly, w::kCGNullWindowID) else {
        return false;
    };
    // SAFETY: the system's list is of dictionaries with string keys, and the
    // two keys are its constants.
    let (pid, bounds) = unsafe {
        (CFString::wrap_under_get_rule(w::kCGWindowOwnerPID), CFString::wrap_under_get_rule(w::kCGWindowBounds))
    };
    windows.iter().any(|item| {
        let info: CFDictionary<CFString, CFType> = unsafe { CFDictionary::wrap_under_get_rule(*item as _) };
        let owner = info.find(&pid).and_then(|n| n.downcast::<CFNumber>()).and_then(|n| n.to_i32());
        if !owner.is_some_and(|p| pids.contains(&p)) {
            return false;
        }
        info.find(&bounds)
            .and_then(|b| b.downcast::<CFDictionary>())
            .and_then(|b| CGRect::from_dict_representation(&b))
            .is_some_and(|r| fills((r.origin.x, r.origin.y, r.size.width, r.size.height), at))
    })
}

/// Whether `window` is over nearly all of `display`.
#[cfg(any(target_os = "macos", test))]
fn fills(window: (f64, f64, f64, f64), display: (f64, f64, f64, f64)) -> bool {
    let along = |a: f64, a_len: f64, b: f64, b_len: f64| ((a + a_len).min(b + b_len) - a.max(b)).max(0.0);
    let over = along(window.0, window.2, display.0, display.2) * along(window.1, window.3, display.1, display.3);
    over >= 0.9 * display.2 * display.3
}

#[cfg(target_os = "macos")]
const BUNDLE: &str = "com.renewedvision.propresenter";

#[cfg(target_os = "macos")]
fn running_copies() -> objc2::rc::Retained<objc2_foundation::NSArray<objc2_app_kit::NSRunningApplication>> {
    objc2_app_kit::NSRunningApplication::runningApplicationsWithBundleIdentifier(&objc2_foundation::NSString::from_str(BUNDLE))
}

#[cfg(target_os = "macos")]
pub fn is_running() -> bool {
    !running_copies().is_empty()
}

/// Off until it's been tried on Windows with a real projector.
#[cfg(windows)]
pub fn is_running() -> bool {
    std::env::var_os("CHURCH_SLIDES_PROPRESENTER").is_some() && process_id().is_some()
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn is_running() -> bool {
    false
}

/// ProPresenter's port, or none while its network is off.
#[cfg(target_os = "macos")]
async fn find_port(_client: &reqwest::Client) -> Option<u16> {
    let read = |key: &'static str| async move {
        let out = tokio::process::Command::new("/usr/bin/defaults").args(["read", BUNDLE, key]).output().await.ok()?;
        String::from_utf8(out.stdout).ok()?.trim().parse::<u16>().ok()
    };
    if read("networkEnabled").await? != 1 {
        return None;
    }
    read("networkPort").await.filter(|p| *p != 0)
}

/// Where Windows keeps the port isn't known: ask each port it's listening on.
#[cfg(windows)]
async fn find_port(client: &reqwest::Client) -> Option<u16> {
    let ports = tauri::async_runtime::spawn_blocking(|| {
        let pid = process_id()?;
        Some(listening_ports(&output("netstat", &["-ano", "-p", "TCP"])?, pid))
    })
    .await
    .ok()??;
    for port in ports {
        let url = format!("http://127.0.0.1:{port}/version");
        let Ok(res) = client.get(url).timeout(Duration::from_secs(1)).send().await else { continue };
        if res.json::<Value>().await.is_ok_and(|v| v.get("api_version").is_some()) {
            return Some(port);
        }
    }
    None
}

#[cfg(not(any(target_os = "macos", windows)))]
async fn find_port(_client: &reqwest::Client) -> Option<u16> {
    None
}

#[cfg(windows)]
fn output(program: &str, args: &[&str]) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new(program)
        .args(args)
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .ok()?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(windows)]
fn process_id() -> Option<u32> {
    task_id(&output("tasklist", &["/FI", "IMAGENAME eq ProPresenter.exe", "/FO", "CSV", "/NH"])?)
}

/// `"ProPresenter.exe","1234","Console","1","500,000 K"`
#[cfg(any(windows, test))]
fn task_id(tasks: &str) -> Option<u32> {
    let line = tasks.lines().find(|l| l.to_lowercase().starts_with("\"propresenter.exe\""))?;
    line.split("\",\"").nth(1)?.trim_matches('"').parse().ok()
}

/// `  TCP    0.0.0.0:54242    0.0.0.0:0    LISTENING    1234`. The state is in
/// the system's language, so a listener is told by its empty far end.
#[cfg(any(windows, test))]
fn listening_ports(netstat: &str, pid: u32) -> Vec<u16> {
    let mut ports: Vec<u16> = netstat
        .lines()
        .filter_map(|l| {
            let cols: Vec<&str> = l.split_whitespace().collect();
            let far = cols.get(2)?;
            if cols.last()?.parse() != Ok(pid) || !far.ends_with(":0") {
                return None;
            }
            cols.get(1)?.rsplit(':').next()?.parse().ok()
        })
        .collect();
    ports.sort_unstable();
    ports.dedup();
    ports
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slides_come_whole_however_the_bytes_are_cut() {
        let sent = "{\"current\":{\"text\":\"Amazing grace\\nhow sweet\"},\"next\":{\"text\":\"naïve\"}}\r\n\r\n{\"current\":{\"text\":\"naïve\"}}\r\n\r\n{\"current\":null}\r\n\r\n";
        for cut in 1..40 {
            let mut buf = Vec::new();
            let mut got = Vec::new();
            for part in sent.as_bytes().chunks(cut) {
                buf.extend_from_slice(part);
                got.extend(take_slides(&mut buf));
            }
            assert_eq!(got, [(Some("Amazing grace\nhow sweet".to_string()), Some("naïve".into())), (Some("naïve".into()), None), (None, None)], "cut every {cut}");
        }
    }

    #[test]
    fn slides_go_in_the_playlists_order() {
        let song = serde_json::json!({
            "groups": [
                { "uuid": "v1", "slides": [{ "text": "one" }, { "text": "two" }] },
                { "uuid": "c", "slides": [{ "text": "sing" }] },
                { "uuid": "v2", "slides": [{ "text": "" }] },
            ],
            "arrangements": [{ "id": { "uuid": "short" }, "groups": ["c", "v1", "c"] }],
        });
        assert_eq!(arranged(&song, Some("short")), ["sing", "one", "two", "sing"]);
        assert_eq!(arranged(&song, Some("gone")), ["one", "two", "sing", ""]);
        assert_eq!(arranged(&song, None).len(), 4);
        assert!(arranged(&Value::Null, None).is_empty());
    }

    #[test]
    fn knows_when_it_has_the_display() {
        let projector = (1440.0, -126.0, 1920.0, 1080.0);
        assert!(fills(projector, projector));
        // Its main window on the laptop, or dragged half across.
        assert!(!fills((0.0, 30.0, 1440.0, 791.0), projector));
        assert!(!fills((2400.0, -126.0, 1920.0, 1080.0), projector));
    }

    #[test]
    fn finds_the_ports_on_windows() {
        let tasks = "\r\n\"ProPresenter.exe\",\"4312\",\"Console\",\"1\",\"512,004 K\"\r\n";
        assert_eq!(task_id(tasks), Some(4312));
        assert_eq!(task_id("INFO: No tasks are running which match the specified criteria."), None);
        let net = "  TCP    0.0.0.0:135      0.0.0.0:0      LISTENING    900\r\n  TCP    0.0.0.0:54242    0.0.0.0:0      ABHÖREN    4312\r\n  TCP    [::]:54242    [::]:0      LISTENING    4312\r\n  TCP    10.0.0.2:60001    1.2.3.4:443      ESTABLISHED    4312\r\n";
        assert_eq!(listening_ports(net, 4312), [54242]);
    }

    /// ProPresenter's side, as recorded: the slide that's up, then each change.
    #[tokio::test]
    async fn reads_slides_until_it_closes() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut s, _) = server.accept().await.unwrap();
            let _ = s.read(&mut [0; 1024]).await;
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n").await;
            for text in ["one", "two"] {
                let m = format!("{{\"current\":{{\"text\":\"{text}\"}}}}\r\n\r\n");
                let _ = s.write_all(format!("{:x}\r\n{m}\r\n", m.len()).as_bytes()).await;
            }
        });
        let mut got = Vec::new();
        read_slides(&reqwest::Client::new(), port, |t| got.push(t)).await;
        assert_eq!(got, [None, Some((Some("one".into()), None)), Some((Some("two".into()), None))]);
    }

    /// A stand-in ProPresenter with one song, A B, on slide `up`. Keeps what it
    /// was asked. `deaf` takes connections and never answers.
    fn stand_in(up: &str, deaf: bool) -> (ProPresenter, std::sync::Arc<Mutex<Vec<String>>>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let pp = ProPresenter::default();
        *pp.port.lock().unwrap() = Some(listener.local_addr().unwrap().port());
        pp.control.store(true, Ordering::SeqCst);
        let asked = std::sync::Arc::new(Mutex::new(Vec::new()));
        let (log, mut up) = (asked.clone(), up.to_string());
        std::thread::spawn(move || {
            let mut held = Vec::new();
            for conn in listener.incoming() {
                let mut conn = conn.unwrap();
                if deaf {
                    held.push(conn);
                    continue;
                }
                let mut buf = [0; 4096];
                let n = conn.read(&mut buf).unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = head.split(' ').nth(1).unwrap_or("").trim_start_matches("/v1/").to_string();
                log.lock().unwrap().push(path.clone());
                let body = match path.as_str() {
                    "playlist/p" => r#"{"items":[{"id":{"index":3},"presentation_info":{"presentation_uuid":"s"}}]}"#.to_string(),
                    "presentation/s" => r#"{"presentation":{"groups":[{"uuid":"g","slides":[{"text":"A"},{"text":"B"}]}]}}"#.to_string(),
                    "playlist/active" => r#"{"presentation":{"playlist":{"uuid":"p"},"item":{"index":3}}}"#.to_string(),
                    "status/slide" => format!(r#"{{"current":{{"text":"{up}"}}}}"#),
                    "playlist/p/3/1/trigger" => {
                        up = "B".into();
                        String::new()
                    }
                    _ => String::new(),
                };
                let _ = write!(conn, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        (pp, asked)
    }

    fn triggers(asked: &Mutex<Vec<String>>) -> usize {
        asked.lock().unwrap().iter().filter(|p| p.contains("trigger")).count()
    }

    #[tokio::test]
    async fn goes_to_a_slide_only_from_where_it_was_expected() {
        let (pp, asked) = stand_in("A", false);
        assert_eq!(pp.show("p", 3, 1, "B", &["A".into()], None).await, Shown::There);
        assert_eq!(triggers(&asked), 1);

        // Someone at ProPresenter got there first.
        let (pp, asked) = stand_in("Notices", false);
        assert_eq!(pp.show("p", 3, 1, "B", &["A".into()], None).await, Shown::Moved { text: Some("Notices".into()), next: None });
        assert_eq!(triggers(&asked), 0);
    }

    #[tokio::test]
    async fn tells_a_songs_blank_from_a_picture() {
        let blank = [String::new()];
        let (pp, asked) = stand_in("", false);
        assert_eq!(pp.show("p", 3, 1, "B", &blank, Some(4)).await, Shown::Moved { text: Some(String::new()), next: None });
        assert_eq!(triggers(&asked), 0);
        assert_eq!(pp.show("p", 3, 1, "B", &blank, Some(3)).await, Shown::There);
    }

    #[tokio::test]
    async fn goes_nowhere_once_control_is_off() {
        let (pp, asked) = stand_in("A", false);
        pp.control.store(false, Ordering::SeqCst);
        assert_eq!(pp.show("p", 3, 1, "B", &["A".into()], None).await, Shown::Missed);
        assert_eq!(triggers(&asked), 0);
    }

    #[tokio::test]
    async fn never_goes_to_a_slide_that_has_changed() {
        let (pp, asked) = stand_in("A", false);
        assert_eq!(pp.show("p", 3, 1, "B as it was", &["A".into()], None).await, Shown::Stale);
        assert_eq!(pp.show("p", 4, 1, "B", &["A".into()], None).await, Shown::Stale);
        assert_eq!(pp.show("p/../x", 3, 1, "B", &["A".into()], None).await, Shown::Stale);
        assert_eq!(triggers(&asked), 0);
    }

    #[tokio::test]
    async fn gives_up_on_one_that_never_answers() {
        let (pp, _) = stand_in("A", true);
        let port = pp.port.lock().unwrap().unwrap();
        let start = std::time::Instant::now();
        let mut heard = 0;
        let expect = ["A".to_string()];
        let (shown, ()) = tokio::join!(pp.show("p", 3, 1, "B", &expect, None), read_slides(&pp.client, port, |_| heard += 1));
        assert_eq!((shown, heard), (Shown::Missed, 0));
        assert!(start.elapsed() < Duration::from_secs(5));
    }
}
