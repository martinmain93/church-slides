//! Pasted lyrics as the song format. The same rules as `src/lib/arrangeLyrics.ts`;
//! the phone calls this, and `data/fixtures/arrange_lyrics.json` holds both to it.

use std::collections::{HashMap, HashSet};

/// Song body, and a play order when a section is sung more than once.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArrangedLyrics {
    pub body: String,
    pub slide_order: String,
    /// False when `body` is the text that was pasted.
    pub changed: bool,
}

const LINE_LIMIT: usize = 72;
const SLIDE_LIMIT: usize = 140;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum Section {
    Verse,
    Chorus,
    Bridge,
    PreChorus,
    Tag,
    Intro,
    Outro,
    Instrumental,
}

impl Section {
    fn as_str(self) -> &'static str {
        match self {
            Self::Verse => "verse",
            Self::Chorus => "chorus",
            Self::Bridge => "bridge",
            Self::PreChorus => "pre-chorus",
            Self::Tag => "tag",
            Self::Intro => "intro",
            Self::Outro => "outro",
            Self::Instrumental => "instrumental",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Verse => "Verse",
            Self::Chorus => "Chorus",
            Self::Bridge => "Bridge",
            Self::PreChorus => "Pre-Chorus",
            Self::Tag => "Tag",
            Self::Intro => "Intro",
            Self::Outro => "Outro",
            Self::Instrumental => "Instrumental",
        }
    }

    fn abbrev(self) -> &'static str {
        match self {
            Self::Verse => "V",
            Self::Chorus => "C",
            Self::Bridge => "B",
            Self::PreChorus => "P",
            Self::Tag => "T",
            Self::Intro => "I",
            Self::Outro => "O",
            Self::Instrumental => "Inst",
        }
    }
}

struct Header {
    kind: Section,
    number: Option<u32>,
    times: u32,
}

#[derive(Clone)]
struct Stanza {
    lines: Vec<String>,
    key: String,
    block: bool,
}

struct Draft {
    role: Section,
    key: String,
    slides: Vec<String>,
    explicit: Option<u32>,
}

struct Piece {
    kind: Section,
    number: u32,
    slides: Vec<String>,
}

#[derive(Clone)]
struct Sec {
    kind: Section,
    number: u32,
}

struct ChorusHit {
    length: usize,
    hits: Vec<usize>,
    pre: HashSet<usize>,
    tag: HashSet<usize>,
}

fn unchanged(body: String) -> ArrangedLyrics {
    ArrangedLyrics {
        body,
        slide_order: String::new(),
        changed: false,
    }
}

/// Turn pasted lyrics into section tags and slide breaks.
pub fn arrange_pasted_lyrics(raw: &str) -> ArrangedLyrics {
    let text = raw
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\u{a0}', " ");
    if text.trim().is_empty() {
        return unchanged(raw.to_string());
    }
    if is_chord_chart(&text) || already_arranged(&text) {
        return unchanged(raw.to_string());
    }
    let lines = prepare_lines(&text);
    if lines.iter().all(|l| l.trim().is_empty()) {
        return unchanged(raw.to_string());
    }
    let drafted = if header_count(&lines) >= 2 {
        from_headers(&lines)
    } else {
        from_shape(&lines)
    };
    if drafted.is_empty() {
        return unchanged(raw.to_string());
    }
    let (pieces, seq) = number_sections(&drafted);
    if pieces.is_empty() || pieces.iter().all(|p| p.slides.is_empty()) {
        return unchanged(raw.to_string());
    }
    let body = pieces
        .iter()
        .map(|p| format!("[{}]\n{}", tag_text(p, &pieces), p.slides.join("\n\n")))
        .collect::<Vec<_>>()
        .join("\n\n");
    if body.trim() == text.trim() {
        return unchanged(raw.to_string());
    }
    ArrangedLyrics {
        slide_order: play_order(&seq),
        body,
        changed: true,
    }
}

fn nchars(s: &str) -> usize {
    s.chars().count()
}

fn is_chord_chart(text: &str) -> bool {
    let mut chords = 0;
    for line in text.split('\n') {
        if has_inline_chord(line) {
            return true;
        }
        if is_chordish_line(line) {
            chords += 1;
        }
    }
    chords >= 2
}

fn is_chordish_line(line: &str) -> bool {
    let tokens: Vec<&str> = line.split_whitespace().collect();
    if tokens.is_empty()
        || !tokens
            .iter()
            .all(|t| is_chord_token(t.trim_matches(|c| c == '(' || c == ')')))
    {
        return false;
    }
    tokens.iter().any(|t| {
        let c = t.chars().next().unwrap_or(' ');
        c.is_ascii_alphabetic()
            && (c.to_ascii_uppercase() >= 'A' && c.to_ascii_uppercase() <= 'G'
                || c.is_ascii_digit())
            || c.is_ascii_digit()
    })
}

fn is_chord_token(t: &str) -> bool {
    if t.is_empty() {
        return false;
    }
    let lower = t.to_lowercase();
    if lower == "nc" || lower == "n.c" || lower == "n.c." {
        return true;
    }
    letter_chord(t) || number_chord(t)
}

