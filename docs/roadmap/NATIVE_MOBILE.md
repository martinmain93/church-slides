# Native mobile apps (iPhone and iPad first, Android after)

Status: **approved** (2026-12-03): UniFFI, the Apple and Google accounts, and the plan below. Step 0 started. Replaces decision 3 of
[WEB_AND_MOBILE](WEB_AND_MOBILE.md) ("Mobile with Tauri mobile").

## Why native

Decided 2026-12-03: fully native apps (SwiftUI on iOS and iPad, Jetpack
Compose on Android), fully offline. Most of what they do is closer to the web
app than the desktop (plan services, edit songs, follow the band, Ask), but
the things that make a phone worth having over the web app are native ones:

- **Feel:** reordering a service by dragging, a 600-song library that scrolls
  smoothly, swipe-back, sheets, Dynamic Type and VoiceOver as people expect.
- **Through the day:** share a PDF chord sheet into the library from Mail or
  Files; a notification when Sunday's set changes; a home-screen widget for
  this Sunday; "Hey Siri, what's in Sunday's set?".
- **During a service:** the live slide and what's next on the lock screen
  and Dynamic Island (Live Activity); haptics on a cue.
- **Two features to come, which only native does well:**
  1. **The stage microphone.** A phone or iPad near the band streams its
     audio to the slides computer as its music input, and keeps going with
     the screen locked ([INPUTS](INPUTS.md) §3).
  2. **Presenting or showing slides from a phone or iPad**, with the online
     AI following the band. An iPad on a projector shows the slides on the
     external screen and the presenter view on itself, which needs native
     window handling.

## Without an organization (decided 2026-12-03)

The phone app is useful on its own, with no account and no paid plan:

- **Its own practice library**, on the phone, like the desktop's own library:
  songs, services, keys, chords. Not tied to an organization; works offline.
- **A band screen.** It follows a service run by a slides computer, through
  the computer's local band server or the church's own relay (the
  self-hosted Cloudflare Worker). The band link's QR code opens the app when
  it's installed (a Universal Link / App Link), else the web page as today.
  The app also notices a service running on its network (Bonjour,
  `_churchslides._tcp`, as the desktop's peer sync already announces) and
  offers to join with a notification.
- **Sharing a library over the network**, with a desktop or another phone:
  the desktop's peer sync (a setlist or the whole library, the receiver
  choosing song by song how each lands), speaking the same protocol.

