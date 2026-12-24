//! Church Slides' core for the phone apps (docs/roadmap/NATIVE_MOBILE.md):
//! `church_slides_core` behind an interface UniFFI turns into Swift (and
//! later Kotlin). Only what the apps need is exposed, in plain records, so
//! the core can change inside without the apps noticing.

use std::path::Path;
use std::sync::Arc;

use church_slides_core::{
    account, charts, chords, db::Db, library_sync, live, service_items, service_list, setlists,
    song, song_edit_order,
};

uniffi::setup_scaffolding!();

mod chord_edit;
mod feedback;
mod fits_next;
mod nearby;
mod planning;
mod practice;
mod song_edit;
pub use chord_edit::*;
pub use feedback::*;
pub use fits_next::*;
pub use nearby::*;
pub use planning::*;
pub use song_edit::*;

/// What went wrong, in words the app can show.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    #[error("{message}")]
    Failed { message: String },
}

impl From<anyhow::Error> for CoreError {
    fn from(e: anyhow::Error) -> Self {
        CoreError::Failed {
            message: account::plain_message(&e),
        }
    }
}

/// A song in a list: enough to show and pick it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongSummary {
    pub id: String,
    pub title: String,
    pub author: Option<String>,
    /// Its first sung line, to tell it apart in a list (as the web shows).
    pub first_line: Option<String>,
    /// From a search: the line of words that matched (None when the title did).
    pub matched_line: Option<String>,
    /// The key its chart is written in, if it has one.
    pub key: Option<String>,
    /// What tells it from another song of the same title, shown in brackets
    /// after it: "Agnus Dei (Michael W. Smith)".
    pub copy_hint: Option<String>,
    pub updated_at: i64,
}

/// A song with its words.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Song {
    pub id: String,
    pub title: String,
    pub body_text: String,
    pub author: Option<String>,
    pub ccli: Option<String>,
    pub copyright: Option<String>,
    pub slide_order: Option<String>,
}

/// One slide of a song: its section and words.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongSlide {
    /// "verse 1", "chorus".
    pub section: String,
    /// verse, chorus, bridge, tag, intro, outro, pre-chorus, instrumental, other.
    pub section_kind: String,
    /// The first slide of its section.
    pub starts_section: bool,
    pub lyrics: String,
}

/// One line of a chart: chords over words, as two rows of characters for a
/// fixed-width font (chords pushed apart so they never run together).
#[derive(Debug, Clone, uniffi::Record)]
pub struct ChartLineRows {
    /// Empty when the line has no chords.
    pub chords: String,
    /// Empty for a chords-only line (an intro, a turnaround).
    pub lyrics: String,
    /// The same line as pieces of words under their chords, for a
    /// proportional font: each chord sits over the start of its piece.
    pub segments: Vec<ChordSegment>,
}

/// Words with the chord played on them (none before the line's first chord).
#[derive(Debug, Clone, uniffi::Record)]
pub struct ChordSegment {
    pub chord: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ChartSectionRows {
    /// As the sheet writes it: "Verse 1", "Chorus".
    pub label: String,
    /// verse, chorus, bridge… (read from the label, for its colour).
    pub kind: String,
    pub stanzas: Vec<Vec<ChartLineRows>>,
}

/// A key a song can be moved to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct KeyChoice {
    /// Spelled as a band writes it (minor for a minor song).
    pub key: String,
    /// Semitones from the written key, the nearest way.
    pub semitones: i32,
}

/// A song's chord chart in the key it's shown in.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SongChart {
    /// The key the chart is written in, if known.
    pub written_key: Option<String>,
    /// The key the chords are in as shown. None when the written key isn't
    /// known: the chords can't be moved then.
    pub shown_key: Option<String>,
    /// Keys to move to, lowest first; empty when the written key isn't known.
    pub key_choices: Vec<KeyChoice>,
    pub sections: Vec<ChartSectionRows>,
    /// Semitones the chords are moved from the written key (-5 to 6).
    pub shift: i32,
    /// How often the stored chart writes each chord, as Listen is sent it.
    pub chord_counts: Vec<u32>,
}

/// The colour family of a key (0 = C … 11 = B; a minor key takes its
/// relative major's), for the per-key colours every app uses. None if it
/// can't be read.
#[uniffi::export]
pub fn key_family(key: String) -> Option<u8> {
    chords::key_family(&key)
}

/// A key can be noted for the band even when the song has no chord chart.
#[uniffi::export]
pub fn service_key_choices(written_key: Option<String>) -> Vec<String> {
    let key = written_key
        .as_deref()
        .filter(|k| setlists::is_key_name(k))
        .unwrap_or("C");
    chords::key_choices(key)
        .into_iter()
        .map(|(k, _)| k)
        .collect()
}

/// What a service holds, in order.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceItem {
    pub id: String,
    /// "song", "scripture" or "text".
    pub kind: String,
    /// The song's title, or the passage's reference, or the text's title.
    pub title: String,
    pub song_id: Option<String>,
    /// The key the song is played in for this service, if set.
    pub key: Option<String>,
    /// The chart's key, including a key-only chart with no chords placed yet.
    pub written_key: Option<String>,
    /// A song's first sung line.
    pub first_line: Option<String>,
    /// A song whose words or order were changed for this service.
    pub own_version: bool,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceDetail {
    pub id: String,
    pub name: String,
    pub service_date: Option<String>,
    pub items: Vec<ServiceItem>,
}

/// A service in a list.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceSummary {
    pub id: String,
    pub name: String,
    /// The day it's for, `YYYY-MM-DD`, if set.
    pub service_date: Option<String>,
    /// Its items' names, in order.
    pub item_names: Vec<String>,
    /// Beside the name: its date ("Sun 6 Dec", or the year when the name says
    /// the day), else "used 3 days ago" / "created 1 hr ago"; as on the web.
    pub date_label: Option<String>,
    /// The second line: "5 songs · A · B", or "No songs yet".
    pub items_line: String,
}

/// Services as every app lists them.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ServiceGroups {
    /// Coming up, soonest first.
    pub upcoming: Vec<ServiceSummary>,
    /// Past, latest first.
    pub past: Vec<ServiceSummary>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn service_summary(s: setlists::SetlistRow, offset_min: i32) -> ServiceSummary {
    let date_label = service_list::row_date(&s, now_ms(), offset_min);
    let items_line = service_list::row_items(&s);
    let service_date = service_list::service_day(&s, offset_min);
    ServiceSummary {
        id: s.id,
        name: s.name,
        service_date,
        item_names: s.song_titles,
        date_label,
        items_line,
    }
}

