//! Signing in, for the desktop: the shared core's (`church_slides_core::account`)
//! with the refresh token in the system keychain, under this app's own
//! identifier, and the AI key forgotten on signing out.

pub use church_slides_core::account::*;

use anyhow::{anyhow, Result};

/// The keychain item's service: `<app identifier>.account`, so a copy of the
/// app with its own identifier (a test build) never touches the real
/// sign-in. The released app's is `com.churchslides.app.account`.
#[cfg_attr(debug_assertions, allow(dead_code))]
struct Keychain {
    service: String,
}

/// The sign-in in a development build: a file in the app's data folder.
#[cfg(debug_assertions)]
struct DevFile;

#[cfg(debug_assertions)]
const DEV_FILE: crate::dev_secrets::FileSecret = crate::dev_secrets::FileSecret { name: "account" };

#[cfg(debug_assertions)]
impl SecretStore for DevFile {
    fn get(&self) -> Result<Option<String>> {
        DEV_FILE.get()
    }
    fn set(&self, secret: &str) -> Result<()> {
        DEV_FILE.set(secret)
    }
    fn delete(&self) -> Result<()> {
        DEV_FILE.delete()
    }
}

#[cfg_attr(debug_assertions, allow(dead_code))]
const KEYCHAIN_USER: &str = "refresh-token";

impl SecretStore for Keychain {
    fn get(&self) -> Result<Option<String>> {
        match keyring::Entry::new(&self.service, KEYCHAIN_USER)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(anyhow!("Couldn't read the sign-in from the keychain: {e}")),
        }
    }
    fn set(&self, secret: &str) -> Result<()> {
        keyring::Entry::new(&self.service, KEYCHAIN_USER)?
            .set_password(secret)
            .map_err(|e| anyhow!("Couldn't save the sign-in to the keychain: {e}"))
    }
    fn delete(&self) -> Result<()> {
        match keyring::Entry::new(&self.service, KEYCHAIN_USER)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(anyhow!("Couldn't remove the sign-in from the keychain: {e}")),
        }
    }
}

/// Set once at startup from the app's identifier: where the sign-in is kept,
/// and what else signing out forgets.
pub fn set_app_identifier(identifier: &str) {
    crate::dev_secrets::set_identifier(identifier);
    // Development builds: a file, not the keychain (see `dev_secrets`).
    #[cfg(debug_assertions)]
    set_secret_store(Box::new(DevFile));
    #[cfg(not(debug_assertions))]
    set_secret_store(Box::new(Keychain { service: format!("{identifier}.account") }));
    on_signed_out(crate::hosted_ai::forget);
}
