# A dependable service

**Status:** story 1 approved 2026-12-22 and built, not released. Story 2 is
waiting for approval.
**Date:** 2026-12-22

Step 3 of [ANY_DEVICE_ANY_ROLE](ANY_DEVICE_ANY_ROLE.md) ("a dependable
room"). The desktop still runs the service. This step makes sure that what a
person does counts, whichever device they do it on. Screens on any device
(step 4) and services with no desktop (step 5) are built on it.

It's split in two because they help different people and can ship apart.
Story 1 comes first.

## What happened before

Read from the code on 2026-12-22, not reproduced in a service. The last row is
still so (story 2).

| Moment | Up to 0.5.6 |
| --- | --- |
| Someone changes the slide just as the AI decides to | The AI leaves the screen alone for 5 seconds after a person's change, but only once it has heard about it. A move it decided just before can still land on top |
| The leader follows online, and the AI wants to jump to another song | The slides just go. "Go now" and "Stop" only reach a leader on the building's network |
| The leader taps a slide as the connection drops | The tap is lost, and nothing says so |
| Two computers in one organization run services | They share one online room. The second cuts off the first, which reconnects and cuts off the second |

## Story 1: what I tap stays

> As the person running the slides or leading worship, when I change the
> slide it changes and stays changed, so I can trust my tap in the middle of a
> song.

**Done when**, on the desktop, on a leader's page on the building's network,
and on one online:

- **A person beats the AI.** After a click, key, tap or spoken request, no AI
  move decided before it changes the screen. The AI then waits 5 seconds, as
  it does now.
- **Between people, the last tap wins**, by when it was made, not when it
  arrived.
- **A tap answers at once.** The leader's page marks the slide they tapped
  straight away. If the slides computer hasn't taken it within 3 seconds, the
  mark goes and it names what failed: "Slide didn't go through. Tap again."
  (or "Reconnecting…" until the slides computer is heard from)
- **A tap never lands late.** One held up by the connection for more than 3
  seconds is dropped. One sent twice counts once.
- **An online leader gets "Go now" and "Stop"**, in the same cases as a leader
  in the building: nobody at the laptop, and a surprising jump. It still goes
  by itself after 3 seconds. With several leaders, the first answer counts.
- **Coming back from a drop shows the right slide**, never an older one.
- **Older apps carry on as they do now**: an older leader page with a newer
  desktop, and the reverse. The AI doesn't wait for a page that can't show the
  question.

**What it adds to the screen:** one short message, only when a tap fails. No
new button or setting.

**Not in this story:** running the slides from another computer, taking over
when the slides computer dies, scrolling on band screens, and how well the AI
follows.

## Story 2: two services at once

> As a church with two services at the same time, such as two campuses or a
> youth night during a rehearsal, each has its own slides, leader and band, and
> neither disturbs the other.

**Done when**, for an organization with two computers signed in:

- **Both run online together**, each with its own band and leader pages.
- **Starting a second asks once:** "Sunday Morning is running. Join it, or
  start this one too?" With nothing else live, nobody is asked. "Join" opens
  its band or leader page.
- **Joining:** with one service live it opens by itself, as now. With several,
  the person picks by name.
- **Band links already shared keep working.** With several services live, they
  ask which one.
- **Nothing running is cut off** by a new service, or by a computer coming
  back after a drop.
- **Up to 3 online at once** during the pilot, a number in the organization's
  plan. At the limit, a desktop still runs its service on its own screens and
  the building's network, and says why the online pages are off.

**What it adds to the screen:** one question and one list, both only when more
than one service is live.

**Not in this story:** paying for more, and starting a service on web or
phone.

## How it's built safely

This moves code that works on Sundays, so:

1. **The rules move first, and nothing changes.** What decides the slide
   today is spread over the app and the engine. It moves into one shared
   package with no screen or network in it (the "room" in the design).
2. **Old and new run on the same recorded services** and must show the same
   slides at the same times. The only differences allowed are late AI moves
   that no longer undo a person.
3. **Then the new behaviour**, one line of the story at a time.
4. **The old path stays, switched off, for one release.** Going back is one
   hidden switch.
5. **A real service on the new path** before it's on for everyone.

The server is released before the app, as with every step.

### Where story 1's rules are

- `src/core/room.ts`: the rules, with no screen or network in them. A
  person's moves are numbered (`Moves`), a leader's command counts once and
  not late (`Commands`), a leader's page works out the slides computer's
  clock (`HostClock`), and an older snapshot is dropped (`isOlder`).
- The app tells the engine the number of the last person's move
  (`record_slide_change`'s `move`). The engine puts it on every AI move
  (`after_move`), and the app refuses one from before that person's move. If
  the engine never heard of it, the AI is let back in after 5 seconds.
- `src/__tests__/serviceRules.test.tsx` plays messages through the app's real
  controller and session. With `SERVICE_TRACES`, it plays recorded services
  through the old rules and the new.
- **What the microphone heard stays in the building.** The question on a
  leader's page there shows the last few words; online it names only the song.
- **Going back:** `localStorage.setItem("service-rules", "old")` in a
  development build (a release has no way to type it: there, going back means
  the last version), then start the service again. It undoes the part that moves the screen;
  the leader's marks and answers stay. Remove it one release after this one.

## Decisions to approve

| Question | Recommended | Why |
| --- | --- | --- |
| One story or two? | Two, story 1 first | Every service gains from story 1. Story 2 matters to few churches so far |
| How long before a tap counts as failed? | 3 seconds | Any longer and the song has moved on. To check on a church's connection |
| "Go now / Stop" while someone is at the laptop? | No, as now | The operator is watching. Two people answering is slower than one |
| Which service does an old band link open when two are live? | Ask | Guessing could show a band the wrong service |
