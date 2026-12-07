//! Bible books, for tidying and checking a reference someone types ("ps 23"
//! -> "Psalm 23", "Hezekiah 4:2" -> "No book called Hezekiah") before it's
//! saved into a service. A copy of `src/core/bibleBooks.ts`, held to the same
//! answers by `data/fixtures/service_items.json`.

struct Book {
    name: &'static str,
    chapters: u32,
    /// Other ways it's written, besides any start of its name.
    aliases: &'static [&'static str],
}

const BOOKS: &[Book] = &[
    Book { name: "Genesis", chapters: 50, aliases: &["gn"] },
    Book { name: "Exodus", chapters: 40, aliases: &["ex"] },
    Book { name: "Leviticus", chapters: 27, aliases: &["lv"] },
    Book { name: "Numbers", chapters: 36, aliases: &["nm", "nb"] },
    Book { name: "Deuteronomy", chapters: 34, aliases: &["dt"] },
    Book { name: "Joshua", chapters: 24, aliases: &["jos", "jsh"] },
    Book { name: "Judges", chapters: 21, aliases: &["jdg", "jg"] },
    Book { name: "Ruth", chapters: 4, aliases: &["rt"] },
    Book { name: "1 Samuel", chapters: 31, aliases: &["1 sm"] },
    Book { name: "2 Samuel", chapters: 24, aliases: &["2 sm"] },
    Book { name: "1 Kings", chapters: 22, aliases: &["1 kgs"] },
    Book { name: "2 Kings", chapters: 25, aliases: &["2 kgs"] },
    Book { name: "1 Chronicles", chapters: 29, aliases: &["1 chr"] },
    Book { name: "2 Chronicles", chapters: 36, aliases: &["2 chr"] },
    Book { name: "Ezra", chapters: 10, aliases: &[] },
    Book { name: "Nehemiah", chapters: 13, aliases: &[] },
    Book { name: "Esther", chapters: 10, aliases: &[] },
    Book { name: "Job", chapters: 42, aliases: &[] },
    Book { name: "Psalm", chapters: 150, aliases: &["psalms", "pss", "psa", "ps"] },
    Book { name: "Proverbs", chapters: 31, aliases: &["prv"] },
    Book { name: "Ecclesiastes", chapters: 12, aliases: &["qoh"] },
    Book { name: "Song of Songs", chapters: 8, aliases: &["song of solomon", "song", "sos", "canticles"] },
    Book { name: "Isaiah", chapters: 66, aliases: &[] },
    Book { name: "Jeremiah", chapters: 52, aliases: &[] },
    Book { name: "Lamentations", chapters: 5, aliases: &[] },
    Book { name: "Ezekiel", chapters: 48, aliases: &["ezk"] },
    Book { name: "Daniel", chapters: 12, aliases: &["dn"] },
    Book { name: "Hosea", chapters: 14, aliases: &[] },
    Book { name: "Joel", chapters: 3, aliases: &[] },
    Book { name: "Amos", chapters: 9, aliases: &[] },
    Book { name: "Obadiah", chapters: 1, aliases: &[] },
    Book { name: "Jonah", chapters: 4, aliases: &["jon"] },
    Book { name: "Micah", chapters: 7, aliases: &[] },
    Book { name: "Nahum", chapters: 3, aliases: &[] },
    Book { name: "Habakkuk", chapters: 3, aliases: &[] },
    Book { name: "Zephaniah", chapters: 3, aliases: &[] },
    Book { name: "Haggai", chapters: 2, aliases: &[] },
    Book { name: "Zechariah", chapters: 14, aliases: &[] },
    Book { name: "Malachi", chapters: 4, aliases: &[] },
    Book { name: "Tobit", chapters: 14, aliases: &[] },
    Book { name: "Judith", chapters: 16, aliases: &["jdt"] },
    Book { name: "Wisdom", chapters: 19, aliases: &["wisdom of solomon", "wis"] },
    Book { name: "Sirach", chapters: 51, aliases: &["ecclesiasticus", "sir"] },
    Book { name: "Baruch", chapters: 6, aliases: &[] },
    Book { name: "1 Maccabees", chapters: 16, aliases: &["1 macc"] },
    Book { name: "2 Maccabees", chapters: 15, aliases: &["2 macc"] },
    Book { name: "Matthew", chapters: 28, aliases: &["mt"] },
    Book { name: "Mark", chapters: 16, aliases: &["mk", "mrk"] },
    Book { name: "Luke", chapters: 24, aliases: &["lk"] },
    Book { name: "John", chapters: 21, aliases: &["jn", "jhn"] },
    Book { name: "Acts", chapters: 28, aliases: &[] },
    Book { name: "Romans", chapters: 16, aliases: &["rm"] },
    Book { name: "1 Corinthians", chapters: 16, aliases: &[] },
    Book { name: "2 Corinthians", chapters: 13, aliases: &[] },
    Book { name: "Galatians", chapters: 6, aliases: &[] },
    Book { name: "Ephesians", chapters: 6, aliases: &[] },
    Book { name: "Philippians", chapters: 4, aliases: &["php", "phil"] },
    Book { name: "Colossians", chapters: 4, aliases: &[] },
    Book { name: "1 Thessalonians", chapters: 5, aliases: &[] },
    Book { name: "2 Thessalonians", chapters: 3, aliases: &[] },
    Book { name: "1 Timothy", chapters: 6, aliases: &[] },
    Book { name: "2 Timothy", chapters: 4, aliases: &[] },
    Book { name: "Titus", chapters: 3, aliases: &[] },
    Book { name: "Philemon", chapters: 1, aliases: &["phlm", "phm"] },
    Book { name: "Hebrews", chapters: 13, aliases: &[] },
    Book { name: "James", chapters: 5, aliases: &["jas", "jm"] },
    Book { name: "1 Peter", chapters: 5, aliases: &["1 pt"] },
    Book { name: "2 Peter", chapters: 3, aliases: &["2 pt"] },
    Book { name: "1 John", chapters: 5, aliases: &["1 jn"] },
    Book { name: "2 John", chapters: 1, aliases: &["2 jn"] },
    Book { name: "3 John", chapters: 1, aliases: &["3 jn"] },
    Book { name: "Jude", chapters: 1, aliases: &[] },
    Book { name: "Revelation", chapters: 22, aliases: &["revelations", "apocalypse", "rv"] },
];

