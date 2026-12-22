//! A song's words into sections and slides (docs/SONG_FORMAT.md).
//!
//! The same rules as `sidecar/auto_presenter/library/parser.py` (the engine's,
//! the master copy) and `src/lib/parseSong.ts` (the interface's): all three are
//! held to the golden cases in `data/fixtures/parser_cases*.json`.

use serde::Serialize;

/// What a section is: `[Verse 2]` is a verse numbered 2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SectionType {
    Verse,
    Chorus,
    Bridge,
    Tag,
    Intro,
    Outro,
    PreChorus,
    Instrumental,
    Other,
}

impl SectionType {
    pub fn name(self) -> &'static str {
        match self {
            Self::Verse => "verse",
            Self::Chorus => "chorus",
            Self::Bridge => "bridge",
            Self::Tag => "tag",
            Self::Intro => "intro",
            Self::Outro => "outro",
            Self::PreChorus => "pre-chorus",
            Self::Instrumental => "instrumental",
            Self::Other => "other",
        }
    }

    /// The kind with this `name`.
    pub fn named(name: &str) -> Self {
        [
            Self::Verse,
            Self::Chorus,
            Self::Bridge,
            Self::Tag,
            Self::Intro,
            Self::Outro,
            Self::PreChorus,
            Self::Instrumental,
        ]
        .into_iter()
        .find(|k| k.name() == name)
        .unwrap_or(Self::Other)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
pub struct Section {
    #[serde(rename = "type")]
    pub kind: SectionType,
    pub number: u32,
}

impl Section {
    /// How it's labelled to people: "verse 1", "chorus", "pre chorus 2".
    pub fn label(&self) -> String {
        let base = self.kind.name().replace('-', " ");
        if self.kind == SectionType::Verse || self.number > 1 {
            format!("{base} {}", self.number)
        } else {
            base
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Slide {
    pub section: Section,
    pub order_in_song: usize,
    pub order_in_section: usize,
    pub lyrics: String,
    pub words: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ParsedSong {
    pub slides: Vec<Slide>,
    pub section_order: Vec<Section>,
}

fn normalize_quotes(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{2018}' | '\u{2019}' => '\'',
            '\u{201C}' | '\u{201D}' => '"',
            '\u{2013}' | '\u{2014}' => '-',
            c => c,
        })
        .collect()
}

fn alias(key: &str) -> Option<SectionType> {
    Some(match key {
        "v" | "verse" => SectionType::Verse,
        "c" | "chorus" => SectionType::Chorus,
        "b" | "bridge" => SectionType::Bridge,
        "p" | "prechorus" | "pre-chorus" => SectionType::PreChorus,
        "t" | "tag" => SectionType::Tag,
        "i" | "intro" => SectionType::Intro,
        "o" | "outro" | "ending" => SectionType::Outro,
        "instrumental" => SectionType::Instrumental,
        "other" => SectionType::Other,
        _ => return None,
    })
}

/// A section tag's text (inside the brackets) as a section: "V2", "Verse 2",
/// "Pre-Chorus", "chorus".
pub fn parse_section_tag(raw: &str) -> Section {
    let text = raw.trim().to_lowercase();
    // The character before a trailing number may be more than one byte ("Café2").
    // A byte offset one past its start is inside the character, and splitting there panics.
    let digits_at = text
        .char_indices()
        .rev()
        .find(|(_, c)| !c.is_ascii_digit())
        .map(|(i, c)| i + c.len_utf8())
        .unwrap_or(0);
    let (body, digits) = text.split_at(digits_at);
    let number = digits
        .parse::<u32>()
        .ok()
        .filter(|_| !digits.is_empty())
        .unwrap_or(1)
        .max(1);
    let key: String = body.trim().chars().filter(|c| !c.is_whitespace()).collect();
    let kind = alias(&key)
        .or_else(|| alias(&key.replace('-', "")))
        .unwrap_or(SectionType::Other);
    Section { kind, number }
}

const PUNCT: &str = ".,!?;:()[]{}\u{2026}";

/// A slide's words, as the matcher compares them: lower case, outer
/// punctuation and quotes stripped, apostrophes inside a word kept.
pub fn tokenize(lyrics: &str) -> Vec<String> {
    let text = normalize_quotes(lyrics).to_lowercase();
    let mut out = Vec::new();
    for raw in text.split_whitespace() {
        let mut w: &str = raw
            .trim_start_matches(|c| PUNCT.contains(c))
            .trim_end_matches(|c| PUNCT.contains(c));
        loop {
            let before = w;
            w = w.strip_prefix('"').unwrap_or(w);
            w = w.strip_suffix('"').unwrap_or(w);
            if w == before {
                break;
            }
        }
        loop {
            let before = w;
            w = w.strip_prefix('\'').unwrap_or(w);
            w = w.strip_suffix('\'').unwrap_or(w);
            if w == before {
                break;
            }
        }
        if !w.is_empty() {
            out.push(w.to_string());
        }
    }
    out
}

fn section_tag(line: &str) -> Option<&str> {
    let t = line.trim();
    let inner = t.strip_prefix('[')?.strip_suffix(']')?;
    (!inner.is_empty() && !inner.contains(']')).then_some(inner)
}

/// A song's words into slides: a `[Section]` line starts a section, a blank
/// line starts a new slide.
pub fn parse_song(body: &str) -> ParsedSong {
    let normalized = normalize_quotes(body)
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let mut current = Section {
        kind: SectionType::Other,
        number: 1,
    };
    let mut raw: Vec<(Section, String)> = Vec::new();
    let mut order: Vec<Section> = Vec::new();
    let mut buffer: Vec<&str> = Vec::new();
    let mut seen = false;

    fn flush(buffer: &mut Vec<&str>, section: Section, raw: &mut Vec<(Section, String)>) {
        if buffer.is_empty() {
            return;
        }
        let text = buffer
            .iter()
            .map(|l| l.trim_end())
            .collect::<Vec<_>>()
            .join("\n");
        let text = text.trim();
        if !text.is_empty() {
            raw.push((section, text.to_string()));
        }
        buffer.clear();
    }

    for line in normalized.split('\n') {
        if let Some(tag) = section_tag(line) {
            flush(&mut buffer, current, &mut raw);
            current = parse_section_tag(tag);
            if order.last() != Some(&current) {
                order.push(current);
            }
            seen = true;
            continue;
        }
        if line.trim().is_empty() {
            flush(&mut buffer, current, &mut raw);
            continue;
        }
        if !seen && order.is_empty() {
            order.push(current);
            seen = true;
        }
        buffer.push(line);
    }
    flush(&mut buffer, current, &mut raw);

    let mut counts = std::collections::HashMap::new();
    let slides = raw
        .into_iter()
        .enumerate()
        .map(|(i, (section, lyrics))| {
            let n = counts.entry(section).or_insert(0usize);
            let order_in_section = *n;
            *n += 1;
            Slide {
                section,
                order_in_song: i,
                order_in_section,
                words: tokenize(&lyrics),
                lyrics,
            }
        })
        .collect();
    ParsedSong {
        slides,
        section_order: order,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn fixtures() -> (Vec<Value>, Vec<Value>) {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/");
        let read = |name: &str| -> Vec<Value> {
            serde_json::from_str(&std::fs::read_to_string(format!("{dir}{name}")).unwrap()).unwrap()
        };
        (
            read("parser_cases.json"),
            read("parser_cases.expected.json"),
        )
    }

    #[test]
    fn matches_the_engine_and_the_interface_on_every_golden_case() {
        let (cases, expected) = fixtures();
        assert!(!cases.is_empty());
        for case in &cases {
            let name = case["name"].as_str().unwrap();
            let want = expected
                .iter()
                .find(|e| e["name"] == name)
                .unwrap_or_else(|| panic!("no expected output for {name}"));
            let got = serde_json::to_value(parse_song(case["body"].as_str().unwrap())).unwrap();
            assert_eq!(got["slides"], want["slides"], "slides of {name}");
            if let Some(order) = want.get("section_order") {
                assert_eq!(&got["section_order"], order, "section order of {name}");
            }
        }
    }

    #[test]
    fn reads_section_tags_and_labels_them() {
        assert_eq!(
            parse_section_tag("V2"),
            Section {
                kind: SectionType::Verse,
                number: 2
            }
        );
        assert_eq!(
            parse_section_tag(" Pre-Chorus "),
            Section {
                kind: SectionType::PreChorus,
                number: 1
            }
        );
        assert_eq!(
            parse_section_tag("pre chorus 3"),
            Section {
                kind: SectionType::PreChorus,
                number: 3
            }
        );
        assert_eq!(
            parse_section_tag("Ending"),
            Section {
                kind: SectionType::Outro,
                number: 1
            }
        );
        assert_eq!(
            parse_section_tag("Vamp"),
            Section {
                kind: SectionType::Other,
                number: 1
            }
        );
        assert_eq!(parse_section_tag("Verse 1").label(), "verse 1");
        assert_eq!(parse_section_tag("Chorus").label(), "chorus");
        assert_eq!(parse_section_tag("Pre-Chorus 2").label(), "pre chorus 2");
    }

    #[test]
    fn a_non_ascii_section_name_parses() {
        assert_eq!(
            parse_section_tag("Caf\u{00e9}"),
            Section {
                kind: SectionType::Other,
                number: 1
            }
        );
        assert_eq!(
            parse_section_tag("Caf\u{00e9}2"),
            Section {
                kind: SectionType::Other,
                number: 2
            }
        );
        assert_eq!(
            parse_section_tag("V\u{2014}"),
            Section {
                kind: SectionType::Other,
                number: 1
            }
        );
        let parsed = parse_song("[Caf\u{00e9}]\nBonjour\n\n[Verse 2]\nAmazing grace");
        assert_eq!(parsed.slides.len(), 2);
        assert_eq!(parsed.slides[0].section.kind, SectionType::Other);
        assert_eq!(parsed.slides[0].lyrics, "Bonjour");
        assert_eq!(
            parsed.slides[1].section,
            Section {
                kind: SectionType::Verse,
                number: 2
            }
        );
    }
}
