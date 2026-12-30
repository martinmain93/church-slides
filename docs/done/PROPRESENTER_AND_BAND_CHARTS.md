# Alongside ProPresenter, and charts that don't need following

Status: **both stories built** (story 2 approved 2026-12-29, story 1
2026-12-30). The ProPresenter button is on the Mac only: Windows is written but
not tried, so it's off there.
Two stories, from a church that runs ProPresenter for announcements and the
sermon and Church Slides for the songs.

## What goes wrong on a Sunday

1. The volunteers change between two programs several times a service. Each
   change is a hunt for a window, on the computer the room is looking at.
2. When they fall back to ProPresenter for the songs too, the band's screens
   stop. The chart is still there, but it's laid out to be scrolled for you:
   one narrow column, with the controls always on.

## What ProPresenter allows

From its [published network interface](https://openapi.propresenter.com/swagger.json).
Someone turns on **Enable Network** once, in ProPresenter's Network settings
(7.9 or later).

| We could | How |
| --- | --- |
| Know the words on its screen, and the next ones | `/v1/status/slide`: text of this slide and the next |
| Know which presentation and slide is up | `/v1/presentation/active`, `/v1/presentation/slide_index` |
| Turn its audience screens on or off | `/v1/status/audience_screens` |
| Clear its slide, or press its next and previous | `/v1/clear/layer/slide`, `/v1/trigger/next` |
| Put a chosen slide up | `/v1/presentation/{id}/{slide}/trigger` |

It can't be given slides to show: there's nothing in it to make or edit a
presentation.

It asks for no password, and it worked in a copy that wasn't signed in. That
also means anyone on the same Wi-Fi can control ProPresenter while it's on,
so the help has to say so.

## Story 1: one button between the two

> As a volunteer, I press one button to hand the screen to ProPresenter, and the
> same button to take it back, and the band's screens keep up either way.

**On screen.** When ProPresenter is running on the same computer, the live
bar has one more button: **ProPresenter**. It's hidden for everyone else.

- **Pressed:** our projector window steps aside and ProPresenter's, already
  running under it on the same projector, shows. The button turns into
  **Church Slides**, and the AI can't change our slides meanwhile.
- **Pressed again:** our window comes back at the slide it was on.
- **Clickers and arrows** go to whichever is showing, so a volunteer at our
  window needn't change programs to step through announcements.
- If ProPresenter doesn't answer, the button still swaps the windows. Only
  the clicker and the next part need its network setting.

**The band follows ProPresenter.** While it's showing, we read the words on
its screen. When they match a song in the service, the band's charts go to
that song and part. No listening is involved: it's the slide's own text. Words
that match nothing (the sermon, a notice) leave the charts where they are.

This also works when the team never comes back to us for the songs, which is
the case that failed on Sunday.

**Not in it:** showing our slides inside ProPresenter, importing its
announcement slides, and two computers on one projector (that needs the
church's video switcher, or our projector output off).

**First, a check** on a real ProPresenter: that our window
stepping aside shows its output cleanly on a Mac and on Windows, that the slide
text arrives within half a second, and that it matches the songs when the two
programs split their slides differently. If the first of these fails, the
button turns ProPresenter's own audience screens on and off instead.

### The check (2026-12-30)

ProPresenter 22 on an M1 Mac, signed out, with its three sample hymns. A
1920×1080 monitor stood in for the projector.

| Question | Result |
| --- | --- |
| Does the slide's text arrive within half a second? | **Yes.** Half within 0.15 s, the slowest 0.2 s, 48 of 48 |
| Does a click in ProPresenter arrive, not only our own commands? | **Yes** (two clicks tried) |
| Can a repeat be told from the first time? | **Yes.** `slide_index` gives the place in the order (5 of 5), though the words are the same |
| Does the text find the song when slides are split differently? | **Yes, mostly**; see below |
| Does our window cover ProPresenter's? | **Yes**, as it is today |
| Does it step aside cleanly? | **Not as it is today. Yes with another kind of window**; see below |
| Windows | **Not tried** |

**Matching.** A trial script, not app code: 25 made-up services of five songs
from a library of 343, with every song re-split and some words changed. A
slide matches a part if at least 60% of its word pairs are in it.

| One ProPresenter slide holds | Same words: right part | 1 word in 10 changed | Other songs wrongly matched |
| --- | --- | --- | --- |
| a whole part | 97% | 92% | 0% |
| 4 lines | 98% | 91% | 0.4% |
| 2 lines | 95% | 86% | 0.5% |
| 1 line | 90% | 73% | 1.3% |

Most misses match nothing, so the chart stays where it is until the next
slide. The 60% was a first guess, not tuned. ProPresenter's own Amazing Grace
found the right verses in ours, including its Verse 4, which is our Verse 7.
Real sermon text wasn't tried.

**What the build has to handle**

- **Finding it.** The port is picked by ProPresenter, not fixed. It kept the
  same one after a restart, and on a Mac it's in ProPresenter's saved settings
  (`networkPort`). Where Windows keeps it isn't known.
- **It closing.** The connection drops at once, and works again within seconds
  of ProPresenter reopening. We only have to keep trying.
- **Our own window, on a Mac.** The projector window uses the system's full
  screen, which gives it a desktop of its own. Filmed on the monitor, leaving it
  slid our title bar across the room's screen for about half a second, and
  coming back flashed a white panel. A trial window with no frame, one level
  above ProPresenter's (its output is at 1000, over every ordinary window),
  covered it and uncovered it with no half-drawn frame, twice each way. So the
  projector window has to become that kind, which changes every service, with
  ProPresenter or without: it needs its own testing (moving it between
  displays, the display being unplugged, F for full screen).
- **The clicker** while ProPresenter shows wasn't tried.

### The button as built

`src-tauri/src/projector.rs` is the window, `src-tauri/src/propresenter.rs`
talks to ProPresenter, and `src/lib/propresenter/` matches the words and holds
the state.

- **The window** has no frame and sits one level above ProPresenter's. Stepping
  aside makes it see-through, not hidden, so the page behind it keeps drawing.
  Filmed on a second display with ProPresenter's real output: each switch went
  from one picture to the other with nothing in between.
- **Only while ProPresenter is running** when the service starts. Opened later,
  the first switch slides the screen once; from then on it's the new window.
- **The projector unplugged:** macOS moves the window onto the laptop, so it's
  made see-through at once and put back when the display returns. A display
  that changes size is followed. Tested by mirroring and by changing the
  resolution, not with a real cable.
- **ProPresenter's audience screen off:** stepping aside would show the room a
  desktop. We turn it on over its network; if nothing appears we stay, and say
  so.
- **ProPresenter closing** while it has the projector brings our slides back in
  about half a second.
- **Coming back** lifts an automatic blank: nobody sang our words during the
  sermon, and we'd come back to black. The operator's own blank stays.
- **Keys** stay ours, except the blank, which would only be seen on coming back.
  With control on, next and previous go to ProPresenter and the rest do nothing.
  The leader's screen says who has the projector, and has no Blank meanwhile.
- **One screen only** has no button: ProPresenter's output and our controls would
  be on the same display.
- **Windows** hides and shows the window, and finds ProPresenter's port among the
  ones it's listening on. Set `CHURCH_SLIDES_PROPRESENTER=1` to try it. It has no
  check yet that ProPresenter is showing.
- **Not tried:** a real clicker (key presses were), a licensed copy, more than one
  ProPresenter screen, and the AI listening to real singing with ProPresenter
  (its messages were played into the app instead).

### Kept on the same slide

Asked for on 2026-12-30, after the button: move either, and both move. This
replaces "the band follows ProPresenter" above; the band now goes by our own
slide, which follows.

- **When:** ProPresenter is on one of the service's songs, whichever program has
  the projector. On anything else, or a cleared screen, it's left alone, our
  slides stay put, and the AI waits if ProPresenter has the projector. A blank
  slide inside a song changes nothing.
- **Off until asked for.** Ours follow ProPresenter's; its slides aren't touched
  until someone picks "Either one, for this service" in the setup list below.
  It isn't remembered, and ends if ProPresenter closes. A church that uses
  ProPresenter and only wants the band to follow must never be surprised.
- **Who moves them then:** a person in either program, the clicker, the leader,
  and the AI. A move in ProPresenter counts as a person's move, so the AI carries
  on from there.
- **The bars:** yellow for as long as control is on, red and larger with **Stop
  the AI** (which turns it off, spoken requests too) while the AI is in Auto.
- **Finding its slide:** by pairs of words, in the playlist that's up or selected.
  We go there through the playlist, so its arrangement counts and "next" still
  runs on to the next song. Going by the song's own id counts slides in the
  song's written order and drops out of the playlist.
- **Repeats:** the time with the same words coming next, else the next one on.
- **Its reports lag.** A slide we sent it to comes back as if someone had moved it,
  up to a few tenths of a second later, so those are recognised and dropped, and
  only the newest move is sent. Eight bursts of three to six moves, 40 to 250 ms
  apart, all ended together.
- **Checked:** after each move we read what's up. If it's twice running not what we
  asked for, control goes off and we say so.
- **Starting up:** a slide already up in ProPresenter when a service starts doesn't
  move ours.
- **Without a playlist** (a song opened from its library), ours follows it, but it
  can't follow us. The bar says it's waiting.

### Setting it up

Asked for on 2026-12-30. While ProPresenter is open, a service's page has **Sync
with ProPresenter**; during a service it's in the "⋯" menu. One list ticks itself:
it's open, its network is on, the service's songs are in its playlist (naming any
that aren't), its slides are on the projector. Then one question, who changes the
slides: ProPresenter (the default), or either one for this service.

- **No permission needed.** The Mac says which programs are open and where their
  windows are; the network setting is read from ProPresenter's saved settings.
- **We never change its settings,** only say where the switch is.
- **A choice made before the service** is used by its next start, then forgotten,
  and lost if the app is closed.
- The button only checks that ProPresenter is open. Its network is used once the
  list is opened, and its playlist isn't read again once every song is found.

### What could disturb ProPresenter, and what stops it

Reviewed on 2026-12-30, for the church that runs ProPresenter and adds Church
Slides for the band.

| Risk | What stops it |
| --- | --- |
| A stray key, the leader or the AI moves its slides | Control is off until turned on, per service. With it off, the only things sent are questions: which slide is up, and what's in the playlist. |
| Someone moves it as we do | Right before each move we check it's still on the slide we expect. If not, theirs stands and ours follows. |
| The song was edited since we read the playlist | The slide's words are checked again before we go there. |
| Too many questions slow it down | During a service the playlist is read once a minute at most, not on every move. The setup list reads it every 15 seconds while a song is missing. A failed answer ends that round. |
| A picture has no words, like a song's own blank | We ask which item of its playlist is up, and check again before a move. |
| A move still on its way after **Stop controlling** | The Mac app holds the choice too, and checks it last thing before a move. |
| It hangs | Every question gives up in 3 seconds at most, off the screen's thread. |
| A band screen opens over its output | A display it's showing on is never picked. Starting a service does go on top: that's what starting one means. |
| Full screen elsewhere blacks out its display | Only happens with "Displays have separate Spaces" off, so then a band screen opens as a window. |
| Our window takes its keyboard | A band screen opens without the keyboard while it's running. |
| The AI slows the Mac, and its video stutters | While it has the projector and we don't control it, the AI is switched off, and back on after. |
| We crash or freeze | We're a separate program. If we crash, our window goes and its output is behind it. If we freeze while ours are up, they stay until someone quits us. |

The checks before a move and the give-up times are tested against a stand-in,
and the rule for control and the AI's pause in the interface tests. A
second, independent review the same day found the picture, the late move, a
failed move that sent the next one back, and repeated choruses going to the wrong
time through; each has a test. One gap is left: two slides with the same words
can't be told apart in the instant someone moves between them, since
ProPresenter's own slide number lags behind. None of this
round has been tried with ProPresenter itself. The choice of display, the
keyboard, "separate Spaces" and us freezing or crashing are from reading only.

### The other way: do everything here

Announcements and sermon points as text slides exist today. Designed ones
don't, and we've decided not to build an editor for them. The gap could be
closed by **bringing in slides as pictures** (a PDF or images, exported from
ProPresenter, PowerPoint or Canva) as an item in the service. It fits our own
rule: design it elsewhere and bring it in. It's worth its own story later. It
won't help a pastor who uses video or builds, so it doesn't replace the button.

## Story 2: a chart that stands still

> As a musician, I see the whole song at once and can play it without touching
> the screen, whether or not anything is following.

**On screen.**

- **Columns.** The song fills the width of the screen, in as many columns as
  fit at a readable size: one on a phone, two or three on a tablet on its
  side. A part is never split across two columns.
- **It fits if it can.** The text shrinks to fit the whole song on one page, but
  never below a size that reads from a music stand. If it still doesn't fit,
  it turns by the page, not by scrolling.
- **A part sung again is written once.** The order goes along the top (V1 C
  V2 C B C), and that alone often saves half the page.
- **No controls.** Only the title, key and order stay. A tap brings back
  the rest, and they go again after a few seconds. The edges turn the page, then
  the song.
- **Following still works, quietly.** When something is driving, the part being
  sung is marked where it is, and the page turns only if that part isn't on it.
  When nothing is, there's no mark and nothing moves.

**Where.** Band screens on a tablet or larger get this instead of the
scrolling chart, with no setting for it. A phone keeps the scroll: there's room
for one column. The leader's screen keeps tap-a-slide as it is.

**Why the default, not a second mode.** The product has one way to do a thing,
and a musician who practises with one layout shouldn't meet another on Sunday.
It also makes the following less risky: if it's wrong or stops, the song is
still in front of you.

**The risk** is that following a repeat is less obvious when a chorus is
written once: the mark goes back up the page. The order along the top marks
where in the song you are, to make up for it.

### As built

`src/lib/band/stillChart.ts` finds the parts and fills the columns;
`src/components/band/StillChart.tsx` measures and draws.

- **Where:** 700 px wide and 500 high, or more. Not the leader's screen.
- **Size:** 16 px at the smallest, which is what the scrolling chart uses, times
  the text size in **Aa**. The fewest pages come first, then the largest text
  with the fewest broken lines. A part is split only if no column could hold it.
- **A part sung differently** the next time is written out too, and marked with
  a star in both places (C*).
- **Turned by hand,** the page stays until the next part begins. In practice
  with Listen, it stays until the singing reaches it or **Follow** is pressed,
  as scrolling did.
- **Another song** can be turned to while the service is on this one, which is
  what makes the chart usable when nothing is driving it. "Back to" returns.
- **A swipe** does what the edges do. **A pinch, and Aa,** size the text from what
  is on the page: it's already as large as fits, so the sizes in between would
  look the same, and the fingers would seem to do nothing.
- **Page-turner pedals** work: they send arrow or Page Up and Down keys.
- **The mark waits a second before it goes back** to an earlier part, so a
  brief wrong turn while listening doesn't flip the page.
- **A song with no part names** shows each slide as its own part, in order.
- **The order repeats an instrumental** after every chorus if the chart writes it
  after the chorus, as the scrolling chart does: the chart doesn't say which.

## Order

1. **Story 2 first.** It helps every Sunday, whatever the tech team does,
   needs nothing from ProPresenter, and is the smaller of the two.
2. **The ProPresenter check**, then the button and the band following.
3. Slides as pictures, if the button isn't enough.

## Decided (2026-12-29)

1. A part sung again is **written once**, with the order along the top.
2. The still chart is **the default** on tablets and larger, with no setting.
3. In the booth, ProPresenter and Church Slides run on the **same computer**.
4. **Story 2 is approved**, and practice in the web app gets the same chart:
   there, Listen marks the part and turns the page instead of scrolling.

5. **Story 1 is approved** (2026-12-30), with the new kind of projector window
   only while ProPresenter is running.
