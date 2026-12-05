//! Operator-to-operator setlist (or whole-library) transfer on the local network.
//!
//! Every running copy of the app announces itself over Bonjour
//! (`_churchslides._tcp`) and watches for others, so an operator who opens
//! the app on a second laptop sees the first one appear without typing an
//! address. A transfer is a one-shot copy of one setlist: its songs (lyrics,
//! slide order, licensing facts), their chord charts, and the
//! per-setlist slide edits. The receiver decides song by song how it lands in
//! its own library — see `apply_bundle` and `src/lib/peerSync/plan.ts`, which
//! share the file importer's duplicate rules.
//!
//! Nothing moves without a person agreeing on the *other* machine:
//! - **Send**: the bundle is delivered, but the receiver's operator reviews
//!   and imports it (or declines).
//! - **Get**: the requester asks for access; the source's operator allows it,
//!   which hands the requester a token that lists and fetches setlists for
//!   the rest of this app session.
//!
//! Plain HTTP on the LAN, like the band screens — nothing goes through the
//! internet. Church Wi-Fi often isolates clients or drops multicast, so a
//! peer can also be added by address (`peer_add_manual`).

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use axum::extract::{DefaultBodyLimit, Path as UrlPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::db::Db;
pub use church_slides_core::peer::{
    apply_bundle, build_bundle, build_library_bundle, remote_setlists, ApplySummary, Hello, PeerClient, PeerError, RemoteSetlist,
    SetlistBundle, SongDecision, PREFERRED_PORT, PROTOCOL, TOKEN_HEADER,
};

const SERVICE_TYPE: &str = "_churchslides._tcp.local.";

pub const PEERS_EVENT: &str = "peer-sync://peers";
pub const OFFER_EVENT: &str = "peer-sync://offer";
pub const ACCESS_EVENT: &str = "peer-sync://access-request";

/// Unanswered offers and access requests are dropped after this.
const PENDING_TTL: Duration = Duration::from_secs(15 * 60);
/// Caps what a stranger on the Wi-Fi can pile up in memory.
const MAX_PENDING: usize = 20;

fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", ulid::Ulid::new().to_string().to_lowercase())
}

fn unix_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// --- Peers and the server ---------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct Peer {
    pub id: String,
    pub name: String,
    /// `http://host:port`
    pub base_url: String,
    /// Added by address rather than found by Bonjour.
    pub manual: bool,
    #[serde(skip)]
    fullname: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PeerSyncInfo {
    pub id: String,
    pub name: String,
    pub port: Option<u16>,
    /// What to type on the other laptop if it can't find this one.
    pub addresses: Vec<String>,
    /// Bonjour couldn't start; only manual addresses will work.
    pub discovery_error: Option<String>,
    /// The end of the Wi-Fi router's hardware address: two computers showing
    /// the same code are on the same network.
    pub network_code: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Pending,
    Accepted,
    Declined,
}

struct Offer {
    from: Hello,
    bundle: SetlistBundle,
    status: Status,
    at: Instant,
}

struct AccessRequest {
    from: Hello,
    status: Status,
    token: Option<String>,
    at: Instant,
}

struct Inner {
    app: AppHandle,
    /// Talks to other devices, as this one (`client.me`).
    client: PeerClient,
    port: Mutex<Option<u16>>,
    discovery_error: Mutex<Option<String>>,
    peers: Mutex<HashMap<String, Peer>>,
    offers: Mutex<HashMap<String, Offer>>,
    access: Mutex<HashMap<String, AccessRequest>>,
    /// Tokens this machine granted to others.
    granted: Mutex<HashSet<String>>,
    /// Tokens other machines granted to this one, by peer id.
    held: Mutex<HashMap<String, String>>,
    /// Kept alive for as long as the app runs; dropping it stops announcing.
    mdns: Mutex<Option<mdns_sd::ServiceDaemon>>,
    /// The band screens' port once they're on, announced with this computer.
    band_port: Mutex<Option<u16>>,
    /// A service is live on the band screens (announced so a phone says
    /// "live" only when it is).
    band_live: Mutex<bool>,
}

/// Tauri state. Started once from `setup`.
pub struct PeerSync(Arc<Inner>);

