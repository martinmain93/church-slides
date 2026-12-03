//! The font families installed on this computer, for the display look's
//! "Show all system fonts". A web view can't list them itself (WebKit has no
//! `queryLocalFonts`), so the app asks the system:
//!
//! - macOS: Core Text's family names;
//! - Windows: the registry's installed-fonts list, styles stripped;
//! - Linux: fontconfig's `fc-list`.
//!
//! Anything that fails gives an empty list: the picker then just offers the
//! bundled fonts, as it would anyway.

use std::collections::BTreeSet;

/// Families hidden from people: system UI faces named with a leading dot
/// (".SF NS") and symbol/emoji faces nobody sets lyrics in.
fn shown(name: &str) -> bool {
    let n = name.trim();
    !n.is_empty()
        && !n.starts_with('.')
        && !n.starts_with('#')
        && !["emoji", "symbol", "wingdings", "webdings", "dingbats", "lastresort"]
            .iter()
            .any(|w| n.to_lowercase().replace(' ', "").contains(w))
}

#[cfg(target_os = "macos")]
fn families() -> Vec<String> {
    core_text::font_collection::get_family_names()
        .iter()
        .map(|name| name.to_string())
        .collect()
}

#[cfg(target_os = "windows")]
fn families() -> Vec<String> {
    // "Arial Bold Italic (TrueType)" = "C:\\…" → "Arial", for each hive.
    const STYLES: [&str; 12] = [
        " Bold", " Italic", " Oblique", " Light", " Semibold", " SemiBold", " Black", " Medium", " Thin",
        " Regular", " Condensed", " ExtraLight",
    ];
    let mut out = Vec::new();
    for hive in ["HKLM", "HKCU"] {
        let key = format!(r"{hive}\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
        let Ok(o) = std::process::Command::new("reg").args(["query", &key]).output() else { continue };
        for line in String::from_utf8_lossy(&o.stdout).lines() {
            let Some((name, _)) = line.trim().split_once("    REG_SZ") else { continue };
            let mut name = name.split(" (").next().unwrap_or(name).to_string();
            // "Cambria & Cambria Math": each is a family.
            for part in name.clone().split(" & ") {
                name = part.to_string();
                while let Some(s) = STYLES.iter().find(|s| name.ends_with(*s)) {
                    name.truncate(name.len() - s.len());
                }
                out.push(name.clone());
            }
        }
    }
    out
}

#[cfg(all(unix, not(target_os = "macos")))]
fn families() -> Vec<String> {
    let Ok(o) = std::process::Command::new("fc-list").args([":", "family"]).output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&o.stdout)
        .lines()
        .flat_map(|l| l.split(',').next().map(str::to_string))
        .collect()
}

/// Sorted, de-duplicated, without system-internal and symbol faces.
#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<String>, String> {
    let names = tauri::async_runtime::spawn_blocking(families).await.map_err(|e| e.to_string())?;
    let set: BTreeSet<String> = names.into_iter().map(|n| n.trim().to_string()).filter(|n| shown(n)).collect();
    Ok(set.into_iter().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_internal_and_symbol_faces() {
        assert!(shown("Helvetica Neue"));
        assert!(!shown(".SF NS Rounded"));
        assert!(!shown("Apple Color Emoji"));
        assert!(!shown("Wingdings 2"));
        assert!(!shown("  "));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn lists_this_macs_families() {
        let names = families();
        assert!(names.iter().any(|n| n == "Helvetica"), "{names:?}");
    }
}
