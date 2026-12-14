//! Telling copies of a song apart: two songs with the same title show what
//! differs in brackets wherever songs are listed. The rule and its cases are
//! shared with `src/core/songCopies.ts`
//! (docs/server-protocol/song-copies-cases.json): each copy gets the first of
//! its first writer, its chorus's first line and its first sung line that no
//! other copy shares; copies nothing tells apart get none.

use std::collections::HashMap;

/// Longest hint, in characters, before it's cut at a word with "…".
const MAX: usize = 32;

/// A song, as far as telling copies apart needs.
pub struct CopySong<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub author: Option<&'a str>,
    pub body_text: &'a str,
}

/// Titles that count as the same: case, punctuation and spacing aside.
pub fn title_key(title: &str) -> String {
    let lower = title.to_lowercase();
    let mut out = String::new();
    for word in lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    out
}

/// The first writer named: "Chris Tomlin, Ed Cash" → "Chris Tomlin".
pub fn first_writer(author: Option<&str>) -> Option<String> {
    let a = author?;
    let mut end = a.len();
    for (i, c) in a.char_indices() {
        if matches!(c, ',' | ';' | '|' | '&' | '/') {
            end = end.min(i);
            break;
        }
    }
    let lower = a.to_lowercase();
    // " and " as a word (the TS copy's `\band\b`).
    for (i, _) in lower.match_indices("and") {
        let before = lower[..i].chars().last();
        let after = lower[i + 3..].chars().next();
        let edge = |c: Option<char>| c.map_or(true, |c| !c.is_alphanumeric() && c != '_');
        if edge(before) && edge(after) {
            end = end.min(i);
            break;
        }
    }
    let first = a[..end].trim();
    (!first.is_empty()).then(|| first.to_string())
}

fn is_chorus_tag(tag: &str) -> bool {
    let t = tag.trim().to_lowercase();
    let name = t.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end();
    matches!(name, "c" | "ch" | "chorus")
}

/// A section's first line: the chorus's, or (`chorus` false) the first sung.
pub fn first_line_of(body: &str, chorus: bool) -> Option<String> {
    let mut in_chorus = false;
    for raw in body.lines() {
        let line = raw.trim();
        if line.len() >= 2 && line.starts_with('[') && line.ends_with(']') {
            in_chorus = is_chorus_tag(&line[1..line.len() - 1]);
            continue;
        }
        if line.is_empty() || (chorus && !in_chorus) {
            continue;
        }
        return Some(line.to_string());
    }
    None
}

fn trim_end_punct(s: &str) -> &str {
    s.trim_end_matches(|c: char| c.is_whitespace() || matches!(c, ',' | '.' | ';' | ':' | '!' | '?' | '-'))
}

/// Cut to `MAX` characters at a word, with "…"; trailing punctuation goes.
pub fn shorten(text: &str) -> String {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = t.chars().collect();
    if chars.len() <= MAX {
        return trim_end_punct(&t).to_string();
    }
    let cut: String = chars[..=MAX].iter().collect();
    let kept = match cut.rfind(' ') {
        Some(at) if cut[..at].chars().count() > MAX / 2 => cut[..at].to_string(),
        _ => chars[..MAX].iter().collect(),
    };
    format!("{}…", trim_end_punct(&kept))
}

/// The hint for each song that shares its title with another.
pub fn copy_hints(songs: &[CopySong]) -> HashMap<String, String> {
    let mut groups: HashMap<String, Vec<&CopySong>> = HashMap::new();
    for s in songs {
        let k = title_key(s.title);
        if !k.is_empty() {
            groups.entry(k).or_default().push(s);
        }
    }
    let mut hints = HashMap::new();
    for group in groups.values().filter(|g| g.len() > 1) {
        let values: Vec<Vec<Option<String>>> = vec![
            group.iter().map(|s| first_writer(s.author)).collect(),
            group.iter().map(|s| first_line_of(s.body_text, true)).collect(),
            group.iter().map(|s| first_line_of(s.body_text, false)).collect(),
        ];
        for (i, song) in group.iter().enumerate() {
            for v in &values {
                let Some(mine) = &v[i] else { continue };
                let key = title_key(mine);
                let unique = v
                    .iter()
                    .enumerate()
                    .all(|(j, other)| j == i || other.as_ref().map_or(true, |o| title_key(o) != key));
                if unique {
                    hints.insert(song.id.to_string(), shorten(mine));
                    break;
                }
            }
        }
    }
    hints
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn shared_cases() {
        let raw = include_str!("../../../docs/server-protocol/song-copies-cases.json");
        let cases: Value = serde_json::from_str(raw).unwrap();
        for c in cases["cases"].as_array().unwrap() {
            let songs: Vec<CopySong> = c["songs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| CopySong {
                    id: s["id"].as_str().unwrap(),
                    title: s["title"].as_str().unwrap(),
                    author: s["author"].as_str(),
                    body_text: s["body_text"].as_str().unwrap(),
                })
                .collect();
            let want: HashMap<String, String> = c["hints"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string()))
                .collect();
            assert_eq!(copy_hints(&songs), want, "{}", c["name"]);
        }
        assert_eq!(first_writer(Some("Ann Example and Ben Sample")).as_deref(), Some("Ann Example"));
        assert_eq!(first_writer(Some("Andy Band")).as_deref(), Some("Andy Band"));
    }
}