impl PeerSync {
    pub fn new(app: AppHandle, db: &Db) -> Self {
        let me = Hello {
            id: instance_id(db),
            name: device_name(),
            protocol: PROTOCOL,
            app_version: app.package_info().version.to_string(),
        };
        PeerSync(Arc::new(Inner {
            app,
            client: PeerClient::new(me),
            port: Mutex::new(None),
            discovery_error: Mutex::new(None),
            peers: Mutex::new(HashMap::new()),
            offers: Mutex::new(HashMap::new()),
            access: Mutex::new(HashMap::new()),
            granted: Mutex::new(HashSet::new()),
            held: Mutex::new(HashMap::new()),
            mdns: Mutex::new(None),
            band_port: Mutex::new(None),
            band_live: Mutex::new(false),
        }))
    }

    /// Bind the peer server, then announce it and start watching for others.
    pub async fn start(&self) {
        let inner = self.0.clone();
        let listener = match tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, PREFERRED_PORT))).await {
            Ok(l) => l,
            Err(_) => match tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0))).await {
                Ok(l) => l,
                Err(e) => {
                    log::error!("peer sync: couldn't open a port: {e}");
                    return;
                }
            },
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(PREFERRED_PORT);
        *inner.port.lock().unwrap() = Some(port);
        let router = router(inner.clone());
        tauri::async_runtime::spawn(async move {
            if let Err(e) = axum::serve(listener, router).await {
                log::error!("peer sync server stopped: {e}");
            }
        });
        // The id, not the name: the name is usually the owner's ("Sarah's
        // MacBook Air"), and the log goes out with error reports.
        log::info!("peer sync on port {port} as {}", inner.client.me.id);
        if let Err(e) = start_discovery(&inner, port) {
            log::warn!("peer sync: Bonjour unavailable, peers must be added by address: {e:#}");
            *inner.discovery_error.lock().unwrap() = Some(format!("{e:#}"));
        }
    }

    pub fn info(&self) -> PeerSyncInfo {
        let port = *self.0.port.lock().unwrap();
        PeerSyncInfo {
            id: self.0.client.me.id.clone(),
            name: self.0.client.me.name.clone(),
            port,
            addresses: port
                .map(|p| crate::band::lan_addresses().iter().map(|ip| format!("{ip}:{p}")).collect())
                .unwrap_or_default(),
            discovery_error: self.0.discovery_error.lock().unwrap().clone(),
            network_code: network_code(),
        }
    }

    /// Band screens are on at `band_port`: say so in this computer's announcement.
    pub fn announce_band(&self, band_port: u16) {
        *self.0.band_port.lock().unwrap() = Some(band_port);
        self.reannounce();
    }

    /// A service started or ended on the band screens.
    pub fn announce_live(&self, live: bool) {
        let changed = std::mem::replace(&mut *self.0.band_live.lock().unwrap(), live) != live;
        if changed {
            self.reannounce();
        }
    }

    fn reannounce(&self) {
        let (Some(port), Some(daemon)) = (*self.0.port.lock().unwrap(), self.0.mdns.lock().unwrap().clone()) else { return };
        match service_info(&self.0, port) {
            Ok(info) => {
                if let Err(e) = daemon.register(info) {
                    log::warn!("peer sync: couldn't announce the band screens: {e}");
                }
            }
            Err(e) => log::warn!("peer sync: couldn't announce the band screens: {e:#}"),
        }
    }

    pub fn peers(&self) -> Vec<Peer> {
        peer_list(&self.0)
    }

    fn peer_url(&self, peer_id: &str) -> Result<String, String> {
        self.0
            .peers
            .lock()
            .unwrap()
            .get(peer_id)
            .map(|p| p.base_url.clone())
            .ok_or_else(|| "That computer isn't on the network any more.".to_string())
    }
}

fn peer_list(inner: &Inner) -> Vec<Peer> {
    let mut v: Vec<Peer> = inner.peers.lock().unwrap().values().cloned().collect();
    v.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    v
}

fn emit_peers(inner: &Inner) {
    let _ = inner.app.emit(PEERS_EVENT, peer_list(inner));
}

/// A stable id for this installation, so a laptop that re-announces (new IP,
/// woke from sleep) is recognised as the same one.
fn instance_id(db: &Db) -> String {
    const KEY: &str = "peer_instance_id";
    let conn = db.home();
    let existing = conn
        .query_row("SELECT value FROM settings WHERE key = ?1", params![KEY], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<String>(&raw).ok());
    if let Some(id) = existing {
        return id;
    }
    let id = ulid::Ulid::new().to_string().to_lowercase();
    let _ = conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![KEY, serde_json::to_string(&id).unwrap_or_default(), unix_ms()],
    );
    id
}

