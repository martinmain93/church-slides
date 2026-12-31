# Roadmap

Where Church Slides is going, as of December 2026. Nothing here is a promise
of a date. To work on an item, open a
[proposal](../../.github/ISSUE_TEMPLATE/proposal.md) first: see
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Where it stands

Version 0.5 runs real services on Mac and Windows. The AI follows a band
well enough that a volunteer mostly watches rather than drives. The app is
open source and free, and stays that way. The server is live: churches sign
in, share a library, plan on the web (app.churchslides.app), practise from
the band chart, and use Ask, the assistant, which keeps its conversation,
remembers how a church works and can undo a request. Hosted AI (listening
online, Ask) is in pilot. [FEATURES.md](../FEATURES.md) lists what it does
today.

## The stages

| Stage | Goal | Where the work happens |
| --- | --- | --- |
| **Local pilot** (continues) | 3–5 churches of different sizes run real services, one of them with nobody as the regular operator, and their pain points get fixed | This repo |
| **Server** (live) | A church signs in, invites its team, and shares setlists across devices. The app still runs a whole service with the server unreachable | A separate server; the app gains optional sign-in |
| **Paid tier** (hosted AI in pilot) | Hosted features worth paying for: team sync, sending a setlist to the whole team, a hosted band relay, hosted AI for slow computers, CCLI reporting | The server. Nothing in this app is locked |
| **Public beta** | A few dozen churches we don't know, on a wide range of computers. First, [device](DEVICE_TESTING.md) and [stress](STRESS_TESTING.md) testing pass | Both |
| **Full launch** | Promote widely once a stranger's church can rely on it every week: no open show-stoppers, 99%+ of services without a crash | Both |

## Next up (set 2026-12-16)

Added 2026-12-22, ahead of this list: **practice that listens, on web and
phone** ([PRACTICE_LISTENING](PRACTICE_LISTENING.md)). Built for the web
and the iPhone app, and tried on a phone's browser; left are a real iPhone's
microphone, its cost, and the other chips.

Added 2026-12-30, before more work on Ask: **decide what Ask is for, and what
it leaves to people.** One tap on a chip made a full set of songs for Sunday.
Choosing them is the worship leader's part: Ask may suggest a few and ask good
questions, but never choose a whole set. Nor does it write prayers, give
counsel, or interpret scripture or lyrics. Agree the wider philosophy, then
bring the chips and instructions into line.
[ASSISTANT_PHILOSOPHY](ASSISTANT_PHILOSOPHY.md)

In this order:

1. **Mobile on a real iPhone.** Steps 0 to 3 of
   [NATIVE_MOBILE](NATIVE_MOBILE.md) are built. Step 4 (TestFlight, Sign in
   with Apple, privacy labels) and notarised Mac builds both wait on an
   Apple Developer account. Then the stage microphone and display screen
   (steps 5–6), and Android (step 7).
2. **Ask on the iPhone**: what the app and web Ask gained (sections 1–7 of
   [ASSISTANT_NEXT](ASSISTANT_NEXT.md)).
4. **Help docs**: one set of plain articles behind a help site, its search
   and Ask's answers, versioned with the app and kept current with each
   change. The site is built (2026-12-22); next, Ask reads the
   articles once its help tool lands.
   [HELP_DOCS](HELP_DOCS.md)

Built 2026-12-22, waiting for a release: the rest of Ask, sections 4–7.

Released 2026-12-22 in 0.5.5: signing in opens the organization's library,
and adding people by email
([FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md), items 1 and 2). In
0.5.3: the score follower online.

In its own session alongside: **moves a person wouldn't make** (below).

Done from the last list (0.5.0–0.5.2, 2026-12-15): song keys
([SONG_KEYS](../done/SONG_KEYS.md)); undo for setlist and slide edits
([UNDO](../done/UNDO.md)) and telling copies of a song apart; Ask's kept
thread, memory and undo per request, with progress, a time limit, queued
messages and a reference on failures; "Delete all my data"; error reports
from the web app; only the next slide anticipated (fewer jumps nobody
sang). Before that (2026-12-14): a pre-service check of the organization's
AI. Before that (2026-12-12): off Groq (chat on DeepInfra, speech to words
on Workers AI); keyboard, right-click, multi-select and accessibility on
all three platforms ([INPUT_AND_ACCESSIBILITY](INPUT_AND_ACCESSIBILITY.md)).
Before that (2026-12-01): the band chart and Ask, released in 0.4.0.

## Open work in this repo

### Following the band

- **Moves a person wouldn't make.** About one AI move in seven used to be of
  a kind an operator never would, usually corrected within 2–5 seconds.
  0.2.2 fixed most of leaving a slide early; 2026-12 cut jumps to a slide
  nobody sang by about a quarter on unfamiliar songs (only the next slide is
  anticipated). Still open: stepping on and back through a line the band
  repeats, moves after a song has ended, and quiet singing heard as silence.
  Much of what's left comes from the words arriving ~3 s late.
  [ERROR_HUNT_2026-11-12](ERROR_HUNT_2026-11-12.md),
  [UNLIKELY_MOVES_2026-12](../research/UNLIKELY_MOVES_2026-12.md)