/// Lower case, no dots, "I"/"II"/"First" as numbers, one space.
fn key(s: &str) -> String {
    let mut k = s.to_lowercase().replace('.', "");
    let numbered: [(&[&str], &str, bool); 3] = [
        (&["iii", "3rd", "third"], "3", false),
        (&["ii", "2nd", "second"], "2", false),
        (&["i", "1st", "first"], "1", true),
    ];
    for (words, n, needs_space) in numbered {
        let found = words.iter().find(|w| {
            k.strip_prefix(**w).is_some_and(|rest| !needs_space || rest.starts_with(char::is_whitespace))
        });
        if let Some(w) = found {
            k = format!("{n} {}", k[w.len()..].trim_start());
        }
    }
    if k.starts_with(['1', '2', '3']) {
        k = format!("{} {}", &k[..1], k[1..].trim_start());
    }
    k.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn books_starting(k: &str) -> Vec<&'static Book> {
    let bare = match k.as_bytes() {
        [d, b' ', ..] if d.is_ascii_digit() => &k[2..],
        _ => k,
    };
    if bare.chars().count() < 2 {
        return vec![];
    }
    BOOKS.iter().filter(|b| key(b.name).starts_with(k)).collect()
}

/// The book `typed` names: its full name or alias, else the one book whose
/// name starts with it ("gen", "1 cor"); None when none or several do.
fn find_book(typed: &str) -> Option<&'static Book> {
    let k = key(typed);
    if k.is_empty() {
        return None;
    }
    if let Some(b) = BOOKS.iter().find(|b| key(b.name) == k || b.aliases.iter().any(|a| key(a) == k)) {
        return Some(b);
    }
    match books_starting(&k).as_slice() {
        [one] => Some(one),
        _ => None,
    }
}

/// A typed reference, tidied, or what's wrong with it in one line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckedReference {
    Reference(String),
    Problem(String),
}

