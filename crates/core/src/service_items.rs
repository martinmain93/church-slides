//! What a new Bible passage or text item in a service holds, as the web and
//! the desktop make it (`src/lib/serviceItemContent.ts`,
//! `docs/done/SERVICE_ITEMS.md`). Held to `data/fixtures/service_items.json`.

use serde_json::json;

use crate::song;

/// A text item's slides: each line given, as its own slide (one empty slide
/// when there are none).
pub fn text_slides(lines: &[String]) -> String {
    let lines: Vec<&str> = if lines.is_empty() { vec![""] } else { lines.iter().map(String::as_str).collect() };
    let slides: Vec<_> = lines
        .into_iter()
        .map(|lyrics| json!({ "section": { "type": "other", "number": 1 }, "lyrics": lyrics }))
        .collect();
    serde_json::Value::Array(slides).to_string()
}

/// A saved reading's body (the song format) as a text item's slides.
pub fn reading_slides(body: &str) -> String {
    let lines: Vec<String> = song::parse_song(body).slides.into_iter().map(|s| s.lyrics).collect();
    text_slides(&lines)
}

/// A new text item's content and slides: its words, one slide per block,
/// or with no words its title as the one slide.
pub fn text_item(title: &str, words: Option<&str>) -> (String, String) {
    let title = match title.trim() {
        "" => "Text",
        t => t,
    };
    let slides = match words.map(str::trim) {
        Some(w) if !w.is_empty() => reading_slides(w),
        _ => text_slides(&[title.to_string()]),
    };
    (json!({ "title": title }).to_string(), slides)
}

/// A new passage: its reference alone. The slides computer fills in the
/// verses from its Bibles.
pub fn scripture_item(reference: &str) -> String {
    json!({ "reference": reference }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn makes_text_slides_as_the_interface_does() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/service_items.json");
        let cases: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases["text"].as_array().unwrap() {
            let lines: Vec<String> = serde_json::from_value(case["lines"].clone()).unwrap();
            let got: Value = serde_json::from_str(&text_slides(&lines)).unwrap();
            assert_eq!(got, case["slides"], "lines {lines:?}");
        }
        for case in cases["readings"].as_array().unwrap() {
            let body = case["body"].as_str().unwrap();
            let got: Value = serde_json::from_str(&reading_slides(body)).unwrap();
            assert_eq!(got, case["slides"], "body {body:?}");
        }
    }

    #[test]
    fn a_text_item_without_words_shows_its_title() {
        let (content, slides) = text_item("  ", None);
        assert_eq!(content, r#"{"title":"Text"}"#);
        assert_eq!(serde_json::from_str::<Value>(&slides).unwrap()[0]["lyrics"], "Text");
        let (_, slides) = text_item("Creed", Some("We believe\n\nIn one God"));
        assert_eq!(serde_json::from_str::<Value>(&slides).unwrap().as_array().unwrap().len(), 2);
    }
}