// --- Signing in ------------------------------------------------------------------

/// Where the phone keeps the refresh token: its Keychain (Swift).
#[uniffi::export(with_foreign)]
pub trait SecureStore: Send + Sync {
    fn get(&self) -> Option<String>;
    fn set(&self, secret: String) -> bool;
    fn delete(&self);
}

struct Store(Arc<dyn SecureStore>);

impl account::SecretStore for Store {
    fn get(&self) -> anyhow::Result<Option<String>> {
        Ok(self.0.get())
    }
    fn set(&self, secret: &str) -> anyhow::Result<()> {
        if self.0.set(secret.to_string()) {
            Ok(())
        } else {
            anyhow::bail!("Couldn't keep the sign-in on this device")
        }
    }
    fn delete(&self) -> anyhow::Result<()> {
        self.0.delete();
        Ok(())
    }
}

/// An organization the signed-in person belongs to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Organization {
    pub id: String,
    pub name: String,
    /// owner, admin, operator, set_leader, member.
    pub role: String,
}

/// An organization that added this person and waits for their yes.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Invitation {
    pub id: String,
    pub organization_id: String,
    pub organization_name: String,
    pub role: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AccountState {
    pub signed_in: bool,
    pub email: Option<String>,
    pub name: Option<String>,
    pub organizations: Vec<Organization>,
    pub invitations: Vec<Invitation>,
    /// The server, when it isn't the official one (a test server).
    pub other_server: Option<String>,
}

fn account_state(st: account::AccountStatus) -> AccountState {
    AccountState {
        signed_in: st.signed_in,
        email: st.email,
        name: st.display_name,
        organizations: st
            .memberships
            .into_iter()
            .map(|m| Organization {
                id: m.org_id,
                name: m.org_name,
                role: m.role,
            })
            .collect(),
        invitations: st
            .invitations
            .into_iter()
            .map(|i| Invitation {
                id: i.id,
                organization_id: i.org_id,
                organization_name: i.org_name,
                role: i.role,
            })
            .collect(),
        other_server: (!st.server_is_default).then_some(st.server),
    }
}

/// What an invite did, and the account as it stands after.
#[derive(Debug, Clone, uniffi::Record)]
pub struct JoinedOrganization {
    pub account: AccountState,
    pub organization: Organization,
    /// False when this person was in it already (they keep their role).
    pub joined: bool,
}

/// The address a phone's sign-in comes back to: the app's own link.
pub const SIGN_IN_LINK: &str = "app.churchslides.mobile:/oauth/callback";

/// Signing in, for the phone: the shared core's (`church_slides_core::account`)
/// with the iPhone's Keychain and its own link back from the sign-in sheet.
#[derive(uniffi::Object)]
pub struct Account {
    app_data: std::path::PathBuf,
    pending: std::sync::Mutex<Option<account::PendingSignIn>>,
}

/// What the sign-in sheet needs: the page to open and the link scheme that
/// ends it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SignInStart {
    pub url: String,
    pub callback_scheme: String,
}

#[uniffi::export(async_runtime = "tokio")]
impl Account {
    /// Set up once at launch: the app's folder, its Keychain, and (a test
    /// build) another server, whose document the app can't be found by, so
    /// it registers itself.
    #[uniffi::constructor]
    pub fn new(app_data: String, store: Arc<dyn SecureStore>, server: Option<String>) -> Arc<Self> {
        let test_server = server.as_deref().map(str::trim).filter(|s| !s.is_empty());
        if let Some(s) = test_server {
            account::set_server(s);
        }
        account::set_secret_store(Box::new(Store(store)));
        account::set_app_client(account::AppClient {
            metadata_document: test_server
                .is_none()
                .then(|| "https://app.churchslides.app/oauth/ios-client.json".into()),
            name: "Church Slides for iPhone and iPad".into(),
            redirect_uri: SIGN_IN_LINK.into(),
            application_type: "native".into(),
        });
        Arc::new(Self {
            app_data: app_data.into(),
            pending: std::sync::Mutex::new(None),
        })
    }

    /// As last known on this device (no network).
    pub fn state(&self) -> AccountState {
        account_state(account::status(&self.app_data))
    }

    /// Check with the server: name and organizations, or signed out
    /// elsewhere. Offline, it's as last known.
    pub async fn refresh(&self) -> AccountState {
        account_state(
            account::refresh_status(&self.app_data)
                .await
                .unwrap_or_else(|_| account::status(&self.app_data)),
        )
    }

    /// Start signing in: open `url` in the sign-in sheet, which ends when the
    /// server sends it to `callback_scheme`.
    pub async fn begin_sign_in(&self, invite: Option<String>) -> Result<SignInStart, CoreError> {
        let pending = account::begin_sign_in(SIGN_IN_LINK, invite.as_deref()).await?;
        let start = SignInStart {
            url: pending.url.clone(),
            callback_scheme: "app.churchslides.mobile".into(),
        };
        *self.pending.lock().unwrap() = Some(pending);
        Ok(start)
    }

    /// Finish with the address the sign-in sheet ended on.
    pub async fn finish_sign_in(&self, reply: String) -> Result<AccountState, CoreError> {
        let pending = self
            .pending
            .lock()
            .unwrap()
            .take()
            .ok_or_else(|| CoreError::Failed {
                message: "Start signing in again.".into(),
            })?;
        let code = account::code_from_reply(&pending, &reply)?;
        Ok(account_state(
            account::finish_sign_in(&self.app_data, &pending, &code).await?,
        ))
    }

    /// Whether the organization's service is live right now.
    pub async fn live_now(&self, org_id: String) -> bool {
        account::api(&self.app_data, "GET", &format!("/orgs/{org_id}/live"), None)
            .await
            .ok()
            .and_then(|v| v.get("hostConnected").and_then(serde_json::Value::as_bool))
            .unwrap_or(false)
    }

    /// Join an organization that added this person, or say no to it.
    pub async fn answer_invitation(&self, id: String, join: bool) -> Result<AccountState, CoreError> {
        Ok(account_state(account::answer_invitation(&self.app_data, &id, join).await?))
    }

