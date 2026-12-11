//! A song's sung order (`slide_order`), as `src/lib/slideSequence.ts` resolves
//! it. The words list each section once; the order says which sections repeat.
//! Held to `data/fixtures/slide_order.json`.

use std::collections::HashMap;

use crate::song::{self, Section, SectionType};

/// One slide in the order a song is sung.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderedSlide {
    pub section: Section,
    pub order_in_song: usize,
    pub order_in_section: usize,
    pub lyrics: String,
}

/// Section references in an order string (`"V1, C, V2"`). Empty tokens are
/// ignored. A missing or blank order is no order.
pub fn parse_slide_order(spec: Option<&str>) -> Vec<Section> {
    let Some(spec) = spec else { return Vec::new() };
    spec.split(|c: char| c == ',' || c.is_whitespace())
        .filter(|t| !t.is_empty())
        .map(song::parse_section_tag)
        .collect()
}

fn abbrev(kind: SectionType) -> &'static str {
    match kind {
        SectionType::Verse => "V",
        SectionType::Chorus => "C",
        SectionType::Bridge => "B",
        SectionType::PreChorus => "P",
        SectionType::Tag => "T",
        SectionType::Intro => "I",
        SectionType::Outro => "O",
        SectionType::Instrumental => "Inst",
        SectionType::Other => "Other",
    }
}

/// The compact order string. The number is left off a lone section numbered 1,
/// so one chorus is `C` and two verses stay `V1, V2`.
pub fn format_slide_order(sections: &[Section]) -> String {
    let mut counts: HashMap<SectionType, usize> = HashMap::new();
    for s in sections {
        *counts.entry(s.kind).or_default() += 1;
    }
    sections
        .iter()
        .map(|s| {
            let name = abbrev(s.kind);
            if s.number == 1 && counts.get(&s.kind).copied().unwrap_or(0) <= 1 {
                name.to_string()
            } else {
                format!("{name}{}", s.number)
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// The slides in sung order. No order (or only unknown sections) is each
/// section once, as written: a section heading that occurs twice is not sung
/// twice per block.
pub fn resolve_slides(body: &str, slide_order: Option<&str>) -> Vec<OrderedSlide> {
    let parsed = song::parse_song(body);
    let order = parse_slide_order(slide_order);
    if order.is_empty() {
        return parsed
            .slides
            .into_iter()
            .enumerate()
            .map(|(i, sl)| OrderedSlide {
                section: sl.section,
                order_in_song: i,
                order_in_section: sl.order_in_section,
                lyrics: sl.lyrics,
            })
            .collect();
    }
    let mut by: HashMap<Section, Vec<(usize, String)>> = HashMap::new();
    for sl in parsed.slides {
        by.entry(sl.section)
            .or_default()
            .push((sl.order_in_section, sl.lyrics));
    }
    let mut out = Vec::new();
    for sec in order {
        let Some(bucket) = by.get(&sec) else { continue };
        for (order_in_section, lyrics) in bucket {
            let order_in_song = out.len();
            out.push(OrderedSlide {
                section: sec,
                order_in_song,
                order_in_section: *order_in_section,
                lyrics: lyrics.clone(),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn kind_of(name: &str) -> SectionType {
        match name {
            "verse" => SectionType::Verse,
            "chorus" => SectionType::Chorus,
            "bridge" => SectionType::Bridge,
            "tag" => SectionType::Tag,
            "intro" => SectionType::Intro,
            "outro" => SectionType::Outro,
            "pre-chorus" => SectionType::PreChorus,
            "instrumental" => SectionType::Instrumental,
            "other" => SectionType::Other,
            other => panic!("unknown section {other}"),
        }
    }

    #[test]
    fn matches_the_interface_on_the_shared_cases() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../data/fixtures/slide_order.json"
        );
        let cases: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();

        for case in cases["parsed"].as_array().unwrap() {
            let spec = case["spec"].as_str();
            let got = Value::Array(
                parse_slide_order(spec)
                    .into_iter()
                    .map(|s| json!({ "type": s.kind.name(), "number": s.number }))
                    .collect(),
            );
            assert_eq!(got, case["sections"], "order {spec:?}");
        }

        for case in cases["formatted"].as_array().unwrap() {
            let sections: Vec<Section> = case["sections"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| Section {
                    kind: kind_of(s["type"].as_str().unwrap()),
                    number: s["number"].as_u64().unwrap() as u32,
                })
                .collect();
            assert_eq!(
                format_slide_order(&sections),
                case["spec"].as_str().unwrap()
            );
        }

        for case in cases["sequences"].as_array().unwrap() {
            let got = Value::Array(
                resolve_slides(case["body"].as_str().unwrap(), case["order"].as_str())
                    .into_iter()
                    .map(|sl| {
                        json!({
                            "type": sl.section.kind.name(),
                            "number": sl.section.number,
                            "order_in_song": sl.order_in_song,
                            "order_in_section": sl.order_in_section,
                            "lyrics": sl.lyrics,
                        })
                    })
                    .collect(),
            );
            assert_eq!(got, case["slides"], "order {:?}", case["order"]);
        }
    }
}
