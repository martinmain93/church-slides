# Any device, any role

**Status:** design pass 2. The decisions below are agreed; nothing here is
built. Each step still starts with its own user story to approve.
**Date:** 2026-12-21; build order changed 2026-12-22, practice on phone and web first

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

## Decisions (2026-12-21)

| Question | Decision |
| --- | --- |
| Who holds a service? | A desktop holds the ones it starts. The server holds the ones started on web or phone, so a locked phone doesn't stop them |
| The holder dies | Someone taps "Take over". Nothing moves by itself |
| Who may take over? | Anyone who can run services, and set leaders |
| Several people in control | Yes, the last tap wins. The AI never beats a recent human move |
| Several services at once | Supported. How many run online is a setting of the organization's plan |
| Audio sources | One job each. Two jobs at first: Everything and Music director |
| What comes first | Practice that listens on web and phone (2026-12-22): it's the biggest problem people have today. Then screens on any device |
| Practice that listens | Every member of an organization, with a weekly limit set after measuring. Free in the desktop app with its own model; not on web or phone without an organization |
| Scrolling | Main screens and practice both scroll with the singing, from the same data |
| Android | After the iPhone app. Until then, the web app |

## Today, and what's in the way

| Today | In the way |
| --- | --- |
| The running service lives in the desktop's operator window: `src/lib/presentation/state.ts` (pure rules) inside React hooks (`usePresentationSession.ts`) | Only the desktop can run one, and the service goes when its window does |
| The rules for accepting an AI move are spread out: `aiDecisions.ts`, `jumpHold.ts` and the session hook in the app, `decision/director.py` in the engine | A second platform would need its own copy |
| With the AI on, the main screen scrolls by default. The engine sends a moving word track (`flow_position`), and slide changes from the AI are ignored | A screen that only knows "the slide that's up" would jump while the main one scrolls |
| The engine guesses that a move was refused when it hears nothing for 1.5–4.5 s (`sidecar/auto_presenter/server_state.py`) | Over a network, slow and refused look the same |
| Band and leader screens follow a published copy, over the building's network (`src-tauri/src/band.rs`), the hosted room (server) or the self-hosted relay (`relay/`), with nearly the same messages (`src/lib/band/protocol.ts`) | **Good base.** But updates aren't numbered and commands aren't confirmed; looks, passages and scrolling aren't in it; and an AI jump waiting for the leader reaches only the building's network |
| One live room per organization, with one host. A newer connection replaces the older one | A second service cuts off the first, and a replaced computer reconnects and replaces it back |
| The engine hears one microphone, as mono (`audio/live_capture.py`) | No roles for inputs, no input from another device |
| The engine is one session per process (`_ServerState` in `server_state.py`) | Following several people on a server takes one process for each |
| The server turns audio into words and scores lines (`speech-server/`); the decisions stay on the desktop | A phone has nothing to ask "where are we?" |
| Practice and live share one chart and one data shape (`BandChartView`, `practiceSet.ts`) | **Good base.** But practice is only on the web and iPhone, and the chart moves a slide at a time |

## The shape

Split a running service into four parts.

```
 sources ──audio──►  FOLLOWER  ──suggests──►  ROOM  ──state──►  screens
 (mics, desk,        (engine on this          (the running      (presentation, operator,
  phones)             computer or online)      service)          leader, band, practice)
                                                ▲                      │
                                                └──────commands────────┘
```

### 1. The room: the service itself

The room is the state and the rules, with no screen and no network in it.
Everything that changes a service is a command to it: the operator's click,
the leader's tap, a spoken request, the follower's suggestion.

- **Every service has its own id**, and its own room.
- **The set is finished slides with stable ids.** The holder works out the
  sung order and the service's own edits once. Commands name a slide's id,
  never its position, so two platforms can't number slides differently.
- **Every change has a number.** A screen that reconnects says the last
  number it saw and gets what it missed. An old update is ignored.
- **Every command gets an answer**: done, or refused and why. A repeat after
  a reconnect does nothing, and a tap more than a few seconds old is refused
  rather than landing late.