fn letter_chord(t: &str) -> bool {
    let mut c = t.chars();
    let Some(root) = c.next() else { return false };
    if !('A'..='G').contains(&root.to_ascii_uppercase()) {
        return false;
    }
    let rest: String = c.collect();
    let mut r = rest.as_str();
    if let Some(stripped) = r.strip_prefix('#').or_else(|| r.strip_prefix('b')) {
        r = stripped;
    }
    for qual in ["maj", "min", "dim", "aug", "sus", "add", "m"] {
        if let Some(stripped) = r.strip_prefix(qual) {
            r = stripped;
            break;
        }
    }
    while r.starts_with(|ch: char| ch.is_ascii_digit()) {
        r = &r[1..];
    }
    if let Some(stripped) = r.strip_prefix("sus") {
        if stripped.starts_with(|ch: char| ch.is_ascii_digit()) {
            r = &stripped[1..];
        }
    }
    if let Some(stripped) = r.strip_prefix("add") {
        let digits = stripped.trim_start_matches(|ch: char| ch.is_ascii_digit());
        if digits.len() < stripped.len() {
            r = digits;
        }
    }
    if let Some(open) = r.find('(') {
        if let Some(close) = r[open..].find(')') {
            if open == 0 && open + close + 1 == r.len() || r[open + close + 1..].is_empty() {
                // only a parenthetical at the end, and something inside
                if close > 1 {
                    r = &r[..open];
                }
            }
        }
    }
    if let Some(stripped) = r.strip_prefix('/') {
        let mut b = stripped.chars();
        let Some(bass) = b.next() else { return false };
        if !('A'..='G').contains(&bass.to_ascii_uppercase()) {
            return false;
        }
        r = b.as_str();
        if let Some(stripped) = r.strip_prefix('#').or_else(|| r.strip_prefix('b')) {
            r = stripped;
        }
    }
    r.is_empty()
}

fn number_chord(t: &str) -> bool {
    let mut c = t.chars();
    let Some(n) = c.next() else { return false };
    if !('1'..='7').contains(&n) {
        return false;
    }
    let rest: String = c.collect();
    let mut r = rest.as_str();
    if let Some(stripped) = r.strip_prefix('b').or_else(|| r.strip_prefix('#')) {
        r = stripped;
    }
    for qual in ["maj", "min", "sus", "dim", "aug", "m"] {
        if let Some(stripped) = r.strip_prefix(qual) {
            r = stripped;
            break;
        }
    }
    r.chars().all(|ch| ch.is_ascii_digit())
}

fn has_inline_chord(line: &str) -> bool {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '[' {
            if let Some(end) = chars[i + 1..].iter().position(|c| *c == ']') {
                if (1..=16).contains(&end) {
                    let inside: String = chars[i + 1..i + 1 + end].iter().collect();
                    if is_chord_token(inside.trim()) {
                        return true;
                    }
                }
                i += end + 2;
                continue;
            }
        }
        i += 1;
    }
    false
}

fn is_tag_line(line: &str) -> bool {
    let t = line.trim();
    let chars: Vec<char> = t.chars().collect();
    chars.len() >= 3
        && chars[0] == '['
        && *chars.last().unwrap() == ']'
        && !chars[1..chars.len() - 1].contains(&']')
}

fn already_arranged(text: &str) -> bool {
    if !text.split('\n').any(is_tag_line) {
        return false;
    }
    let slides = slide_lyrics(text);
    if slides.is_empty() {
        return false;
    }
    slides.iter().all(|s| {
        let lines: Vec<&str> = s.split('\n').filter(|l| !l.trim().is_empty()).collect();
        !lines.is_empty()
            && lines.len() <= 3
            && nchars(&lines.join(" ")) <= SLIDE_LIMIT
            && lines.iter().all(|l| nchars(l) <= LINE_LIMIT)
    })
}

fn slide_lyrics(text: &str) -> Vec<String> {
    let mut slides = Vec::new();
    let mut buf: Vec<String> = Vec::new();
    let flush = |buf: &mut Vec<String>, slides: &mut Vec<String>| {
        let text = buf
            .iter()
            .map(|l| l.trim_end())
            .collect::<Vec<_>>()
            .join("\n");
        let text = text.trim().to_string();
        buf.clear();
        if !text.is_empty() {
            slides.push(text);
        }
    };
    for line in text.split('\n') {
        if is_tag_line(line) || line.trim().is_empty() {
            flush(&mut buf, &mut slides);
            continue;
        }
        buf.push(line.to_string());
    }
    flush(&mut buf, &mut slides);
    slides
}

fn prepare_lines(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = text
        .split('\n')
        .map(|l| l.trim().to_string())
        .filter(|l| !is_separator(l))
        .collect();
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    while lines.last().is_some_and(|l| is_footer(l)) {
        lines.pop();
        while lines.last().is_some_and(|l| l.trim().is_empty()) {
            lines.pop();
        }
    }
    if lines
        .first()
        .is_some_and(|l| l.eq_ignore_ascii_case("lyrics") || l.eq_ignore_ascii_case("words"))
    {
        lines.remove(0);
    }
    while lines.first().is_some_and(|l| l.trim().is_empty()) {
        lines.remove(0);
    }
    lines
}

fn is_separator(line: &str) -> bool {
    let n = nchars(line);
    n >= 3
        && line
            .chars()
            .all(|c| matches!(c, '-' | '–' | '—' | '_' | '*' | '=' | '.'))
}

