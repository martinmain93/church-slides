//! "Send feedback" on the phone (`church_slides_core::feedback`).

use church_slides_core::feedback;

use crate::CoreError;

/// Where feedback goes, baked in by `scripts/build_mobile_core.sh` from
/// `scripts/release.local.env`. A build from source has none, and offers
/// email instead.
const DSN: Option<&str> = option_env!("CHURCH_SLIDES_SENTRY_DSN");

/// What the person wrote.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FeedbackForm {
    /// problem, idea, praise or other.
    pub kind: String,
    pub message: String,
    /// An email address or a name, or empty.
    pub contact: String,
}

/// The app and device it's sent from.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FeedbackSender {
    /// "ios".
    pub app: String,
    pub version: String,
    /// "iPhone" or "iPad".
    pub device: String,
    pub os: String,
    pub os_version: String,
}

/// Characters of feedback text, at most.
#[uniffi::export]
pub fn feedback_limit() -> u32 {
    feedback::MAX_MESSAGE_CHARS as u32
}

/// Send feedback. An error is a message to show, with email offered instead.
/// `test_address` replaces the real one in a test build; empty is none.
#[uniffi::export(async_runtime = "tokio")]
pub async fn send_feedback(
    form: FeedbackForm,
    sender: FeedbackSender,
    test_address: Option<String>,
) -> Result<(), CoreError> {
    let dsn = test_address.as_deref().or(DSN).filter(|d| !d.is_empty());
    feedback::send(
        &feedback::Feedback { kind: form.kind, message: form.message, contact: form.contact },
        &feedback::Sender {
            app: sender.app,
            version: sender.version,
            device: sender.device,
            os: sender.os,
            os_version: sender.os_version,
        },
        dsn,
    )
    .await?;
    Ok(())
}