- **Measurement blind spots.** The headline score rewards switching early,
  and nothing checks that a decision reaches the screen.
  [VISIBILITY_REVIEW_2026-11-10](VISIBILITY_REVIEW_2026-11-10.md)
- **Remaining engine review items** (11–18, low severity).
  [ENGINE_REVIEW_2026-11-10](../done/ENGINE_REVIEW_2026-11-10.md)
- **In-service learning**: learn a song with no lead sheet during the service,
  so the second time through goes better. Built, but turned off.
  [LEARNED_REFERENCES](../done/LEARNED_REFERENCES.md)
- **Faster computers aren't required.** Bring the next-line check and
  readings that follow the reader to Intel Macs and Windows, so a computer
  standing in for the speech server (when the internet drops) still
  changes slides on time.
- **The score follower online** (built 2026-12-16, not released or
  deployed). Windows and Intel Macs listening online had no score follower,
  and so no next-line check either (it lives inside the follower): its
  scorer runs on Apple silicon's graphics chip. The speech server now
  scores the follower's lines on its GPU (Whisper small.en, the Mac's own
  model). Real time on this Mac, 9 church recordings: wrong-slide 0.352
  without it, 0.272 with it (the follower on this Mac's processor: 0.250).
  On Modal staging, 3 recordings: 0.199 against 0.369 off, answers in
  0.25 s, 0.7 s p90 with 3 streams sharing a GPU. Left: release.
  [HOSTED_SPEECH](HOSTED_SPEECH.md)

### The leader and the band

- **Leader screen in landscape**, with the whole song on one page.
- **Music director cues**: band-only "next section" cues on the leader
  screen first, then one-tap chord patterns.
- **Notice a different key**: when the band plays in a key other than the
  chart's, offer the leader to switch the chart (capo-aware). Practice has it,
  on the web and iPhone ([FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md), item 4;
  design: [ANY_DEVICE_ANY_ROLE](ANY_DEVICE_ANY_ROLE.md)).
- **Practice that follows you**: the chart listens and scrolls with your
  singing. It can also notice you're playing another song. **Next up**: on
  the web and phones first, for organizations, then free on the desktop with
  its own model. Story and design:
  [PRACTICE_LISTENING](PRACTICE_LISTENING.md)
  ([FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md), items 3 and 4).
- **Vocal range**: warn when a key sits outside the leader's range, and
  suggest one that fits.
- **Suggestions that learn the leader's habits**: rank "Fits next" by what
  this leader actually picks. This never touches the engine.
- **More inputs** (order TBD): a talkback channel for the music director
  that goes straight to commands; a talk button on the leader or band page;
  audio from a phone or iPad near the stage as the music input.
  [INPUTS](INPUTS.md)

### Library and setup

- **EasySlides import.**
- **Tidying quietly.** (Telling copies of a song apart is done: the song
  lists, a service's outline and its song search show what differs in
  brackets, by the shared rule in `src/core/songCopies.ts` and
  `crates/core/src/song_copies.rs`.) Other background tidying in the same
  spirit, with no new controls:
  - offer to attach an imported chord sheet to the song already called
    that, not make a second copy;
  - point a twin at the song it was merged into;
  - catch import leftovers like `$1` in a song's words;
  - fold away empty, undated services after a few weeks.
- **One workspace component.** Setlist preparation and the live service
  share a layout, but are still two components, so Start service remounts
  the screen. [UX_DESIGN_REVIEW](../done/UX_DESIGN_REVIEW.md)
- **Install without warnings**: notarised Mac builds and signed Windows
  installers.
- **Linux packages.** Linux builds from source today but isn't packaged.

### Privacy and languages

Added 2026-12-31. Not yet placed in "Next up".

- **Privacy and encryption.** First make what we say about privacy exactly
  true (spoken requests, error reports, deleted songs), then say it simply.
  After that, a private mode where nothing is sent or announced, and
  encryption on the computer and the local network. A shared library that
  our server can't read comes later, if churches ask.
  [PRIVACY_AND_ENCRYPTION](PRIVACY_AND_ENCRYPTION.md)
- **More languages.** Songs and Bibles in any script, then the app itself,
  then the AI that follows the band, which only knows English today.
  [LANGUAGES](LANGUAGES.md)

### Ready for churches we don't know

Added 2026-12-23, for the bigger release and before the public beta.

- **Testing on every kind of device.** The web pages in real browsers on
  every change; simulators and virtual computers before each release; and a
  short list for real devices. [DEVICE_TESTING](DEVICE_TESTING.md)
- **Stress testing the whole system.** Many organizations, several services
  in each, and every kind of device, all changing things at once. Several
  services in one organization needs story 2 of
  [DEPENDABLE_ROOM](DEPENDABLE_ROOM.md) first.
  [STRESS_TESTING](STRESS_TESTING.md)

### Later, with the server

- A phone and iPad app: the web app is live (app.churchslides.app); the
  native app is item 2 of "Next up".
- **CCLI reporting** from what was actually shown, for the paid tier.
- **Crash numbers per platform** before the public beta, which asks for
  99%+ of services without a crash. Only official builds report crashes,
  so the pilot churches' builds are the source.