fn is_footer(line: &str) -> bool {
    let t = line.trim().to_lowercase();
    t.starts_with('©')
        || t.starts_with("(c)")
        || word_prefix(&t, "ccli")
        || word_prefix(&t, "songselect")
        || t.starts_with("all rights reserved")
        || t.starts_with("used by permission")
        || t.starts_with("used with permission")
}

fn word_prefix(text: &str, word: &str) -> bool {
    let Some(rest) = text.strip_prefix(word) else {
        return false;
    };
    rest.chars()
        .next()
        .is_none_or(|c| !c.is_ascii_alphanumeric())
}

fn verse_number(line: &str) -> Option<u32> {
    let t = line.trim();
    let t = t.trim_end_matches(['.', ')']);
    if t.is_empty() || !t.chars().all(|c| c.is_ascii_digit()) || t.len() > 2 {
        return None;
    }
    let n: u32 = t.parse().ok()?;
    (1..=40).contains(&n).then_some(n)
}

fn parse_lyric_header(line: &str) -> Option<Header> {
    let original = line.trim();
    let mut wrapped = false;
    let mut t = original.to_string();
    if t.starts_with('[') && t.ends_with(']') && nchars(&t) > 2 {
        t = t[1..t.len() - 1].trim().to_string();
        wrapped = true;
    } else if t.starts_with('(') && t.ends_with(')') && nchars(&t) > 2 {
        t = t[1..t.len() - 1].trim().to_string();
        wrapped = true;
    }
    if t.ends_with(':') {
        t = t[..t.len() - 1].trim().to_string();
    }
    let mut times = 1u32;
    if let Some((head, n)) = strip_repeat(&t) {
        t = head;
        times = n;
    }
    let (word, number) = parse_word_number(&t)?;
    let kind = header_kind(&word)?;
    let abbreviated = nchars(word.trim()) <= 2;
    if abbreviated && number.is_none() && !wrapped && !line.contains(':') {
        return None;
    }
    if !(2..=8).contains(&times) {
        times = 1;
    }
    Some(Header {
        kind,
        number,
        times,
    })
}

fn strip_repeat(t: &str) -> Option<(String, u32)> {
    // Searched in `t` itself: lowercasing can change byte lengths (İ), so a
    // position found in a lowercased copy could fall inside a character here.
    let pos = t.rfind(['x', 'X', '×'])?;
    if pos == 0 {
        return None;
    }
    let before = &t[..pos];
    if !(before.ends_with(' ') || before.ends_with('(')) {
        return None;
    }
    let mark = t[pos..].chars().next()?;
    let after = t[pos + mark.len_utf8()..]
        .trim()
        .trim_end_matches(')')
        .trim();
    if after.is_empty() || !after.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: u32 = after.parse().ok()?;
    let head = before.trim().trim_end_matches('(').trim();
    if head.is_empty() {
        return None;
    }
    Some((head.to_string(), n))
}

fn parse_word_number(t: &str) -> Option<(String, Option<u32>)> {
    let t = t.trim();
    let chars: Vec<char> = t.chars().collect();
    if chars.is_empty() || !chars[0].is_ascii_alphabetic() {
        return None;
    }
    let mut i = 1;
    while i < chars.len() && i <= 25 {
        let c = chars[i];
        if c.is_ascii_alphabetic() || c == ' ' || c == '-' {
            i += 1;
        } else {
            break;
        }
    }
    if i > 25
        && i < chars.len()
        && (chars[i].is_ascii_alphabetic() || chars[i] == ' ' || chars[i] == '-')
    {
        return None;
    }
    let word: String = chars[..i].iter().collect();
    let rest: String = chars[i..].iter().collect();
    let rest = rest.trim();
    if rest.is_empty() {
        return Some((word.trim().to_string(), None));
    }
    if rest.chars().all(|c| c.is_ascii_digit()) {
        return Some((word.trim().to_string(), rest.parse().ok()));
    }
    None
}

fn header_kind(word: &str) -> Option<Section> {
    let key: String = word
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphabetic())
        .collect();
    Some(match key.as_str() {
        "verse" | "v" => Section::Verse,
        "chorus" | "c" | "refrain" | "hook" => Section::Chorus,
        "bridge" | "b" => Section::Bridge,
        "prechorus" | "pc" => Section::PreChorus,
        "tag" | "t" => Section::Tag,
        "intro" => Section::Intro,
        "outro" | "ending" | "coda" => Section::Outro,
        "instrumental" => Section::Instrumental,
        _ => return None,
    })
}

fn header_count(lines: &[String]) -> usize {
    let mut n = 0;
    let mut numbers = 0;
    for line in lines {
        if line.trim().is_empty() {
            continue;
        }
        if parse_lyric_header(line).is_some() {
            n += 1;
        } else if verse_number(line).is_some() {
            numbers += 1;
        }
    }
    if numbers >= 2 {
        n += numbers;
    }
    n
}