- **People beat the AI.** A suggestion says which change it was based on. If
  a person has moved since, it's refused. The 5 s hold after a manual move,
  today in the engine, belongs to the room.
- **Time is an input.** The room never reads a clock itself, so scrolling
  can be tested and replayed.
- **Saving and fetching belong to the holder.** The room asks ("add this
  song") and is told the result.

### 2. Who holds it

| Started on | Held by | Why |
| --- | --- | --- |
| Desktop | That computer, with a copy on the server for organizations | Slides never wait on the internet; works with no account |
| Web or phone | The server | The other screens and the follower are online already, and a locked phone or closed tab stops nothing |

The device someone taps on always changes its own screen at once, and
corrects itself if the room refuses.

### 3. Screens: views of the room

A screen shows the room and sends commands. Its role decides what it shows
and which commands it may send. One device can have several roles.

**What a screen receives**, enough to draw everything without asking the
library:

| Part | Contents | Changes |
| --- | --- | --- |
| **Set** | Items, finished slides with ids, looks, charts and keys | Rarely |
| **Place** | Item, slide, blank, passage, and whether it's scrolling or slide by slide | Every few seconds |
| **Track** | While scrolling: the word, the pace, the furthest word it may reach, and how old it was when sent | On each update from the follower |

- **Each screen scrolls by itself between updates**, using the same sums as
  today (`trackWordAt` in `flow.ts`). Nothing is sent per frame.
- **The track carries its age**, not a time of day, because devices' clocks
  differ.
- **A lost connection ends calmly.** The track already has a furthest word,
  so scrolling stops there instead of running on.
- **Licensed Bible text stays on the computer it's licensed for.** Its own
  windows show it; other devices show the reference. Public-domain text goes
  everywhere. That's today's rule, kept until the licence terms are checked.

### 4. The follower: it suggests

The follower takes audio and the set, and says "I think we're here, this
sure". The room answers accepted or refused, replacing today's guess by
timeout. It runs in the desktop's engine or online, from the same Python
code. Online, the speech server runs one engine process for each listener, so
the engine itself needn't change
([PRACTICE_LISTENING](PRACTICE_LISTENING.md)).

### 5. Sources: audio with a job

A source is a device, an input and a channel. Each gets **one job**:

| Job | What it feeds | When |
| --- | --- | --- |
| **Everything** (default) | Singing and band together, as today | Now |
| **Music director** | Commands only, never the words | First new job |
| **Singing**, **Band** | Words; chords and beat | Only if recordings show a gain |

One source does each job at a time. A second with the same job is its spare;
sources are never mixed, because their different delays would smear the
sound. So any device can feed any input, with no routing matrix.

**Timing, which has to be right from the start:**

- Audio is stamped when it's captured, not when it arrives.
- Each source has its own measured delay, and switching source starts that
  measurement again. Today it settles over 1–3 minutes after a switch, and
  is up to 0.6 s out until then.
- Singing and Band from two devices feed one follower, so they need lining
  up first. That's another reason they wait.
- Music needs the browser's echo cancelling and noise removal off. A talk
  button wants them on.
- One source needs about 260 kbit/s up. On a slow connection audio is
  dropped, not queued, as the speech connection does today.

### Where the shared code lives

**One TypeScript package with no React, no network and no storage.** The
desktop, the web app, the server and the self-hosted relay all run
TypeScript already, so the rules move out of the hooks once and are used in
all four. This leaves working Sunday code in its own language.

**Phones** don't hold a service, so they mostly send commands and draw. They
need two small pieces themselves: the scrolling sums, and changing slides on
their own attached screen while offline. Those go in the Rust the phone apps
already use, checked against the same test cases as the TypeScript.

Pass 1 proposed a new Rust crate for everything. With the server holding
phone and web services, that may never be needed. Look again before a phone
has to hold a service on its own, such as on the building's network with no
account.

### Old and new versions together

The new messages add to today's; they don't replace them. The holder keeps
sending `setlist` and `position`, so an older band screen carries on. A
device says what it understands when it joins. An older app that names no
service gets the organization's default room, as now. The server is released
first.

## Several services at once

Two campuses, or a youth night during a rehearsal.

- **Starting while one is live** asks "Sunday Morning is running. Join it, or
  start this one too?" With nothing live, nobody is asked.
- **Joining:** one live service opens by itself; with several, the person
  picks by name. That includes band links.
- **The limit is one number in the organization's plan** (`src/plans.ts` on
  the server), next to the daily allowances. A paid tier can change it with
  no change to the app or the protocol. The pilot starts at 3, the number of
  listening streams an organization has now.
