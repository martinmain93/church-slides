# Roadmap

Where Church Slides is going, as of December 2026. Nothing here is a promise
of a date. To work on an item, open a
[proposal](../../.github/ISSUE_TEMPLATE/proposal.md) first: see
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Where it stands

Version 0.4 runs real services on Mac and Windows. The AI follows a band
well enough that a volunteer mostly watches rather than drives. The app is
open source and free, and stays that way. The server is live: churches sign
in, share a library, plan on the web (app.churchslides.app), practise from
the band chart, and use Ask, the assistant. Hosted AI (listening online,
Ask) is in pilot. [FEATURES.md](../FEATURES.md) lists what it does today.

## The stages

| Stage | Goal | Where the work happens |
| --- | --- | --- |
| **Local pilot** (continues) | 3–5 churches of different sizes run real services, one of them with nobody as the regular operator, and their pain points get fixed | This repo |
| **Server** (now) | A church signs in, invites its team, and shares setlists across devices. The app still runs a whole service with the server unreachable | A separate server; the app gains optional sign-in |
| **Paid tier** (hosted AI in pilot) | Hosted features worth paying for: team sync, sending a setlist to the whole team, a hosted band relay, hosted AI for slow computers, CCLI reporting | The server. Nothing in this app is locked |
| **Public beta** | A few dozen churches we don't know, on a wide range of computers | Both |
| **Full launch** | Promote widely once a stranger's church can rely on it every week: no open show-stoppers, 99%+ of services without a crash | Both |

## Next up (set 2026-12-03)

In this order:

1. **Off Groq.** Groq's free tier can't carry a church's use and it has
   no paid tier for us, and production has no Groq key, so everything
   that still uses it through the organization doesn't work: spoken
   requests, finding Bible verses by voice, chord suggestions, and Ask's
   microphone. Speech to words moves to Workers AI (Cloudflare's own
   Whisper, as on staging); chat moves to DeepInfra, measured for speed
   first, since a spoken request has to land in about a second. The app's
   own Groq key setting goes, and the privacy page follows.
2. **Keyboard, right-click, multi-select and accessibility**, on all three
   platforms. First the two live-service fixes: one stray Escape ends a
   service with no confirm, and clickers (PageDown/PageUp) don't move the
   slides. Then shortcuts, right-click menus that repeat the "⋯" menus,
   multi-select for slides and library songs, and the accessibility gaps
   (menus, slide dragging by keyboard, tiny text, a contrast warning).
   [INPUT_AND_ACCESSIBILITY](INPUT_AND_ACCESSIBILITY.md)
3. **Know when a hosted service lapses.** A daily check of everything the
   hosted features lean on (the speech server and its Modal credits,
   DeepInfra, speech to words, the website's host) that warns before a
   Sunday, rather than finding out in one. Missing keys and spent credits
   have each silently switched a feature off.
4. **Mobile, native.** iPhone and iPad first (SwiftUI), Android after
   (Compose), fully offline, over a shared Rust core taken out of the desktop
   app. Plan and architecture review: [NATIVE_MOBILE](NATIVE_MOBILE.md).

Done from the last list (2026-12-01): the band chart for practice and live
([BAND_CHART](BAND_CHART.md)), and Ask, one assistant in both apps
([ASSISTANT](ASSISTANT.md)), released in 0.4.0.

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
- **The score follower online.** Windows and Intel Macs listening online get
  the speech server's words and next-line check, but not the score
  follower (melody and chords against a lead sheet, or learned from the
  slides), because its scorer runs on Apple silicon's graphics chip. Run it
  on the speech server too (or ONNX on the computer), so they get the whole
  engine. This is the biggest gap between platforms: on Apple silicon the
  follower took real-time wrong-slide from 0.382 to 0.176.
  [HOSTED_SPEECH](HOSTED_SPEECH.md)

### The leader and the band

- **Leader screen in landscape**, with the whole song on one page.
- **Music director cues**: band-only "next section" cues on the leader
  screen first, then one-tap chord patterns.
- **Notice a different key**: when the band plays in a key other than the
  chart's, offer to switch the chart (capo-aware).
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
- **Telling copies of a song apart, and tidying quietly.** Two songs with
  the same title show what differs in brackets wherever songs are listed,
  such as the author or the chorus's first line: "Agnus Dei (Michael W.
  Smith)" and "Agnus Dei (Holy, holy)". The stored title doesn't change.
  Other background tidying in the same spirit, with no new controls:
  - offer to attach an imported chord sheet to the song already called
    that, not make a second copy;
  - point a twin at the song it was merged into;
  - catch import leftovers like `$1` in a song's words;
  - fold away empty, undated services after a few weeks.
- **Undo** for setlist and slide edits, which today are immediate. It's
  partly there in the song editor. [UNDO](UNDO.md)
- **One workspace component.** Setlist preparation and the live service
  share a layout, but are still two components, so Start service remounts
  the screen. [UX_DESIGN_REVIEW](../done/UX_DESIGN_REVIEW.md)
- **Install without warnings**: notarised Mac builds and signed Windows
  installers.
- **Linux packages.** Linux builds from source today but isn't packaged.

### Later, with the server

- A phone and iPad app: the web app is live (app.churchslides.app); the
  native app is item 3 of "Next up".
- **CCLI reporting** from what was actually shown, for the paid tier.
- **Crash numbers per platform** before the public beta, which asks for
  99%+ of services without a crash. Only official builds report crashes,
  so the pilot churches' builds are the source.
