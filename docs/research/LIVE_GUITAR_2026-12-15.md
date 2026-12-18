# Live guitar test, 15 December 2026

A maintainer played six songs on guitar into 0.5.2 (hosted speech), then sang
a library song that wasn't in the set. Three problems came out of it:

1. **O Come, All Ye Faithful skipped verse 2.** The screen went from verse 1
   to verse 3 while verse 1's last line was still being sung.
2. **The off-set song never came in.** It was in the library, but the AI
   stayed in the old song and made wrong moves trying to fit the words.
3. **Timing seemed to vary by song.** Some songs changed on time, others a
   second or two late.

Branch `claude/live-1215-fixes`: `3bdf282` (fixes 1–3 below) and `bb165fd`
(faster import). Research files: `auto-presenter-research/work/live_2026_12_15`.

## Reading the recording

`recording.json`'s ground-truth times run on the recorder's clock, which starts
about 3.6 s before the audio does (mic open). Subtract it before comparing
with the audio or a transcript. Without that, every move looked 3–4 s late.

Corrected, screen time minus the first sung word of the slide:

| Song | Typical | Why |
|---|---|---|
| Holy Forever, verse 1 | −0.9 to +0.3 s | on time |
| Joy to the World | −0.8 to +4.0 s | repeat counts differ from the saved order |
| O Come | +1.0 to +3.2 s after the skip | the skip (below) |
| Parts sung out of the saved order | +2 to +4 s | the AI has to hear them first |

So timing varies by **how closely the singer follows the saved order**, not by
song. A song sung as saved is anticipated; a departure is caught after a few
words.

## 1. Weak checks jump only to the next slide

The O Come skip came from one scorer step. On "…adore Him, Christ the Lord"
it scored verse 3's "we'll give you all the glory" at −3.14 (barely above
the −3.0 null), and the evidence-proposed jump moved the belief onto verse 3.

Rule (`online.JUMP_MIN_SCORE = -2.0`, `JUMP_WEAK_CONFIRM`): a step whose best
line scores under −2.0 may only move the belief to the shown slide or the
next one, unless the step before pointed at the same slide.

Paired replay of the real-time evidence (9 church goldens / 20 public songs):

| | Church wrong / hidden | Public wrong / hidden / flips |
|---|---|---|
| Before | 0.265 / 0.190 | 0.384 / 0.198 / 23 |
| After | 0.263 / 0.195 | 0.385 / 0.198 / 16 |

A flat floor (no repeat exception) hurt two recordings (213825 0.436→0.495,
Embers 0.601→0.673) and was dropped.

## 2. Off-set songs: a song with the same lines is no rival

The watcher compared "I Surrender All" with "Everything And Nothing Less",
which quotes its verse and chorus. The two tied on every check, so neither
came in. "My Heart Is Yours" also counted as a rival through common pairs
("to him", "I will").