    /// Join an organization with an invite (a link or its code), signed in.
    pub async fn accept_invite(&self, invite: String) -> Result<JoinedOrganization, CoreError> {
        let (status, accepted) = account::accept_invite(&self.app_data, &invite).await?;
        Ok(JoinedOrganization {
            account: account_state(status),
            organization: Organization {
                id: accepted.membership.org_id,
                name: accepted.membership.org_name,
                role: accepted.membership.role,
            },
            joined: accepted.joined,
        })
    }

    /// Where to connect to follow the service: a one-use address, good for
    /// two minutes (ask again for every connection).
    pub async fn live_ticket(&self, org_id: String) -> Result<String, CoreError> {
        let v = account::api(
            &self.app_data,
            "POST",
            &format!("/orgs/{org_id}/live/member-ticket"),
            None,
        )
        .await?;
        v.get("url")
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| CoreError::Failed {
                message: "The server didn't say where to follow.".into(),
            })
    }

    pub async fn sign_out(&self) -> AccountState {
        account_state(
            account::sign_out(&self.app_data)
                .await
                .unwrap_or_else(|_| account::status(&self.app_data)),
        )
    }

    /// A key for Ask, or none when this organization or role doesn't include it.
    pub async fn assistant_key(&self, org_id: String) -> Result<Option<AiKey>, CoreError> {
        match account::api(&self.app_data, "POST", &format!("/orgs/{org_id}/ai/key"), None).await {
            Ok(v) => {
                if !agent_allowed(&v) {
                    return Ok(None);
                }
                let key = v.get("key").and_then(|k| k.as_str()).unwrap_or("");
                let base = v.get("baseUrl").and_then(|k| k.as_str()).unwrap_or("");
                if key.is_empty() || base.is_empty() {
                    return Ok(None);
                }
                Ok(Some(AiKey {
                    key: key.to_string(),
                    base_url: base.to_string(),
                    expires_at: v.get("expiresAt").and_then(|n| n.as_i64()).unwrap_or(0),
                }))
            }
            Err(e) if refused_plan(&e) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    /// The tools Ask may use on this organization's library, and the notes that go with them.
    pub async fn assistant_tools(&self, org_id: String) -> Result<AssistantTools, CoreError> {
        let v = account::api(&self.app_data, "GET", &format!("/orgs/{org_id}/assistant/tools"), None).await?;
        let tools = v
            .get("tools")
            .and_then(|t| t.as_array())
            .map(|list| {
                list.iter()
                    .filter_map(|t| {
                        let name = t.get("name")?.as_str()?.to_string();
                        Some(AssistantTool {
                            name,
                            title: t.get("title").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                            description: t.get("description").and_then(|s| s.as_str()).unwrap_or("").to_string(),
                            input_schema_json: t.get("inputSchema").map(|s| s.to_string()).unwrap_or_else(|| "{}".into()),
                            destructive: t
                                .pointer("/annotations/destructiveHint")
                                .and_then(|b| b.as_bool())
                                .unwrap_or(false),
                            read_only: t
                                .pointer("/annotations/readOnlyHint")
                                .and_then(|b| b.as_bool())
                                .unwrap_or(false),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(AssistantTools {
            tools,
            instructions: v.get("instructions").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        })
    }

    /// Run one Ask tool. A refusal is text for the model, not a failed call.
    pub async fn assistant_call(
        &self,
        org_id: String,
        name: String,
        arguments_json: String,
    ) -> Result<AssistantResult, CoreError> {
        let args = match tool_arguments(&arguments_json) {
            Ok(args) => args,
            Err(text) => {
                return Ok(AssistantResult {
                    text: text.to_string(),
                    is_error: true,
                })
            }
        };
        let body = serde_json::json!({ "name": name, "arguments": args });
        let v = account::api(
            &self.app_data,
            "POST",
            &format!("/orgs/{org_id}/assistant/call"),
            Some(body),
        )
        .await?;
        Ok(AssistantResult {
            text: v.get("text").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            is_error: v.get("isError").and_then(|b| b.as_bool()).unwrap_or(false),
        })
    }
}

/// A short-lived key for the organization's AI gateway.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AiKey {
    pub key: String,
    pub base_url: String,
    pub expires_at: i64,
}

/// One thing Ask can do, as the server describes it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AssistantTool {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input_schema_json: String,
    pub destructive: bool,
    pub read_only: bool,
}

/// The tools, and the notes that go with them.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AssistantTools {
    pub tools: Vec<AssistantTool>,
    pub instructions: String,
}

/// What one tool answered.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AssistantResult {
    pub text: String,
    pub is_error: bool,
}

/// Ask only when the key lists `agent`. A missing list is not a yes.
fn agent_allowed(value: &serde_json::Value) -> bool {
    value
        .get("features")
        .and_then(|f| f.as_array())
        .is_some_and(|list| list.iter().any(|x| x.as_str() == Some("agent")))
}

/// Tool arguments must be a JSON object. Anything else is refused, not run as `{}`.
fn tool_arguments(raw: &str) -> Result<serde_json::Value, &'static str> {
    match serde_json::from_str::<serde_json::Value>(raw) {
        Ok(v) if v.is_object() => Ok(v),
        _ => Err("the arguments weren't valid JSON. Try again."),
    }
}

/// 402 and 403 mean Ask isn't on this plan or for this role: not a failure to show.
fn refused_plan(err: &anyhow::Error) -> bool {
    err.downcast_ref::<account::ServerRefused>()
        .is_some_and(|r| r.status == 402 || r.status == 403)
}

/// The server, reached with this device's sign-in.
struct PhoneServer<'a> {
    app_data: &'a std::path::Path,
}

impl library_sync::Server for PhoneServer<'_> {
    fn call<'a>(
        &'a self,
        method: &'a str,
        path: &'a str,
        body: Option<serde_json::Value>,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = anyhow::Result<serde_json::Value>> + Send + 'a>,
    > {
        Box::pin(account::api(self.app_data, method, path, body))
    }
}

/// How a sync went, in words when it didn't.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SyncResult {
    /// The library changed here (refresh the screens).
    pub changed: bool,
    /// "offline", "signed_out", "refused" (a change the server turned down),
    /// "error", or None when all's well.
    pub problem: Option<String>,
    pub message: Option<String>,
}

// --- Libraries -------------------------------------------------------------------

/// The libraries on this device: its own (`<folder>/library.db`), and a copy
/// of each organization's (`<folder>/orgs/<id>/library.db`, as on the
/// desktop). One is open at a time.
#[derive(uniffi::Object)]
pub struct Library {
    db: Arc<Db>,
}