fn from_headers(lines: &[String]) -> Vec<Draft> {
    let numbered = lines.iter().filter(|l| verse_number(l).is_some()).count() >= 2;
    let mut drafts = Vec::new();
    let mut kind = Section::Verse;
    let mut explicit = None;
    let mut times = 1u32;
    let mut started = false;
    let mut group: Vec<String> = Vec::new();
    let mut groups: Vec<Vec<String>> = Vec::new();

    let flush_group = |group: &mut Vec<String>, groups: &mut Vec<Vec<String>>| {
        if !group.is_empty() {
            groups.push(std::mem::take(group));
        }
    };
    let flush_chunk = |group: &mut Vec<String>,
                       groups: &mut Vec<Vec<String>>,
                       started: bool,
                       kind: Section,
                       explicit: Option<u32>,
                       times: u32,
                       drafts: &mut Vec<Draft>| {
        flush_group(group, groups);
        if !started {
            return;
        }
        let slides: Vec<String> = groups
            .iter()
            .flat_map(|g| pack_lines(g).into_iter().map(|s| s.join("\n")))
            .filter(|s| !s.is_empty())
            .collect();
        groups.clear();
        if slides.is_empty() {
            return;
        }
        let key = norm_key(
            &slides
                .join("\n")
                .split('\n')
                .map(|s| s.to_string())
                .collect::<Vec<_>>(),
        );
        let role = if kind == Section::Instrumental {
            Section::Tag
        } else {
            kind
        };
        for _ in 0..times.max(1) {
            drafts.push(Draft {
                role,
                key: key.clone(),
                slides: slides.clone(),
                explicit,
            });
        }
    };

    for line in lines {
        if line.trim().is_empty() {
            flush_group(&mut group, &mut groups);
            continue;
        }
        let header = parse_lyric_header(line);
        let num = if header.is_none() && numbered {
            verse_number(line)
        } else {
            None
        };
        if header.is_some() || num.is_some() {
            flush_chunk(
                &mut group,
                &mut groups,
                started,
                kind,
                explicit,
                times,
                &mut drafts,
            );
            if let Some(h) = header {
                kind = h.kind;
                explicit = h.number;
                times = h.times;
            } else {
                kind = Section::Verse;
                explicit = num;
                times = 1;
            }
            started = true;
            continue;
        }
        if !started {
            kind = Section::Verse;
            explicit = None;
            times = 1;
            started = true;
        }
        for part in expand_slashes(line) {
            group.extend(break_long_line(&part));
        }
    }
    flush_chunk(
        &mut group,
        &mut groups,
        started,
        kind,
        explicit,
        times,
        &mut drafts,
    );
    drafts
}

fn from_shape(lines: &[String]) -> Vec<Draft> {
    let lyrics: Vec<String> = lines
        .iter()
        .filter(|l| parse_lyric_header(l).is_none())
        .cloned()
        .collect();
    let mut stanzas = blocks(&lyrics);
    if stanzas.len() == 1 && stanzas[0].lines.len() >= 8 {
        stanzas = stanzas[0]
            .lines
            .iter()
            .map(|l| make_stanza(vec![l.clone()], false))
            .collect();
    }
    if stanzas.is_empty() {
        return Vec::new();
    }
    let found = find_chorus(&stanzas);
    let Some(chorus) = found.map(|c| trim_chorus(&stanzas, c)) else {
        if let Some(refrain) = peel_refrain(&stanzas) {
            let chorus_slides: Vec<String> = pack_lines(&refrain.lines)
                .into_iter()
                .map(|s| s.join("\n"))
                .collect();
            let chorus_key = norm_key(&refrain.lines);
            let mut drafts = Vec::new();
            for verse in refrain.verses {
                drafts.push(verse_draft(&[verse]));
                drafts.push(Draft {
                    role: Section::Chorus,
                    key: chorus_key.clone(),
                    slides: chorus_slides.clone(),
                    explicit: None,
                });
            }
            return drafts;
        }
        let mut drafts = verse_sections(&stanzas);
        relabel_bridges(&mut drafts, false);
        return drafts;
    };

    let mut chorus_at = HashSet::new();
    for hit in &chorus.hits {
        for k in 0..chorus.length {
            chorus_at.insert(hit + k);
        }
    }
    let mut pre = chorus.pre.clone();
    pre.extend(peel_beside(&stanzas, &chorus, -1));
    let mut tag = chorus.tag.clone();
    tag.extend(peel_beside(&stanzas, &chorus, 1));
    let mut marked = chorus_at.clone();
    marked.extend(pre.iter().copied());
    marked.extend(tag.iter().copied());

    let mut drafts = Vec::new();
    let mut open: Vec<Stanza> = Vec::new();
    let flush_open = |open: &mut Vec<Stanza>, drafts: &mut Vec<Draft>| {
        if open.is_empty() {
            return;
        }
        let taken = std::mem::take(open);
        drafts.extend(verse_sections(&taken));
    };
    for i in 0..stanzas.len() {
        if chorus.hits.contains(&i) {
            flush_open(&mut open, &mut drafts);
            let span = stanzas[i..i + chorus.length].to_vec();
            drafts.push(Draft {
                role: Section::Chorus,
                key: span
                    .iter()
                    .map(|s| s.key.clone())
                    .collect::<Vec<_>>()
                    .join("\n"),
                slides: slides_of(&span),
                explicit: None,
            });
            continue;
        }
        if chorus_at.contains(&i) {
            continue;
        }
        if pre.contains(&i) {
            flush_open(&mut open, &mut drafts);
            drafts.push(Draft {
                role: Section::PreChorus,
                key: stanzas[i].key.clone(),
                slides: slides_of(&stanzas[i..i + 1]),
                explicit: None,
            });
            continue;
        }
        if tag.contains(&i) {
            flush_open(&mut open, &mut drafts);
            drafts.push(Draft {
                role: Section::Tag,
                key: stanzas[i].key.clone(),
                slides: slides_of(&stanzas[i..i + 1]),
                explicit: None,
            });
            continue;
        }
        if !marked.contains(&i) {
            open.push(stanzas[i].clone());
        }
    }
    flush_open(&mut open, &mut drafts);
    relabel_bridges(&mut drafts, true);
    drafts
}

