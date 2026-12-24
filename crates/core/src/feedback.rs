//! "Send feedback" from a phone: straight to Sentry's feedback inbox, the same
//! place the desktop's (`src-tauri/src/feedback.rs`) and the web app's
//! (`src/lib/webFeedback.ts`) go. Only what's in the form, the app's version
//! and the kind of device and its system: nothing says who sent it unless they
//! leave a contact. It's sent only when someone presses Send.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, bail, Result};
use rand::RngCore;
use serde_json::json;

/// Characters of feedback text, at most: a few paragraphs.
pub const MAX_MESSAGE_CHARS: usize = 5000;

pub struct Feedback {
    /// problem, idea, praise or other.
    pub kind: String,
    pub message: String,
    /// An email address or a name, or empty.
    pub contact: String,
}

/// The app and device it comes from.
pub struct Sender {
    /// "ios".
    pub app: String,
    pub version: String,
    /// "iPhone" or "iPad".
    pub device: String,
    /// "iOS", "iPadOS".
    pub os: String,
    pub os_version: String,
}

/// Send it to `dsn`, the project's address (none in a build from source).
/// An error is a message to show: the app then offers email instead.
pub async fn send(feedback: &Feedback, sender: &Sender, dsn: Option<&str>) -> Result<()> {
    if feedback.message.trim().is_empty() {
        bail!("Write something first.");
    }
    let (dsn, url) = dsn
        .and_then(|d| Some((d, envelope_url(d)?)))
        .ok_or_else(|| anyhow!("This copy of Church Slides can't send feedback itself."))?;
    let res = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()?
        .post(url)
        .header("content-type", "application/x-sentry-envelope")
        .body(envelope(feedback, sender, dsn))
        .send()
        .await
        .map_err(|_| anyhow!("Couldn't reach the feedback service. Are you online?"))?;
    if !res.status().is_success() {
        bail!("The feedback service said no ({}).", res.status().as_u16());
    }
    Ok(())
}

/// Sentry's envelope endpoint for a DSN (`https://<key>@<host>/<project>`).
/// Plain http only for a test address on this machine.
fn envelope_url(dsn: &str) -> Option<String> {
    let u = url::Url::parse(dsn).ok()?;
    let host = u.host_str()?;
    if u.scheme() != "https" && !(u.scheme() == "http" && matches!(host, "localhost" | "127.0.0.1")) {
        return None;
    }
    let project = u.path().trim_matches('/');
    if u.username().is_empty() || project.is_empty() {
        return None;
    }
    let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
    Some(format!(
        "{}://{host}{port}/api/{project}/envelope/?sentry_key={}&sentry_version=7",
        u.scheme(),
        u.username()
    ))
}

fn envelope(feedback: &Feedback, sender: &Sender, dsn: &str) -> String {
    let mut raw = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut raw);
    let id: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let message: String = feedback.message.trim().chars().take(MAX_MESSAGE_CHARS).collect();
    let mut form = json!({ "message": message, "source": sender.app });
    let contact = feedback.contact.trim();
    if contact.contains('@') {
        form["contact_email"] = json!(contact);
    } else if !contact.is_empty() {
        form["name"] = json!(contact);
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64());
    let event = json!({
        "event_id": id,
        "timestamp": now,
        // As the desktop app sends it.
        "platform": "other",
        "level": "info",
        "release": format!("church-slides-{}@{}", sender.app, sender.version),
        "environment": "production",
        "tags": { "component": sender.app, "feedback_kind": feedback.kind },
        "contexts": {
            "feedback": form,
            "os": { "name": sender.os, "version": sender.os_version },
            "device": { "family": sender.device },
        },
    });
    format!(
        "{}\n{}\n{event}\n",
        json!({ "event_id": id, "dsn": dsn }),
        json!({ "type": "feedback" })
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn sender() -> Sender {
        Sender {
            app: "ios".into(),
            version: "0.1.0".into(),
            device: "iPhone".into(),
            os: "iOS".into(),
            os_version: "26.5".into(),
        }
    }

    fn feedback(message: &str, contact: &str) -> Feedback {
        Feedback { kind: "idea".into(), message: message.into(), contact: contact.into() }
    }

    fn event(message: &str, contact: &str) -> Value {
        let sent = envelope(&feedback(message, contact), &sender(), "https://k@h.example/4");
        let lines: Vec<Value> = sent.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!(lines.len(), 3, "header, item header, event");
        assert_eq!(lines[1]["type"], "feedback");
        assert_eq!(lines[0]["event_id"], lines[2]["event_id"]);
        lines[2].clone()
    }

    #[test]
    fn carries_the_form_the_version_and_the_device_and_nothing_else() {
        let e = event(" Bigger chords\nplease ", "pat@example.org");
        assert_eq!(e["contexts"]["feedback"], json!({ "message": "Bigger chords\nplease", "source": "ios", "contact_email": "pat@example.org" }));
        assert_eq!(e["tags"], json!({ "component": "ios", "feedback_kind": "idea" }));
        assert_eq!(e["release"], "church-slides-ios@0.1.0");
        assert_eq!(e["contexts"]["os"], json!({ "name": "iOS", "version": "26.5" }));
        assert!(e.get("user").is_none());
    }

    #[test]
    fn a_name_is_not_sent_as_an_email_and_no_contact_is_left_out() {
        assert_eq!(event("hi", "St Mary's")["contexts"]["feedback"]["name"], "St Mary's");
        assert_eq!(event("hi", "  ")["contexts"]["feedback"], json!({ "message": "hi", "source": "ios" }));
    }

    #[test]
    fn long_messages_are_cut() {
        let e = event(&"é".repeat(MAX_MESSAGE_CHARS + 10), "");
        assert_eq!(e["contexts"]["feedback"]["message"].as_str().unwrap().chars().count(), MAX_MESSAGE_CHARS);
    }

    #[test]
    fn the_address_comes_from_the_dsn() {
        assert_eq!(
            envelope_url("https://abc@o1.ingest.us.sentry.io/42").as_deref(),
            Some("https://o1.ingest.us.sentry.io/api/42/envelope/?sentry_key=abc&sentry_version=7")
        );
        assert!(envelope_url("http://abc@127.0.0.1:9/42").is_some());
        for bad in ["", "not a dsn", "http://abc@o1.example/42", "https://o1.example/42", "https://abc@o1.example/"] {
            assert_eq!(envelope_url(bad), None, "{bad}");
        }
    }

    #[tokio::test]
    async fn says_plainly_when_it_did_not_arrive() {
        use axum::{http::StatusCode, routing::post, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let app = Router::new()
            .route("/api/1/envelope/", post(|| async { StatusCode::OK }))
            .route("/api/2/envelope/", post(|| async { StatusCode::TOO_MANY_REQUESTS }));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let (f, s) = (feedback("hi", ""), sender());
        let to = |project: u8, port: u16| format!("http://k@127.0.0.1:{port}/{project}");
        send(&f, &s, Some(&to(1, port))).await.unwrap();
        let said = |r: Result<()>| r.unwrap_err().to_string();
        assert_eq!(said(send(&f, &s, Some(&to(2, port))).await), "The feedback service said no (429).");
        assert_eq!(said(send(&f, &s, Some(&to(1, 9))).await), "Couldn't reach the feedback service. Are you online?");
        assert_eq!(said(send(&f, &s, None).await), "This copy of Church Slides can't send feedback itself.");
        assert_eq!(said(send(&feedback("  ", ""), &s, None).await), "Write something first.");
    }
}