/// What people call this computer ("Sarah's MacBook Pro").
fn device_name() -> String {
    let run = |cmd: &str, args: &[&str]| {
        std::process::Command::new(cmd)
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty())
    };
    #[cfg(target_os = "macos")]
    if let Some(n) = run("scutil", &["--get", "ComputerName"]) {
        return n;
    }
    run("hostname", &[]).unwrap_or_else(|| "Church Slides".into())
}

/// How this computer announces itself: its id and name for people, and the
/// port its band screens are on once they've been started, else 0 (phones
/// offer to follow them).
fn service_info(inner: &Inner, port: u16) -> Result<mdns_sd::ServiceInfo> {
    let short = &inner.client.me.id[inner.client.me.id.len().saturating_sub(6)..];
    // Instance and host names must be unique on the network; people see
    // `name` from the TXT record, never these.
    let instance = format!("Church Slides {short}");
    let host = format!("church-slides-{short}.local.");
    // "0" while they're off, so a phone knows not to look (older copies say nothing)
    let band = inner.band_port.lock().unwrap().unwrap_or(0).to_string();
    let live = if *inner.band_live.lock().unwrap() { "1" } else { "0" };
    let props = [
        ("id", inner.client.me.id.as_str()),
        ("name", inner.client.me.name.as_str()),
        ("protocol", "1"),
        ("band", band.as_str()),
        ("live", live),
    ];
    Ok(mdns_sd::ServiceInfo::new(SERVICE_TYPE, &instance, &host, "", port, &props[..])?.enable_addr_auto())
}

fn start_discovery(inner: &Arc<Inner>, port: u16) -> Result<()> {
    use mdns_sd::{ServiceDaemon, ServiceEvent};
    let daemon = ServiceDaemon::new()?;
    let info = service_info(inner, port)?;
    daemon.register(info)?;
    let rx = daemon.browse(SERVICE_TYPE)?;
    *inner.mdns.lock().unwrap() = Some(daemon);

    let inner = inner.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(event) = rx.recv_async().await {
            match event {
                ServiceEvent::ServiceResolved(info) => {
                    let Some(id) = info.get_property_val_str("id").map(str::to_string) else { continue };
                    if id == inner.client.me.id {
                        continue;
                    }
                    let Some(ip) = best_address(info.get_addresses().iter().copied()) else { continue };
                    let name = info.get_property_val_str("name").unwrap_or("Church Slides").to_string();
                    let peer = Peer {
                        id: id.clone(),
                        name,
                        base_url: format!("http://{ip}:{}", info.get_port()),
                        manual: false,
                        fullname: Some(info.get_fullname().to_string()),
                    };
                    inner.peers.lock().unwrap().insert(id, peer);
                    emit_peers(&inner);
                }
                ServiceEvent::ServiceRemoved(_, fullname) => {
                    let removed = {
                        let mut peers = inner.peers.lock().unwrap();
                        let before = peers.len();
                        peers.retain(|_, p| p.fullname.as_deref() != Some(fullname.as_str()));
                        before != peers.len()
                    };
                    if removed {
                        emit_peers(&inner);
                    }
                }
                _ => {}
            }
        }
    });
    Ok(())
}

/// The last 4 hex digits of the default router's hardware address. The
/// Wi-Fi name would be friendlier, but macOS and Windows 11 only give it to
/// apps with location permission; the router's address needs none. The
/// *last* digits, because the first ones name the router's maker.
fn network_code() -> Option<String> {
    let gw = netdev::get_default_gateway().ok()?;
    let octets = gw.mac_addr.octets();
    if octets == [0; 6] {
        return None;
    }
    Some(format!("{:02X}{:02X}", octets[4], octets[5]))
}

/// A private IPv4 address first — that's the one on the church Wi-Fi.
fn best_address(addrs: impl Iterator<Item = IpAddr>) -> Option<IpAddr> {
    let mut v4: Vec<Ipv4Addr> = addrs
        .filter_map(|a| match a {
            IpAddr::V4(v) if !v.is_loopback() && !v.is_link_local() => Some(v),
            _ => None,
        })
        .collect();
    v4.sort_by_key(|ip| (!ip.is_private(), ip.octets()));
    v4.first().copied().map(IpAddr::V4)
}

