# Features

What the app does, with links to the design write-up behind each feature
where there is one. [CHANGELOG.md](../CHANGELOG.md) has the release-by-release
history.

## Running a service

- **Present** a service from one workspace: songs on the left, every
  slide in the middle, library and Bible on the right. The same layout
  is used before and during the service.
- **Audience, band and leader screens.** The app assigns displays by itself;
  Screens… in the operator menu corrects it.
  ([ORIGINAL_PLAN](done/ORIGINAL_PLAN.md), [PHASE_2](done/PHASE_2.md))
- **ProPresenter alongside,** on a Mac that runs both: one button switches the
  projector with nothing in between, and our slides and the band's charts follow
  its songs. Moving ProPresenter's slides from here (leader, clicker, AI) is off
  until someone turns it on for the service, with a bar for as long as it's on.
  **Sync with ProPresenter** on the service's page is a checklist for setting it up.
  ([Alongside ProPresenter](done/PROPRESENTER_AND_BAND_CHARTS.md))
- **Display looks**: themes, fonts and sizes, including an overhead-projector
  style and a continuous scroll mode. Slides by default; the last choice
  stays with the library, and an organization's look says it reaches everyone.
- **Blank slide**: by hand, or automatically while nobody is singing.
- **Keys**: arrows, Page Up/Down and Space (presentation clickers) move the
  slides; 1–9 jump to a slide of the song; B or "." blanks; any key hides the one-screen bar; a one-screen
  service fills the screen, and Esc ends it; "?" on the operator screen lists them. On the
  computer, ⌘F or "/" finds, ↓ and Enter pick a result, and ⌘N makes a new
  song or service; on a Mac these are in the menu bar too, and on iPad in
  its menu bar (⌘N, ⇧⌘N, ⌘F).
- **Right-click and select several.** Right-click (or long press on iPhone
  and iPad) a slide, song, service or outline item for the same actions as
  its buttons. Cmd/Ctrl-click and Shift-click select several slides or
  songs; Delete removes them and ⌘Z brings deleted slides back. Option/Alt
  with an arrow moves the selected slide.
- **Is the AI ready?** A service's AI pill checks the organization's
  server when the service opens, and says so if spoken requests or the AI
  won't work (a key missing, the allowance used up), before the service
  rather than in it.

## The AI that follows the band

Live AI runs on Macs with Apple silicon on macOS 14 or later, with the
Qwen3-ASR speech engine on the graphics chip
([QWEN3_ASR_IMPROVEMENTS](research/QWEN3_ASR_IMPROVEMENTS.md)). Other
computers present by hand.

