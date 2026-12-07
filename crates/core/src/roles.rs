//! What each role in an organization may change, the same on every client
//! (`src/core/roles.ts`; the server holds the same rule and refuses the rest).

/// What someone may change in a library.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Permissions {
    pub edit_songs: bool,
    pub edit_services: bool,
}

/// This device's own library, or an owner: everything.
pub const ALL: Permissions = Permissions { edit_songs: true, edit_services: true };

/// What a role may change: operators and up edit songs; set leaders plan services too.
pub fn role_permissions(role: &str) -> Permissions {
    let edit_songs = matches!(role, "owner" | "admin" | "operator");
    Permissions { edit_songs, edit_services: edit_songs || role == "set_leader" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_as_every_client_has_them() {
        assert_eq!(role_permissions("owner"), ALL);
        assert_eq!(role_permissions("operator"), ALL);
        assert_eq!(role_permissions("set_leader"), Permissions { edit_songs: false, edit_services: true });
        assert_eq!(role_permissions("member"), Permissions { edit_songs: false, edit_services: false });
        assert_eq!(role_permissions("someone"), Permissions { edit_songs: false, edit_services: false });
    }
}