fn prune(inner: &Inner) {
    inner.offers.lock().unwrap().retain(|_, o| o.at.elapsed() < PENDING_TTL);
    inner.access.lock().unwrap().retain(|_, a| a.at.elapsed() < PENDING_TTL || a.status == Status::Accepted);
}

fn router(inner: Arc<Inner>) -> Router {
    Router::new()
        .route("/peer/hello", get(|State(i): State<Arc<Inner>>| async move { Json(i.client.me.clone()) }))
        .route("/peer/offer", post(receive_offer))
        .route("/peer/offer/:id", get(offer_status))
        .route("/peer/access", post(receive_access_request))
        .route("/peer/access/:id", get(access_status))
        .route("/peer/setlists", get(serve_setlists))
        .route("/peer/setlists/:id", get(serve_setlist))
        .route("/peer/library", get(serve_library))
        // A setlist with charts is tens of KB; a whole library with charts a
        // few MB. This is generous headroom for either.
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .with_state(inner)
}

#[derive(Deserialize)]
struct OfferBody {
    from: Hello,
    bundle: SetlistBundle,
}

fn err(code: StatusCode, msg: &str) -> Response {
    (code, Json(json!({ "error": msg }))).into_response()
}

async fn receive_offer(State(inner): State<Arc<Inner>>, Json(body): Json<OfferBody>) -> Response {
    prune(&inner);
    if body.bundle.protocol > PROTOCOL {
        return err(StatusCode::UNPROCESSABLE_ENTITY, "The other computer runs an older Church Slides — update it to receive this.");
    }
    let id = new_id("offer");
    {
        let mut offers = inner.offers.lock().unwrap();
        if offers.len() >= MAX_PENDING {
            return err(StatusCode::TOO_MANY_REQUESTS, "Too many transfers waiting on the other computer.");
        }
        let _ = inner.app.emit(
            OFFER_EVENT,
            json!({
                "offer_id": id,
                "from": body.from,
                "setlist_name": body.bundle.setlist_name,
                "song_count": if body.bundle.library { body.bundle.songs.len() } else { body.bundle.items.len() },
                "library": body.bundle.library,
            }),
        );
        offers.insert(id.clone(), Offer { from: body.from, bundle: body.bundle, status: Status::Pending, at: Instant::now() });
    }
    Json(json!({ "offer_id": id })).into_response()
}

async fn offer_status(State(inner): State<Arc<Inner>>, UrlPath(id): UrlPath<String>) -> Response {
    match inner.offers.lock().unwrap().get(&id) {
        Some(o) => Json(json!({ "status": o.status })).into_response(),
        None => err(StatusCode::NOT_FOUND, "expired"),
    }
}

#[derive(Deserialize)]
struct AccessBody {
    from: Hello,
}

async fn receive_access_request(State(inner): State<Arc<Inner>>, Json(body): Json<AccessBody>) -> Response {
    prune(&inner);
    let id = new_id("access");
    let mut access = inner.access.lock().unwrap();
    if access.values().filter(|a| a.status == Status::Pending).count() >= MAX_PENDING {
        return err(StatusCode::TOO_MANY_REQUESTS, "Too many requests waiting on the other computer.");
    }
    let _ = inner.app.emit(ACCESS_EVENT, json!({ "request_id": id, "from": body.from }));
    access.insert(id.clone(), AccessRequest { from: body.from, status: Status::Pending, token: None, at: Instant::now() });
    Json(json!({ "request_id": id })).into_response()
}

async fn access_status(State(inner): State<Arc<Inner>>, UrlPath(id): UrlPath<String>) -> Response {
    match inner.access.lock().unwrap().get(&id) {
        Some(a) => Json(json!({ "status": a.status, "token": a.token })).into_response(),
        None => err(StatusCode::NOT_FOUND, "expired"),
    }
}

fn authorised(inner: &Inner, headers: &HeaderMap) -> bool {
    headers
        .get(TOKEN_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| inner.granted.lock().unwrap().contains(t))
}

async fn serve_setlists(State(inner): State<Arc<Inner>>, headers: HeaderMap) -> Response {
    if !authorised(&inner, &headers) {
        return err(StatusCode::FORBIDDEN, "not allowed");
    }
    let db = inner.app.state::<Arc<Db>>();
    let result = remote_setlists(&db);
    match result {
        Ok(rows) => Json(rows).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, &format!("{e:#}")),
    }
}

