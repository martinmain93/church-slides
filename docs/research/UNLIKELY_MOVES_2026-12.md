# Moves a person wouldn't make, on the current engine — 2026-12

**Question:** of the three families still open after the 2026-11-12 error
hunt ([ERROR_HUNT_2026-11-12](../roadmap/ERROR_HUNT_2026-11-12.md)) — jumps
to a slide nobody sang, moves while nobody is singing, stepping on and back
— what can a rule fix on today's engine (Qwen3-ASR on the Mac, the Qwen
next-line check, the last-line, twin and start-on-line rules)?

**Answer:** one rule is worth shipping. The follower now anticipates only
the next slide: a jump anywhere else must lead in its belief as it stands,
not only in the 2 s projection. On 20 public songs the engine was never
tuned on it removes about a quarter of the jumps to a slide nobody sang and
improves every score; on the church recordings it changes little. Two other
rules were built and rejected, and four ideas were refuted on the recorded
moves before building.

## Terms

| Term | Meaning |
|---|---|
| Follower | Tracks the song by its music and words and picks the slide every half second. |
| Projection | The follower's belief carried 2 s ahead, so the screen can move before the words arrive. |
| Next-line check ("the check") | A fast listener that hears a line's opening sounds and flips the screen to it. |
| Unjustified move | Not the operator's slide within 4 s before to 6 s after, and its words not sung then. |
| Hidden | Share of sung words whose slide was not on screen. |
| Paired | The same real-time run's recorded evidence replayed with a rule off and on, so run-to-run noise cancels. |

## Method

- Real-time gate (`run_follower_eval.py`, nosheet, shipping defaults) on the
  nine church recordings (50 min, the tuning set) and 20 public JamendoLyrics
  songs (72 min, held out: never tuned on). Mains power, Low Power Mode off,
  each run from a frozen copy of the code.
- Every AI move sorted the way the error hunt sorted them (`census.py`, which
  reproduces the 2026-11-13 counts exactly).
