# Song keys: the usual key, where it's been played, and keys that work

Status: **built** (2026-12-14), as below. Not done: the iOS key picker is a list on a sheet (not a grid), and per-singer ranges were left out on purpose. Raised in the review of PR #46
(iOS song editor and chords), which asked three things: one shared key
picker, whether picking a key in the song header saves it, and the "Song's
key (E)" wording in the iOS service key menu.

## The problem

A single "song's key" is a funny concept for a worship team. Teams change
the key week to week, and an "original key" is ambiguous: covers, and
re-releases by the original artist, come in different keys. What a leader
actually wants to know is:

- the **usual key** this team plays it in;
- the **keys it has been played in** before;
- the **keys that work** for the people who lead it.

A beginner wants just "the key". An experienced leader wants a range, so a
set can be shaped without re-checking every song.

### What the app stores today

| Value | Where | Meaning |
| --- | --- | --- |
| Written key | `song_charts.original_key` (mirrors `chart_json.key`) | The key the chart's chords are written in. Every transpose starts here. No chart, no key |
| Service key | `setlist_items.song_key` (migration 012), synced | The key for one service; empty means the written key |
| Service log | `services` + `service_songs` (migration 008), synced | Which songs a service held. **No key** |

Seven controls set these two values, under three names:

| Where | Changes | Says |
| --- | --- | --- |
| iOS song editor | written key | "Key" |
| iOS song header, from a service | service key | — |
| iOS song header, from the library | nothing (a preview) | "song key" |
| iOS service row (`KeyMenuButton`) | service key | "Song's key (E)" |
| Web/desktop editor (`KeySignaturePicker`) | written key, or transposes the whole chart | "key signature" |
| Web/desktop `ServiceKeyBadge` | service key | "Original key (X)" |
| Band screen leader's transpose | service key | — |

Three pickers (`KeyChoiceList`, `KeySignaturePicker`, the `ServiceKeyBadge`
menu) and an unused fourth (`KeyPairPicker`).

**Can history be rebuilt?** Only partly. In a real library (369 songs, 71
with a charted key, 13 services), 30 of 93 service slots had a key and 22 of
those differed from the chart's key: teams really do play away from the
chart. But setlists were reused and edited, so only each setlist's current
keys survive, and the service log never held one.

## The idea

The chart's written key is a technical fact needed to transpose. It isn't a
musical choice, so it stops being shown as "the song's key". The key a team
means is the one they keep choosing, and the app can learn it rather than
ask for it.

Three things, each in one place:

| Thing | Set by | Lives |
| --- | --- | --- |
| **Service key** | The leader, per service (as today) | The song's row in a service, and its header when opened from one |
| **Usual key** | Nobody: worked out from services | The song's key badge everywhere in the library |
| **Keys that work** | A leader, optionally, once per song | The song editor; hidden until set |

The chart's written key stays, but only in the song editor, as small print:
"Chords written in G".

### Usual key

The key used most in the last 5 services that had the song; a tie goes to
the most recent. With no keyed service yet, the chart's written key. With
neither, no key (the badge says "Key").

A beginner sees one key on every song, and it's this one. They never set
it: choosing a key for a service is how it's learned.

Adding a song to a service **fills in its usual key** (writes it to
`setlist_items.song_key`), so the band sees a key straight away and the
history records exactly what was chosen.

### Played in

On the song page, one line under the title, only once there's history:
"Played in G ×6 · A ×2 · Bb ×1 · last 7 Dec". Read from the service log.

### Keys that work

An optional range per song, low to high: "G–Bb". One key on its own ("A")
means only that key. The mode follows the song (a minor song's range reads
"Em–Gm"). Set in the song editor under "Chords written in", behind
"Add keys that work"; once set it shows as a row.

In the key picker the range's keys are highlighted; keys outside it are
dimmed but still pickable (a guest leader, a one-off). Nothing else changes:
no warnings, no blocks.

**One range per song, not per singer.** The app has members and roles but
no idea of a vocalist, and a range per singer would add one (people, their
ranges, who leads which song). One range covers "where our usual leader can
sing it". Revisit only if pilot churches with several leaders ask for it.

