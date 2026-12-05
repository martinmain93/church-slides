//! Nearby: other Church Slides devices on this network (found by the app
//! with Bonjour, or typed in). Follow a slides computer's band screen, get a
//! service or a whole library from it, or send one to it. No account needed.
//! The rules are the core's (`peer`, `band_link`); this is the phone's side.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use church_slides_core::{account, band_link, peer};

use crate::{CoreError, Library};

fn failed(e: impl std::fmt::Display) -> CoreError {
    CoreError::Failed { message: e.to_string() }
}

/// A band screen's socket: the address, and subprotocols to offer.
#[derive(Debug, Clone, uniffi::Record)]
pub struct BandSocket {
    pub url: String,
    pub protocols: Vec<String>,
}

impl From<band_link::BandSocket> for BandSocket {
    fn from(s: band_link::BandSocket) -> Self {
        Self { url: s.url, protocols: s.protocols }
    }
}

/// A band link or a slides computer's address, as a person typed or pasted
/// it, as a band socket; None if it isn't one.
#[uniffi::export]
pub fn band_socket(text: String) -> Option<BandSocket> {
    let trusted = [account::DEFAULT_SERVER.to_string(), account::server_url()];
    band_link::socket_for(&text, &trusted).map(Into::into)
}

/// Another Church Slides device on this network.
#[derive(Debug, Clone, uniffi::Record)]
pub struct NearbyDevice {
    pub id: String,
    /// What its owner calls it ("Sarah's MacBook Pro").
    pub name: String,
    /// `http://<address>:<port>`: where to ask it for services.
    pub base_url: String,
    /// Its band screens, when they're on.
    pub band: Option<BandSocket>,
    /// Whether a service is live on them; None when the computer doesn't say (older copies).
    pub live: Option<bool>,
}

/// A service another device offers.
#[derive(Debug, Clone, uniffi::Record)]
pub struct RemoteService {
    pub id: String,
    pub name: String,
    pub item_count: u32,
    /// The day it's for (`YYYY-MM-DD`); older computers don't say.
    pub service_date: Option<String>,
}

#[derive(uniffi::Object)]
pub struct Nearby {
    client: peer::PeerClient,
    /// Access other devices gave this one, by base address, for as long as the app runs.
    held: Mutex<HashMap<String, String>>,
    backups: PathBuf,
}

/// This device's id for other devices: made once, kept in its app folder.
fn device_id(app_data: &std::path::Path) -> String {
    let path = app_data.join("nearby-id");
    if let Some(id) = std::fs::read_to_string(&path).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        return id;
    }
    let id = ulid::Ulid::new().to_string().to_lowercase();
    let _ = std::fs::write(&path, &id);
    id
}

#[uniffi::export(async_runtime = "tokio")]
impl Nearby {
    /// `app_data` is the app's folder; `name` is what the other device's
    /// operator sees ("Martin's iPhone"); `app_version` the app's.
    #[uniffi::constructor]
    pub fn new(app_data: String, name: String, app_version: String) -> Arc<Self> {
        let dir = PathBuf::from(app_data);
        let me = peer::Hello { id: device_id(&dir), name, protocol: peer::PROTOCOL, app_version };
        Arc::new(Self { client: peer::PeerClient::new(me), held: Mutex::new(HashMap::new()), backups: dir.join("sync-backups") })
    }

    /// The device Bonjour found at `host`: who it is, and its band screens if
    /// they're on (`band_port` from its announcement, 0 while they're off;
    /// older computers don't announce it, so the usual port is tried). None
    /// if it doesn't answer.
    /// `live` is what its announcement says about a service being live.
    pub async fn look(&self, host: String, port: u16, band_port: Option<u16>, live: Option<bool>) -> Option<NearbyDevice> {
        let host_part = if host.contains(':') { format!("[{host}]") } else { host.clone() };
        let base = format!("http://{host_part}:{port}");
        let mut device = self.device_at(&host, base, band_port).await.ok()?;
        device.live = live.filter(|_| device.band.is_some());
        Some(device)
    }