#[uniffi::export]
impl Library {
    /// Open (or make) the library at `path`. A new one starts with the
    /// public-domain example hymns, as on the desktop.
    #[uniffi::constructor]
    pub fn open(path: String) -> Result<Arc<Self>, CoreError> {
        Ok(Arc::new(Self {
            db: Arc::new(Db::open(Path::new(&path))?),
        }))
    }

    /// Open an organization's library (made on first use, then filled by
    /// syncing), or with None this device's own.
    pub fn open_organization(&self, org_id: Option<String>) -> Result<(), CoreError> {
        let home = self.db.home_path().to_path_buf();
        let path = match org_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            None => home,
            Some(id)
                if id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') =>
            {
                let dir = home
                    .parent()
                    .unwrap_or(std::path::Path::new("."))
                    .join("orgs")
                    .join(id);
                std::fs::create_dir_all(&dir).map_err(anyhow::Error::from)?;
                dir.join("library.db")
            }
            Some(_) => {
                return Err(CoreError::Failed {
                    message: "That isn't an organization.".into(),
                })
            }
        };
        Ok(self.db.switch_to(&path)?)
    }

    /// The organization whose library is open, or None for this device's own.
    pub fn open_organization_id(&self) -> Option<String> {
        library_sync::org_of(self.db.home_path(), &self.db.open_path())
    }

    pub fn songs(&self) -> Result<Vec<SongSummary>, CoreError> {
        Ok(self.with_keys(self.db.list_songs()?.into_iter().map(summary).collect()))
    }

    /// Songs whose title or words match `query`, each with the line that matched.
    pub fn search_songs(&self, query: String) -> Result<Vec<SongSummary>, CoreError> {
        let rows = self.db.search_songs(&query)?;
        let found = rows
            .into_iter()
            .map(|row| {
                let line = matched_line(&row.title, &row.body_text, &query);
                let mut s = summary(row);
                s.matched_line = line;
                s
            })
            .collect();
        Ok(self.with_keys(found))
    }

    pub fn song(&self, id: String) -> Result<Option<Song>, CoreError> {
        Ok(self.db.get_song(&id)?.map(|s| Song {
            id: s.id,
            title: s.title,
            body_text: s.body_text,
            author: s.author,
            ccli: s.ccli,
            copyright: s.copyright,
            slide_order: s.slide_order,
        }))
    }

    /// A song's slides in the order it's sung: its Order, or each section
    /// once as written when it has none.
    /// `item_id`: its place in a service, which may have slides of its own.
    pub fn song_slides(&self, id: String, item_id: Option<String>) -> Result<Vec<SongSlide>, CoreError> {
        let Some(s) = self.db.get_song(&id)? else {
            return Ok(Vec::new());
        };
        Ok(
            song_edit_order::sung_slides(&s.body_text, s.slide_order.as_deref(), self.own_slides(item_id)?.as_deref())
                .into_iter()
                .map(|sl| SongSlide {
                    section: sl.section.label(),
                    section_kind: sl.section.kind.name().to_string(),
                    starts_section: sl.order_in_section == 0,
                    lyrics: sl.lyrics,
                })
                .collect(),
        )
    }

    /// A song's chord chart, moved to `key` (a service's key) when given, or
    /// None if the song has no chart. `item_id`: its place in a service, which
    /// may have slides of its own.
    pub fn song_chart(
        &self,
        id: String,
        item_id: Option<String>,
        key: Option<String>,
    ) -> Result<Option<SongChart>, CoreError> {
        let Some(row) = charts::get_charts(&self.db, std::slice::from_ref(&id))?.remove(&id) else {
            return Ok(None);
        };
        let body = self.db.get_song(&id)?.map(|s| s.body_text).unwrap_or_default();
        let own = self.own_slides(item_id)?;
        let Some(mut chart) = practice::shown_chart(&body, own.as_deref(), &row.chart_json) else {
            return Ok(None);
        };
        // a chart with no chords placed is only words (`chartHasChords`, as on the web)
        if !chart
            .sections
            .iter()
            .flat_map(|s| &s.stanzas)
            .flatten()
            .any(|l| !l.chords.is_empty())
        {
            return Ok(None);
        }
        // the key kept beside the chart, when the chart itself has none
        let written = row.original_key.clone().or_else(|| chart.key.clone());
        if chart.key.is_none() {
            chart.key = written.clone();
        }
        // Without a written key nothing can move, whatever key is asked for.
        let key = key.filter(|k| !k.trim().is_empty() && written.is_some());
        let semitones = chords::service_transpose(chart.key.as_deref(), key.as_deref());
        let shown =
            chords::transpose_chart(&chart, semitones, key.as_deref().or(chart.key.as_deref()));
        let key_choices = written
            .as_deref()
            .map(|w| {
                chords::key_choices(w)
                    .into_iter()
                    .map(|(key, semitones)| KeyChoice { key, semitones })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Some(SongChart {
            written_key: written,
            sections: chart_rows(&shown),
            shown_key: shown.key,
            key_choices,
            shift: semitones,
            chord_counts: practice::chord_counts(&row.chart_json).unwrap_or_default(),
        }))
    }

    /// A service with its items, or None if it's gone.
    pub fn service(&self, id: String) -> Result<Option<ServiceDetail>, CoreError> {
        let Some(d) = setlists::get_setlist(&self.db, &id)? else {
            return Ok(None);
        };
        let keys = charts::service_chart_keys(&self.db, &id)?;
        let items = d
            .items
            .into_iter()
            .map(|it| {
                let title = match (&it.song, &it.item.content) {
                    (Some(song), _) => song.title.clone(),
                    (None, Some(c)) => setlists::item_label(c).unwrap_or_default(),
                    (None, None) => String::new(),
                };
                let first_line = if it.item.kind == "text" {
                    service_items::text_first_line(it.item.slides_override.as_deref())
                } else {
                    it.song.as_ref().and_then(|s| first_line(&s.body_text))
                };
                let written_key = it
                    .item
                    .song_id
                    .as_ref()
                    .and_then(|id| keys.get(id).cloned().flatten());
                ServiceItem {
                    own_version: it.item.kind == "song"
                        && it.item.slides_override.as_deref().and_then(song_edit_order::own_slides).is_some(),
                    id: it.item.id,
                    kind: it.item.kind,
                    title,
                    song_id: it.item.song_id,
                    key: it.item.song_key,
                    written_key,
                    first_line,
                }
            })
            .collect();
        Ok(Some(ServiceDetail {
            id: d.setlist.id,
            name: d.setlist.name,
            service_date: d.setlist.service_date,
            items,
        }))
    }

    pub fn services(&self) -> Result<Vec<ServiceSummary>, CoreError> {
        Ok(setlists::list_setlists(&self.db)?
            .into_iter()
            .map(|s| service_summary(s, 0))
            .collect())
    }

    /// Services, coming and past, as every app lists them. `today` is
    /// `YYYY-MM-DD` on this device; `utc_offset_minutes` its offset from UTC.
    pub fn services_grouped(
        &self,
        today: String,
        utc_offset_minutes: i32,
    ) -> Result<ServiceGroups, CoreError> {
        let (upcoming, past) = service_list::group_services(
            setlists::list_setlists(&self.db)?,
            &today,
            utc_offset_minutes,
        );
        Ok(ServiceGroups {
            upcoming: upcoming
                .into_iter()
                .map(|s| service_summary(s, utc_offset_minutes))
                .collect(),
            past: past
                .into_iter()
                .map(|s| service_summary(s, utc_offset_minutes))
                .collect(),
        })
    }
}

