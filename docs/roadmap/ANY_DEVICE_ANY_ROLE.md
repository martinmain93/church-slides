# Any device, any role

**Status:** design pass 1, for discussion. Nothing here is built or agreed.
**Date:** 2026-12-21

Covers items 3–5 of [FIELD_NOTES_2026-12-20](FIELD_NOTES_2026-12-20.md), and
pulls together [INPUTS](INPUTS.md), [NATIVE_MOBILE](NATIVE_MOBILE.md) steps
5, 6 and 8, and [HOSTED_SPEECH](HOSTED_SPEECH.md).

## The goal

- **Any platform can take any role.** Desktop, web and phone; during a
  service, the presentation screen, the operator, the leader and the band
  screens; outside one, practice and the song and service screens.
- **Audio from any device**, web and phone included. Several sources
  (singing, instruments, music director), each sent to the input it's for.
- **Web and phone can run a service**, with live following.
- **Robust** to errors and network drops, without writing the same logic
  again on each platform.
- **Everything works for organizations** through the server, and as much as
  possible works in the free, open-source app.
- **No GPU models on phones or in browsers.** Other work can run there where
  it makes sense.
- **Flexible when someone needs it, invisible when they don't.**

## Today, and what's in the way

| Today | In the way |
| --- | --- |
| The running service lives in the desktop's operator window: `src/lib/presentation/state.ts` (pure rules) inside React hooks (`usePresentationSession.ts`, `OperatorView.tsx`) | Only the desktop can run one, and the service goes when its window does |
| The rules for accepting an AI move are spread out: `aiDecisions.ts`, `jumpHold.ts` and the session hook in the app, `decision/director.py` in the engine | A second platform would need its own copy |
| The engine guesses that a move was refused when it hears nothing for 1.5–4.5 s (`sidecar/auto_presenter/server_state.py`) | Over a network, slow and refused look the same |
| Band and leader screens follow a published copy, over the building's network (`src-tauri/src/band.rs`), the hosted room (server) or the self-hosted relay (`relay/`), with the same messages (`src/lib/band/protocol.ts`) | **Good base.** But updates aren't numbered and commands aren't confirmed, and passages' looks and scrolling aren't in it, so a display can't be drawn from it |
| One host at a time; a newer connection replaces the older one | The replaced computer reconnects and replaces it back |
| The engine hears one microphone, as mono (`audio/live_capture.py`) | No roles for inputs, no input from another device |
| The engine is one session per process (`_ServerState` in `server_state.py`, used throughout `server*.py`) | It can't follow several people at once on a server |
| The server turns audio into words and scores lines (`speech-server/`); the decisions stay on the desktop | A phone has nothing to ask "where are we?" |
| Practice and live already share one chart and one data shape (`BandChartView`, `practiceSet.ts`) | **Good base** |

## The shape

Split a running service into four parts. Today the operator window is the
first, second and part of the third at once.

```
 sources ──audio──►  FOLLOWER  ──suggests──►  ROOM  ──state──►  screens
 (mics, desk,        (engine on this          (the running      (presentation, operator,
  phones)             computer or online)      service)          leader, band, practice)
                                                ▲                      │
                                                └──────commands────────┘
```

### 1. The room: the service itself

The room is the state and the rules, with no screen and no network in it: the
set, the slide that's up, blank, keys, who's connected, and which suggestions
are waiting. Everything that changes a service is a command to it. The
operator's click, the leader's tap, a spoken request and the follower's
suggestion all go through the same rules, once.

- **One device holds it**: whichever one started the service. It never waits
  on the network to change a slide.
- **Every change has a number.** A screen that reconnects says the last
  number it saw and gets what it missed. An old update is ignored.
- **Every command gets an answer**: done, or refused and why. A repeat
  after a reconnect does nothing.
- **A copy sits on the server** for organizations, as the hosted room keeps
  one today. Another device can carry on from it.

### 2. Screens: views of the room

A screen shows the room and sends commands. Its role decides what it shows
and which commands it may send. One device can have several roles: the usual
computer holds the room, shows the operator's view, feeds the projector and
listens.

### 3. The follower: it suggests

The follower takes audio and the set, and says "I think we're here, this
sure". The room decides, and answers accepted or refused, replacing today's
guess by timeout. It can run in the desktop's engine or online. It's the same
Python code in both places, as the speech server already does with the speech
parts (`speech-server/app.py` copies in `sidecar/auto_presenter`).