fn find_chorus(stanzas: &[Stanza]) -> Option<(usize, Vec<usize>)> {
    let n = stanzas.len();
    if n < 2 {
        return None;
    }
    let mut best: Option<(usize, Vec<usize>, i32, usize)> = None;
    let max_len = 8.min(n / 2);
    for len in 1..=max_len {
        let mut seen = HashSet::new();
        let mut i = 0;
        while i + len <= n {
            let key = stanzas[i..i + len]
                .iter()
                .map(|s| s.key.as_str())
                .collect::<Vec<_>>()
                .join("\u{0}");
            if key.is_empty() || !seen.insert(key.clone()) {
                i += 1;
                continue;
            }
            let total_lines: usize = stanzas[i..i + len].iter().map(|s| s.lines.len()).sum();
            if total_lines < 2 {
                i += 1;
                continue;
            }
            let mut hits = Vec::new();
            let mut j = 0;
            while j + len <= n {
                let other = stanzas[j..j + len]
                    .iter()
                    .map(|s| s.key.as_str())
                    .collect::<Vec<_>>()
                    .join("\u{0}");
                if other == key {
                    hits.push(j);
                    j += len;
                } else {
                    j += 1;
                }
            }
            if hits.len() < 2 || hits.len() * len == n {
                i += 1;
                continue;
            }
            let mut score = (total_lines * hits.len()) as i32;
            let mut gaps = Vec::new();
            if hits[0] > 0 {
                gaps.push(hits[0]);
            }
            for h in 1..hits.len() {
                gaps.push(hits[h] - (hits[h - 1] + len));
            }
            if hits[hits.len() - 1] + len < n {
                gaps.push(n - (hits[hits.len() - 1] + len));
            }
            let filled: Vec<usize> = gaps.into_iter().filter(|g| *g > 0).collect();
            if filled.len() >= 2 && filled.iter().max().unwrap() - filled.iter().min().unwrap() <= 1
            {
                score += total_lines as i32;
            }
            let better = match best {
                None => true,
                Some((_, _, best_score, best_lines)) => {
                    score > best_score || (score == best_score && total_lines > best_lines)
                }
            };
            if better {
                best = Some((len, hits, score, total_lines));
            }
            i += 1;
        }
    }
    best.map(|(len, hits, _, _)| (len, hits))
}

fn trim_chorus(stanzas: &[Stanza], chorus: (usize, Vec<usize>)) -> ChorusHit {
    let (mut length, mut hits) = chorus;
    let mut pre = HashSet::new();
    let mut tag = HashSet::new();
    if length >= 2 {
        let head = &stanzas[hits[0]];
        let rest: usize = stanzas[hits[0] + 1..hits[0] + length]
            .iter()
            .map(|s| s.lines.len())
            .sum();
        let head_same = hits.iter().all(|h| stanzas[*h].key == head.key);
        if head.block && head_same && head.lines.len() <= 2 && head.lines.len() < rest {
            for h in &hits {
                pre.insert(*h);
            }
            hits = hits.into_iter().map(|h| h + 1).collect();
            length -= 1;
        }
    }
    if length >= 2 {
        let tail = &stanzas[hits[0] + length - 1];
        let rest: usize = stanzas[hits[0]..hits[0] + length - 1]
            .iter()
            .map(|s| s.lines.len())
            .sum();
        let tail_same = hits.iter().all(|h| stanzas[h + length - 1].key == tail.key);
        if tail.block && tail_same && tail.lines.len() <= 2 && tail.lines.len() < rest {
            for h in &hits {
                tag.insert(h + length - 1);
            }
            length -= 1;
        }
    }
    ChorusHit {
        length,
        hits,
        pre,
        tag,
    }
}

fn peel_beside(stanzas: &[Stanza], chorus: &ChorusHit, dir: isize) -> HashSet<usize> {
    if chorus.hits.len() < 2 {
        return HashSet::new();
    }
    let n = stanzas.len() as isize;
    let idxs: Vec<isize> = chorus
        .hits
        .iter()
        .map(|h| {
            if dir < 0 {
                *h as isize - 1
            } else {
                *h as isize + chorus.length as isize
            }
        })
        .collect();
    if idxs.iter().any(|i| *i < 0 || *i >= n) {
        return HashSet::new();
    }
    let first = &stanzas[idxs[0] as usize];
    if !idxs.iter().all(|i| stanzas[*i as usize].key == first.key) {
        return HashSet::new();
    }
    if dir < 0 {
        let mut richer = false;
        for (i, hit) in chorus.hits.iter().enumerate() {
            let gap_start = if i == 0 {
                0
            } else {
                chorus.hits[i - 1] + chorus.length
            };
            let gap = *hit as isize - gap_start as isize;
            if gap < 1 {
                return HashSet::new();
            }
            if gap >= 2 {
                richer = true;
            }
        }
        return if richer {
            idxs.into_iter().map(|i| i as usize).collect()
        } else {
            HashSet::new()
        };
    }
    if first.lines.len() > 2 {
        return HashSet::new();
    }
    let mut room_after = first.lines.len() == 1;
    for (i, hit) in chorus.hits.iter().enumerate() {
        let gap_end = if i + 1 < chorus.hits.len() {
            chorus.hits[i + 1]
        } else {
            stanzas.len()
        };
        if gap_end >= hit + chorus.length + 2 || gap_end - (hit + chorus.length) >= 2 {
            room_after = true;
        }
    }
    if room_after {
        idxs.into_iter().map(|i| i as usize).collect()
    } else {
        HashSet::new()
    }
}