- `shared_lines`: a contender (at least half the winner's votes) whose
  matching pairs are mostly the winner's is grouped with it. Either puts the
  right words on screen.
- `rival_own_lines`: a rival counts only pairs the winner doesn't hold.
- Ties among library songs go to the one the heard lines make up most of.
- `min_words` 8→6, `confirm_span_seconds` 3→2.

Replayed watcher inputs: November probes (sung song left out of the set)
5/7 → 7/7 imported, the 9 goldens 0 imports, 8 talk recordings 0 imports.

## 3. Blank when the song is lost

The screen blanks when two things agree:

- **The words don't fit the song on screen.** The current check's word pairs
  are under 10% the song on screen's, while another song holds at least
  4 pairs and 30% (`OffSetlistWatcher.lost`).
- **The follower has stopped hearing it.** It has gone 2+ scorer steps without
  hearing a line of that song (`unheard_steps`).

Words alone blanked 70–160 s of garbled singing on the goldens. With both,
only 27 s, all of it during talk between songs.

## 4. One check is enough when the song is unheard and lost (`bb165fd`)

When the follower has stopped hearing the song on screen *and* the same
check finds it lost, the watcher imports on one winning check instead of two.
Unheard alone wasn't safe: it imported "Angels We Have Heard On High" during
O Come (shared "Christ the Lord") and a song in a meeting recording.
Lowering `min_words` while unheard changed nothing.

Replayed: guitar import 638.3 → 634.3 s; probes 7/7, six of them 2–15 s
sooner; goldens and talk 0 imports (talk run as unheard throughout).
Replaying four real-time transcripts of the guitar run: the two-check rule
imported on 1 of 4, the one-check rule on 4 of 4 (633.6–641.6 s).

## Real time (this Mac, local Whisper, no Modal)

`3bdf282` against `main` `ddd0c46`, the user's library behind every run:

| | main | branch |
|---|---|---|
| Church (9 goldens + guitar) wrong / perceived | 0.265 / 0.155 | 0.258 / 0.152 |
| Public (20) wrong / perceived | 0.386 / 0.242 | 0.380 / 0.225 |
| Imports or lost blanks on goldens and public songs | 0 | 0 |
| Talk bench (265 min) | — | 0 slide changes |

The guitar run:

| Run | O Come | Off-set song (sung from ~620 s) |
|---|---|---|
| main | 1→3 at 235.5 s | never; 7 wrong moves in Holy Forever |
| 3bdf282, run A | 1→2→3 at 236.0 / 238.5 s | in at ~648 s, no blank |
| 3bdf282, run B (debug) | 1→2→3 | blank 637.6 s, in at ~641 s |
| 3bdf282, run C | 1→2→3 | never |
| bb165fd | 1→2 at 236.0, →3 at 238.5 s | never |

The import still varies run to run, because it depends on what Whisper hears.
In the bb165fd run it heard "I surrender **onto** him" and "a free vegan".
"I Surrender All" never reached the 4 matching pairs it needs, so neither
rule could act.

**Trap:** the first branch runs (12:06–14:35 on 16 December) had
speech-to-text at ~1,000 ms per pass against ~600 ms, and 2–7× fewer
transcript updates. That was other load on the Mac. Compare
`transcript_partial` counts between paired runs before trusting a
real-time difference.

## Rerun on Qwen, and warm candidates (2026-12-17)

The numbers above are on Whisper: `setup_dev.sh` never installed the
sidecar's `qwen` extra, so the evals fell back to Whisper with only a log
warning, while the Mac app (and the live test) ran Qwen3-ASR. Fixed in
`5be09fe`: the setup installs it, and both real-time evals stop if it's
missing unless `--tunable asr_qwen_streaming=false` asks for Whisper.

Guitar recording, real time, Qwen:

| Run | Wrong | Perceived | Anticipation | ASR pass | Off-set song |
|---|---|---|---|---|---|
| Whisper, 3 runs | 0.145-0.146 | 0.123-0.128 | +2.5 s | ~600 ms | 641 s / 648 s / none |
| Qwen `5be09fe` | 0.145 | 0.114 | +2.2 s | 374 ms | blank 631 s, "Everything And Nothing Less" 639 s |
| Qwen `048f6a6` | 0.136 | 0.122 | +2.2 s | 364 ms | "I Surrender All" 652 s, Maybe: the other two |

Qwen hears the off-set hymn almost word for word ("all to Jesus I
surrender, all to him I freely give, I will ever love and trust him").
O Come goes 1 -> 3 at 237 s, which is right for this audio: the corrected
timeline has verse 3 sung at 234 s (the singer followed the live screen's
skip), so this recording can't show the weak-jump fix any more.

**Warm candidates (`048f6a6`).** The first Qwen run imported a song that
quotes "I Surrender All"'s verse; at the chorus it had no slide, and the
screen drifted onto its scripture slides. The watcher now keeps the
import's shared-lines rivals as warm candidates (`maybe`, shown beside the
title as "Maybe: ..."). Every check compares them with the song on screen
on the same pairs: a candidate holding at least 3 pairs the screen's song
lacks, and more pairs in all, takes its place in the set; one the screen's
song beats that way is dropped. This is word-pair voting, not the score
follower running each candidate; that would cost a follower per candidate.
Unit tests cover the swap; neither Qwen run needed one.

**Sound-alikes.** Aligning Qwen's words from the 9 church goldens (Nov
runs) to their lyrics: 83% of aligned words already share the Double
Metaphone code; the rest are short words (you/are, it/is) and endings
(could've/could, fights/fight). Matching codes on their first 4 letters
changed nothing on the replay sets; on 3 it added a false import. The
same on the full run's Qwen dumps (9 goldens + guitar): 4 letters changed
nothing, 3 imported a song into rec_20261002-185523_091. Not built: Qwen
hears well enough that exact codes do the work.

### Full gate on Qwen (`048f6a6` vs main, this Mac, no Modal)

| Set | Wrong (branch / main) | Perceived | Anticipation |
|---|---|---|---|
| Church, 9 goldens + guitar | **0.230** / 0.253 | **0.135** / 0.152 | +861 / +1288 ms |
| Public, 20 songs | 0.379 / 0.382 | 0.225 / 0.229 | +515 / +503 ms |

The church gain is mostly rec_20261002-185523_091 (0.321 vs 0.505) and
rec_20260818-214054_974 (0.133 vs 0.200). One import in all of it: the
guitar run's "I Surrender All" at 0.58, Maybe: the two songs sharing its
lines. Main never brought it in.

**Lost blanks while singing.** rec_20260818-214054_974 blanked twice (8 s
and 2 s) in the ad-libbed ending after the last scored change: 9 pairs in
the window, none the song's, 4 another song's, and the follower missing 2-3
steps. The guitar run's right blank looks the same on pairs (0 of 10, 4
another song's), and a longer unheard run would delay it too. Left as is.

**Talk bench: 1 false import in 265 min** (Whisper run of `bb165fd`: 0).
In a meeting recording (IS1000a, 762 s) "The horse ... Yes ... This is why
you're" brought in an announcement loop holding "this is why" (score
0.33), with two other loops holding the same phrase as Maybe. The engine
was 2.8 s behind then, so two checks saw that phrase with nothing after
it; a rerun heard the same words, plus the next ones in time, and moved
nothing. Main's watcher doesn't import it: the two looser rival rules
(`shared_lines`, `rival_own_lines`) each let it through. They now apply
only when the winner holds at least 40% of the heard pairs
(`loose_rivals_share`); the songs they were made for win with 0.56-0.67.
Replays: probes 7/7 (one 7 s later at 428 s; 0.45 lost it), 0 false
imports on goldens, talk and the Qwen dumps, guitar runs unchanged, and
the meeting moment no longer imports. Not rerun in real time.