### 4. Sources: audio with a job

A source is a device, an input and a channel. Each gets **one job**:

| Job | What it feeds |
| --- | --- |
| **Everything** (default) | Singing and band together, as today |
| **Singing** | Words and the next-line check |
| **Band** | Chords and beat |
| **Music director** | Commands only, never the words |

One source does each job at a time. A second one with the same job is its
spare; sources are never mixed, because their different delays would smear
the sound. So any device can feed any input, with no routing matrix.

### Where the shared code lives

**Recommended: a new small Rust crate, `crates/room`**, with no storage, no
network and no clock of its own. It's used directly by the desktop, through
the existing bindings by the phones, and as WebAssembly by the web app, the
server and the self-hosted relay. The rules move from TypeScript with their
tests as shared fixtures, as the core's did.

| Alternative | Why not |
| --- | --- |
| Keep it in TypeScript | Least work for desktop and web, but phones need a second copy, which NATIVE_MOBILE set out to avoid |
| The server holds every service | Simplest to share, but a dropped connection would stop the slides, and the free app has no server |
| Put it in `crates/core` | Core brings the database with it, which the browser and server don't need |

The connection code (reconnect, numbering, catching up) belongs in the crate
as rules too. Only the socket itself is written per platform.

### Old and new versions together

The new room adds to today's messages; it doesn't replace them. The holder
keeps sending `setlist` and `position`, so an older band screen carries on.
A device says what it understands when it joins. New roles appear only when
both ends know them. The server is released first.

## Practice is a room of one

A phone opens a song, holds a private room, shows it as a band chart, and can
be its only source. Nobody else is connected.

- **Item 3, following:** the Listen button adds this phone as the source and
  an online follower. The chart already knows how to follow a position.
  Scrolling by hand is a command, so it wins, as an operator's click does.
- **Item 4, chips:** the room holds at most one *notice* at a time, addressed
  to a role: "Sounds like you're in C", "Sounds like another song", "Fits
  next". Today's held AI jump becomes the first notice. In practice a key
  change affects only that phone; live, the same notice goes to the leader.
  The follower already works out the key shift (`follower/live.py`).
- **Item 5, "Fits next":** needs no audio and no room. The scoring exists
  (`src/lib/band/fitsNext.ts`) but only the leader's picker uses it. It can
  ship at any time.

## What runs where

| Role | Desktop | Web | iPhone, iPad |
| --- | --- | --- | --- |
| Hold the service | Yes, offline too | Yes; other devices need the internet to join | Yes; the same limit at first |
| Presentation screen | Yes | Yes. Picking the projector for you works only in Chrome and Edge; elsewhere, drag the window across | Yes, by cable or AirPlay |
| Operator, leader, band | Yes | Yes | Yes |
| Audio source | Any input or channel | While the page is open and the screen is on | Yes, also locked (to confirm on a real phone) |
| Following on the device | Apple silicon | No | No |
| Following online | Yes | Yes | Yes |
| Practice, songs, services | Yes | Yes | Yes |

Hard limits that shape this:

- **A band page opened from the slides computer can't use its microphone.**
  It's served over plain `http`, and browsers allow a microphone only on
  secure pages. Web audio has to come from the web app and go through the
  server. A phone app has no such rule.
- **A browser can't be a server**, so other devices can't find a web-held
  service on the building's network.

| | Free app, no account | Organization |
| --- | --- | --- |
| All roles | On the same network, around a desktop | Anywhere |
| Phone app as a microphone | Same network, to a desktop | Also over the internet |
| Web page as a microphone | No | Yes |
| Following | Apple silicon | Any device, online |
| Another device takes over | Not at first | Yes |
| Practice chart, "Fits next" | Yes | Yes |
| Practice that listens | Not on a phone (open question below) | Yes |

Nothing is locked: what an organization adds is our server's work. The
protocol stays public, so anyone can run their own.

## When something fails

The room's last slide always stays up. The presentation screen never shows a
message.