- Rules tried by replaying a run's recorded evidence through the follower
  (`replay.py`, which reproduces 98–99% of the recorded read-outs and
  re-decides the check's flips through its live gates). Tuned on church,
  checked on the public songs.

Tools and runs: `auto-presenter-research/work/unlikely_moves/`.

## Baseline (f79a8fb)

| | church | public |
|---|---:|---:|
| wrong-slide / hidden / perceived | 0.266 / 0.173 / 0.145 | 0.390 / 0.218 / 0.242 |
| cues reached within 5 s | 169 / 225 | 329 / 414 |
| AI moves, unjustified | 332, 64 (19%) | 561, 108 (19%) |
| jumps to a slide nobody sang | 15 | 46 |
| moved with nobody singing | 19 | 11 |
| there and back inside 6 s (visible) | 12 | 26 |
| left before the last words | 6 | 5 |

Against the 2026-11-13 diagnostic (Whisper era) the families are about the
same size; the move to Qwen didn't change them.

## Shipped: anticipate only the next slide (`online.JUMP_ON_NOW`)

The projection sometimes preferred a jump — to the chorus, back to the
first verse — before a word of it was sung, and the screen went there and
came back. An operator anticipates in order and jumps on hearing. Now a
move other than one step on (or to a copy of the shown slide) is made only
when the belief *now* also puts the most weight on that slide. Steps on are
untouched, as are the check's flips. The prior "jump waits for its opening
to be heard" rule (rejected 2026-11-12) asked for scorer evidence, which
arrives ~3 s late and lost cues; this asks only that the follower's present
belief agree with its projection.

Paired, on the real-time run's evidence:

| | public off → on | church off → on |
|---|---:|---:|
| jumps to a slide nobody sang | 38 → 29 | 16 → 15 |
| there and back (visible) | 24 → 23 | 15 → 13 |
| unjustified moves | 102 → 94 | 69 → 66 |
| wrong-slide | 0.395 → 0.384 | 0.262 → 0.265 |
| hidden | 0.208 → 0.198 | 0.186 → 0.190 |
| cues within 5 s | 332 → 336 | 170 → 169 |
| good moves made later | mean +0.04 s; 6 of 467 by > 1 s | |

Real-time runs (one each). The run with a rule on had this rule and the
rejected quiet hold below; the table above splits them on that run's
evidence.

| | public baseline → rules on | church baseline → rules on |
|---|---:|---:|
| unjustified moves | 108 → 91 | 64 → 64 |
| jumps to a slide nobody sang | 46 → 31 | 15 → 16 |
| there and back (visible) | 26 → 25 | 12 → 13 |
| wrong-slide | 0.390 → 0.397 | 0.266 → 0.265 |
| hidden | 0.218 → 0.212 | 0.173 → 0.191 |
| perceived | 0.242 → 0.233 | 0.145 → 0.148 |
| cues within 5 s | 329 → 326 | 169 → 172 |

Church is within run-to-run spread; its hidden change is the phone recording
185523 (0.27 → 0.37, a recording that swings 0.25–0.41 between unchanged
runs). Public wrong-slide reads worse run to run but better paired (0.395 →
0.384), so that difference is the run, not the rule. No separate real-time
run of this rule alone was made.

**Talk-only bench** (3 sermons, 5 meetings, 265 min, the final code): 11
slide changes, all in one meeting (IS1000a), starting with a move off the
blank, which this rule never touches. That meeting run again on the same
code: 0 with the rule off, 0 with it on. So the 11 are run-to-run variation
in the talk path on the Mac, not this rule, but they mean the Mac's talk
path is not reliably at 0: worth its own look (see What is left).

## Rejected after building

- **Quiet hold.** While the check's phones have heard no voice for 6 s, the
  screen may step on once and may not jump. It stops moves after a song has
  ended (church 214054: the follower wandered 4 → 6 → 2 → 6 through a minute
  with no voice). But the check counts quiet singing as silence: in the same
  recording the singing came back at 308 s and the phones heard none until
  314 s, so the hold kept a correct move back 7.5 s. Paired: public
  unjustified 102 → 99 but cues 332 → 329 and wrong-slide +0.003; church
  69 → 65 with hidden +0.001. Not worth it. The trace now logs the check's
  quiet timer and the band signal per read-out for whoever tries next.
- **Two read-outs to confirm a weak move** (share under 0.6 must lead on two
  read-outs in a row). Cuts flips and early exits (public replay 91 → 84
  unjustified on top of the shipped rule, wrong-slide −0.005) but delays 110
  of ~450 good moves by more than 0.25 s and skips about 15. A delay that
  wide on every weak move isn't worth a few flips.

## Refuted before building (on the recorded moves)

- **Gate the check's far flips on the follower's belief.** The check's good
  far flips are exactly the ones the follower doesn't believe yet: requiring
  1% of the belief on the target keeps 18 of 53 good ones (church), 34 of 85
  (public). The check is the better judge of far moves (error share 16% vs
  the follower's 26%).
- **Stop the check re-flipping to a slide the follower took away.** When it
  does, it is right 6 of 7 times (church) and 17 of 17 (public).
- **Stop the follower undoing a check flip.** Within 4 s of a flip, the
  follower's undo is wrong 8 times and right 29 (church); public 22 against
  40. Blocking undos would lose more than it saves, and neither share nor
  direction separates the bad ones.
- **Hold through long silence only (≥ 8 s of no voice).** Only 4 bad moves
  in the church run happened there, and the timer misses quiet singing (see
  the quiet hold).

## What is left

- **Repeated lines and identical slides.** 213825 is the worst recording
  (wrong 0.44): the band sings one line eleven times and slides 3 and 6 carry
  the same words, so the follower steps on to the slide that follows the
  other copy. This is the bounce problem the error hunt measured as mixed.
- **After a song ends.** The operator blanks; the engine keeps showing the
  song and the check flips on prayer that uses the song's words ("thank you
  Jesus for the blood"). Needs a "the song is over" signal, not a slide rule.
- **Quiet singing heard as silence** by both the check's phones and the
  scorer (phone recording 185523, whose hidden rate swings 0.27–0.41 between
  runs with no change to the engine). The same missing "people are singing"
  signal the error hunt named.

- **Talk on the Mac is not reliably at 0.** One run of meeting IS1000a made
  11 slide changes; two reruns made none. The hosted path was fixed for this
  in 2d3d52d; the Mac's Qwen path has not had the same repeated runs.

## Limits

- Paired replays hold the check's own flips as recorded; a rule that changes
  the screen changes what the check sees afterwards, which replay can't
  follow. The real-time runs include it.
- One real-time run per arm; the run-to-run spread on these sets is about
  ±0.01 wrong-slide and ±0.02 hidden (more on 185523).
- Apple-silicon path only. On the hosted path the follower and check are the
  same code, so the rule applies there too; not measured.