    /// A device by the address a person typed ("192.168.1.20"), for a
    /// network that hides devices from each other.
    pub async fn add_by_address(&self, address: String) -> Result<NearbyDevice, CoreError> {
        let base = peer::base_url(&address).ok_or_else(|| failed("Type the other computer's address, like 192.168.1.20."))?;
        let host = base.trim_start_matches("http://").rsplit_once(':').map(|(h, _)| h.trim_matches(['[', ']']).to_string()).unwrap_or_default();
        self.device_at(&host, base, None).await
    }

    /// Send a service to another device; its operator reviews it. The offer's id.
    pub async fn send_service(&self, library: Arc<Library>, base_url: String, service_id: String) -> Result<String, CoreError> {
        let bundle = peer::build_bundle(&library.db, &service_id)?;
        self.client.send(&base_url, &bundle).await.map_err(failed)
    }

    /// Send every song in the open library to another device.
    pub async fn send_library(&self, library: Arc<Library>, base_url: String) -> Result<String, CoreError> {
        let bundle = peer::build_library_bundle(&library.db)?;
        self.client.send(&base_url, &bundle).await.map_err(failed)
    }

    /// "pending", "accepted", "declined" or "expired".
    pub async fn offer_status(&self, base_url: String, offer_id: String) -> Result<String, CoreError> {
        self.client.offer_status(&base_url, &offer_id).await.map_err(failed)
    }

    /// Ask to copy another device's services; its operator allows it or not.
    pub async fn request_access(&self, base_url: String) -> Result<String, CoreError> {
        self.client.request_access(&base_url).await.map_err(failed)
    }

    /// "pending", "accepted", "declined" or "expired"; once accepted, this
    /// device can list and copy its services until the app closes.
    pub async fn access_status(&self, base_url: String, request_id: String) -> Result<String, CoreError> {
        let (status, token) = self.client.access_status(&base_url, &request_id).await.map_err(failed)?;
        if let Some(token) = token {
            self.held.lock().unwrap().insert(base_url, token);
        }
        Ok(status)
    }

    /// Whether this device may copy from that one (it asked and was allowed).
    pub fn has_access(&self, base_url: String) -> bool {
        self.held.lock().unwrap().contains_key(&base_url)
    }

    pub async fn services(&self, base_url: String) -> Result<Vec<RemoteService>, CoreError> {
        let token = self.token(&base_url)?;
        let list = self.client.setlists(&base_url, &token).await.map_err(|e| self.forget_if_refused(&base_url, e))?;
        // Coming ones first (soonest first), then the rest as the computer listed them (latest used first).
        let mut list: Vec<RemoteService> =
            list.into_iter().map(|s| RemoteService { id: s.id, name: s.name, item_count: s.song_count as u32, service_date: s.service_date }).collect();
        let today = today_iso();
        list.sort_by(|a, b| {
            let coming = |s: &RemoteService| s.service_date.as_deref().filter(|d| *d >= today.as_str()).map(str::to_string);
            match (coming(a), coming(b)) {
                (Some(x), Some(y)) => x.cmp(&y),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            }
        });
        Ok(list)
    }

    /// A service from that device, to look over before it's added here.
    pub async fn get_service(&self, base_url: String, service_id: String, from_name: String) -> Result<Arc<Incoming>, CoreError> {
        let token = self.token(&base_url)?;
        let bundle = self.client.setlist(&base_url, &token, &service_id).await.map_err(|e| self.forget_if_refused(&base_url, e))?;
        Ok(Arc::new(Incoming { bundle, from_name, backups: self.backups.clone() }))
    }

    /// Every song in that device's library, to look over before they're added here.
    pub async fn get_library(&self, base_url: String, from_name: String) -> Result<Arc<Incoming>, CoreError> {
        let token = self.token(&base_url)?;
        let bundle = self.client.library(&base_url, &token).await.map_err(|e| self.forget_if_refused(&base_url, e))?;
        Ok(Arc::new(Incoming { bundle, from_name, backups: self.backups.clone() }))
    }
}

