# Practice that listens, on phone and web

**Status:** story approved 2026-12-22, released in 0.5.5 the same day, for the
web and the iPhone app. What a real practice then showed is under "A page
isn't a slide".
**Date:** 2026-12-22

The first step of [ANY_DEVICE_ANY_ROLE](ANY_DEVICE_ANY_ROLE.md), and items 3
and 4 of [FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md). It comes first
because scrolling charts by hand while playing is the biggest problem people
have today, and because web and phone services need the same two things later:
sound from the device, and a follower that isn't on a desktop.

## User story

> As a musician practising on my phone or laptop, I open a song or a service,
> tap **Listen**, and the chart scrolls with me while I sing and play, so I
> never take my hands off my instrument.

**Done when**, in the web app on a laptop and on a phone, signed in to an
organization:

- **Listen** is one button on the practice chart, off by default. The first
  tap asks for the microphone. While it's on, the button shows it.
- The chart glides at the pace being sung and keeps the current line in the
  same place on screen.
- Going back, repeating a section or stopping doesn't lose it. Stopping
  leaves the chart still.
- In a service, starting another song in the set opens it.
- Scrolling by hand always wins. Following picks up again when the singing
  reaches what's on screen, or on a tap of "Follow".
- The screen stays awake while it listens.
- If the connection drops, the chart stays put and says "Not listening.
  Reconnecting" beside the button. Nothing covers the chart.
- Nothing is recorded or kept, and the privacy page says where the sound goes.
  (Since 2026-12-23, except on the accounts of the people who build this, which
  the server lists: "Recordings" below.)
- Any member can use it, and it can't use up Sunday's listening.

**Not in this story:** chips ("Sounds like you're in C"), following on
playing alone, songs outside the set, and listening with the phone locked.

**What it adds to the screen:** one button.

## How it works

```
 phone or laptop                our server                 speech server (GPU)
 microphone ──sound──────►  checks the person,  ──────►  one copy of the engine
 chart      ◄──where we are──  their allowance   ◄──────  for each listener
```

**The engine doesn't need rewriting for this.** It follows one session per
process, so the speech server starts one process per listener, instead of
making one process follow several. Most of what that needs exists:

| Piece | Today | To build |
| --- | --- | --- |
| Tell the engine the set | It's sent when a session starts (`start_audio_session`) | Nothing |
| Give the engine sound | From a microphone or a file; anything shaped like those works (`AudioSession`) | A source that reads from the connection |
| Words and line scores | The speech server's own messages (`asr/remote_backend.py`) | The engine copy uses the one beside it |
| "Where we are" | A moving track every 1–3 s (`flow_position`), made for scrolling smoothly | Nothing |
| A connection from the app | `/speech/stream`, for people who run services | A second route for members, with its own allowance |
| Sound from a browser | Ask records one clip (`src/assistant/mic.ts`) | A steady stream at 16 kHz, with echo cancelling and noise removal off |
| Scrolling the chart | Jumps a slide at a time (`SongChart.tsx`) | Glide to the track's word |
| Keeping the screen on | The live band page does it (`BandView.tsx`) | Use it here |

The same connection later gives Windows and Intel computers full following,
and lets a phone or browser run a service with following.

## Pieces, in order

1. **On this Mac, free.** The speech server already runs locally
   (`speech-server/serve_local.py`). Add the one-engine-per-listener route and
   feed it recordings. It must give the same positions as the desktop on the
   same recording.
2. **Listen in the web app**, against that local server: the microphone, the
   gliding chart, hand scrolling, dropped connections. Tried in a laptop
   browser with real singing and playing.
3. **The server's part:** the members' route, the practice permission, its own
   allowance and streams.
4. **On staging, then a real phone's browser.** A phone's browser allows the
   microphone only on a secure page, so this can't be done from the local
   server. This is where delay and cost are measured. It uses paid GPU time,
   so it needs a yes first.
5. **The iPhone app**, with the same connection. Trying it on a real phone
   depends on signing ([NATIVE_MOBILE](NATIVE_MOBILE.md), step 4).

Then chips, as their own story: the first is below.

Piece 5 (2026-12-22): built, and tried in the iOS simulator with a
public-domain recording in place of the microphone (a debug build plays the
file named by the `practiceSound` default). It followed in the words and the
chords, let go when scrolled and took hold on **Follow**, opened the song
being sung, came back after its engine was killed, and rested in the
background. The connection and gliding are written again in Swift
(`PracticeListener.swift`, `Glide.swift`), since the web's live in the browser;
the songs sent and where each sung word sits come from the shared core
(`crates/mobile/src/practice.rs`). Left: the microphone on a real iPhone.

Piece 4 (2026-12-22): the speech server and the Church Slides server
are on staging, with a staging copy of the web app (`pnpm web:deploy:staging`)
since a phone's microphone needs https. The GPU image carries the engine's
packages and chord model, and its engine processes reach `/stream` through a
loopback port. On an L4, a listener was ready in 3.7 s and followed for a
minute; then the server stopped it, as it does any organization it doesn't
know. The same day a signed-in member tried it on a phone's browser and it
followed well. Left: several at once on a real GPU, and the cost.