**In the app (2026-12-17).** Dev build of this branch on its own data
folder (copy of the library), the guitar recording played in with the dev
tools, Qwen. The whole recording: the screen followed the set to Holy
Forever, and "I Surrender All" came in at 634 s (14 s into the hymn), with
the right words on screen. The single-screen panel had no "Maybe:" line:
only the two-screen operator view had it. Added it to the single-screen
song list too. Replaying from 560 s: in at 60 s into the clip, Maybe:
"Everything And Nothing Less" and "My Heart Is Yours"; 4 s later the
second was dropped, and the panel showed "Maybe: Everything And Nothing
Less" until the end. No swap, no blank.

## Tried and not kept

All replayed over the same inputs: probes, goldens, talk and the guitar run.

- **Rarity weighting (idf over the library) with 3-word exact runs, short
  words kept.**
  - On the November dumps the probes came in much sooner: 1,285 → 792 s in
    total. "I Surrender All" 75 → 27 s, "Nothing But The Blood" 551 → 112 s.
  - No false imports at today's ratio and share, with any vote minimum from
    6 to 18.
  - Weighting alone changed nothing. Unweighted runs needed a stricter rival
    test (3×).
  - On the real-time guitar transcripts it did worse than bb165fd: in at
    633.6, 633.6 and 661.6 s, and none. Local Whisper rarely gets three words
    right in a row.
  - Prototype: `offset/rarity.py`, grid in `offset/grid.txt`.
- **Longer look-back.**
  - A fixed 20 s window rescued the bb165fd run (in at 641 s) and brought
    "King Of My Heart" in at 63 s instead of 170 s, but caused 2 false imports
    on the goldens. 30–45 s let the old song's words dilute the new one.
  - Looking back only while the song is unheard (to the follower's last
    heard line, up to 30 s) was safe but rescued nothing. The follower
    "heard" Holy Forever again at 645 s, which restarted it.
  - Patch: `offset/lookback_unheard.patch`.

## Open

- Matching that survives Whisper's errors:
  - sound-alike swaps learned from aligned goldens (P(heard | sung) per
    phonetic code, weighted by rarity);
  - prefix matches ("serve" for "surrender");
  - runs that allow one wrong word.
- The lost-song blank logs its reason as "(singing)".
- Lost blanks during an ad-libbed ending (rec_20260818-214054_974, 10 s).