/// Today on this device, `YYYY-MM-DD` (UTC is near enough to sort by).
fn today_iso() -> String {
    let days = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    // days since 1970-01-01 to a civil date (Howard Hinnant's algorithm)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

impl Nearby {
    async fn device_at(&self, host: &str, base: String, band_port: Option<u16>) -> Result<NearbyDevice, CoreError> {
        let hello = self.client.hello(&base).await.map_err(failed)?;
        if hello.id == self.client.me.id {
            return Err(failed("That's this device's own address."));
        }
        let port = band_port.unwrap_or(band_link::BAND_PORT);
        let band = if port == 0 { None } else { band_link::band_screens_on(host, port).await.then(|| band_link::computer_socket(host, port).into()) };
        Ok(NearbyDevice { id: hello.id, name: hello.name, base_url: base, band, live: None })
    }

    fn token(&self, base_url: &str) -> Result<String, CoreError> {
        self.held.lock().unwrap().get(base_url).cloned().ok_or_else(|| failed("Ask the other computer for access first."))
    }

    fn forget_if_refused(&self, base_url: &str, e: peer::PeerError) -> CoreError {
        if e == peer::PeerError::NeedsAccess {
            self.held.lock().unwrap().remove(base_url);
        }
        failed(e)
    }
}

/// One incoming song and how it lands here.
#[derive(Debug, Clone, uniffi::Record)]
pub struct IncomingSong {
    pub ref_id: String,
    pub title: String,
    /// "new" (added), "same" (this library's copy is used, chords filled in)
    /// or "differs" (this library has it with other words: the person picks).
    pub kind: String,
}

/// A service or library from another device, before it's added here.
#[derive(Debug, Clone, uniffi::Record)]
pub struct IncomingPlan {
    /// The service's name, or empty for a whole library.
    pub name: String,
    pub is_library: bool,
    /// Songs and other items in the service (a library: its songs).
    pub item_count: u32,
    pub songs: Vec<IncomingSong>,
}

/// What adding it did.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Added {
    /// The new service's id (None for a library).
    pub service_id: Option<String>,
    pub service_name: Option<String>,
    pub songs_added: u32,
    pub songs_kept: u32,
    pub songs_replaced: u32,
}

#[derive(uniffi::Object)]
pub struct Incoming {
    bundle: peer::SetlistBundle,
    from_name: String,
    backups: PathBuf,
}

#[uniffi::export]
impl Incoming {
    /// How each song would land in `library` (the open one).
    pub fn plan(&self, library: Arc<Library>) -> Result<IncomingPlan, CoreError> {
        let rows = peer::plan_bundle(&self.bundle, &library.db.list_songs()?);
        let songs = self
            .bundle
            .songs
            .iter()
            .zip(rows)
            .map(|(s, row)| IncomingSong {
                ref_id: s.ref_id.clone(),
                title: s.title.clone(),
                kind: match row {
                    peer::PlanRow::New => "new",
                    peer::PlanRow::Same { .. } => "same",
                    peer::PlanRow::Differs { .. } => "differs",
                }
                .into(),
            })
            .collect();
        let count = if self.bundle.library { self.bundle.songs.len() } else { self.bundle.items.len() };
        Ok(IncomingPlan { name: self.bundle.setlist_name.clone(), is_library: self.bundle.library, item_count: count as u32, songs })
    }

