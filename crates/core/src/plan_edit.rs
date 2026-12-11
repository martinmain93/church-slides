//! Where a removed service item goes back, and the capital a new text slide
//! starts with. Pure, so the phone and the tests share one answer.

/// Index at which `removed` belongs in `now`, given the order `before` the
/// removal. After the nearest earlier neighbour still there, else before the
/// nearest later one, else where it was.
pub fn put_back(before: &[String], removed: &str, now: &[String]) -> usize {
    let Some(at) = before.iter().position(|id| id == removed) else {
        return now.len();
    };
    for earlier in before[..at].iter().rev() {
        if let Some(found) = now.iter().position(|id| id == earlier) {
            return found + 1;
        }
    }
    for later in &before[at + 1..] {
        if let Some(found) = now.iter().position(|id| id == later) {
            return found;
        }
    }
    at.min(now.len())
}

/// `now`, with `removed` put back in their old relative order. An id already
/// present is left where it is. Ones the old order doesn't know go at the end.
pub fn restore_order(before: &[String], removed: &[String], now: &[String]) -> Vec<String> {
    let mut order = now.to_vec();
    let mut ids: Vec<&str> = removed.iter().map(String::as_str).collect();
    ids.sort_by_key(|id| {
        before
            .iter()
            .position(|existing| existing == *id)
            .unwrap_or(usize::MAX)
    });
    ids.dedup();
    for id in ids {
        if order.iter().any(|existing| existing == id) {
            continue;
        }
        let index = put_back(before, id, &order);
        order.insert(index, id.to_string());
    }
    order
}

/// The first letter of a new text slide, so "notices" is stored as "Notices".
/// The rest of what was typed stays. Empty stays empty (the caller names it).
pub fn sentence_case(raw: &str) -> String {
    let trimmed = raw.trim();
    let mut chars = trimmed.chars();
    let Some(first) = chars.next() else {
        return String::new();
    };
    let mut out: String = first.to_uppercase().collect();
    out.push_str(chars.as_str());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_items_back_beside_the_neighbours_that_remain() {
        let before = vec!["a", "b", "c", "d"]
            .into_iter()
            .map(str::to_string)
            .collect::<Vec<_>>();
        // Both ends removed: each returns next to the one that stayed.
        assert_eq!(put_back(&before, "a", &["b".into()]), 0);
        let mut now = vec!["b".into()];
        now.insert(put_back(&before, "a", &now), "a".into());
        now.insert(put_back(&before, "c", &now), "c".into());
        assert_eq!(now, ["a", "b", "c"]);

        assert_eq!(
            restore_order(
                &before,
                &["a".into(), "c".into(), "d".into()],
                &["b".into()]
            ),
            ["a", "b", "c", "d"]
        );
        // A song added while it was gone stays put; the removed ones fit around it.
        assert_eq!(
            restore_order(
                &before,
                &["b".into(), "d".into()],
                &["a".into(), "x".into(), "c".into()]
            ),
            ["a", "b", "x", "c", "d"]
        );
        // Already back, or never in the old order: don't move it, and a stranger goes last.
        assert_eq!(
            restore_order(
                &before,
                &["b".into(), "z".into()],
                &["a".into(), "b".into()]
            ),
            ["a", "b", "z"]
        );
    }

    #[test]
    fn a_text_slide_starts_with_a_capital() {
        assert_eq!(sentence_case("  notices "), "Notices");
        assert_eq!(sentence_case("hello there"), "Hello there");
        assert_eq!(sentence_case("Notices"), "Notices");
        assert_eq!(sentence_case("   "), "");
    }
}