async fn serve_setlist(State(inner): State<Arc<Inner>>, headers: HeaderMap, UrlPath(id): UrlPath<String>) -> Response {
    if !authorised(&inner, &headers) {
        return err(StatusCode::FORBIDDEN, "not allowed");
    }
    let db = inner.app.state::<Arc<Db>>();
    match build_bundle(&db, &id) {
        Ok(b) => Json(b).into_response(),
        Err(e) => err(StatusCode::NOT_FOUND, &format!("{e:#}")),
    }
}

async fn serve_library(State(inner): State<Arc<Inner>>, headers: HeaderMap) -> Response {
    if !authorised(&inner, &headers) {
        return err(StatusCode::FORBIDDEN, "not allowed");
    }
    let db = inner.app.state::<Arc<Db>>();
    match build_library_bundle(&db) {
        Ok(b) => Json(b).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, &format!("{e:#}")),
    }
}

// --- Commands ---------------------------------------------------------------------

fn text(e: PeerError) -> String {
    e.to_string()
}

#[tauri::command]
pub fn peer_sync_info(sync: tauri::State<'_, PeerSync>) -> PeerSyncInfo {
    sync.info()
}

#[tauri::command]
pub fn peer_list_peers(sync: tauri::State<'_, PeerSync>) -> Vec<Peer> {
    sync.peers()
}

/// Add a computer by address ("192.168.1.20" or "192.168.1.20:7778"), for
/// networks where Bonjour doesn't get through.
#[tauri::command]
pub async fn peer_add_manual(sync: tauri::State<'_, PeerSync>, address: String) -> Result<Peer, String> {
    let base_url = church_slides_core::peer::base_url(&address).ok_or("Type the other computer's address.")?;
    let hello = sync.0.client.hello(&base_url).await.map_err(text)?;
    if hello.id == sync.0.client.me.id {
        return Err("That's this computer's own address.".into());
    }
    let peer = Peer { id: hello.id.clone(), name: hello.name, base_url, manual: true, fullname: None };
    sync.0.peers.lock().unwrap().insert(hello.id, peer.clone());
    emit_peers(&sync.0);
    Ok(peer)
}

#[tauri::command]
pub async fn peer_send_setlist(
    sync: tauri::State<'_, PeerSync>,
    db: tauri::State<'_, Arc<Db>>,
    peer_id: String,
    setlist_id: String,
) -> Result<String, String> {
    let bundle = build_bundle(&db, &setlist_id).map_err(|e| format!("{e:#}"))?;
    sync.0.client.send(&sync.peer_url(&peer_id)?, &bundle).await.map_err(text)
}

#[tauri::command]
pub async fn peer_send_library(
    sync: tauri::State<'_, PeerSync>,
    db: tauri::State<'_, Arc<Db>>,
    peer_id: String,
) -> Result<String, String> {
    let bundle = build_library_bundle(&db).map_err(|e| format!("{e:#}"))?;
    sync.0.client.send(&sync.peer_url(&peer_id)?, &bundle).await.map_err(text)
}

/// "pending" | "accepted" | "declined" | "expired"
#[tauri::command]
pub async fn peer_offer_status(sync: tauri::State<'_, PeerSync>, peer_id: String, offer_id: String) -> Result<String, String> {
    sync.0.client.offer_status(&sync.peer_url(&peer_id)?, &offer_id).await.map_err(text)
}

#[tauri::command]
pub async fn peer_request_access(sync: tauri::State<'_, PeerSync>, peer_id: String) -> Result<String, String> {
    sync.0.client.request_access(&sync.peer_url(&peer_id)?).await.map_err(text)
}

/// True once this computer holds a token for `peer_id` (asked before, allowed).
#[tauri::command]
pub fn peer_has_access(sync: tauri::State<'_, PeerSync>, peer_id: String) -> bool {
    sync.0.held.lock().unwrap().contains_key(&peer_id)
}

/// "pending" | "accepted" | "declined" | "expired". On "accepted" the token
/// is kept for the rest of the session.
#[tauri::command]
pub async fn peer_access_status(sync: tauri::State<'_, PeerSync>, peer_id: String, request_id: String) -> Result<String, String> {
    let (status, token) = sync.0.client.access_status(&sync.peer_url(&peer_id)?, &request_id).await.map_err(text)?;
    if let Some(token) = token {
        sync.0.held.lock().unwrap().insert(peer_id, token);
    }
    Ok(status)
}

