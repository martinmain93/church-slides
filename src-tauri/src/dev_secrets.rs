//! Secrets for development builds only (`pnpm tauri dev`): kept in a file in
//! the app's own data folder, readable only by this user, instead of the
//! system keychain.
//!
//! Why: macOS trusts a keychain item only to the build that saved it, and a
//! development build is signed afresh on every rebuild, so each rebuild asked
//! for the keychain again (and "Always Allow" lasted until the next one).
//! Released builds keep a fixed signature and always use the keychain.

use std::path::PathBuf;
use std::sync::OnceLock;

use anyhow::{anyhow, Context, Result};

static IDENTIFIER: OnceLock<String> = OnceLock::new();

/// Set once at startup: which app's folder (a test identity has its own).
pub fn set_identifier(identifier: &str) {
    let _ = IDENTIFIER.set(identifier.to_string());
}

/// One secret in `<data dir>/<identifier>/dev-secrets/<name>`.
pub struct FileSecret {
    pub name: &'static str,
}

impl FileSecret {
    fn path(&self) -> Result<PathBuf> {
        let id = IDENTIFIER.get().ok_or_else(|| anyhow!("The app isn't set up yet"))?;
        #[cfg(test)]
        let base = tests::BASE.get().cloned().expect("a test folder");
        #[cfg(not(test))]
        let base = dirs::data_dir().ok_or_else(|| anyhow!("No data folder on this computer"))?;
        Ok(base.join(id).join("dev-secrets").join(self.name))
    }

    pub fn get(&self) -> Result<Option<String>> {
        match std::fs::read_to_string(self.path()?) {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e).context("Couldn't read the saved sign-in"),
        }
    }

    pub fn set(&self, secret: &str) -> Result<()> {
        let path = self.path()?;
        let dir = path.parent().expect("a file in a folder");
        std::fs::create_dir_all(dir)?;
        // Written whole, then moved into place: never half a token.
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, secret)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
        }
        std::fs::rename(&tmp, &path).context("Couldn't save the sign-in")
    }

    pub fn delete(&self) -> Result<()> {
        match std::fs::remove_file(self.path()?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e).context("Couldn't remove the saved sign-in"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Stands in for the data folder in tests.
    pub static BASE: OnceLock<PathBuf> = OnceLock::new();

    #[test]
    fn keeps_replaces_and_forgets_a_secret_readable_only_by_this_user() {
        let home = tempfile::tempdir().unwrap();
        let s = FileSecret { name: "test-secret" };
        BASE.set(home.path().to_path_buf()).unwrap();
        set_identifier("com.churchslides.unit-test");
        assert_eq!(s.get().unwrap(), None);
        s.set("first").unwrap();
        s.set("second").unwrap();
        assert_eq!(s.get().unwrap().as_deref(), Some("second"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(s.path().unwrap()).unwrap().permissions().mode() & 0o777, 0o600);
        }
        s.delete().unwrap();
        s.delete().unwrap();
        assert_eq!(s.get().unwrap(), None);
    }
}