/// "1 cor 13:4-7" -> ("1 cor", 13, Some(4), Some(7)): a book, then a chapter
/// and verses of up to three digits ("3:16", "3.16", "3v16").
fn split(t: &str) -> Option<(String, u32, Option<u32>, Option<u32>)> {
    let c: Vec<char> = t.chars().collect();
    let mut i = 0;
    let skip_space = |i: &mut usize| {
        while *i < c.len() && c[*i].is_whitespace() {
            *i += 1;
        }
    };
    let number = |i: &mut usize| -> Option<u32> {
        let start = *i;
        while *i < c.len() && c[*i].is_ascii_digit() && *i - start < 3 {
            *i += 1;
        }
        (*i > start).then(|| c[start..*i].iter().collect::<String>().parse().unwrap())
    };
    if i < c.len() && ('1'..='3').contains(&c[i]) {
        i += 1;
    }
    skip_space(&mut i);
    if !(i < c.len() && c[i].is_ascii_alphabetic()) {
        return None;
    }
    while i < c.len() && !c[i].is_ascii_digit() {
        if !(c[i].is_ascii_alphabetic() || matches!(c[i], ' ' | '.' | '\'')) {
            return None;
        }
        i += 1;
    }
    let book: String = c[..i].iter().collect::<String>().trim_end().to_string();
    let chapter = number(&mut i)?;
    let (mut first, mut last) = (None, None);
    let mut j = i;
    skip_space(&mut j);
    if j < c.len() && matches!(c[j], ':' | '.' | 'v' | 'V') {
        j += 1;
        skip_space(&mut j);
        first = Some(number(&mut j)?);
        i = j;
        skip_space(&mut j);
        if j < c.len() && matches!(c[j], '-' | '–' | '—') {
            j += 1;
            skip_space(&mut j);
            last = Some(number(&mut j)?);
            i = j;
        }
    }
    (i == c.len()).then_some((book, chapter, first, last))
}

/// A typed reference, tidied ("ps 23" -> "Psalm 23", "jn 3:16-17" ->
/// "John 3:16–17"), or what's wrong with it in one line.
pub fn check_reference(typed: &str) -> CheckedReference {
    use CheckedReference::{Problem, Reference};
    let t = typed.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() {
        return Problem("Type a passage, like John 3:16.".into());
    }
    let Some((typed_book, chapter, first, last)) = split(&t) else {
        return Problem("Write it like John 3:16 or Psalm 23.".into());
    };
    let Some(book) = find_book(&typed_book) else {
        let several = books_starting(&key(&typed_book));
        if several.len() > 1 {
            let names: Vec<_> = several.iter().take(3).map(|b| b.name).collect();
            return Problem(format!("Which book: {}?", names.join(" or ")));
        }
        return Problem(format!("No book called {}.", typed_book.trim()));
    };
    // A one-chapter book is quoted by verse alone: "Jude 24" is Jude 1:24.
    if book.chapters == 1 && first.is_none() && chapter > 1 {
        return Reference(format!("{} 1:{chapter}", book.name));
    }
    if chapter < 1 || chapter > book.chapters {
        let s = if book.chapters == 1 { "" } else { "s" };
        return Problem(format!("{} has {} chapter{s}.", book.name, book.chapters));
    }
    if first == Some(0) {
        return Problem("Verses start at 1.".into());
    }
    if let (Some(f), Some(l)) = (first, last) {
        if l < f {
            return Problem(format!("The last verse comes before verse {f}."));
        }
    }
    let verses = match (first, last) {
        (None, _) => String::new(),
        (Some(f), Some(l)) if l != f => format!(":{f}–{l}"),
        (Some(f), _) => format!(":{f}"),
    };
    Reference(format!("{} {chapter}{verses}", book.name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_references_as_the_interface_does() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/fixtures/service_items.json");
        let cases: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases["references"].as_array().unwrap() {
            let typed = case["typed"].as_str().unwrap();
            let want = match (case["checked"]["reference"].as_str(), case["checked"]["problem"].as_str()) {
                (Some(r), _) => CheckedReference::Reference(r.into()),
                (_, Some(p)) => CheckedReference::Problem(p.into()),
                _ => panic!("bad case {case}"),
            };
            assert_eq!(check_reference(typed), want, "typed {typed:?}");
        }
    }
}