## "Sounds like you're in C"

Item 4 of [FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md), built
2026-12-22 for the web app and 2026-12-23 for the iPhone app, not released.

> As a musician practising in another key than the chart's, I'm offered the
> chords in the key I'm playing, so I don't have to work them out or stop to
> change it.

**Done when:** about 40 seconds into a song played in another key, one chip
at the bottom says which. **Change key** moves the chords, just for that
person. It stays until it's answered or another key is picked, and
is back after a look at another song; closed, it isn't shown again for that key and song. Nothing is shown when the key is the one on the page, when
the song has no chords or they're hidden, or when it isn't sure. With a capo
set, playing the shapes on the page without it on isn't another key.

**How:** the app sends how often each song's chart writes each chord. The
listener compares that with the chords it hears, in all twelve keys
(`music/chart_key.py`), and says how far the playing is from the chart only
when one key clearly fits best. The chords were already being heard, so it
costs nothing extra.

**Measured** on 13 charted songs in the church's own recordings: 11 were
given a key, a median 40 s in, all 11 the right one; 2 were given none.
`research/eval/run_key_watch.py` replays them through the listener's own code
(9 of the 11 it can match by title, all 9 right). A capo the app hasn't been told about reads as another key: closing the chip is
the answer.

A key one to three semitones up from the one already heard is taken for the
song's lift into its last chorus, which many charts write out, and isn't
offered (the app's rule: the engine reports every key it's sure of).
Chords edited while someone listens count from their next start, since a
restart costs practice time. So going over a song again a step or two higher isn't noticed
either: the key button is there for that. Someone who starts Listen in a
lifted last chorus and stays there 40 seconds is offered its key, wrongly.

**On the iPhone** the rules are in the shared core: how often a chart writes
each chord (`chord_counts`, held to the web's answers in
`data/fixtures/chords.json`) and which heard keys are worth offering
(`crates/core/src/heard_keys.rs`). It has no capo, so that rule isn't there. In
a service, **Change key** never touches the service's own key. Tried in the
iOS simulator with a recording in place of the microphone.

**Left:** the same chip for the leader in a live service;
"Sounds like *Amazing Grace*" for songs outside the set.

## The next song of a service

Four songs joined into a set, first verse only, on an M3 Pro
(`research/eval/run_practice_set.py`), timed from the next song's first sung
line, one run each:

| Next song | 0.5.6 | Now |
|---|---|---|
| Hymns, voice and organ or piano | 6, 11, 4 s | 4, 9, 2 s |
| Songs with a full band | 2, 1, 18 s | 2, 1, 18 s |
| Times the page hopped to another part of the last song | 3 | 0 |

The bar for "isn't being heard" was picked on these same songs. All six
opened, none wrong. The slow one is a line that scores just under the
bar the first time (2.47 against 2.5); the bar stays, on one example.

- In practice the next song's line needs hearing once. A service with no band
  playing still asks for twice, since a sermon quotes lyrics.
- While the song on the page isn't the one being heard, the page stays put or
  goes on to the next one with words. It used to hop about looking for the words.
- An organ introduction or a slow first line counts against it on a real
  recording: it's the singing that opens a song.

## A page isn't a slide (2026-12-23)

After a practice on a phone with 0.5.6: the page jumped to the end of the song
or to the other copy of a chorus and back, the green bar came a couple of
seconds after the page, and turning Listen on or off moved the page.

**The engine is the desktop's own.** What differs:

| | Desktop | Listen |
| --- | --- | --- |
| Hears | The sound desk or a room microphone | A phone, near one voice and instrument |
| Words, line scores, the next-line check | On the Mac itself | On the speech server, so later by the connection |
| Lead sheets, tunes learned in the service | Used when there are any | None |
| Begins | On the blank before the song | *Was* inside the first part. Now the same |
| Shows | A slide, which changes in place | A page, which has to scroll there |

The last two were the trouble. The follower takes a move back a few seconds
later, or picks another copy of the same words, more often than a slide shows.
Replayed on December's real-time runs (`rt_qmain`, `rt_qnew`: Qwen, 10 church
and 20 public recordings, twice each), what a page would have done:

| | Church, before | after | Public, before | after |
| --- | --- | --- | --- | --- |
| Moves away and back within 12 s | 90 | 8 | 129 | 35 |
| Long moves to a part nobody was singing | 99 | 42 | 152 | 75 |
| Of them, to the last two parts | 19 | 10 | 34 | 13 |
| One part on, back and on again | 16 | 11 | 42 | 14 |
| Sung line out of sight | 5.4% | 5.7% | 13.5% | 14.8% |
| Time on the wrong part | 24.5% | 25.7% | 37.8% | 40.2% |
| A singer's real jump followed after (median) | 1.3 s | 2.8 s | 2.1 s | 3.3 s |