/// A chart as rows of characters for a fixed-width font, section by section.
fn chart_rows(chart: &chords::ChordChart) -> Vec<ChartSectionRows> {
    chart
        .sections
        .iter()
        .map(|sec| ChartSectionRows {
            label: sec.label.clone(),
            kind: song::parse_section_tag(&sec.label).kind.name().to_string(),
            stanzas: sec
                .stanzas
                .iter()
                .map(|st| {
                    st.iter()
                        .map(|l| {
                            let (chords, lyrics) = chords::render_chord_rows(l);
                            let segments = chords::chord_segments(l)
                                .into_iter()
                                .map(|(chord, text)| ChordSegment { chord, text })
                                .collect();
                            ChartLineRows {
                                chords: chords.trim_end().to_string(),
                                lyrics,
                                segments,
                            }
                        })
                        .collect()
                })
                .collect(),
        })
        .collect()
}

fn summary(s: church_slides_core::db::SongRow) -> SongSummary {
    let first_line = first_line(&s.body_text);
    SongSummary {
        id: s.id,
        title: s.title,
        author: s.author,
        first_line,
        matched_line: None,
        key: None,
        copy_hint: None,
        updated_at: s.updated_at,
    }
}

impl Library {
    /// Each song's usual key: the key its services use most, else its chart's
    /// written key (one read for the whole list).
    fn with_keys(&self, mut songs: Vec<SongSummary>) -> Vec<SongSummary> {
        let Ok(mut keys) = church_slides_core::song_keys::list_usual_keys(&self.db) else {
            return songs;
        };
        for s in &mut songs {
            s.key = keys.remove(&s.id);
        }
        // Copies are told apart against the whole library, not only the
        // songs a search found.
        if let Ok(all) = self.db.list_songs() {
            let copies: Vec<_> = all
                .iter()
                .map(|r| church_slides_core::song_copies::CopySong {
                    id: &r.id,
                    title: &r.title,
                    author: r.author.as_deref(),
                    body_text: &r.body_text,
                })
                .collect();
            let mut hints = church_slides_core::song_copies::copy_hints(&copies);
            for s in &mut songs {
                s.copy_hint = hints.remove(&s.id);
            }
        }
        songs
    }
}

/// The line of a song's words holding the most of the search's words, when
/// it was found by its words rather than its title (as the web shows it).
fn matched_line(title: &str, body: &str, query: &str) -> Option<String> {
    let words: Vec<String> = song::tokenize(query);
    if words.is_empty() {
        return None;
    }
    let title_words = song::tokenize(title);
    if words
        .iter()
        .all(|w| title_words.iter().any(|t| t.starts_with(w.as_str())))
    {
        return None;
    }
    body.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('['))
        .map(|l| {
            let lw = song::tokenize(l);
            (
                words
                    .iter()
                    .filter(|w| lw.iter().any(|t| t.starts_with(w.as_str())))
                    .count(),
                l,
            )
        })
        .filter(|(n, _)| *n > 0)
        .max_by_key(|(n, _)| *n)
        .map(|(_, l)| l.to_string())
}

/// A song's first sung line: the first line of its first slide with words.
fn first_line(body: &str) -> Option<String> {
    song::parse_song(body).slides.into_iter().find_map(|sl| {
        sl.lyrics
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(str::to_string)
    })
}

#[uniffi::export(async_runtime = "tokio")]
impl Library {
    /// Send this device's changes to the open organization's library and
    /// bring everyone else's down. Nothing to do for the device's own.
    pub async fn sync(&self, account: Arc<Account>) -> SyncResult {
        let Some(org) = self.open_organization_id() else {
            return SyncResult {
                changed: false,
                problem: None,
                message: None,
            };
        };
        let changed = std::sync::atomic::AtomicBool::new(false);
        let mark = || changed.store(true, std::sync::atomic::Ordering::Relaxed);
        let server = PhoneServer {
            app_data: &account.app_data,
        };
        let result = library_sync::cycle(&self.db, &org, &server, &mark).await;
        let changed = changed.load(std::sync::atomic::Ordering::Relaxed);
        match result {
            Ok(None) => SyncResult {
                changed,
                problem: None,
                message: None,
            },
            Ok(Some((code, text))) => SyncResult {
                changed,
                problem: Some("refused".into()),
                message: Some(match code.as_str() {
                    "forbidden" => "Couldn't save a change: your role can't edit that.".into(),
                    "in_use" => "Couldn't delete it: a service still uses it.".into(),
                    "deleted" => "Someone deleted that on another device.".into(),
                    _ => format!("Couldn't save a change: {text}"),
                }),
            },
            Err(e) if e.is::<account::SignedOut>() => SyncResult {
                changed,
                problem: Some("signed_out".into()),
                message: Some(e.to_string()),
            },
            Err(e) => {
                let text = format!("{e:#}");
                let offline =
                    text.contains("Couldn't reach") || text.contains("error sending request");
                SyncResult {
                    changed,
                    problem: Some(if offline { "offline" } else { "error" }.into()),
                    message: (!offline).then_some(text),
                }
            }
        }
    }
}

// --- Following live ------------------------------------------------------------