    /// Add it to `library`. `choices` answers each song whose words differ
    /// (by `ref_id`): "mine" keeps this library's, "theirs" replaces it (the
    /// library is backed up first), "both" keeps both.
    pub fn add(&self, library: Arc<Library>, choices: HashMap<String, String>) -> Result<Added, CoreError> {
        let rows = peer::plan_bundle(&self.bundle, &library.db.list_songs()?);
        let mut decisions = HashMap::new();
        for (song, row) in self.bundle.songs.iter().zip(rows) {
            let decision = match row {
                peer::PlanRow::New => peer::SongDecision::New,
                peer::PlanRow::Same { song_id } => peer::SongDecision::UseExisting { song_id },
                peer::PlanRow::Differs { song_id } => match choices.get(&song.ref_id).map(String::as_str) {
                    Some("mine") => peer::SongDecision::UseExisting { song_id },
                    Some("theirs") => peer::SongDecision::ReplaceExisting { song_id },
                    Some("both") => peer::SongDecision::KeepBoth,
                    _ => return Err(failed(format!("Choose which \"{}\" to keep.", song.title))),
                },
            };
            decisions.insert(song.ref_id.clone(), decision);
        }
        let s = peer::apply_bundle(&library.db, &self.bundle, &decisions, &self.from_name, Some(&self.backups))?;
        Ok(Added {
            service_id: (!s.setlist_id.is_empty()).then_some(s.setlist_id),
            service_name: (!s.setlist_name.is_empty()).then_some(s.setlist_name),
            songs_added: s.songs_created as u32,
            songs_kept: s.songs_reused as u32,
            songs_replaced: s.songs_replaced as u32,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use church_slides_core::setlists;

    fn library(dir: &std::path::Path, name: &str) -> Arc<Library> {
        Library::open(dir.join(name).to_string_lossy().into()).unwrap()
    }

    #[test]
    fn a_service_from_another_device_lands_with_its_songs() {
        let dir = tempfile::tempdir().unwrap();
        let theirs = library(dir.path(), "theirs.db");
        let mine = library(dir.path(), "mine.db");
        // Both start with the same example hymns: those are "same".
        let hymn = theirs.songs().unwrap().remove(0);
        let new_song = theirs.db.create_song(church_slides_core::db::NewSong {
            title: "Harbour Light".into(),
            body_text: "[V1]\nThe harbour light is burning low".into(),
            ccli: None, author: None, copyright: None, default_tempo_wps: None, slide_order: None,
        }).unwrap();
        let set = setlists::create_setlist(&theirs.db, "Sunday", Some("2026-12-06")).unwrap();
        setlists::add_setlist_item(&theirs.db, &set, &hymn.id).unwrap();
        setlists::add_setlist_item(&theirs.db, &set, &new_song).unwrap();
        // Mine has its own words for that hymn.
        let my_hymn = mine.songs().unwrap().into_iter().find(|s| s.title == hymn.title).unwrap();
        let mut mine_copy = mine.db.get_song(&my_hymn.id).unwrap().unwrap();
        mine_copy.body_text = "[V1]\nMy own arrangement".into();
        mine.db.update_song(&my_hymn.id, church_slides_core::db::NewSong {
            title: mine_copy.title, body_text: mine_copy.body_text, ccli: mine_copy.ccli, author: mine_copy.author,
            copyright: mine_copy.copyright, default_tempo_wps: mine_copy.default_tempo_wps, slide_order: mine_copy.slide_order,
        }).unwrap();

        let incoming = Incoming { bundle: peer::build_bundle(&theirs.db, &set).unwrap(), from_name: "Sarah's MacBook".into(), backups: dir.path().join("b") };
        let plan = incoming.plan(mine.clone()).unwrap();
        assert_eq!((plan.name.as_str(), plan.is_library, plan.item_count), ("Sunday", false, 2));
        let kinds: Vec<&str> = plan.songs.iter().map(|s| s.kind.as_str()).collect();
        assert_eq!(kinds, ["differs", "new"]);
        assert!(incoming.add(mine.clone(), HashMap::new()).is_err(), "a differing song needs an answer");

        let choices = HashMap::from([(plan.songs[0].ref_id.clone(), "mine".to_string())]);
        let added = incoming.add(mine.clone(), choices).unwrap();
        assert_eq!((added.songs_added, added.songs_kept, added.service_name.as_deref()), (1, 1, Some("Sunday")));
        let service = mine.service(added.service_id.unwrap()).unwrap().unwrap();
        assert_eq!(service.items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), [hymn.title.as_str(), "Harbour Light"]);
        assert_eq!(mine.song(my_hymn.id).unwrap().unwrap().body_text, "[V1]\nMy own arrangement", "mine kept");
    }

    #[test]
    fn reads_a_typed_band_address() {
        assert_eq!(band_socket("192.168.1.20".into()).unwrap().url, "ws://192.168.1.20:7777/ws");
        assert!(band_socket("not a link".into()).is_none());
    }
}
