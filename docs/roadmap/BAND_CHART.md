# One band chart: practice and live

Status: **built** (2026-12-01), with the answers to the questions below:
another key in practice is allowed ("just for you"), the library's song page
is the practice view with one song, and the relay's `/live/` sends members to
the web app. Where the build differs from the plan, see "As built" at the
end.

## The problem

A musician reads a chart three ways today, each built separately:

| Where | How you get there | What it does |
| --- | --- | --- |
| Band screen (`BandView`, served by the relay and the desktop's band server) | A band link from the team page or the band screens panel | Follows the service live: current slide highlighted and kept in view, the leader can put a slide up, blank, change the key |
| Member band page (`MemberBandPage`, the relay's `/live/`) | Sign in on the band page with no link | The same live screen, for a member's organization |
| Web app song page (`src/web/pages/SongPage.tsx`) | Open a service on app.churchslides.app, tap a song | One song's chart in the service's key, to practise; a "Next" link |

Since the web work they share the chart itself (`SongChart`), the key menu
and the reading settings (`ChartControls`). But they are still three
screens, reached three ways, and the practice one shows one song at a time.

Product principles: one way to do a thing, and someone who practised one way
shouldn't be surprised on Sunday.

## The proposal

**One band chart view, with two modes.**

- **Practice:** you move through the service yourself.
- **Live:** it follows the service as it's presented.

Same header, same chart, same settings in both. Live adds what only a live
service has.

| | Practice | Live |
| --- | --- | --- |
| Header | title, key (with capo), what's next | the same, plus "Live" and the connection dot |
| Chart | `SongChart` | `SongChart`, current slide highlighted and kept in view |
| Moving | swipe or ‹ › between songs; a strip of the service's songs | follows the operator; the leader can tap a slide to put it up; on a tablet, a swipe turns the page, then looks at another song |
| Key | the service's key; trying another key here is yours alone | the band's key; the leader changes it for everyone |
| Settings (text, chords, capo) | this device's | the same, this device's |
| Only here | the song's order at a glance, credits; later, a recording to play along with | blanking, jump-hold, the leader's set and library pickers |

**One way in for a member: the web app.** A signed-in member opens a
service and gets the practice view of it. When that service is live, a
**Live now: Follow** bar switches the same view to live, at the slide on
screen. Back to practice when it ends.

**Band links stay** for devices without an account: a stage tablet, a
guest musician. They open live mode directly.

**The relay's sign-in page (`/live/`) points to the web app** instead of
being its own flow. Members then have one place; their capo and text size
live in one browser origin (app.churchslides.app), so they carry from
practice to Sunday.

## How it's built

1. **Extract `BandChartView`** from `BandView`: the layout, header, chart,
   settings and song navigation, taking the set, a position and a mode.
   `BandView` becomes the live data source (the band socket) around it.
   Band screens behave exactly as now; their 22 tests keep passing.
2. **A practice source.** Make the band protocol's `BandSetlist` from a
   library service (`sungSlides`, the chart, the item's key as `transpose`).
   The same shape the live socket sends, so the view can't tell them apart.
3. **The web route** `#/services/:id/play?item=…` is the practice view.
   Tapping a song in a service (band members) opens it at that song. The
   song page from the library (no service) is the same view with one song.
   `SongPage.tsx` goes.
4. **Follow live on the web.** The web session asks the server whether the
   organization is live (`GET /orgs/{id}/live`, as `MemberBandPage` does)
   and, on Follow, opens the member socket (`POST …/live/member-ticket`).
   Same calls; `memberSignIn.ts` and the web session share them.
5. **The relay's `/live/`** sends a member to the web app's live view.

Each step ships on its own; step 1 changes nothing anyone sees.

## Questions for you

1. **Trying another key in practice:** let a musician pick a key for
   themselves while practising (like the capo, this device only), or keep
   the service's key fixed? Proposal: allow it, labelled "just for you".
2. **The library's song page:** becomes the practice view with one song
   (proposal), or keeps a simpler read-only page?
3. **Retiring `/live/` sign-in** on the relay in favour of the web app:
   fine to do once the web app's Follow works?

## Not in this

- Recordings to practise with (a later "only in practice" item).
- Changes to the leader's live controls.
- The landscape leader screen (its own roadmap item), though it would build
  on this view.

## As built

- **One view:** `BandChartView` (`src/components/band/`). `BandView` is the
  live source around it (relay band links, the desktop's band server, the
  web app's Follow); `src/web/pages/SongPage.tsx` is the practice source,
  rewritten around it rather than removed.
- **The practice route** is the song's own address with the service it came
  from: `#/songs/{id}?from={service}&item={item}`, not a separate `/play`
  route. A song that's left the service opens on its own.
- **Moving in practice:** the strip of the service's songs and a "Next:"
  link in the header. On a phone or tablet a swipe moves between a
  practised service's songs, and a pinch sets the text size
  (`src/lib/band/chartGestures.ts`, and `ChartGestures.swift` in the iPhone
  app). Live, a phone and the leader's screen have only the pinch: the service
  says which song it is. The still chart on a tablet turns its pages with a
  swipe, then the songs, live too, and offers the way back. Nothing uses
  two- or three-finger swipes: two fingers are the pinch, iPadOS and VoiceOver
  have three, and nobody would find them.
- **Live on the web** is its own page (`#/live`) under a "Following the
  service live" bar with "Back to practice". It doesn't return to practice
  by itself when the service ends: the member sees "Waiting for the service
  to start" and taps Back.
- **Chord controls** (key, capo, the chords switch) show only for a song
  with chords.