- **The limit is only about our server.** At the limit, a desktop still runs
  its service, on its own screens and the building's network. It says why
  the online screens are off. Web and phone offer to join a live one.
- **Nothing running is ever cut off**: not by a new service, a changed plan,
  or a computer coming back after a drop.
- **A service counts until it's ended**, or until nobody has been connected
  for an hour.

## Practice

A phone, browser or desktop opens a song and gets a private copy of the room,
shown as a band chart. Nobody else is connected.

- **The chart scrolls with the singing.** It uses the main screen's track, so
  it glides at the pace being sung and keeps the current line in the same
  place, instead of jumping a section at a time.
- **Scrolling by hand always wins.** Following picks up again when the singer
  reaches what's on screen, or on a tap of "Follow".
- **When it isn't sure, it stays still.** With playing and no singing it may
  only know the section, so it moves by section.
- **Chips (item 4):** one *notice* at a time, addressed to a role: "Sounds
  like you're in C", "Sounds like another song", "Fits next". Today's held AI
  jump becomes the first notice, and reaches online leaders too. In practice
  a key change affects only that device; live, it goes to the leader. The
  follower already works out the key shift (`follower/live.py`).
- **"Fits next" (item 5)** needs no audio and no room. The scoring exists
  (`src/lib/band/fitsNext.ts`). **Built** on the desktop, web and iPhone.

| Practice on | Chart and "Fits next" | Listening and scrolling |
| --- | --- | --- |
| Desktop, Apple silicon | Yes | **Yes, free**, with the app's own model. Not while it's running a service |
| Desktop, Windows or Intel | Yes | With an organization, online |
| Web, phone | Yes | With an organization, online |

Web and phone come first ([PRACTICE_LISTENING](PRACTICE_LISTENING.md)). The
desktop has no practice chart today, so it gets the web's afterwards, with its
own engine doing the listening.

## What runs where

| Role | Desktop | Web | iPhone, iPad |
| --- | --- | --- | --- |
| Start and run a service | Yes, offline too | Yes, online | Yes, online |
| Presentation screen | Yes | Yes. Picking the projector for you works only in Chrome and Edge; elsewhere, drag the window across | Yes, by cable or AirPlay |
| Operator, leader, band | Yes | Yes | Yes |
| Audio source | Any input or channel | While the page is open and the screen is on | Yes, also locked (to confirm on a real phone) |
| Following on the device | Apple silicon | No | No |
| Following online | Yes | Yes | Yes |
| Songs and services | Yes | Yes | Yes |

**A band page opened from the slides computer can't use its microphone.** It's
served over plain `http`, and browsers allow a microphone only on secure
pages. Web audio has to come from the web app and go through the server. A
phone app has no such rule.

| | Free app, no account | Organization |
| --- | --- | --- |
| All roles | On the same network, around a desktop | Anywhere |
| Phone app as a microphone | Same network, to a desktop | Also over the internet |
| Web page as a microphone | No | Yes |
| Following | Apple silicon | Any device, online |
| Another device takes over | No | Yes |
| Several services | One for each computer, as many as you like | Also online, up to the plan's number |

Nothing in the app is locked: what an organization adds is our server's work.
The protocol stays public, so anyone can run their own.

## When something fails

A screen that still has power keeps its last slide. The presentation screen
never shows a message.