## The two review decisions

1. **The song header previews; it doesn't save.** Opened from a service, its
   key picker sets that service's key (as today). Opened from the library,
   it's titled "Preview in…" and leaves nothing behind. There's no
   song-level key left to save: the usual key comes from services.
2. **One key picker.** One `KeyPicker`, built once in SwiftUI (iOS) and once
   in React (web and desktop), replacing all four.

### The key picker

```
  Usual · G                     ← the reset choice; replaces "Song's key" / "Original key"
  Played  G  A  Bb              ← chips, most used first; only with history
  ─────────────────────────────
  C   Am      G   Em   ...      ← 12 keys, major beside relative minor,
  Db  Bbm     Ab  Fm   ...        in the key colours (KeyBadge), range lit,
                    ♯ / ♭         the rest dimmed; sharps/flats toggle
```

Only the title and what a pick does change:

| Opened from | Title | A pick |
| --- | --- | --- |
| A service row, or the song header from a service | "Key for this service" | Sets the service key. "Usual" clears it back |
| The song header from the library | "Preview in…" | Shows the chords in that key until you leave |
| The song editor | "Chords written in" | Relabels the chart (no chords move). No Usual/Played rows |
| The song editor, range row | "Keys that work" | Picks low, then high |

Transposing the written chart itself (today hidden behind the web editor's
`shouldTranspose`) becomes a separate, plain "Transpose chords…" action in
the editor's ⋯ menu, using the same picker.

On iOS it's a pushed list (so a tap can't land on the lyric behind a menu,
as `KeyChoiceList` does today); on web and desktop a popover (portalled, as
`ServiceKeyBadge` is, so the setlist rail doesn't clip it).

## Schema and sync

| Change | Where |
| --- | --- |
| `service_songs.song_key TEXT` | Core migration 015; written by `mark_setlist_used` / `add_setlist_item` from the item's key (or the written key when empty); added to the `service_songs` sync rows (`library_sync/local.rs`); same column on the server |
| `songs.key_range TEXT` (`"G-Bb"`, `"A"`, or empty) | Core migration 015; songs sync column list; server schema; the song types in TypeScript, Swift (UniFFI) and the server |
| `usual_key(song_id)` and `played_keys(song_id)` | Core (`crates/core`), so every client gets the same answer; the library list gets the usual key in the same query that gives it chart keys today (`charts::list_chart_keys`) |
| Range parse/contains helpers | Core, shared with `src/lib/chords` |

**Backfill:** the migration fills `service_songs.song_key` from each
service's setlist where that setlist still holds the song with a key. It's
the partial history that survives; it's better than starting empty.

Old clients ignore both new fields. A service started on an old client
logs no key, and the usual key just leans on the others.

## Also changes

- **MCP and Ask**: `list_songs` / `get_song` show `usual_key`, `played_in`
  and `key_range`; `update_song` takes `key_range`; `get_setlist`'s
  `original_key` stays (it's what transposing needs) and gains `usual_key`.
  The server's tools match. The server instructions say to set a service's
  keys from the range when a leader asks for "keys that suit".
- **Wording**: "Song's key" and "Original key" go everywhere; "Usual" and
  "Chords written in" replace them.
- **Privacy and terms**: no change (no personal data; a range belongs to a
  song).
- **CHANGELOG** under Unreleased; **FEATURES.md** when it ships.

## Pieces, in order

1. Core: migration 015, the service log's key and backfill, `usual_key` /
   `played_keys`, range helpers, sync; server schema. Tests in `crates/core`.
2. Web and desktop: `KeyPicker` replacing `KeySignaturePicker` and the
   `ServiceKeyBadge` menu; library badge shows the usual key; Played in
   line; range row; Transpose chords… action.
3. iOS: `KeyPicker` replacing `KeyChoiceList`, `KeyMenuButton`'s menu and
   the unused `KeyPairPicker`; header preview titled "Preview in…".
4. MCP, Ask and server tools.

Check each on screen (song badge, service row, header, editor) on all three
before calling it done.