So the core holds both kinds of library from the start, as the desktop does
(`libraries.rs`: the device's own, and one per organization), and the band
and peer-sync protocols are written down and implemented once (in the core
where they're data, natively where they're networking).

## Architecture review (the code today)

What a native app would reuse, and what stands in the way. Sizes are lines of
code without tests.

| Layer | Where | Size | Today |
| --- | --- | --- | --- |
| Interface | `src/components`, `src/web`, `src/assistant` | 35,000 TS | React, shared by desktop and web. Not reusable natively. |
| Pure logic in TypeScript | `src/core` (600), plus most of `src/lib`: song format and slides (`parseSong`, `slideSequence`, `slideSplit`), chords and transposing (`chords/`), service items, search, importers | ~11,000 TS | The rules of the product. Mixed into `src/lib` (24,000 lines, 70 files) with React hooks, sidecar clients and Tauri calls. |
| Library and sync, web | `src/library/web` | 1,300 TS | A browser cache synced by the same protocol as the desktop: a second implementation of sync. |
| Desktop shell | `src-tauri/src` | 17,900 Rust | One crate: database (`db.rs`, 1,000), sync (`library_sync`, 1,800), account and sign-in, MCP tools (3,000), the band screens' network server, the AI engine's process, keychain, updater, telemetry. |
| AI engine | `sidecar/` | 46,700 Python | Follows the band. Desktop only. |
| Server | `church-slides-server` | 5,700 TS | Accounts, sync, live set, AI gateway, MCP tools for the web. |

**What's in good shape for native:**

- **The server protocol is client-neutral and written down**
  ([server-protocol](../server-protocol/README.md)): standard OAuth sign-in,
  records synced field by field with a change number, change notices on a
  socket, the live set on a socket, the AI gateway. A native client needs no
  server redesign.
- **Record formats are specified with sample records**
  (`docs/server-protocol/records/`) that the Rust and TypeScript conversions
  are both tested against. The same samples can test Swift and Kotlin.
- **The desktop's data layer is nearly free of Tauri.** `db.rs`,
  `library_sync/local.rs`, `account.rs`, `setlists.rs` and `services.rs` don't
  touch Tauri; only `library_sync/mod.rs` does (15 places, its event loop).

**What stands in the way:**

1. **The product's rules live in TypeScript, with partial copies.** How a
   song's words become slides, section labels, slide order, chords and
   transposing are TypeScript (`src/lib`). Rust has its own partial copies
   (the MCP tools' song checks, setlist handling), and the server a third
   (its MCP tools, 800 lines, mirror the desktop's 2,000). A native app in
   Swift, then Kotlin, would make four and five copies. Copies drift; this
   is the main risk to plan around.
2. **Sync exists twice already** (Rust desktop, TypeScript web). Writing it
   again in Swift and Kotlin is the costliest kind of copy: offline
   conflicts are where bugs hide.
3. **`src/lib` mixes pure logic with platform code.** The lint rule keeps
   `src/core` free of React and Tauri, but `src/core` holds only 600 lines;
   most pure logic sits in `src/lib` next to hooks and sidecar clients.
4. **`src-tauri` is one crate.** Reusing its database and sync on a phone
   means taking them out of the app crate first.
5. **Ask's loop runs on each client** (`src/assistant/conversation.ts`): the
   model calls, tool calls, confirmations. Native apps would each need their
   own copy.
6. **Sign-in redirects only to a loopback address** (the desktop's). Phones
   need a claimed `https` redirect (Universal Links, App Links), so the
   server needs client documents for iOS and Android.
7. **The importers are big TypeScript** (PDF layout 950 lines, text 1,000,
   on pdf.js). Porting them is a lot of work for something done rarely on a
   phone.

## Proposal

### One Rust core, used by every app

A new crate, `crates/core` (`church-slides-core`), with no Tauri in it, used by:

- **the desktop** directly (the Tauri app depends on it),
- **iOS and Android** through [UniFFI](https://mozilla.github.io/uniffi-rs/)
  (Mozilla), which generates Swift and Kotlin bindings from the same Rust
  (see the licence question under Risks),
- **later the web**, compiled to WebAssembly, replacing the TypeScript copies
  one at a time.

What goes in it, in order:

1. **Storage and sync**, moved from `src-tauri`: the SQLite schema and
   migrations, records and their conversion, push and pull, change notices,
   refusals. The desktop keeps working through it unchanged; phones get the
   same offline library, conflict rules and word revisions for free.
2. **The product's rules**, ported from TypeScript with the TypeScript tests
   turned into shared fixtures (input → expected output as JSON) that both
   run until the web uses the core: song words to sections and slides, slide
   order, chords, transposing, keys, service items.
3. **Sign-in's token handling** (refresh, rotation, signed-out), with each
   platform doing the browser step and secure storage (Keychain, Keystore).

Not in the core: the interface, audio, the AI engine, the MCP server, the
band screens' network server.

### Native interfaces

- **iOS and iPad:** SwiftUI, iOS 17+. One app; iPad gets split views and,
  later, the external display.
- **Android:** Jetpack Compose, after iOS, over the same core.
- **Shared design tokens** (colours, the song-key palette, type sizes) in one
  JSON file, generated into Swift, Kotlin and CSS, so the apps look like one
  product.
- **Same words everywhere:** the interface's copy follows the same rules
  (short, plain), checked against the web app's screens.

### Things the server takes on

- **Ask's loop moves to the server** for organization libraries: a client
  sends the request (and photos), the server runs the model and the tools,
  asks the client to confirm deletes and merges, and returns the reply and
  what changed. The web, iOS and Android then share one loop. The desktop
  keeps its own for a library on the computer.
- **Sign-in for phones:** client documents with `https` redirects, plus
  Sign in with Apple (App Store rule 4.8 when Google sign-in is offered).
- **Push notifications** (APNs, FCM) for "the set changed" and "the service
  is live", later.
- **Importing a file on a phone:** the phone sends the PDF or file to the
  server's import (the TypeScript importer, run there), and gets songs back
  as records. One importer, no port.

### The two future features

- **Stage microphone:** the phone captures with AVAudioEngine (Android:
  AudioRecord), keeps going locked (background audio), and streams to the
  slides computer over the local network (found by the same discovery the
  band screens use), falling back to our relay. The desktop's engine gains a
  network audio input with a jitter buffer. Measure first whether a phone
  near the stage beats the computer's own microphone ([INPUTS](INPUTS.md) §3).
- **Presenter or display on a phone or iPad:** *display* is close: the live
  set already reaches signed-in members, so a full-screen slide view (and the
  iPad's external screen) is a native screen over it. *Presenting* with the
  AI needs the engine's decisions made on the server, next to online speech
  (the roadmap's "score follower online"), so the phone sends audio and
  receives slide moves. That's the same work that gives Windows and Intel
  the whole engine; it needs Modal GPU time to build and measure.

## Plan

Each step is its own user story, approved before it's built.

| # | Step | What it delivers | Rough size |
| --- | --- | --- | --- |
| 0 | **Core crate** | `core/` with storage, records and sync moved out of `src-tauri`; the desktop works as before (its tests, the sync e2e, a real service on the slides computer). UniFFI builds for iOS in CI. | 1–2 weeks |
| 1 | **iPhone and iPad: read and follow** | The phone's own library and, signed in, organizations; Services and Songs (search, a song's slides and chords in any key), offline after the first sync, Follow a live service. In the simulator. | 2–3 weeks |
| 1b | **Band screen and sharing on the network** (built 2026-12-04) | Join a slides computer's band screen (QR opens the app; services found on the network, with a notification); share a setlist or library with a desktop or phone. No account needed. | 2–3 weeks |
| 2 | **Planning** (built 2026-12-07 to 12-10) | Build and reorder services, keys per service, readings and text slides, the song editor (words, order, credits; chords by tapping a word). The product's rules ported into the core with shared fixtures. | 3–4 weeks |
| 3 | **Ask on the phone** (built 2026-12-09) | Ask's loop on the server; camera, microphone, photos; a shared text chord sheet goes into Ask so it can add the song. | 2 weeks |
| 4 | **On a real iPhone** | Apple Developer account, signing, TestFlight for the pilot churches; Sign in with Apple; privacy labels. | 1 week |
| 5 | **Stage microphone** | After measuring that it helps: phone capture, network audio input on the desktop, privacy page. | 2–3 weeks |
| 6 | **Display screen** | Full-screen slides from the live set, the iPad on a projector. | 1–2 weeks |
| 7 | **Android** | Compose over the same core; the same steps 1–3. | 4–6 weeks |
| 8 | **Presenting with the online AI** | After "score follower online": the engine's decisions on the server; a phone or iPad presents. | Large |

Sizes are guesses for one person with AI coding agents, to compare steps,
not promises.

### Step 0, as built (2026-12-03)

- **`crates/core`** holds the library database and its migrations, songs,
  services, charts, references, scriptures, the library look, the example
  hymns, records and the sync cycle. The desktop uses it through re-exports
  at the old paths (`crate::db`, `crate::setlists`…), so its code didn't
  change; the sync loop hands the cycle a `Server` (its signed-in API call).
  Rust tests: desktop 137 + core 58, the same 195 as before; both sync e2e
  tests against a local server pass.
- **`crates/mobile`** wraps the core for the phones with UniFFI 0.33: a
  `Library` (open, songs, search, a song, services), to grow with step 1.
  `scripts/build_mobile_core.sh` builds it for iPhones and the simulator,
  with its Swift bindings, as `build/mobile/ChurchSlidesCore.xcframework`.
  Checked: a Swift program on the iOS 26.5 simulator opened a library
  through it, listed the 4 example hymns, found one, and read its words.
- **Not yet:** iOS builds in CI (a macOS runner costs ten times the minutes;
  worth it once the app exists), Android targets, and the rest of the
  desktop's data code (libraries, accounts) that step 1 needs.

### Step 1, piece 1 as built (2026-12-03): the app's shell

- **`apps/ios`**: SwiftUI, iOS 17+, iPhone and iPad; the Xcode project is
  generated from `project.yml` by XcodeGen (`scripts/build_mobile_core.sh &&
  (cd apps/ios && xcodegen)`). It opens the phone's own library, so it works
  offline from the first launch.
- **Services**: coming up and past, grouped by the same rule as the web and
  the slides computer, now in the core (`service_list.rs`; shared cases
  `data/fixtures/service_groups.json`, which the TypeScript runs too). A
  service's items, numbered, with their keys.
- **Songs**: the list, search by title or words, and a song's words by
  section, coloured as on the slides computer. The song parser is in the core
  (`song.rs`), held to the engine's golden cases like the Python and
  TypeScript copies.
- Checked on the iPhone 17 Pro simulator (iOS 26.5) with a copy of the test
  organization's library: every screen, search, and the past services'
  order (fixed to match the web).
- **Chords (piece 2):** the chord rules are in the core (`chords.rs`:
  reading symbols, moving key with the right sharps or flats, the service
  key's distance, chords over words). They're held to 2,300 cases the
  TypeScript itself generates (`scripts/chord_fixtures.ts` →
  `data/fixtures/chords.json`; `chordFixtures.test.ts` keeps the file equal
  to the TypeScript). A song from a service shows its chart in the
  service's key; a key menu tries any other; "Words" shows the words alone.
  Checked: a chart written in B, shown in A and then Bb (flats).
- **Reviewer click-through (2026-12-03)**, fixed: no key claimed for a
  chart with no written key; minor songs offer minor keys; service rows say
  their date or when they were used or made, and "No songs yet" (as the
  web); Words is remembered; the key menu names the service's key and marks
  the written one; key badges in the per-key colours; bigger chart text with
  the tab bar hidden; "No chords for this song"; search without
  autocorrect; passages and text slides labelled. The rules behind these
  (`keyChoices`, `keyFamily`, the row wording) are in the core, held to
  cases generated from the TypeScript (`data/fixtures/service_rows.json`).
  Left: why a word search matched (a snippet), and key or chart markers in
  the song list.
- **Sign-in** is in the core (`account.rs`, shared with the desktop); the
  server accepts the phones' own-link redirect.
- **Account, organizations and sync (piece 3):** an Account tab signs in
  through Apple's sign-in sheet (the server's own page; back through
  `app.churchslides.mobile:/oauth/callback`), keeps the refresh token in the
  Keychain, and lists "This device" and each organization. An
  organization's library is a copy on the phone (`orgs/<id>/library.db`,
  as on the desktop), synced by the core's cycle when it's opened, when the
  app comes back, every minute, and on pull-to-refresh; a line says when
  it's offline or signed out. The published client document is
  `web/public/oauth/ios-client.json` (live with the next web deploy); a test
  build pointed at another server (`defaults write app.churchslides.mobile
  server http://localhost:8787`) registers itself instead.
  Checked: a Rust test signs in and syncs against a local server
  (`crates/mobile`, ignored by default), and in the simulator: sign-in, the
  organization's 380 songs and 19 services came down, a rename on the web
  arrived with a pull to refresh, and sign-in and the open library survive
  a relaunch.
- **Follow a live service (piece 4):** when the organization's slides
  computer is presenting, a "A service is live now · Follow" bar shows over
  Services (the phone asks every 30 s). Follow joins the live room as a
  member (`live/member-ticket`, the band screen's protocol); the core's
  `live.rs` reads the room's messages into what's shown: the song, the slide
  up now big with the next one below, or the chart in the band's key kept at
  the section being sung (Words or Chords, remembered). It reconnects on its
  own (1 s to 20 s backoff) and says when the screen is blank. Checked in
  the simulator against a desktop test copy: the bar appeared, and the phone
  followed song 1 of 6 in D from the blank start through verse 1 to verse 3
  as the desktop moved.
- **Step 1 is complete** in the simulator. Left for later: the phone shows
  every past service where the web shows the latest few with "Show all".
  Production sign-in waits on the next server and web deploy.

### Step 1b, user story (2026-12-04)

> As a musician with no account, I open Church Slides on my phone at
> rehearsal and it shows that the slides computer's band screen is on; one
> tap and I'm following the set, chords in our key. As a worship leader, I
> get this Sunday's service from the slides computer onto my phone to
> practise, or send the one I planned on my phone to it.

**Done when**, in the simulator against a desktop on the same network:
- the slides computer is found by itself (Bonjour), or by typing its address
  when the Wi-Fi hides it;
- Follow shows its band screen, the same screen as an organization's live
  service;
- getting a service or the whole library works, with the desktop's rules for
  songs already here (added, used as is, or the person picks mine, theirs or
  both when the words differ), after the computer's operator allows it;
- sending a service or the whole library works, the computer's operator
  reviewing it as from another computer.

**Design, kept to the product's concepts:**
- One **Nearby** sheet on Services (the desktop's word for the same thing)
  lists the Church Slides computers on this network. A computer with band
  screens on shows Follow; each offers "Get a service" and "Send my whole
  library"; a service's own screen offers "Send to a computer nearby".
- The bar over Services that says an organization's service is live also
  says when a band screen is on nearby: one bar, one Follow screen.
- The rules stay in one place: the transfer bundle, building it, how it lands
  in a library and the planning (new / same / differs) move from
  `src-tauri/src/peer_sync.rs` into the core (`peer.rs`), with shared
  fixtures against `src/lib/peerSync/plan.ts`. The phone talks to the
  computer through the core's HTTP client; Bonjour browsing is native
  (`NWBrowser`).
- A band link's address rules (local, relay, hosted) are in the core too.

**Not in 1b, and why:**
- *A band QR code opening the app*: a Universal Link needs the Apple
  Developer account and an https domain the app is tied to (step 4). The QR
  still opens the band page in the browser, as today.
- *A notification when a band screen is found*: iOS lets an app browse the
  network only while it's open, so the bar over Services is the notice.
- *Phone to phone, and a computer sending to a phone*: the phone would need
  to run a server and announce it; after 1b if people ask.

### Step 1b, as built (2026-12-04)

- **Nearby** (Services → the antenna) lists the Church Slides computers
  found with Bonjour (`NearbyStore`, `NWBrowser`, only while the app is
  open), or typed under "Not showing up?". A computer now announces its band
  screens' port in its Bonjour record (`band`, 0 while they're off); for an
  older one that doesn't, the phone tries the usual port.
- **Following a band screen** uses the same Follow screen as an
  organization's live service (`LiveSource.bandScreen`); the row over
  Services offers whichever there is.
- **Getting and sending** use the desktop's peer protocol unchanged. The
  bundle, building and applying it, the matching (new, same, differs) and
  the HTTP client moved from `src-tauri/src/peer_sync.rs` into the core
  (`crates/core/src/peer.rs`); the desktop now uses the core's client too.
  The matching is held to `data/fixtures/peer_plan.json`, generated from
  `src/lib/peerSync/plan.ts`. A band link's address rules are in
  `crates/core/src/band_link.rs`, ready for band links opening the app.
- **Checked** in the simulator against a desktop test copy: the computer and
  its band screen were found by themselves; Follow showed song 1 of 6 in D
  from the blank through verse 5 and "Next song"; the request to copy its
  services reached the desktop ("owner's iPhone wants to copy from this
  computer"); a wrong address says it couldn't reach it. Allowing that
  request and accepting a sent service are the desktop operator's to click,
  so those ends were left to a person; the core's tests cover a service
  landing with mine / theirs / both.
- **Also fixed on the way** (review of step 1): the screen stays awake
  while following; leaving and reopening Follow can't start two
  connections; a connection that can't be made says so; a song's last slide
  shows the next song; the Services title no longer blurs under the bar;
  lyrics of copyrighted songs removed from three tests.

### Design pass (2026-12-04)

After a design review of all three apps and the site. **System-first on
iOS, with four brand touches:** the app icon (`apps/ios/icon-source.svg`,
the mark full-bleed), one accent (the website's gold, deeper on light for
contrast), the key colours as capsules on every app, and one list of
section colours (the slides computer's, exactly). Everything else is the
system's.

- **The same everywhere:** the gold is the accent on the desktop and web too
  (`globals.css`); the desktop's sidebar says Services and Songs; "Nearby" is
  the one name for sharing with the devices around; undated services are
  "Not dated yet", not "Coming up"; the desktop shows a service's day as
  "Sun 6 Dec".
- **iPhone:** a "Next" card first on Services; plain-numbered rows with
  first lines; a library switcher at the top; the chord chart in the system
  font with chords pinned over their syllables, wrapping between words
  (`chord_segments` in the core); a Chords / Words switch that shows the
  mode it's in; the key menu marks the written and the service's key; the
  set shared as text; Account shows the version and the policy pages.
- **Native, where it helps:** the This Sunday widget (small to large, from
  an app-group snapshot); Siri and Shortcuts ("What's in the next service",
  "Open the next service", "Follow the service"); songs in Spotlight; a
  light tap on each section change while following; lyrics that scale with
  the text size; a sidebar on iPad. iOS 18 is now the minimum (the tab API).
- **Second pass** (after a second review): chords are sky on every app (the
  band screens' colour) and gold is only for what you can tap, so a chorus
  label or the D key badge never reads as a chord; on the iPhone chart
  section labels are neutral and a chord wider than its syllable leaves a
  dash in the word ("a – dore"), and a word is never cut to "…"; a
  computer announces whether a service is live (`live` in its Bonjour
  record), so the phone says "Service live" or "Band screen ready"; the
  phone finds computers by their Bonjour host name, so one announcing only
  IPv6 is found too (1b's known limit, gone); a stalled lookup is retried;
  search shows the line that matched; Songs show keys; Account lists your
  organizations and roles, with Sign out last; a row's date is left out
  when the name already says it ("D-Sunday 13 Dec", every app).
- **Not yet:** a Live Activity while following. With the screen locked iOS
  suspends the app's connection, so it would show a stale slide; it needs
  pushed updates from the server (the Apple account, step 4). A text chord
  sheet shared in from Mail is read on the phone and handed to Ask (step 3);
  a PDF still isn't parsed.

### Step 2, user story (2026-12-07)

> As a worship leader, I plan Sunday on my phone: I start the service (it's
> named for the coming Sunday), add songs from our library, drag them into
> order, set each song's key, add a reading or a line of text, and fix a
> typo in a song's words. The slides computer and the band have it the next
> time they look.

**Done when**, in the simulator, signed in to an organization (changes
syncing to the web and the slides computer) and in this device's own
library:
- **Services:** a new service (the first free Sunday, named after it, as
  every app does), or a copy of the last one; rename and change its day (a
  date name follows the day); delete it, with a question if it has songs.
- **A service's items:** add songs (search the library, the same search as
  Songs), drag to reorder, swipe to remove, set a song's key for this
  service (the key menu as on a song).
- **Readings and text slides:** a Bible passage by reference, from the
  Bibles the organization has; a text slide.
- **Songs:** a new song or a change to one: title, words in the song format,
  slide order, credits; chords placed by tapping a word.
- **Roles:** what someone can't change, they don't see a control for
  (`rolePermissions`: set leaders plan services, operators and up edit songs).

**Pieces:** (1) services and their songs, (2) readings and text slides,
(3) the song editor, (4) chords by tapping a word. The rules each piece
needs move into the core with shared fixtures, as before.

### Step 2, piece 1 as built (2026-12-07): services and their songs

- **Rules in the core:** naming and dating a new or copied service
  (`service_list.rs`: `next_service_date`, `new_service`, `copied_service`,
  `name_for_date`, `last_service`), checked against the interface's own
  answers in `data/fixtures/service_naming.json`. Roles are
  `crates/core/src/roles.rs`, a copy of `src/core/roles.ts`.
- **Calls for the phone** (`crates/mobile/src/planning.rs`): new service,
  copy the last one, rename, set the day, delete, add a song, remove,
  reorder, set a song's key. Each is an ordinary library write, so the
  sync triggers carry it to every device.
- **iPhone:** "+" on Services makes a service for the first free Sunday
  and opens it. When there's a previous service to copy, "+" offers
  both choices. A service has a
  Day picker, Add songs (the library's search, a tick on songs already
  in), touch-and-hold to drag, swipe to remove, and a key badge per song
  that opens the key menu. Rename is under More. Swipe a service in the
  list to delete it; one with songs asks first. People without the role
  see none of these controls.
- **"Fits next" (2026-12-23):** up to three songs that would follow well, under
  a song opened from the library and at the top of Add songs, each with its
  reason. The scoring is in the core (`fits_next.rs`), held to the web's
  answers in `data/fixtures/fits_next.json`.
- **Checked:** a new service in the organization's library, three songs
  added, one dragged to the top and set to A, all showing on the web app;
  then deleted from the phone.

### Step 2, piece 2 as built (2026-12-07): readings and text slides

- **Rules in the core:** checking and tidying a typed Bible reference
  (`bible_books.rs`, a copy of `src/core/bibleBooks.ts`: "jn 3:16-17" ->
  "John 3:16–17", "jo 1:1" -> "Which book: Joshua or Job or Joel?"), and a
  text item's content and slides (`service_items.rs`, as
  `serviceItemContent.ts` makes them). Both are held to
  `data/fixtures/service_items.json` (53 references, text and reading
  slides).
- **Calls for the phone:** `check_reference`, `add_passage` (by the typed
  reference; the slides computer fills in the verses from its Bibles, as for
  a passage added on the web), `add_text`, `readings`, `add_reading`.
- **iPhone:** a service's **Add** opens one sheet with **Songs** and
  **Bible**, as the web's search panel. Songs searches songs and saved
  readings ("Text slides"), and what's typed can be a **New text slide**,
  offered first. Bible takes a reference, says what's wrong with one it
  can't read, and confirms each one added. Ticks mark songs and readings
  already in the service.
- **Also:** a service with only passages or text says "2 items" in the list
  on every app, not "0 songs + 2 more".
- **Checked:** a text slide, two passages and a saved reading (saved from
  the web) added on the phone in the organization's library, showing on the
  web as items made there do; then the service was deleted.

### Step 2, pieces 3 and 4: songs and chords

- **Songs:** New song and Edit song open a draft. Save writes the words,
  order, credits and chart together; Cancel leaves the library alone.
  The Words view follows the saved slide order, including repeated choruses.
  A set leader can plan a service, but only operators and up can edit
  organization songs.
- **Chords:** Tap Chords, then a word to enter, replace or remove its chord.
  Placements belong to the band's chart, not to the projected words or a
  service's key. Both the chart and the rest of the draft stay local until
  Save; organization changes use the existing library sync.
- **Checked:** two libraries connected to the local test organization
  exchanged a song, its slash chord, credits and repeated section order,
  and received its deletion. `data/fixtures/slide_order.json` keeps the
  phone's order rules in step with the web and slides computer.

### Step 3, as built (2026-12-09): Ask

Ask is a tab when you're signed into an organization and can plan services.
It uses the same server tools as Ask on the web. Type a request, speak one
(the phone turns it into words for you to check), or add a photo of a list.
A text chord sheet shared into the app lands in the box; Ask adds the song
through those tools, keeping the sheet's words. The server has no importer
of its own, so a shared PDF is left as a note rather than parsed. Deletes
ask before they happen. The tab says so when the organization's plan doesn't
include Ask.

### Feedback and invites (2026-12-23)

Account has **Send feedback** and **Join with an invite**, as the web app
does. Signed out, the invite goes along with sign-in; signed in, the core
calls `POST /invites/accept` (`account::accept_invite`). After either, the
app shows that organization's library. Feedback goes to the same Sentry inbox
from the core (`feedback.rs`), with email offered when it can't be sent.
`scripts/build_mobile_core.sh` bakes in the address and stops a release build
that has none (`CHURCH_SLIDES_SENTRY_DSN=` builds without one); a Debug build of the app
never uses it (`feedbackAddress` points one at a local stand-in).

### Milestone 1, user story

> As a worship leader with my church's organization, I open Church Slides on
> my iPhone, sign in once, and see this Sunday's service and our songs, with
> chords in the key we're playing, even with no signal in the building. When
> the service is live, I can follow along on my phone.

**Done when**, in the iOS simulator: sign-in (system browser), choosing an
organization, Services and a service's items, Songs with search, a song's
slides and its chart transposed to the service's key, everything still there
in airplane mode after the first sync, Follow showing the live slide. Built
on step 0's core; nothing in the desktop or web app changes for people.

## Risks and open questions

- **The core is a migration of working code.** Moving storage and sync out of
  `src-tauri` touches the desktop's most important path. Mitigation: move,
  don't rewrite; the sync e2e test and a real service before merging.
- **Two copies of the rules until the web uses the core.** The fixtures keep
  them equal; WebAssembly for the web removes the TypeScript copy later
  (its own decision: bundle size, startup).
- **UniFFI and async**: sync is network-bound; UniFFI supports async on both
  platforms, but the background rules differ (iOS background fetch, Android
  WorkManager). The core exposes "sync now"; each platform decides when.
- **Accounts:** an Apple Developer account ($99 a year) from step 4; Google
  Play ($25 once) for Android. App Store review needs Sign in with Apple, a
  privacy label, and a reviewer account.
- **Licensed Bible text** stays desktop-only (licensed per computer);
  phones show references and public-domain text, as the web does.
- **Without an account** the phone has its own library, the band screen and
  network sharing (above). What needs an organization: shared libraries
  synced through the server, Ask, and later presenting with the online AI.
- **UniFFI's licence is MPL-2.0**, which isn't on our list (MIT, BSD,
  Apache, ISC). MPL is file-level: using its runtime unmodified doesn't
  touch our code's licence, and it isn't GPL-like for the app as a whole.
  If that's not acceptable, the fallback is a hand-written C interface with
  `swift-bridge` (MIT/Apache) for Swift and the `jni` crate (MIT/Apache) for
  Kotlin: more code, same design. Decide before step 0.
- **Skills:** SwiftUI and Compose are new to this codebase. Agents write
  both well; reviews need someone who can run the simulator (the iOS
  simulator tool is available here).