- `listener.Page` stands between the engine and the chart. It stays with the
  nearest copy of repeated words, goes on to the next part at once, and
  anywhere else only when that part's own words are heard (two in a row, or
  one long one just now) or the engine has stayed there for four seconds,
  while somebody sings and most of the words heard aren't from elsewhere. For
  one part back, only words heard since the page left it count. The engine
  isn't told: it goes on as it was measured.
- The nearest copy isn't always the next one. With a chorus on both sides of a
  verse just begun, the engine reading back to the one before used to bring up
  the one after, over the verse (found in review, 2026-12-23). The copy after
  now counts as next only once the part shown is half sung; until then it's the
  one before, and has to be believed like any other move. A part followed by
  more of the same words is left only near its end, as half of it says nothing of
  which one is sung. None of the recordings has the fault, so their numbers are
  the same with the fix.
- A tag whose words are all on the page already has only the engine staying there
  to go by. That now runs on into a silence, if its words were heard since and
  most of what was heard wasn't from elsewhere.
- While the engine is sure of its place it sends no more tracks, so a move not
  believed yet is asked about again four times a second.
- Waiting costs a little, as the last rows say. Jump by jump, half are followed
  no later than before, a tenth 3 s later or more (4 s on the public songs).
  Of 97 church jumps the engine followed, the page missed 10 before the singer
  had moved on again; of 114 public ones, 26.
- Also tried: three words in a row, a stay of 1.5 to 6 s, only new words for
  every move (steadier, but slower to follow), and not waiting for a part already
  on the screen (no gain). The settings were picked on these same recordings.
  On 33 hymns that weren't used for it (one run each, on the older Whisper
  engine): moves away and back 19 -> 6, long wrong moves 38 -> 19, time on the
  wrong part 23.4% -> 24.2%, a real jump followed after 3.7 -> 4.3 s, and 3 of
  92 missed.
- The replay works from the engine's read-outs, so it leaves out the glide
  within a part.
- The bar is drawn from the same place as the scroll, in the same frame, and
  the page reaching a part lights it, unless no words have come for 20 s: then
  it may be the band alone. It goes off as before when nothing is sung,
  and the page then stands still: it used to coast on, and slide back.
- The apps say "part 1, slide 1" for a song not begun. That put the engine inside
  the first verse, so it set off through the introduction. Begun on the blank, it
  first moves about 3 to 4.5 s after the first line (over 6 s in 9 of the 60).
  Five songs with introductions of 30 to 55 s, in real time: the page now stands
  still through them. After the first line it was right as often as before or
  more on four; on the fifth it took 17 s to set off, not 7.
- On the web, the room under the last line stays when Listen goes off: taking it
  away pulled a page near its end back up.

## What we measured (2026-12-22)

Public-domain recordings, in real time on an M3 Pro, through the speech
server's `/practice` and through this Mac's own engine
(`research/eval/run_practice_eval.py`). Wrong-slide is the share of the time
the wrong slide was up, over the first 130 s:

| Recording | Desktop engine | Through the server |
| --- | --- | --- |
| Away In A Manger | 0.178 | 0.175 |
| LibriVox hymn, `231802_122` | 0.433 | 0.454 |
| Abide With Me | 0.180 | 0.170 |
| JamendoLyrics, "Feel" | 0.270 | 0.319 |
| **Mean** | **0.265** | **0.280** |

- One run each, so differences this small may be chance.
- **Three listeners at once** did no worse than each alone.
- **Each listener** takes about 80 MB and a tenth of a processor core, and is
  ready in 1 to 2 s.
- **In the browser**, with recordings in place of a microphone: the chart
  followed at the sung pace, opened the next song when it was sung, let go
  when scrolled and took hold again when the singing got there, went back to
  the first verse, and was listening again about a second after its engine
  was killed. A stop held the place. Talking after it crept on by about two
  lines.

Not measured yet: a real microphone, a voice with one instrument, and playing
alone.

## What we don't know yet

| Question | Answered in | If it goes badly |
| --- | --- | --- |
| How well it follows practice: stops, repeats, one voice and one instrument. It's tuned on full bands | Piece 1, on phone recordings | Move by section instead of gliding; tune on those recordings |
| Playing without singing | Piece 1, same recordings | The button's hint says "follows your singing" |
| How late it is over a phone connection | Piece 4 | The track already runs ahead between updates; if it still trails, move by section |
| Cost for each hour of practice | Piece 4 | Sets the weekly limit |

**Recordings:** the practices of the accounts listed in the server's settings
are kept whole for 30 days, and the app shows "Recorded" while they are
([speech-server/README.md](../../speech-server/README.md#recording-our-own-practices)).
`scripts/practice_recordings.py` fetches one, shows what happened in it, and
makes it a recording `research/eval/run_practice_eval.py` can play again.

**Recordings needed:** three songs from the library on a phone, each once sung
and played and once only played, with a few stops and repeats. They stay out
of the repository.