| What drops | Congregation | Operator or leader | Band |
| --- | --- | --- | --- |
| Internet, desktop running it | Nothing changes | Small "offline" note | Offered the building's network, as today |
| Internet, web or phone running it | Screens on that device carry on; others keep their last slide | "Other screens are waiting" | Last slide, "reconnecting" |
| The device running it | Last slide stays | "Take over" | Same, then follows the new one |
| A source | Nothing | Its spare takes over, or "Not hearing the singing" | Nothing |
| Online follower | Nothing | A desktop's own follower stands in; otherwise "Change slides by hand" | Nothing |
| A presentation screen | Its last slide, then catches up | "Main screen disconnected" | Nothing |

**Two devices both think they run it.** Each turn at holding the service has a
number, given out by the server, and the highest wins. A device that comes
back with an old number doesn't grab the service back, unlike today. Its own
projector doesn't jump either: it stays put, and its operator sees "This
service is now run from the iPad. Follow it, or take it back."

## Privacy, permissions and cost

- **A live service belongs to the organization whose library it came from.**
  Since 2026-12-21, a service from the computer's own library goes to none
  (`liveOrganization` in `src/lib/account.ts`): opening an organization's
  library is how the person chooses it.
- **Listening is always started on the device that listens**, and shows that
  it's on. Nobody can turn on someone else's microphone.
- **Being a service's microphone** needs a yes from whoever runs it. Holding
  or taking over a service needs a role that can run one. A presentation
  screen can be a link, like a band link, that sees slides only.
- **Phone and web audio leaves the device**, so `site/privacy.html` changes
  in the same release. Nothing is kept.
- **Practice gets its own allowance and its own streams.** Today an
  organization can have 3 live streams at once and one daily allowance, so
  three people practising could block a service. Services always go first.
- **Practice may cost more than Sunday.** A GPU is about $0.80 an hour and is
  cheap only when shared: about $0.20 per church-hour with four on it
  ([HOSTED_SPEECH_GPU](../research/HOSTED_SPEECH_GPU.md)). Musicians practise
  at scattered times, mostly alone on one. Five people for half an hour each
  could be about $2 a week, against $0.40–0.60 for the service. This is
  arithmetic, not a measurement.

## What people see

**A typical Sunday doesn't change.** Start the service on the slides
computer: it holds the room, listens to its one microphone and finds the
projector. Nothing new to set up, and nothing new on the operator, leader or
band screens.

**A second device gets its job from who it is.** While a service is live, a
signed-in phone or browser shows one bar with one button: "Follow" for the
band, "Lead" for a leader, "Run" for an operator. Under "Use this device for
something else": **Show the slides** and **Listen**.

**Everything connected is one list.** The service's ⋯ menu has **Devices**:
each device in plain words, such as "Stage phone, listening to the singing".
Tapping a source offers the four jobs. The list replaces separate places for
band screens, displays and inputs, and with one computer nobody needs it.

Against the [principles](../PRODUCT_PRINCIPLES.md):

- **Fewer concepts:** adds one page, "Devices", and folds others into it.
  People never see "room", "source" or "holder".
- **Good defaults:** the role comes from the person, the job from
  "Everything".
- **Hidden until used:** no new permanent buttons in front of a service.
- **The cost:** four jobs is one more thing to understand. If separate
  singing and band don't measure better, only Everything and Music director
  stay.

## Measure first

Recordings that can be made now, each with a phone, playing a set that's
already in the library:

1. **Practice, singing and playing:** 3 songs, with stops and repeats.
2. **Practice, only playing:** the same 3 songs.
3. **A phone near the stage** during a rehearsal, alongside the slides
   computer's own recording.
4. **A desk feed with vocals alone**, if the desk can give one, alongside the
   usual mix.

| Question | What would change the design |
| --- | --- |
| Can we follow playing without singing? | Likely weak: chords added only 2–3% in the chord spike. If so, Listen says "follows your singing", and chords only suggest the key |
| Does a stage phone hear better? | If not, drop it as a music source; keep phones for the music director |
| Do separate vocals help? | One vocals-only run found 60% of slide changes within a second from phrase starts, against 10% on full mixes: ten changes, so only a hint. If there's no gain, drop the Singing and Band jobs |
| How late is audio through the server? | Under about 0.5 s extra is workable; more, and web pages stay practice-only |
| How many musicians share a GPU? | Sets the practice allowance |