fn held_token(sync: &PeerSync, peer_id: &str) -> Result<String, String> {
    sync.0
        .held
        .lock()
        .unwrap()
        .get(peer_id)
        .cloned()
        .ok_or_else(|| "Ask the other computer for access first.".to_string())
}

/// The error in words; a forgotten grant (the other app restarted) is dropped here too.
fn forget_if_refused(sync: &PeerSync, peer_id: &str, e: PeerError) -> String {
    if e == PeerError::NeedsAccess {
        sync.0.held.lock().unwrap().remove(peer_id);
    }
    e.to_string()
}

#[tauri::command]
pub async fn peer_remote_setlists(sync: tauri::State<'_, PeerSync>, peer_id: String) -> Result<Vec<RemoteSetlist>, String> {
    let (url, token) = (sync.peer_url(&peer_id)?, held_token(&sync, &peer_id)?);
    sync.0.client.setlists(&url, &token).await.map_err(|e| forget_if_refused(&sync, &peer_id, e))
}

#[tauri::command]
pub async fn peer_fetch_setlist(
    sync: tauri::State<'_, PeerSync>,
    peer_id: String,
    setlist_id: String,
) -> Result<SetlistBundle, String> {
    let (url, token) = (sync.peer_url(&peer_id)?, held_token(&sync, &peer_id)?);
    sync.0.client.setlist(&url, &token, &setlist_id).await.map_err(|e| forget_if_refused(&sync, &peer_id, e))
}

#[tauri::command]
pub async fn peer_fetch_library(sync: tauri::State<'_, PeerSync>, peer_id: String) -> Result<SetlistBundle, String> {
    let (url, token) = (sync.peer_url(&peer_id)?, held_token(&sync, &peer_id)?);
    sync.0.client.library(&url, &token).await.map_err(|e| forget_if_refused(&sync, &peer_id, e))
}

#[derive(Serialize)]
pub struct IncomingOffer {
    from: Hello,
    bundle: SetlistBundle,
}

#[tauri::command]
pub fn peer_incoming_offer(sync: tauri::State<'_, PeerSync>, offer_id: String) -> Result<IncomingOffer, String> {
    sync.0
        .offers
        .lock()
        .unwrap()
        .get(&offer_id)
        .map(|o| IncomingOffer { from: o.from.clone(), bundle: o.bundle.clone() })
        .ok_or_else(|| "That transfer has expired — ask them to send it again.".into())
}

/// The receiver imported (`accepted`) or turned down an offer; the sender
/// sees it on its next status poll.
#[tauri::command]
pub fn peer_respond_offer(sync: tauri::State<'_, PeerSync>, offer_id: String, accepted: bool) {
    if let Some(o) = sync.0.offers.lock().unwrap().get_mut(&offer_id) {
        o.status = if accepted { Status::Accepted } else { Status::Declined };
    }
}

#[tauri::command]
pub fn peer_respond_access(sync: tauri::State<'_, PeerSync>, request_id: String, allow: bool) {
    let mut access = sync.0.access.lock().unwrap();
    let Some(a) = access.get_mut(&request_id) else { return };
    if allow {
        let token = ulid::Ulid::new().to_string();
        sync.0.granted.lock().unwrap().insert(token.clone());
        a.token = Some(token);
        a.status = Status::Accepted;
        log::info!("peer sync: allowed {} to copy setlists", a.from.id);
    } else {
        a.status = Status::Declined;
    }
}

#[tauri::command]
pub fn peer_apply_bundle(
    app: AppHandle,
    db: tauri::State<'_, Arc<Db>>,
    bundle: SetlistBundle,
    decisions: HashMap<String, SongDecision>,
    from_name: String,
) -> Result<ApplySummary, String> {
    let backups = app.path().app_data_dir().ok().map(|d| d.join("sync-backups"));
    apply_bundle(&db, &bundle, &decisions, &from_name, backups.as_deref()).map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_code_is_four_hex_digits_when_there_is_a_router() {
        // No router on a CI machine is fine; with one, it's the short code.
        if let Some(code) = network_code() {
            println!("network code: {code}");
            assert_eq!(code.len(), 4);
            assert!(code.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()));
        }
    }

    #[test]
    fn prefers_private_ipv4() {
        let addrs = ["fe80::1".parse().unwrap(), "8.8.8.8".parse().unwrap(), "192.168.1.9".parse().unwrap()];
        assert_eq!(best_address(addrs.into_iter()), Some("192.168.1.9".parse().unwrap()));
    }
}
