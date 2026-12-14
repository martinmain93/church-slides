//! The organization's AI allowance, for this computer's AI engine
//! (docs/server-protocol, "AI gateway").
//!
//! While someone who runs services is signed in, this keeps a key for the
//! server's AI gateway in `hosted_ai.json` in the app's folder, for the
//! organization whose library is open (else the first one they run services
//! for, as the live set does). The AI engine reads it (`api_keys.py`) and uses
//! the gateway for spoken requests, finding verses and chord suggestions
//! (Groq keys of one's own were dropped 2026-12-03).
//!
//! The file sits beside the other keys (`instruction_api_keys.json`), with the
//! same protection; the key only reaches the gateway and lasts 15 minutes, so
//! it's renewed every few minutes while the app runs.
//! Signing out removes it (`account::clear`).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Db;

pub const FILE: &str = "hosted_ai.json";

/// Roles that run services, and so may use the organization's allowance.
const RUNS_SERVICES: &[&str] = &["owner", "admin", "operator"];
/// A key is renewed when less than this is left of it. Keys last 15 minutes,
/// so this renews every 5 and leaves 10 to ride out a dropped connection.
const RENEW_BEFORE_MS: i64 = 10 * 60 * 1000;
const CHECK_EVERY: Duration = Duration::from_secs(60);
/// Retry soon after a failure: a key that runs out stops online speech.
const AFTER_FAILURE: Duration = Duration::from_secs(2 * 60);
/// The server has no allowance for this organization (or no AI gateway at
/// all): ask again much later rather than every two minutes.
const AFTER_NOT_OFFERED: Duration = Duration::from_secs(60 * 60);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HostedAi {
    pub org_id: String,
    pub org_name: String,
    pub base_url: String,
    pub key: String,
    /// Unix milliseconds.
    pub expires_at: i64,
    /// Hosted features the organization's plan has on now ("ai", "speech").
    #[serde(default)]
    pub features: Vec<String>,
    /// Live speech on the organization's speech server, when its plan has it
    /// and today's allowance isn't used up (the engine's
    /// `api_keys.hosted_speech`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speech: Option<HostedSpeech>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HostedSpeech {
    pub url: String,
    pub token: String,
    /// Unix milliseconds.
    pub expires_at: i64,
}

pub fn path(app_data: &Path) -> PathBuf {
    app_data.join(FILE)
}

/// The saved key, unless its address would send it in the clear (a file an
/// older version wrote).
fn read(app_data: &Path) -> Option<HostedAi> {
    let h: HostedAi = serde_json::from_str(&std::fs::read_to_string(path(app_data)).ok()?).ok()?;
    safe_base_url(&h.base_url).then_some(h)
}