/// What the follow screen shows now.
#[derive(Debug, Clone, uniffi::Record)]
pub struct LiveView {
    /// Connected, but no service is live (or it ended).
    pub idle: bool,
    pub service_name: Option<String>,
    /// None until the room has said which slide is up.
    pub song_title: Option<String>,
    pub song_author: Option<String>,
    /// "Song 2 of 5".
    pub song_place: Option<String>,
    /// The key the band plays it in, if known.
    pub key: Option<String>,
    /// The slide up now: its section ("verse 1"), kind (for its colour), words.
    pub section: Option<String>,
    pub section_kind: Option<String>,
    pub lyrics: String,
    /// The slide after it in this song, if any.
    pub next_section: Option<String>,
    pub next_lyrics: Option<String>,
    /// On a song's last slide: the song after it.
    pub next_song: Option<String>,
    /// The screen is blanked.
    pub blank: bool,
    /// The song's chart in the band's key, if it has one.
    pub chart: Vec<ChartSectionRows>,
    /// Which chart section the slide up now is in.
    pub chart_section: Option<u32>,
}

/// One followed service: give it each text frame from the room.
#[derive(uniffi::Object, Default)]
pub struct LiveFollow {
    room: std::sync::Mutex<live::LiveRoom>,
}

#[uniffi::export]
impl LiveFollow {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// Read one message. True when the screen should change.
    pub fn receive(&self, text: String) -> bool {
        self.room.lock().unwrap().receive(&text)
    }

    pub fn view(&self) -> LiveView {
        let room = self.room.lock().unwrap();
        let mut v = LiveView {
            idle: room.idle,
            service_name: room.name.clone(),
            song_title: None,
            song_author: None,
            song_place: None,
            key: None,
            section: None,
            section_kind: None,
            lyrics: String::new(),
            next_section: None,
            next_lyrics: None,
            next_song: None,
            blank: room.position.as_ref().is_some_and(|p| p.blank != "none"),
            chart: Vec::new(),
            chart_section: None,
        };
        let Some((idx, song)) = room.current_song() else {
            return v;
        };
        let slide_idx = room
            .position
            .as_ref()
            .map_or(0, |p| p.slide_idx)
            .min(song.slides.len().saturating_sub(1));
        v.song_title = Some(song.title.clone());
        v.song_author = song.author.clone();
        v.song_place = Some(format!("Song {} of {}", idx + 1, room.songs.len()));
        if let Some((section, words)) = song.slides.get(slide_idx) {
            if !words.trim().is_empty() {
                v.section = Some(section.label());
                v.section_kind = Some(section.kind.name().to_string());
                v.lyrics = words.clone();
            }
        }
        if let Some((section, words)) = song.slides.get(slide_idx + 1) {
            v.next_section = Some(section.label());
            v.next_lyrics = Some(words.clone());
        } else {
            v.next_song = room.songs.get(idx + 1).map(|s| s.title.clone());
        }
        if let Some((chart, key)) = live::chart_in_band_key(song) {
            v.key = key;
            if let Some((section, _)) = song.slides.get(slide_idx) {
                v.chart_section = live::chart_section_for(&chart, *section).map(|i| i as u32);
            }
            v.chart = chart_rows(&chart);
        }
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_search_by_words_shows_the_line_that_matched() {
        assert_eq!(
            matched_line(
                "Abide With Me",
                "[V1]\nAbide with me\nFast falls the eventide",
                "eventide"
            )
            .as_deref(),
            Some("Fast falls the eventide")
        );
        assert_eq!(
            matched_line("Abide With Me", "[V1]\nAbide with me", "abide"),
            None,
            "found by its title"
        );
        assert_eq!(
            matched_line("X", "[V1]\nOne line\nThe darkness deepens", "dark deep").as_deref(),
            Some("The darkness deepens")
        );
    }

    #[test]
    fn a_new_library_has_the_example_hymns_and_finds_them() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let songs = lib.songs().unwrap();
        assert!(!songs.is_empty(), "seeded with public-domain hymns");
        let first = &songs[0];
        let found = lib.search_songs(first.title.clone()).unwrap();
        assert!(found.iter().any(|s| s.id == first.id));
        assert_eq!(
            lib.song(first.id.clone()).unwrap().unwrap().title,
            first.title
        );
        assert!(lib.services().unwrap().is_empty());
        let slides = lib.song_slides(first.id.clone(), None).unwrap();
        assert!(!slides.is_empty() && slides[0].starts_section);
    }

    #[test]
    fn a_chart_comes_in_the_services_key() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let song = lib.songs().unwrap().remove(0);
        let json = r#"{"version":1,"key":"G","tempo":null,"time":null,"sections":[{"label":"Verse 1","stanzas":[[{"text":"Abide with me","chords":[{"pos":0,"chord":"G"},{"pos":6,"chord":"D/F#"}]}]]},{"label":"Chorus","stanzas":[[{"text":"","chords":[{"pos":0,"chord":"C"}]}]]}]}"#;
        let put = |id: &str, json: &str, key: Option<&str>| {
            lib.db.conn().lock().unwrap().execute(
                "INSERT OR REPLACE INTO song_charts (song_id, chart_json, original_key, updated_at) VALUES (?1, ?2, ?3, 0)",
                rusqlite::params![id, json, key],
            ).unwrap();
        };
        put(&song.id, json, None);
        let written = lib.song_chart(song.id.clone(), None, None).unwrap().unwrap();
        assert_eq!(
            (written.written_key.as_deref(), written.shown_key.as_deref()),
            (Some("G"), Some("G"))
        );
        assert_eq!(written.sections[0].stanzas[0][0].chords, "G     D/F#");
        let in_a = lib
            .song_chart(song.id.clone(), None, Some("A".into()))
            .unwrap()
            .unwrap();
        assert_eq!(in_a.shown_key.as_deref(), Some("A"));
        assert_eq!(in_a.sections[0].stanzas[0][0].chords, "A     E/G#");
        assert_eq!(in_a.sections[0].stanzas[0][0].lyrics, "Abide with me");
        assert_eq!(
            (
                in_a.sections[1].kind.as_str(),
                in_a.sections[1].stanzas[0][0].chords.as_str()
            ),
            ("chorus", "D")
        );
        assert!(lib.song_chart("nope".into(), None, None).unwrap().is_none());
        assert_eq!(written.key_choices.len(), 12);
        assert_eq!(key_family("Em".into()), Some(7));

