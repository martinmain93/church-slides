# Field notes: Sunday service, 20 December 2026

Status: **items 1, 2 and 5 are in 0.5.5; the rest are proposals.** Each needs its user story approved before work starts. What the code does today was read
from the source on 2026-12-21, not reproduced on the church's computer.

## Setting up the church computer

The slides computer (Windows) had an older install, with a library filled
earlier by sharing over the local network. The aim was to sign it in, so new
sets would be there on Sunday without anyone copying them.

### 1. Signing in doesn't show the organization's library (built)

**What happened:** signed in with the account that owns the organization. It
looked successful, but the organization's recent sets weren't in the library.
The set was copied over the local network instead.

**Why (from the code):** signing in never opens the organization's library.
The computer stays on its own library, and an organization's library is only
downloaded once it's opened. The way to open it is the library switcher in
the sidebar, which appears only when there are two libraries. Nothing on
screen says any of this. An older library on the computer, as here, makes
it look as if sync failed.

**Story:**

> As the person setting up the church's computer, I sign in and see my
> organization's services and songs, with no other step.

**Proposal:**

- After signing in or joining by invite, with one organization: open its
  library, download it, and say so ("Now showing Grace Chapel's library").
  With several, ask which one, once.
- During a service, wait until it ends: libraries can't switch under it.
- The computer's own songs stay where they are, one switch away. The message
  says so.
- An owner whose organization is still empty gets the existing "Use this
  computer's library?" offer instead.
- Show progress on the first download, so an empty list doesn't look like a
  failure.

**Built:** all of the above, except that a computer already signed in before
the update stays on the library it had open: use the switcher once. Checked
in the Mac app against a local server, not yet on Windows.

**Done when:** a Windows computer with an old local library signs in, and
next Sunday's set appears without touching the switcher.

### 2. Add someone to the organization by email (built)

**What happened:** Google suggested the church's own account, already signed
in on that computer. That was the right account for a shared computer, but
there was no way to let it in from a laptop: the team page only makes an
invite link, which then has to reach the other computer.

**Why (from the code):** invites are links only. Without one, a new account
also stops at the pilot passcode.

**Story:**

> As an owner, I type the church computer's email address on my laptop. When
> someone signs in on the church computer with that address, it's in the
> organization and the library is there.

**Proposal:**

- **Add by email** on the team page: an address and a role. It shows as
  "Waiting for them to sign in" and can be withdrawn. The invite link stays,
  for people whose address you don't know.
- It works in either order. If the account signs in first, it sees "You're
  not in an organization yet. Ask an owner to add *address*", and joins by
  itself once added.
- The match is on the verified email Google gives us, never one typed by the
  person signing in. An added address stands in for the pilot passcode, as an
  invite does.
- Then item 1 takes over and opens the library.

**Decided as built:**

- Signing in before being added makes no account during the pilot: the page
  says which address to ask for, and signing in again works once it's added.
  Someone who already has an account joins without signing in again.
- Someone in no organization joins on signing in, with nothing to accept.
  Anyone already in one, or added by several, is asked (and once asked, only
  their yes joins them): "Join" or "No thanks"
  (decided 2026-12-21). Otherwise anyone who knew an address could put its
  owner in their organization.
- For the same reason, a service from the computer's own library no longer
  goes live to the first organization the person runs services for. Opening
  the organization's library is how it's chosen.
- No email is sent.
- An address nobody signs in with is deleted after 90 days.
- A computer that's signed in and waiting looks again when its window comes
  back and every minute, from any page. The iPhone app does the same while open.
- Someone taken out of the organization goes back to their computer's own
  library, once no service is running. The organization's copy stays on disk,
  no longer offered, in case it holds changes that never went up.

**Order of release:** the server first (a database change and new routes).
Until then adding someone by email fails, and invite links work. The iPhone app has no team page
yet; people added by email can sign in there.

## Practising with the web app

Items 3 to 5 are now designed together, with running a service from any
device and several audio sources:
[ANY_DEVICE_ANY_ROLE](ANY_DEVICE_ANY_ROLE.md). Its decisions were agreed on
2026-12-21 and nothing is built yet. Where the two differ, that design wins:
the chart scrolls with the singing. Item 3 comes first, on web and phone:
[PRACTICE_LISTENING](PRACTICE_LISTENING.md).

Going over the set on a phone, outside the service, meant scrolling every
chord chart by hand.