Separating vocals from a mix ourselves was tried and shelved: it added too
much delay ([VOCAL_SEPARATION](../research/VOCAL_SEPARATION.md)).

## Build order

Each step ships something, and the desktop's Sunday is checked at each one.

| # | Step | What people get | Overlaps |
| --- | --- | --- | --- |
| 0 | Make the recordings; **"Fits next"** in planning and practice | Item 5 | |
| 1 | **The room**, on the desktop only, behind today's screens | One workspace that doesn't remount on Start; AI moves answered, not guessed | "One workspace component" |
| 2 | **Screens anywhere:** presentation and operator on web and iPhone, Devices, take over | A phone can run the slides if the computer dies | NATIVE_MOBILE 6 |
| 3 | **The engine, one session per listener:** first inside the desktop with identical results, then online | Nothing visible on its own; full following online for Windows and Intel | HOSTED_SPEECH, NATIVE_MOBILE 8 |
| 4 | **Practice that listens**, then its chips | Items 3 and 4 | |
| 5 | **Audio from other devices**, and jobs: the music director first | Talkback, a talk button, a stage phone | INPUTS, NATIVE_MOBILE 5 |
| 6 | **Web and phone run a service with following** | The full goal | NATIVE_MOBILE 8 |

Steps 1 and 3 are the risky ones: they move working code. Each keeps the old
path until recorded services give the same slides at the same times, then
goes through a real service. Steps 2 and 3 can run side by side.

Practice comes before a phone-run service on purpose: the same machinery, but
a mistake costs only a wrong scroll.

## Decisions

1. **Who holds a service?**
   (a) The device that started it, with a copy on the server.
   (b) The server, for organizations.
   *Recommend (a):* slides never wait on the internet, and free and
   organization work the same way. It's the foundation for everything else.

2. **When the device running a service dies, who takes over?**
   (a) Someone taps "Take over".
   (b) Another device does it by itself.
   *Recommend (a):* a short network blip can't move a service by mistake. It
   costs a few seconds with the last slide still up.

3. **Can several people control the slides at once?**
   (a) Yes, the last tap wins, as with the leader's screen today.
   (b) One at a time, passed on.
   *Recommend (a):* nothing to learn. Changing it later means a new concept
   on every control screen.

4. **How are audio sources set up?**
   (a) One job each, from the four above.
   (b) Any source to any mix of inputs, with levels.
   *Recommend (a).* It covers vocals, instruments and music director from any
   device. (b) is the routing matrix INPUTS ruled out.

5. **What comes first after the room?**
   (a) Practice that listens (step 3, then 4).
   (b) Screens on any device and taking over (step 2).
   *Recommend (b):* smaller, no GPU cost, and it protects Sunday. Practice
   waits on the recordings anyway.

6. **Who can use practice that listens, and how much?**
   (a) Every member, with a weekly limit for each organization.
   (b) Only on a paid plan.
   (c) Every member, no limit during the pilot, measured.
   *Recommend (a):* it answers the cost question without blocking anyone.

## Still open, for pass 2

- **Free practice that listens.** Built-in speech recognition on phones might
  do for practice. Not tested on singing, and it would be a second, simpler
  follower to keep right.
- **A phone holding a service on the building's network** with no account.
- **How a display gets everything it draws** (looks, passages, scrolling),
  including licensed Bible text, which today stays on the desktop.
- **Moving audio directly between devices** (WebRTC) instead of through the
  server: only if the delay measures too long.

## Checked, and not

- **Checked in the code:** everything under "Today".
- **Checked in outside documentation:** microphones need a secure page
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia));
  Rust runs in Cloudflare Workers as WebAssembly
  ([Cloudflare](https://developers.cloudflare.com/workers/languages/rust/));
  choosing a screen from a web page isn't in every browser
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window_Management_API)).
  Chrome lets a secure page reach local devices after asking
  ([Chrome](https://developer.chrome.com/blog/local-network-access)). That
  could later give web pages a local path there; Safari is unknown.
- **Partly checked:** an iPhone app that starts recording while open can
  carry on locked
  ([Apple's forums](https://developer.apple.com/forums/thread/770556)), though
  one recent report says apps get stopped. Test on a real phone.
- **Not checked:** what a phone's browser does with the microphone when the
  screen locks (assumed to stop), the crate's size as WebAssembly, and every
  delay and cost for practice.