| What drops | Congregation | Operator or leader | Band |
| --- | --- | --- | --- |
| Internet, desktop running it | Nothing changes on its own screens or the building's network. Online screens keep their last slide | Small "offline" note | Offered the building's network, as today |
| Internet at the phone or browser running it | A screen attached to it carries on; others keep their last slide | "Offline. Only this device's screen is changing" | Last slide until someone else changes it |
| A phone locks, or a tab closes | Nothing; the follower and other screens carry on | Another person can change slides at once | Nothing |
| **The slides computer dies** | **The projector it feeds goes dark.** Screens on other devices keep their last slide | "Take over" | Last slide, then follows the new one |
| Our server | A desktop's service: nothing. A web or phone service: the attached screen carries on | "Offline" | The building's network, if a desktop is running it |
| A source | Nothing | Its spare takes over, or "Not hearing the singing" | Nothing |
| Online follower | Nothing | An Apple silicon desktop uses its own; otherwise "Change slides by hand" | Nothing |
| A presentation screen | Its last slide, then catches up | "Main screen disconnected" | Nothing |

**Surviving a dead slides computer needs a second device already on the
projector**, for example a second input on its switcher. Taking over can't
bring back a picture from a computer that's off. The help says so plainly.

### Taking over, and coming back

The server can't tell a dead laptop from one that lost its internet. So:

1. **The button warns.** "The slides computer isn't connected. It may still be
   running the screen. Take over?"
2. **The server takes the service from the last copy**, and it carries on
   under the next turn number. The old holder can't change it any more.
3. **A computer that comes back and is still feeding a screen keeps feeding
   it.** Nothing in the room changes by itself. Devices on its own network
   stay with it.
4. **Its operator chooses:** "Emma took over on an iPad. **Run it here** /
   **Follow the iPad**." Run it here takes the service back for everyone.
5. **A computer feeding no screen** just follows.

The same rule covers a phone that kept changing its own attached screen while
offline. Turn numbers come from the server. The building's network and the
self-hosted relay pass on the holder's number and have no taking over.

## Permissions, privacy and cost

- **A live service belongs to the organization whose library it came from.**
  One from the computer's own library goes to none (`liveOrganization` in
  `src/lib/account.ts`).
- **Starting a service online** needs `run_live`, as now. **Taking over** a
  running one needs `run_live` or `lead_live`, so a set leader can.
- **Listening is always started on the device that listens**, and shows that
  it's on. Nobody can turn on someone else's microphone.
- **Being a service's microphone** needs a signed-in member and a yes from
  whoever runs it. Band links never send audio.
- **A presentation screen can be a link**, like a band link, that sees slides
  only and can send nothing.
- **Practice needs its own permission.** Online listening needs `run_live`
  today, which would refuse ordinary members.
- **Practice has its own allowance and its own streams**, so three people
  practising can't block a service.
- **Phone and web audio leaves the device**, so `site/privacy.html` changes in
  the same release. Nothing is kept.
- **Practice may cost more than Sunday.** A GPU is about $0.80 an hour and is
  cheap only when shared: about $0.20 per church-hour with four on it
  ([HOSTED_SPEECH_GPU](../research/HOSTED_SPEECH_GPU.md)). Five people
  practising alone for half an hour each could be about $2 a week, against
  $0.40–0.60 for the service. This is arithmetic, not a measurement.

## What people see

**A typical Sunday doesn't change.** Start the service on the slides
computer: it listens to its one microphone and finds the projector. Nothing
new to set up, and nothing new on the operator, leader or band screens.

**A second device gets its job from who it is.** While a service is live, a
signed-in phone or browser shows one bar with one button: "Follow" for the
band, "Lead" for a leader, "Run" for an operator. Under "Use this device for
something else": **Show the slides** and **Listen**.

**Everything connected is one list.** The service's ⋯ menu has **Devices**:
each device in plain words, such as "Stage phone, music director". The list
replaces separate places for band screens, displays and inputs. A source's
job is offered only when there's more than one source.

Against the [principles](../PRODUCT_PRINCIPLES.md):