### 3. Practice that follows you

**Story:**

> As a musician practising on my phone, I turn on listening, and the chart
> highlights the section I'm in and keeps it in view while I play and sing.

**What's there already:** practice and live share one chart
(`BandChartView`), and live mode already highlights the current slide and
keeps it in view. The speech server turns audio into words and scores the
follower's lines.

**What's missing:** the part that decides the position. It runs in the
desktop's engine, so a phone has nothing to send audio to that answers "verse
2, line 3". Two ways to add it:

| | How | For | Against |
| --- | --- | --- | --- |
| **A. Decide on the server** | The phone sends audio and gets positions back | Same engine as Sunday; also what "Presenting with the online AI" needs ([NATIVE_MOBILE](NATIVE_MOBILE.md), step 8); works for web and iPhone | Large; server time for every musician's practice |
| **B. A small follower on the device** | Speech to words online, matched to the chart on the phone | Smaller | A second engine to keep right |

**Recommendation:** A, as the first use of step 8. Practice is a gentler place
to prove it than a live service: a wrong scroll costs nothing in the room.

**Measure first:**

- **Playing without singing.** Our following leans on sung words. Someone
  practising guitar alone may give it only chords, which are much weaker for
  finding the place. Record real phone practice, both singing and only
  playing, before designing further.
- Stopping, repeating a line and starting again are normal in practice and
  rare on Sunday.
- Cost per hour of practice, and whether it counts against the organization's
  daily listening allowance. Sunday must never run out because of practice.

**Design notes:** one Listen button, off by default. Scrolling by hand always
wins, and following picks up again afterwards. If the connection drops, the
chart just stays put. Audio leaves the phone, so `site/privacy.html` changes
too.

### 4. Suggestion chips while you play

One chip at a time at the bottom of the chart. A tap does it; ignored, it goes
away. It never changes anything by itself.

| Chip | What exists | What's missing |
| --- | --- | --- |
| "Sounds like you're in C. Change the key?" | The desktop's follower already estimates how far the band is from the chart's key, but only uses it internally | Getting it to the screen, and checking how often it's right. It must allow for a capo |
| "Sounds like *Amazing Grace*. Go there?" | The desktop already notices a song that isn't in the set | The same for practice |
| "Fits next: …" | See item 5 | No listening needed |

**Built, 2026-12-22:** the first, for practice in the web app, and
2026-12-23 on the iPhone ([PRACTICE_LISTENING](PRACTICE_LISTENING.md#sounds-like-youre-in-c)).

The first two need item 3's listening. In practice, a key change is "just for
you". In a live service, the key chip is the roadmap's existing **Notice a
different key**, for the leader: build it once for both. The song chip isn't
for live band screens, where the operator decides what's shown.

### 5. "Fits next" beyond the live leader screen

**Story** (approved and built 2026-12-22, on the desktop and web, and
2026-12-23 on the iPhone app):

> As a worship leader planning a service, or practising a song at home, I see
> two or three songs from our library that would follow well, so I find the
> next song without searching.

**Done when:** adding a song to a service shows up to three, each with its
reason ("Same key, similar tempo"), and one tap adds it. The end of a song
practised on its own shows the same, and a tap opens it. With nothing that
fits, or a chart with no key or tempo, nothing is shown.

**Did it get built? Yes, but only in one place.** During a live service, the
leader's library picker shows up to three "Fits next" songs by key, tempo and
time signature, and offers to move a song into the current key ("Play in E
(+2)"). The desktop's song search also understands "fits with …". Practice
has neither, and learning from what a leader usually picks is on the roadmap,
not built.

**Proposal:** show the same suggestions where a set is planned and practised,
using the scoring that exists (`src/lib/band/fitsNext.ts`):

- **Planning a service** (desktop and web): under the last song when adding
  one.
- **Practice:** at the end of a song opened from the library. In a service,
  the next song is already decided, so "Next:" stays as it is.

It needs no audio and no server work. It can only suggest songs whose chart
has a key, tempo or time signature.

## Order

1. **Items 1 and 2.** In 0.5.5.
2. **Item 3, on web and phone** ([PRACTICE_LISTENING](PRACTICE_LISTENING.md)):
   the biggest problem today.
3. **Item 4's listening chips**, on top of it.
4. **Item 5** is in 0.5.5; the iPhone app got it 2026-12-23, not released.