struct Refrain {
    lines: Vec<String>,
    verses: Vec<Stanza>,
}

fn peel_refrain(stanzas: &[Stanza]) -> Option<Refrain> {
    if stanzas.len() < 2 {
        return None;
    }
    let len = stanzas[0].lines.len();
    if len < 4 || stanzas.iter().any(|s| s.lines.len() != len) {
        return None;
    }
    let keys: Vec<Vec<String>> = stanzas
        .iter()
        .map(|s| s.lines.iter().map(|l| norm_line(l)).collect())
        .collect();
    let mut k = 0;
    while k < len - 2 {
        let line = &keys[0][len - 1 - k];
        if line.is_empty() || keys.iter().any(|v| v[len - 1 - k] != *line) {
            break;
        }
        k += 1;
    }
    if k < 2 {
        return None;
    }
    let lines = stanzas[0].lines[len - k..].to_vec();
    let verses: Vec<Stanza> = stanzas
        .iter()
        .map(|s| make_stanza(s.lines[..len - k].to_vec(), true))
        .collect();
    if verses.iter().any(|v| v.lines.is_empty()) {
        return None;
    }
    Some(Refrain { lines, verses })
}

fn verse_sections(stanzas: &[Stanza]) -> Vec<Draft> {
    let lines: Vec<String> = stanzas.iter().flat_map(|s| s.lines.clone()).collect();
    let short = stanzas.len() > 1 && stanzas.iter().all(|s| s.lines.len() <= 2);
    let exploded = stanzas.len() > 1 && stanzas.iter().all(|s| !s.block);
    if (short || exploded) && lines.len() >= 8 {
        if let Some(period) = stanza_period(&lines.iter().map(|l| syllables(l)).collect::<Vec<_>>())
        {
            let mut drafts = Vec::new();
            let mut i = 0;
            while i < lines.len() {
                let chunk = lines[i..(i + period).min(lines.len())].to_vec();
                drafts.push(Draft {
                    role: Section::Verse,
                    key: norm_key(&chunk),
                    slides: pack_lines(&chunk)
                        .into_iter()
                        .map(|s| s.join("\n"))
                        .collect(),
                    explicit: None,
                });
                i += period;
            }
            return drafts;
        }
    }
    let mut out = Vec::new();
    let mut run: Vec<Stanza> = Vec::new();
    for s in stanzas {
        if s.block && s.lines.len() >= 3 {
            if !run.is_empty() {
                out.push(verse_draft(&run));
                run.clear();
            }
            out.push(verse_draft(std::slice::from_ref(s)));
        } else {
            run.push(s.clone());
        }
    }
    if !run.is_empty() {
        out.push(verse_draft(&run));
    }
    out
}

fn verse_draft(stanzas: &[Stanza]) -> Draft {
    let lines: Vec<String> = stanzas.iter().flat_map(|s| s.lines.clone()).collect();
    Draft {
        role: Section::Verse,
        key: norm_key(&lines),
        slides: slides_of(stanzas),
        explicit: None,
    }
}

fn relabel_bridges(items: &mut [Draft], has_chorus: bool) {
    let verses: Vec<usize> = items
        .iter()
        .enumerate()
        .filter(|(_, i)| i.role == Section::Verse)
        .map(|(i, _)| i)
        .collect();
    if verses.is_empty() {
        return;
    }
    let profiles: Vec<Vec<usize>> = verses.iter().map(|i| profile_of(&items[*i])).collect();
    let mut best_i = 0;
    let mut best_n = 0;
    for (i, profile) in profiles.iter().enumerate() {
        let n = profiles.iter().filter(|p| same_shape(p, profile)).count();
        if n > best_n {
            best_n = n;
            best_i = i;
        }
    }
    if !has_chorus && best_n < 2 {
        return;
    }
    let dominant = profiles[best_i].clone();
    let keys: Vec<String> = verses.iter().map(|i| items[*i].key.clone()).collect();
    let mut seen_main = false;
    for item in items.iter_mut() {
        if item.role != Section::Verse {
            continue;
        }
        let profile = profile_of(item);
        if same_shape(&profile, &dominant) {
            seen_main = true;
            continue;
        }
        if !seen_main {
            seen_main = true;
            continue;
        }
        let copies = keys.iter().filter(|k| *k == &item.key).count();
        if copies != 1 {
            continue;
        }
        item.role = if profile.len() <= 1 {
            Section::Tag
        } else {
            Section::Bridge
        };
    }
}

fn profile_of(draft: &Draft) -> Vec<usize> {
    draft
        .slides
        .join("\n")
        .split('\n')
        .filter(|l| !l.trim().is_empty())
        .map(syllables)
        .collect()
}