        // No written key: the chords can't move, and no key is claimed.
        let unkeyed = json.replace(r#""key":"G""#, r#""key":null"#);
        put(&song.id, &unkeyed, None);
        let c = lib
            .song_chart(song.id.clone(), None, Some("A".into()))
            .unwrap()
            .unwrap();
        assert_eq!((c.shown_key, c.key_choices.len()), (None, 0));
        assert_eq!(c.sections[0].stanzas[0][0].chords, "G     D/F#");

        // A minor song offers minor keys; a major key name moves it to the relative minor.
        put(
            &song.id,
            &json.replace(r#""key":"G""#, r#""key":"Em""#),
            None,
        );
        let c = lib
            .song_chart(song.id.clone(), None, Some("A".into()))
            .unwrap()
            .unwrap();
        assert!(c.key_choices.iter().any(|k| k.key == "F#m"));
        assert_eq!(c.shown_key.as_deref(), Some("F#m"));

        // A chart with no chords placed is only words.
        put(
            &song.id,
            r#"{"key":"G","sections":[{"label":"V","stanzas":[[{"text":"x","chords":[]}]]}]}"#,
            None,
        );
        assert!(lib.song_chart(song.id.clone(), None, None).unwrap().is_none());
    }

    #[test]
    fn opens_an_organizations_library_and_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        assert_eq!(lib.open_organization_id(), None);
        let own = lib.songs().unwrap().len();
        lib.open_organization(Some("org-1".into())).unwrap();
        assert_eq!(lib.open_organization_id().as_deref(), Some("org-1"));
        assert!(
            lib.songs().unwrap().is_empty(),
            "an organization's copy starts empty, filled by syncing"
        );
        assert!(dir.path().join("orgs/org-1/library.db").exists());
        assert!(lib.open_organization(Some("../x".into())).is_err());
        lib.open_organization(None).unwrap();
        assert_eq!(lib.songs().unwrap().len(), own);
    }