- **Fewer concepts:** adds one page and folds others into it. People never
  see "room", "source", "holder" or "track".
- **Good defaults:** the role comes from the person, the job is "Everything",
  and practice scrolls without a setting.
- **Hidden until used:** several services, taking over and jobs appear only
  when they apply.

## Measure first

| Question | How | What would change the design |
| --- | --- | --- |
| How late is an online follower? | Stream a recording to the staging server and time the answer back. Uses paid GPU time, so ask first | Under about 0.5 s extra is workable; more, and web and phone services stay hand-driven |
| How well does practice follow? | A phone recording of 3 songs, sung and played, with stops and repeats, on a local server (free) | Too many wrong scrolls: move by section only |
| Can we follow playing without singing? | The same 3 songs, only played | Likely weak: chords added only 2–3% in the chord spike. If so, Listen says "follows your singing" |
| Does a stage phone hear better? | A phone near the stage alongside the slides computer's own recording | If not, phones are only for the music director |
| Do separate vocals help? | A vocals-only desk feed alongside the usual mix | One run found 60% of slide changes within a second, against 10%, but on ten changes. No gain: drop Singing and Band |
| How many musicians share a GPU? | A load test | Sets the practice limit |

Separating vocals from a mix ourselves was tried and shelved: it added too
much delay ([VOCAL_SEPARATION](../research/VOCAL_SEPARATION.md)).

## Build order

Each step ships something, and the desktop's Sunday is checked at each one.

| # | Step | What people get |
| --- | --- | --- |
| 1 | **Practice that listens, on web and phone**: sound from the device, the follower online, a chart that scrolls ([PRACTICE_LISTENING](PRACTICE_LISTENING.md)) | Item 3 |
| 2 | **Chips in practice** | Item 4 |
| 3 | **A dependable room**, still on the desktop: the shared TypeScript package, service ids, numbered changes, answered commands, people beat the AI | A late AI move can't undo a click; online leaders can answer a waiting jump; two services at once |
| 4 | **Screens anywhere**, on the web: scrolling, looks and passages; presentation and operator; Devices | A second computer can show or run the slides of a desktop's service |
| 5 | **The server holds a service:** start one on web or phone; take over | A whole service with no desktop; a way on when the computer dies |
| 6 | **Following for services on web and phone**, joining steps 1 and 5 | The full goal |
| 7 | **Audio from other devices into a service**, music director first | A talk button, a stage phone |

These need nothing above them and fit in between:

- **"Fits next"** in planning and practice (item 5). Built.
- **Practice on the desktop** with its own model, free, once step 1's chart
  exists.
- **Music director** on a spare channel of the computer's own audio interface.
- **Full following online for Windows and Intel**, once step 1's follower
  exists.

Why this order:

- **Step 1 adds beside what works; it doesn't move it.** The desktop's Sunday
  isn't touched, and a mistake costs only a wrong scroll. It also proves the
  two riskiest unknowns for step 6: the online follower and sound from a
  phone.
- **Step 3 is the risky one**: it moves working code. It keeps the old path
  until recorded services give the same slides at the same times, then goes
  through a real service.
- **iPhone app parts** need trying on a real phone, which waits on signing
  ([README](README.md), "Next up"). Until then a phone uses the web app.

## Still open

- **Licensed Bible text on other devices:** needs the licence terms checked.
- **A phone holding a service on the building's network** with no account.
- **A phone using a nearby Mac as its follower**, on the same network. It
  would give free listening on phones without a server.
- **Moving audio directly between devices** (WebRTC): only if the delay
  measures too long.
- **How the server repository uses the shared TypeScript package**, since the
  two repositories are separate.

## Checked, and not

- **Independently reviewed** after pass 1. Its three main points changed this
  version: taking over could freeze a working projector, scrolling was
  missing, and an organization could run only one service.
- **Checked in the code:** everything under "Today".
- **Checked in outside documentation:** microphones need a secure page
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia));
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
  screen locks (assumed to stop), and every delay and cost for practice.