fn same_shape(a: &[usize], b: &[usize]) -> bool {
    if a.is_empty() || b.is_empty() || a.len().abs_diff(b.len()) >= 2 {
        return false;
    }
    let n = a.len().min(b.len());
    let close = (0..n).filter(|i| a[*i].abs_diff(b[*i]) <= 1).count();
    close * 4 >= n * 3
}

fn stanza_period(counts: &[usize]) -> Option<usize> {
    if counts.len() < 8 {
        return None;
    }
    let rank = |p: usize| match p {
        4 => 0,
        6 => 1,
        8 => 2,
        _ => 3,
    };
    let mut best: Option<(usize, f64)> = None;
    for p in [4usize, 6, 8, 3] {
        if counts.len() % p != 0 || counts.len() / p < 2 {
            continue;
        }
        let mut n = 0.0;
        let mut ok = 0.0;
        for i in p..counts.len() {
            n += 1.0;
            if counts[i].abs_diff(counts[i - p]) <= 1 {
                ok += 1.0;
            }
        }
        let score = if n == 0.0 { 0.0 } else { ok / n };
        if score < 0.8 {
            continue;
        }
        let take = match best {
            None => true,
            Some((bp, bs)) => {
                score > bs + 0.02 || ((score - bs).abs() <= 0.02 && rank(p) < rank(bp))
            }
        };
        if take {
            best = Some((p, score));
        }
    }
    best.map(|(p, _)| p)
}

fn slides_of(stanzas: &[Stanza]) -> Vec<String> {
    if stanzas.len() > 1
        && stanzas
            .iter()
            .all(|s| s.block && (2..=3).contains(&s.lines.len()))
    {
        return stanzas
            .iter()
            .flat_map(|s| pack_lines(&s.lines).into_iter().map(|g| g.join("\n")))
            .collect();
    }
    let lines: Vec<String> = stanzas.iter().flat_map(|s| s.lines.clone()).collect();
    pack_lines(&lines)
        .into_iter()
        .map(|g| g.join("\n"))
        .collect()
}

fn too_wide(lines: &[String]) -> bool {
    nchars(&lines.join(" ")) > SLIDE_LIMIT || lines.iter().any(|l| nchars(l) > LINE_LIMIT)
}

fn pack_lines(lines: &[String]) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let rest = lines.len() - i;
        if rest == 3 && !too_wide(&lines[i..i + 3]) {
            out.push(lines[i..i + 3].to_vec());
            break;
        }
        let take = if rest == 1 { 1 } else { 2 };
        out.push(lines[i..i + take].to_vec());
        i += take;
    }
    out.retain(|g| g.iter().any(|l| !l.trim().is_empty()));
    out
}

fn blocks(lines: &[String]) -> Vec<Stanza> {
    let mut out = Vec::new();
    let mut cur = Vec::new();
    for line in lines {
        if line.trim().is_empty() {
            if !cur.is_empty() {
                out.push(make_stanza(std::mem::take(&mut cur), true));
            }
        } else {
            for part in expand_slashes(line) {
                cur.extend(break_long_line(&part));
            }
        }
    }
    if !cur.is_empty() {
        out.push(make_stanza(cur, true));
    }
    out
}

fn make_stanza(lines: Vec<String>, block: bool) -> Stanza {
    let clean: Vec<String> = lines
        .into_iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    let key = norm_key(&clean);
    Stanza {
        lines: clean,
        key,
        block,
    }
}

fn expand_slashes(line: &str) -> Vec<String> {
    let line = line.trim();
    if !line.contains(" / ") {
        return vec![line.to_string()];
    }
    let parts: Vec<String> = line
        .split(" / ")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() >= 2 {
        parts
    } else {
        vec![line.to_string()]
    }
}

fn break_long_line(line: &str) -> Vec<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if nchars(trimmed) <= LINE_LIMIT {
        return vec![trimmed.to_string()];
    }
    split_long(trimmed)
}

fn split_long(line: &str) -> Vec<String> {
    if nchars(line) <= LINE_LIMIT {
        return vec![line.to_string()];
    }
    for marks in [".!?", ";:—–", ","] {
        let parts = split_marks(line, marks);
        if parts.len() > 1 {
            return parts
                .into_iter()
                .flat_map(|p| {
                    if nchars(&p) < nchars(line) {
                        split_long(&p)
                    } else {
                        wrap_words(&p, 56)
                    }
                })
                .collect();
        }
    }
    wrap_words(line, 56)
}

fn split_marks(line: &str, marks: &str) -> Vec<String> {
    let chars: Vec<char> = line.chars().collect();
    let mut raw = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i + 1 < chars.len() {
        if marks.contains(chars[i]) && chars[i + 1] == ' ' {
            let left: String = chars[start..=i]
                .iter()
                .collect::<String>()
                .trim()
                .to_string();
            if !left.is_empty() {
                raw.push(left);
            }
            start = i + 2;
            while start < chars.len() && chars[start] == ' ' {
                start += 1;
            }
            i = start;
            continue;
        }
        i += 1;
    }
    let tail: String = chars[start..].iter().collect::<String>().trim().to_string();
    if !tail.is_empty() {
        raw.push(tail);
    }
    if raw.len() < 2 {
        return vec![line.to_string()];
    }
    let mut merged: Vec<String> = Vec::new();
    for part in raw {
        if let Some(prev) = merged.last_mut() {
            if nchars(&part) < 12 || nchars(prev) < 12 {
                prev.push(' ');
                prev.push_str(&part);
                continue;
            }
        }
        merged.push(part);
    }
    if merged.len() >= 2 {
        merged
    } else {
        vec![line.to_string()]
    }
}