    #[test]
    fn following_shows_the_slide_the_next_one_and_then_the_next_song() {
        let follow = LiveFollow::new();
        let set = r#"{"type":"setlist","data":{"name":"Sunday","songs":[
            {"itemId":"i1","title":"Abide With Me","transpose":2,"slides":[
                {"section":{"type":"other","number":1},"lyrics":""},
                {"section":{"type":"verse","number":1},"lyrics":"Abide with me"}],
             "chart":{"version":1,"key":"G","sections":[{"label":"Verse 1","stanzas":[[{"text":"Abide with me","chords":[{"pos":0,"chord":"G"}]}]]}]}},
            {"itemId":"i2","title":"Be Thou My Vision","slides":[{"section":{"type":"verse","number":1},"lyrics":"Be thou my vision"}],"chart":null}]}}"#;
        assert!(follow.receive(set.into()));
        assert!(follow.view().song_title.is_none(), "no slide yet");
        follow.receive(r#"{"type":"position","data":{"itemIdx":0,"slideIdx":0,"itemId":"i1","blankMode":"none"}}"#.into());
        let v = follow.view();
        assert_eq!(
            (
                v.song_title.as_deref(),
                v.song_place.as_deref(),
                v.key.as_deref()
            ),
            (Some("Abide With Me"), Some("Song 1 of 2"), Some("A"))
        );
        assert!(
            v.lyrics.is_empty() && v.section.is_none(),
            "the blank before the words"
        );
        assert_eq!(v.next_lyrics.as_deref(), Some("Abide with me"));
        follow.receive(r#"{"type":"position","data":{"itemIdx":0,"slideIdx":1,"itemId":"i1","blankMode":"none"}}"#.into());
        let v = follow.view();
        assert_eq!(
            (v.section.as_deref(), v.lyrics.as_str()),
            (Some("verse 1"), "Abide with me")
        );
        assert_eq!(
            (v.next_lyrics, v.next_song.as_deref()),
            (None, Some("Be Thou My Vision"))
        );
        assert_eq!(
            (v.chart[0].stanzas[0][0].chords.as_str(), v.chart_section),
            ("A", Some(0))
        );
        follow.receive(r#"{"type":"idle"}"#.into());
        assert!(follow.view().idle && follow.view().song_title.is_none());
    }

    struct MemoryStore(std::sync::Mutex<Option<String>>);
    impl SecureStore for MemoryStore {
        fn get(&self) -> Option<String> {
            self.0.lock().unwrap().clone()
        }
        fn set(&self, secret: String) -> bool {
            *self.0.lock().unwrap() = Some(secret);
            true
        }
        fn delete(&self) {
            *self.0.lock().unwrap() = None;
        }
    }

    /// The sign-in sheet: follow the server until it sends us to our own link.
    async fn sign_in_sheet(url: &str, callback_scheme: &str) -> String {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let mut at = url.to_string();
        loop {
            let res = http.get(&at).send().await.unwrap();
            let to = res
                .headers()
                .get("location")
                .expect("a redirect")
                .to_str()
                .unwrap()
                .to_string();
            if to.starts_with(callback_scheme) {
                return to;
            }
            at = if to.starts_with("http") {
                to
            } else {
                format!("{}{to}", url_origin(&at))
            };
        }
    }

    /// Invites, on the same server. `INVITES` is two invite links, to two
    /// organizations nobody new is in yet:
    /// `CHURCH_SLIDES_SERVER=… INVITES="link link" cargo test joins_with -- --ignored`
    #[tokio::test]
    #[ignore = "needs a local server with its test sign-in, and two invites"]
    async fn joins_with_invites_against_a_local_server() {
        let server = std::env::var("CHURCH_SLIDES_SERVER").expect("set CHURCH_SLIDES_SERVER");
        let invites = std::env::var("INVITES").expect("set INVITES");
        let [first, second] = invites.split_whitespace().collect::<Vec<_>>()[..] else {
            panic!("two links")
        };
        let dir = tempfile::tempdir().unwrap();
        let account = Account::new(
            dir.path().to_string_lossy().into(),
            Arc::new(MemoryStore(Default::default())),
            Some(server),
        );
        // Signed out: signing in joins, and asking again says which one.
        let start = account.begin_sign_in(Some(first.into())).await.unwrap();
        let someone_new = format!("{}&dev_email={}@example.test", start.url, ulid::Ulid::new());
        let reply = sign_in_sheet(&someone_new, &start.callback_scheme).await;
        let state = account.finish_sign_in(reply).await.unwrap();
        assert_eq!(state.organizations.len(), 1);
        let again = account.accept_invite(first.into()).await.unwrap();
        assert!(!again.joined);
        assert_eq!(again.organization.id, state.organizations[0].id);
        // Signed in: straight in, and a dud says so.
        let joined = account.accept_invite(second.into()).await.unwrap();
        assert!(joined.joined);
        assert_eq!(joined.account.organizations.len(), 2);
        let dud = account.accept_invite(format!("{second}x")).await.unwrap_err();
        assert_eq!(dud.to_string(), "That invite doesn't work. Ask for a new one.");
        account.sign_out().await;
    }

    /// The phone's whole loop against a local server with its test sign-in
    /// (`pnpm dev:test-sign-in` in church-slides-server):
    /// `CHURCH_SLIDES_SERVER=http://localhost:8787 cargo test -- --ignored`
    #[tokio::test]
    #[ignore = "needs a local server with its test sign-in"]
    async fn signs_in_and_syncs_an_organization_against_a_local_server() {
        let server = std::env::var("CHURCH_SLIDES_SERVER").expect("set CHURCH_SLIDES_SERVER");
        let dir = tempfile::tempdir().unwrap();
        let account = Account::new(
            dir.path().to_string_lossy().into(),
            Arc::new(MemoryStore(Default::default())),
            Some(server),
        );
        assert!(!account.state().signed_in);
        let start = account.begin_sign_in(None).await.unwrap();
        let reply = sign_in_sheet(&start.url, &start.callback_scheme).await;
        let state = account.finish_sign_in(reply).await.unwrap();
        assert!(state.signed_in && !state.organizations.is_empty());
        let org = state
            .organizations
            .iter()
            .find(|o| o.name.starts_with("E2E Chapel"))
            .expect("a test organization");

        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        lib.open_organization(Some(org.id.clone())).unwrap();
        let first = lib.sync(account.clone()).await;
        assert_eq!(first.problem, None, "{:?}", first.message);
        assert!(
            first.changed && !lib.songs().unwrap().is_empty(),
            "the organization's songs came down"
        );
        let again = lib.sync(account.clone()).await;
        assert!(!again.changed && again.problem.is_none());

        // A phone writes the same song record (including the chart) the web
        // and the slides computer read. Use only a newly created test song.
        let empty = EditableSong {
            id: None,
            title: String::new(),
            body_text: String::new(),
            slide_order: String::new(),
            author: String::new(),
            copyright: String::new(),
            ccli: String::new(),
            chart_json: None,
        };
        let mut draft = empty.clone();
        draft.title = "Phone sync check".into();
        draft.body_text = "[Verse 1]\nCarry the lantern\n[Chorus]\nLight the road".into();
        draft.slide_order = "C, V1, C".into();
        draft.author = "River Team".into();
        // The chart text as the editor would send it, including a chord this
        // sync check doesn't have to place.
        draft.chart_json = Some(
            r#"{"version":1,"key":"D","tempo":null,"time":null,"sections":[{"label":"Verse 1","stanzas":[[{"text":"Carry the lantern","chords":[{"pos":0,"chord":"D/F#"}]}]]]}]}"#
                .into(),
        );
        let id = lib.save_edited_song(empty, draft.clone()).unwrap();
        assert!(lib.sync(account.clone()).await.problem.is_none());
        let other_dir = tempfile::tempdir().unwrap();
        let other =
            Library::open(other_dir.path().join("library.db").to_string_lossy().into()).unwrap();
        other.open_organization(Some(org.id.clone())).unwrap();
        assert!(other.sync(account.clone()).await.problem.is_none());
        let received = other.editable_song(id.clone()).unwrap();
        assert_eq!(received.body_text, draft.body_text);
        assert_eq!(received.chart_json, draft.chart_json);
        assert_eq!(received.slide_order, draft.slide_order);
        assert_eq!(received.author, draft.author);
        assert_eq!(
            other
                .song_slides(id.clone(), None)
                .unwrap()
                .first()
                .unwrap()
                .lyrics,
            "Light the road"
        );
        lib.db.delete_song(&id).unwrap();
        assert!(lib.sync(account.clone()).await.problem.is_none());
        assert!(other.sync(account.clone()).await.problem.is_none());
        assert!(other.song(id).unwrap().is_none());
        assert!(!account.sign_out().await.signed_in);
        assert_eq!(
            lib.sync(account).await.problem.as_deref(),
            Some("signed_out")
        );
    }

    fn url_origin(url: &str) -> String {
        let after = url.find("://").map_or(0, |i| i + 3);
        let end = url[after..].find('/').map_or(url.len(), |i| after + i);
        url[..end].to_string()
    }

    #[test]
    fn a_service_lists_its_items_with_their_keys() {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::open(dir.path().join("library.db").to_string_lossy().into()).unwrap();
        let song = lib.songs().unwrap().remove(0);
        let id = setlists::create_setlist(&lib.db, "Sunday", Some("2026-12-06")).unwrap();
        let item = setlists::add_setlist_item(&lib.db, &id, &song.id).unwrap();
        let keys = service_key_choices(None);
        assert_eq!(keys.len(), 12);
        assert!(keys.contains(&"A".into()));
        // A chart that supplies a key but no chord placements still has a
        // written key; planning doesn't have to load/render the full chart.
        lib.db.conn().lock().unwrap().execute(
            "INSERT INTO song_charts(song_id,chart_json,original_key,updated_at) VALUES(?1,?2,NULL,0)",
            rusqlite::params![song.id, r#"{"version":1,"key":"Em","sections":[]}"#],
        ).unwrap();
        setlists::set_setlist_item_key(&lib.db, &id, &item, Some("G")).unwrap();
        let s = lib.service(id).unwrap().unwrap();
        assert_eq!(
            (s.name.as_str(), s.service_date.as_deref()),
            ("Sunday", Some("2026-12-06"))
        );
        assert_eq!(s.items.len(), 1);
        assert_eq!(s.items[0].written_key.as_deref(), Some("Em"));
        assert_eq!(
            (s.items[0].title.as_str(), s.items[0].key.as_deref()),
            (song.title.as_str(), Some("G"))
        );
        assert!(lib.service("nope".into()).unwrap().is_none());
    }

    #[test]
    fn ask_needs_the_agent_feature_and_real_arguments() {
        assert!(agent_allowed(&serde_json::json!({"features": ["agent", "chart"]})));
        assert!(!agent_allowed(&serde_json::json!({"features": ["chart"]})));
        assert!(!agent_allowed(&serde_json::json!({})));
        assert!(!agent_allowed(&serde_json::json!({"features": "agent"})));
        assert!(tool_arguments(r#"{"id":"song"}"#).is_ok());
        assert!(tool_arguments("").is_err());
        assert!(tool_arguments("[1]").is_err());
        assert!(tool_arguments("nope").is_err());
    }
}
