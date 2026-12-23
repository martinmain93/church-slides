//! "Sounds like you're in C": which key to offer someone practising with
//! Listen (docs/roadmap/PRACTICE_LISTENING.md). The server reports every key
//! it's sure of; what's worth asking about is decided here, by the same rules
//! as the web app's `useListen.ts` and `KeyChip.tsx`.
//!
//! Keys are semitones up from the key a song's chart is written in, 0 to 11.
//! Songs go by their place in the service (`item`), as one can be in twice.

use std::collections::{HashMap, HashSet};

struct Heard {
    shift: u8,
    /// What was on the page when it was heard.
    shown: u8,
    /// The chart it was heard against (`chords::chord_counts`), as sent.
    chords: Option<Vec<u32>>,
}

/// The keys heard and asked about, for as long as a chart is open.
#[derive(Default)]
pub struct HeardKeys {
    heard: HashMap<String, Heard>,
    /// Keys already offered, taken or not: each is asked about once.
    answered: HashSet<(String, u8)>,
}

fn mod12(n: i32) -> u8 {
    n.rem_euclid(12) as u8
}

impl HeardKeys {
    /// Listening starts afresh. What was answered stays answered.
    pub fn start(&mut self) {
        self.heard.clear();
    }

    /// The server is sure `item` is being played `shift` up from its chart.
    pub fn hear(&mut self, item: &str, shift: i32, shown: i32, chords: Option<Vec<u32>>) {
        let (shift, shown) = (mod12(shift), mod12(shown));
        // A little up from the key heard is the song's own lift into its last
        // chorus, which the chart may write out: not another key, unless it's
        // a return to the one on the page.
        let lift = self
            .heard
            .get(item)
            .is_some_and(|before| (1..=3).contains(&mod12(i32::from(shift) - i32::from(before.shift))));
        if lift && shift != shown {
            return;
        }
        self.heard.insert(item.to_string(), Heard { shift, shown, chords });
    }

    /// The key `item` is being played in, as far as it says anything about
    /// the page: once another key is picked, or the chart fixed, it doesn't.
    fn played(&self, item: &str, shown: i32, chords: Option<&[u32]>) -> Option<u8> {
        self.heard
            .get(item)
            .filter(|h| h.shown == mod12(shown) && h.chords.as_deref() == chords)
            .map(|h| h.shift)
    }

    /// The key to offer, or None: the page is right, it was asked already, or
    /// it isn't known.
    pub fn offer(&self, item: &str, shown: i32, chords: Option<&[u32]>) -> Option<u8> {
        self.played(item, shown, chords)
            .filter(|&k| k != mod12(shown) && !self.answered.contains(&(item.to_string(), k)))
    }

    /// The offer was taken or turned down.
    pub fn answer(&mut self, item: &str, shift: i32) {
        self.answered.insert((item.to_string(), mod12(shift)));
    }

    /// Choosing a key by hand answers for the one being played. Say so before
    /// the page changes.
    pub fn picked(&mut self, item: &str, shown: i32, chords: Option<&[u32]>) {
        if let Some(k) = self.played(item, shown, chords) {
            self.answer(item, i32::from(k));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHORDS: Option<&[u32]> = Some(&[1, 2]);

    fn hear(k: &mut HeardKeys, shift: i32, shown: i32) {
        k.hear("a", shift, shown, CHORDS.map(<[u32]>::to_vec));
    }

    #[test]
    fn offers_the_key_being_played_once_and_only_when_it_isnt_the_one_shown() {
        let mut k = HeardKeys::default();
        assert_eq!(k.offer("a", 0, CHORDS), None);
        hear(&mut k, 0, 0);
        assert_eq!(k.offer("a", 0, CHORDS), None);
        hear(&mut k, 5, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(5));
        assert_eq!(k.offer("b", 0, CHORDS), None, "another song");
        // It waits until it's answered.
        hear(&mut k, 5, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(5));
        k.answer("a", 5);
        assert_eq!(k.offer("a", 0, CHORDS), None);
        // Turned down, it isn't asked again, by a new start either.
        k.start();
        hear(&mut k, 5, 0);
        assert_eq!(k.offer("a", 0, CHORDS), None);
        hear(&mut k, 10, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(10));
    }

    #[test]
    fn a_songs_own_lift_isnt_another_key() {
        let mut k = HeardKeys::default();
        hear(&mut k, 0, 0);
        for lift in 1..=3 {
            hear(&mut k, lift, 0);
            assert_eq!(k.offer("a", 0, CHORDS), None, "{lift} up");
        }
        hear(&mut k, 4, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(4));
        // Lifted again, the offer is still the key it was lifted from.
        hear(&mut k, 6, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(4));
        // Up a little, but to the key on the page (round the octave).
        hear(&mut k, 10, 0);
        assert_eq!(k.offer("a", 0, CHORDS), Some(10));
        hear(&mut k, 0, 0);
        assert_eq!(k.offer("a", 0, CHORDS), None);
    }

    #[test]
    fn counts_from_the_key_on_the_page_the_short_way_round_too() {
        let mut k = HeardKeys::default();
        // Written in G, shown in E: three down is nine up.
        hear(&mut k, 9, -3);
        assert_eq!(k.offer("a", -3, CHORDS), None);
        hear(&mut k, 0, -3);
        assert_eq!(k.offer("a", -3, CHORDS), None, "three up from it: a lift");
        hear(&mut k, 5, -3);
        assert_eq!(k.offer("a", -3, CHORDS), Some(5));
    }

    #[test]
    fn says_nothing_once_another_key_is_picked_or_the_chart_is_fixed() {
        let mut k = HeardKeys::default();
        hear(&mut k, 5, 0);
        assert_eq!(k.offer("a", 2, CHORDS), None);
        assert_eq!(k.offer("a", 0, Some(&[3])), None);
        assert_eq!(k.offer("a", 0, CHORDS), Some(5), "and back again");
        // Picked by hand: a new engine saying the same isn't offered.
        k.picked("a", 0, CHORDS);
        hear(&mut k, 5, 2);
        assert_eq!(k.offer("a", 2, CHORDS), None);
    }
}