fn wrap_words(line: &str, width: usize) -> Vec<String> {
    let words: Vec<&str> = line.split_whitespace().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    for w in words {
        let next = if cur.is_empty() {
            w.to_string()
        } else {
            format!("{cur} {w}")
        };
        if !cur.is_empty() && nchars(&next) > width {
            out.push(std::mem::take(&mut cur));
            cur = w.to_string();
        } else {
            cur = next;
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    if out.is_empty() {
        vec![line.to_string()]
    } else {
        out
    }
}

fn number_sections(drafts: &[Draft]) -> (Vec<Piece>, Vec<Sec>) {
    let mut by_content: HashMap<String, Sec> = HashMap::new();
    let mut used = HashSet::new();
    let mut next: HashMap<Section, u32> = HashMap::new();
    let mut pieces = Vec::new();
    let mut seq = Vec::new();
    for draft in drafts {
        if draft.slides.is_empty() {
            continue;
        }
        let content = format!("{}\u{0}{}", draft.role.as_str(), draft.key);
        let sec = if let Some(sec) = by_content.get(&content) {
            sec.clone()
        } else {
            let mut n = draft
                .explicit
                .unwrap_or_else(|| next.get(&draft.role).copied().unwrap_or(0) + 1);
            if n < 1 {
                n = next.get(&draft.role).copied().unwrap_or(0) + 1;
            }
            while used.contains(&format!("{}:{n}", draft.role.as_str())) {
                n += 1;
            }
            used.insert(format!("{}:{n}", draft.role.as_str()));
            next.insert(
                draft.role,
                next.get(&draft.role).copied().unwrap_or(0).max(n),
            );
            let sec = Sec {
                kind: draft.role,
                number: n,
            };
            by_content.insert(content, sec.clone());
            pieces.push(Piece {
                kind: sec.kind,
                number: sec.number,
                slides: draft.slides.clone(),
            });
            sec
        };
        seq.push(sec);
    }
    (pieces, seq)
}

fn tag_text(piece: &Piece, pieces: &[Piece]) -> String {
    let count = pieces.iter().filter(|p| p.kind == piece.kind).count();
    if piece.kind == Section::Verse || count > 1 || piece.number > 1 {
        format!("{} {}", piece.kind.name(), piece.number)
    } else {
        piece.kind.name().to_string()
    }
}

fn play_order(seq: &[Sec]) -> String {
    let mut distinct = Vec::new();
    for s in seq {
        if !distinct
            .iter()
            .any(|d: &Sec| d.kind == s.kind && d.number == s.number)
        {
            distinct.push(s.clone());
        }
    }
    let straight = seq.len() == distinct.len()
        && seq
            .iter()
            .zip(&distinct)
            .all(|(s, d)| s.kind == d.kind && s.number == d.number);
    if straight {
        return String::new();
    }
    let mut nums: HashMap<Section, HashSet<u32>> = HashMap::new();
    for s in seq {
        nums.entry(s.kind).or_default().insert(s.number);
    }
    seq.iter()
        .map(|s| {
            let many = nums.get(&s.kind).map(|set| set.len()).unwrap_or(0) > 1;
            if s.kind == Section::Verse || many || s.number > 1 {
                format!("{}{}", s.kind.abbrev(), s.number)
            } else {
                s.kind.abbrev().to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn norm_line(s: &str) -> String {
    let lower = s
        .to_lowercase()
        .replace(['’', '‘'], "'")
        .replace(['“', '”'], "");
    let mut out = String::new();
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if ch != '\'' {
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn norm_key(lines: &[String]) -> String {
    lines
        .iter()
        .map(|l| norm_line(l))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn syllables(line: &str) -> usize {
    let lower = line.to_lowercase();
    let mut word = String::new();
    let mut total = 0;
    let flush = |word: &mut String, total: &mut usize| {
        let w = word.replace('\'', "");
        word.clear();
        if w.is_empty() {
            return;
        }
        let mut groups = 0;
        let mut in_vowel = false;
        for ch in w.chars() {
            let vowel = "aeiouy".contains(ch);
            if vowel && !in_vowel {
                groups += 1;
            }
            in_vowel = vowel;
        }
        if groups == 0 {
            groups = 1;
        }
        if w.chars().count() > 2 && w.ends_with('e') && !w.ends_with("le") && groups > 1 {
            groups -= 1;
        }
        *total += groups;
    };
    for ch in lower.chars() {
        if ch.is_ascii_lowercase() || ch == '\'' {
            word.push(ch);
        } else {
            flush(&mut word, &mut total);
        }
    }
    flush(&mut word, &mut total);
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Case {
        name: String,
        input: String,
        body: String,
        #[serde(rename = "slideOrder")]
        slide_order: String,
        changed: bool,
    }

    #[test]
    fn matches_the_interface() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../data/fixtures/arrange_lyrics.json"
        );
        let cases: Vec<Case> =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        for case in cases {
            let got = arrange_pasted_lyrics(&case.input);
            assert_eq!(got.changed, case.changed, "{}", case.name);
            assert_eq!(got.slide_order, case.slide_order, "{}", case.name);
            assert_eq!(got.body, case.body, "{}", case.name);
        }
    }
}