fn write(app_data: &Path, h: &HostedAi) -> anyhow::Result<()> {
    let p = path(app_data);
    let tmp = p.with_extension("json.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    // only this person can read it, from the moment it exists
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    {
        use std::io::Write;
        let mut f = opts.open(&tmp)?;
        f.write_all(&serde_json::to_vec_pretty(h)?)?;
    }
    std::fs::rename(tmp, p)?;
    Ok(())
}

pub fn forget(app_data: &Path) {
    let _ = std::fs::remove_file(path(app_data));
}

/// Which organization's allowance this computer uses: the open library's,
/// if the person runs services there; with this computer's own library open,
/// the first one they run services for.
pub fn chosen_org(memberships: &[crate::account::Membership], open_org: Option<&str>) -> Option<(String, String)> {
    let runs = |m: &&crate::account::Membership| RUNS_SERVICES.contains(&m.role.as_str());
    match open_org {
        Some(id) => memberships.iter().filter(runs).find(|m| m.org_id == id),
        None => memberships.iter().find(runs),
    }
    .map(|m| (m.org_id.clone(), m.org_name.clone()))
}

fn now_ms() -> i64 {
    crate::db::unix_ms()
}

/// Keep `hosted_ai.json` right for as long as the app runs.
pub fn start(db: Arc<Db>, app_data: PathBuf) {
    tauri::async_runtime::spawn(async move {
        loop {
            let wait = match refresh(&db, &app_data).await {
                Ok(()) => CHECK_EVERY,
                Err(e) => {
                    log::info!("AI allowance key: {e:#}");
                    if not_offered(&e) {
                        AFTER_NOT_OFFERED
                    } else {
                        AFTER_FAILURE
                    }
                }
            };
            tokio::time::sleep(wait).await;
        }
    });
}

/// The server said there's no key to have here (404: no such route or
/// organization; 403: the role or plan doesn't include it).
fn not_offered(e: &anyhow::Error) -> bool {
    e.downcast_ref::<crate::account::ServerRefused>().is_some_and(|r| r.status == 403 || r.status == 404)
}

async fn refresh(db: &Db, app_data: &Path) -> anyhow::Result<()> {
    let memberships = crate::account::memberships(app_data);
    let open_org = crate::library_sync::org_of(db.home_path(), &db.open_path());
    let Some((org_id, org_name)) = chosen_org(&memberships, open_org.as_deref()) else {
        forget(app_data);
        return Ok(());
    };
    if read(app_data).is_some_and(|h| h.org_id == org_id && h.expires_at - now_ms() > RENEW_BEFORE_MS) {
        return Ok(());
    }
    let resp = match crate::account::api(app_data, "POST", &format!("/orgs/{org_id}/ai/key"), None).await {
        Ok(v) => v,
        Err(e) => {
            if e.is::<crate::account::SignedOut>() || not_offered(&e) {
                forget(app_data);
            }
            return Err(e);
        }
    };
    let field = |k: &str| resp.get(k).and_then(Value::as_str).map(String::from);
    let (Some(key), Some(base_url), Some(expires_at)) =
        (field("key"), field("baseUrl"), resp.get("expiresAt").and_then(Value::as_i64))
    else {
        anyhow::bail!("the server's reply had no key");
    };
    // The key travels to this address: never in the clear, except to this machine.
    if !safe_base_url(&base_url) {
        // The engine reads the same file: no key is better than one sent in the clear.
        forget(app_data);
        anyhow::bail!("the server's AI address isn't https");
    }
    let features = resp
        .get("features")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_default();
    let speech = speech_of(&resp);
    write(app_data, &HostedAi { org_id, org_name, base_url, key, expires_at, features, speech })?;
    log::info!("AI allowance key renewed");
    Ok(())
}

/// The answer's `speech`, when it has a usable one.
fn speech_of(resp: &Value) -> Option<HostedSpeech> {
    let s = resp.get("speech")?;
    Some(HostedSpeech {
        url: s.get("url")?.as_str()?.to_string(),
        token: s.get("token")?.as_str()?.to_string(),
        expires_at: s.get("expiresAt")?.as_i64()?,
    })
}

/// What the AI settings show: whose allowance this computer uses, if any.
#[derive(Debug, Clone, Serialize)]
pub struct HostedAiStatus {
    pub org_name: Option<String>,
    /// The organization's plan has online speech for this computer now.
    pub speech: bool,
}

/// The key now, if it hasn't run out.
pub fn current(app_data: &Path) -> Option<HostedAi> {
    read(app_data).filter(|h| h.expires_at > now_ms())
}

#[tauri::command]
pub fn hosted_ai_status(app: tauri::AppHandle) -> HostedAiStatus {
    use tauri::Manager;
    let Ok(dir) = app.path().app_data_dir() else {
        return HostedAiStatus { org_name: None, speech: false };
    };
    let hosted = read(&dir).filter(|h| h.expires_at > now_ms());
    let speech = hosted.as_ref().is_some_and(|h| h.speech.as_ref().is_some_and(|s| s.expires_at > now_ms()));
    HostedAiStatus { org_name: hosted.map(|h| h.org_name), speech }
}

/// Whether the hosted features will work right now (the gateway's
/// `/ready`), asked when a service is opened. `unknown` when there's no key
/// or the server doesn't answer the question (an older server).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "snake_case", tag = "state")]
pub enum HostedAiCheck {
    /// Nothing to check: not signed in to an organization that has the AI.
    NotUsed,
    /// The server couldn't be reached at all.
    Offline,
    Unknown,
    Answered { org_name: String, chat: String, speech: String, allowance: String },
}

#[tauri::command]
pub async fn hosted_ai_check(app: tauri::AppHandle) -> HostedAiCheck {
    use tauri::Manager;
    let Ok(dir) = app.path().app_data_dir() else { return HostedAiCheck::NotUsed };
    // An expired key still counts: keys last minutes and renew in the
    // background, so a laptop opened at church with no internet holds an
    // expired one, and that's the case this check is for. The server refuses
    // the old key (Unknown, renewal sorts it); no connection is Offline.
    let Some(hosted) = read(&dir) else { return HostedAiCheck::NotUsed };
    let Ok(client) = reqwest::Client::builder().timeout(Duration::from_secs(6)).build() else {
        return HostedAiCheck::Unknown;
    };
    let url = format!("{}/ready", hosted.base_url.trim_end_matches('/'));
    let resp = match client.get(url).bearer_auth(&hosted.key).send().await {
        Ok(r) => r,
        // A slow answer isn't "no internet": say nothing rather than a false red.
        // A connect that timed out is a slow network, not no network.
        Err(e) if e.is_connect() && !e.is_timeout() => return HostedAiCheck::Offline,
        Err(_) => return HostedAiCheck::Unknown,
    };
    if !resp.status().is_success() {
        return HostedAiCheck::Unknown;
    }
    let Ok(body) = resp.json::<Value>().await else { return HostedAiCheck::Unknown };
    let field = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or("ok").to_string();
    HostedAiCheck::Answered {
        org_name: hosted.org_name,
        chat: field("chat"),
        speech: field("speech"),
        allowance: field("allowance"),
    }
}

/// Whether the AI key may be sent to `url`: https, or http to this machine (development).
fn safe_base_url(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    match u.scheme() {
        "https" => true,
        "http" => matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_key_for_a_plain_http_address_is_not_used() {
        let dir = tempfile::tempdir().unwrap();
        let h = HostedAi {
            org_id: "o".into(),
            org_name: "O".into(),
            base_url: "http://api.example.org/ai/v1".into(),
            key: "k".into(),
            expires_at: 1,
            features: vec![],
            speech: None,
        };
        write(dir.path(), &h).unwrap();
        assert_eq!(read(dir.path()), None);
    }

    #[test]
    fn ai_key_goes_only_over_https_or_to_this_machine() {
        assert!(safe_base_url("https://api.example.org/ai/v1"));
        assert!(safe_base_url("http://localhost:8787/ai/v1"));
        assert!(safe_base_url("http://127.0.0.1:8787/ai/v1"));
        assert!(!safe_base_url("http://api.example.org/ai/v1"));
        assert!(!safe_base_url("http://localhost.example.org/ai/v1"));
        assert!(!safe_base_url("ftp://x/ai"));
        assert!(!safe_base_url("not a url"));
    }
    use crate::account::Membership;

    fn m(id: &str, role: &str) -> Membership {
        Membership { org_id: id.into(), org_name: id.to_uppercase(), role: role.into() }
    }

    #[test]
    fn the_open_librarys_organization_decides_where_it_can() {
        let ms = [m("a", "member"), m("b", "operator"), m("c", "owner")];
        assert_eq!(chosen_org(&ms, None).map(|o| o.0), Some("b".into()), "this computer's library: the first that runs services");
        assert_eq!(chosen_org(&ms, Some("c")).map(|o| o.0), Some("c".into()));
        assert_eq!(chosen_org(&ms, Some("a")), None, "a member's organization isn't charged");
        assert_eq!(chosen_org(&[m("a", "set_leader")], None), None);
        assert_eq!(chosen_org(&[], None), None);
    }

    #[test]
    fn speech_comes_from_the_key_answer_when_its_all_there() {
        let full = serde_json::json!({"speech": {"url": "wss://s", "token": "t.s", "expiresAt": 5}});
        assert_eq!(speech_of(&full), Some(HostedSpeech { url: "wss://s".into(), token: "t.s".into(), expires_at: 5 }));
        assert_eq!(speech_of(&serde_json::json!({"speech": {"url": "wss://s"}})), None);
        assert_eq!(speech_of(&serde_json::json!({})), None);
        // a key file written before speech existed still reads
        let old: HostedAi =
            serde_json::from_str(r#"{"org_id":"o","org_name":"O","base_url":"b","key":"k","expires_at":1}"#).unwrap();
        assert_eq!((old.features.len(), old.speech), (0, None));
    }

    #[test]
    fn a_missing_route_or_refusal_waits_longer() {
        let refused = |status| anyhow::Error::from(crate::account::ServerRefused { status, code: None, message: "No such route.".into() });
        assert!(not_offered(&refused(404)));
        assert!(not_offered(&refused(403)));
        assert!(!not_offered(&refused(500)));
        assert!(!not_offered(&anyhow::anyhow!("Couldn't reach the server")));
    }

    #[test]
    fn written_for_the_engine_and_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let h = HostedAi {
            org_id: "o".into(),
            org_name: "O".into(),
            base_url: "https://x/ai/v1".into(),
            key: "csa_k".into(),
            expires_at: 1,
            features: vec!["ai".into(), "speech".into()],
            speech: Some(HostedSpeech { url: "wss://s".into(), token: "t.s".into(), expires_at: 2 }),
        };
        write(dir.path(), &h).unwrap();
        assert_eq!(read(dir.path()), Some(h));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(path(dir.path())).unwrap().permissions().mode() & 0o777, 0o600);
        }
        forget(dir.path());
        assert_eq!(read(dir.path()), None);
    }

    /// Against the server run locally, with a stand-in for Groq; writes the
    /// key file to `HOSTED_AI_E2E_DIR` for the AI engine's half of the check.
    #[tokio::test]
    #[ignore = "needs the server running locally"]
    async fn a_signed_in_operator_gets_the_organizations_allowance() {
        assert!(crate::account::server_url().starts_with("http://localhost"));
        let dir = std::path::PathBuf::from(std::env::var("HOSTED_AI_E2E_DIR").expect("HOSTED_AI_E2E_DIR"));
        std::fs::create_dir_all(&dir).unwrap();
        crate::account::sign_in(&dir, None, |url| {
            let url = url.to_string();
            tokio::spawn(async move {
                let _ = reqwest::Client::new().get(url).send().await;
            });
            Ok(())
        })
        .await
        .unwrap();
        crate::account::api(&dir, "POST", "/orgs", Some(serde_json::json!({ "name": "AI test" }))).await.unwrap();
        crate::account::refresh_status(&dir).await.unwrap();
        let db = Db::open(&dir.join("library.db")).unwrap();
        refresh(&db, &dir).await.unwrap();
        let h = read(&dir).expect("a key was written");
        assert!(h.key.starts_with("csa_"));
        assert_eq!(h.org_name, "AI test");
        // Renewed only when it's close to expiring.
        refresh(&db, &dir).await.unwrap();
        assert_eq!(read(&dir).unwrap().key, h.key);
    }
}