- **Change slides for me**: the AI listens and moves the slides just before
  each line. ([ARCHITECTURE](ARCHITECTURE.md#the-ai-engine),
  [PHASE_6](done/PHASE_6.md), [PHASE_7](done/PHASE_7.md))
- **Listen, for practice**: on a song in the web or iPhone app, the chart follows
  you as you sing. It also offers the key you're playing in.
  ([PRACTICE_LISTENING](roadmap/PRACTICE_LISTENING.md))
- **Next-line check**: moves about a second after a line starts, instead of
  waiting for the transcript. Apple silicon.
  ([NEXT_LINE_CHECK](done/NEXT_LINE_CHECK.md))
- **Score follower and learned references**: follows melody and chords
  against a lead sheet, or against how this church plays the song.
  ([LEARNED_REFERENCES](done/LEARNED_REFERENCES.md))
- **Assist**: the operator changes the slides and the AI highlights where the
  band has gone. ([AI_ASSISTED_MODE](done/AI_ASSISTED_MODE.md))
- **Spoken requests**: "go to the chorus", "let's sing Way Maker", "bring up
  John 3:16". On for anyone signed in to an organization; hosted only
  (DeepSeek V4.1 Flash through the organization's AI).
  ([SPOKEN_INSTRUCTIONS](done/SPOKEN_INSTRUCTIONS.md),
  [SPOKEN_REQUESTS_2026_12](research/SPOKEN_REQUESTS_2026_12.md))
- **Songs not in the service** are found from the whole library.
  ([PHASE_8](done/PHASE_8.md))
- **No moves on talk**: sermons and announcements don't change slides.

## Library

- **Plan on iPhone and iPad** (native app, in simulator): build a service with songs, readings and text slides; edit a song’s words, order and credits, and place chords by tapping words. This works in the device’s own library or in a synced organization, according to role. ([Native mobile plan](roadmap/NATIVE_MOBILE.md))
- **Songs** in a plain text format with section tags and a slide order.
  Pasting lyrics into a new song splits them into slides of about two lines,
  and names a chorus, verses and a bridge when a section repeats or the lines
  share a metre.
  ([SONG_FORMAT](SONG_FORMAT.md), [PHASE_1](done/PHASE_1.md))
- **Split a slide in two** with the scissors on a long slide: at the end of
  a sentence nearest the middle, keeping line pairs together (songs with
  chords only at line breaks), with undo. Slide cards are a true-scale
  picture of the screen and say when a slide is too long for it.
- **Import** from ProPresenter, OpenLP, FreeShow, OpenSong, and from song
  files: ChordPro, OnSong, OpenLyrics, SongSelect, PDF chord and lead sheets.
- **Chord editor** with Suggest; a different key for
  one service.
- **Song keys**: each song's usual key, learned from its services; where
  it's been played; keys that work for its leaders, lit in the key picker.
- **Copies told apart**: two songs with one title show their writer or a
  line of their words in brackets, in every song list.
- **Search by meaning**: "songs about victory", "Easter songs we haven't
  played lately".
- **Hymns** from the Open Hymnal, with each hymn's copyright status.
  ([HYMNS](done/HYMNS.md))
- **Ask**, the assistant in the app, on the web, and on iPhone and iPad: type,
  say, or photograph what you want done to the library or a service; it asks
  before deleting. A text chord sheet shared into the phone app is added from
  its words. In the app and on the web it also sees long jobs through and can
  carry on later, fixes a song's words from its sheet (never from memory),
  answers how-to questions, builds a service from a bulletin, and suggests
  what's useful where you are.
  ([ASSISTANT](roadmap/ASSISTANT.md), [ASSISTANT_NEXT](roadmap/ASSISTANT_NEXT.md))
- **AI assistants** (Claude Desktop and others) can read and edit the library
  and build services through the app's MCP server.

## Bible passages

- **Bible passages** live or prepared ahead in a service, from ~110
  public-domain translations or a Bible the church imports.
  ([BIBLE_INTEGRATION](done/BIBLE_INTEGRATION.md),
  [SERVICE_ITEMS](done/SERVICE_ITEMS.md))
- **Readings follow the reader**: a passage scrolls as it's read aloud.
  Apple silicon.
- **Text slides** (announcements, sermon points) as service items.

## The team

- **Band and leader screens** on phones and tablets: lyrics and chords that
  follow the operator, joined by QR code. A tablet or larger shows the whole
  song standing still, in columns
  ([design](done/PROPRESENTER_AND_BAND_CHARTS.md)); a phone scrolls. The leader can pick the next song,
  with "Fits next" suggestions by key and tempo. The same
  suggestions follow the last song when planning a service, and a song
  practised on its own on the web or iPhone.
- **Online band room** through the church's own Cloudflare relay, for
  networks that keep devices apart.
- **Share a service or a whole library** with another computer on the same
  network.
- **The web app** (preview, `app.churchslides.app`): an organization's songs
  with chords in the order they're sung (the band screen's chart, with a
  capo; practise a whole service, swiping between its songs and pinching the
  text larger, and follow it live when it's on), the slides computer's song editor (words, chords, key, order,
  credits), song file import, the team (roles, invites, band links) and
  service planning (dates, drag to reorder, Bible passages
  checked as they're typed, text slides, a song's key and order for one
  service, undo) from any device, synced with every slides computer. Band
  members read the service, its notices and the next song. It follows the
  device's light or dark setting and can be added to a home screen.
  ([WEB_AND_MOBILE](roadmap/WEB_AND_MOBILE.md))
- **Services have a date**, on the desktop and the web: a new one is for the
  first free Sunday, a copy for the week after, and both list services
  coming up first, then past ones.
- **AI through the organization's plan**: a computer signed in to an
  organization can use its AI for spoken requests, finding verses and chord
  suggestions, with no key of its own.

## Behind the scenes

- **In-app updates**, crash reports and opt-in usage stats (official builds
  only).
- **Recordings and the debug panel** for developing the engine
  ([PHASE_3](done/PHASE_3.md)).
