# Stress testing the whole system

**Status:** planned 2026-12-23, not started. To pass before the public beta.

## Why

Sunday morning is when every church uses it at once. Each part has been tested
alone, and hosted listening with three streams. Nothing has yet tried many
organizations, several services and every kind of device together, all changing
things at the same time.

## What it must show

However hard it's pushed:

- **A person's tap wins and stays.** Every screen in a service ends up on the
  same slide, and a late tap never lands.
- **Nothing crosses over.** No organization sees another's songs, slides or
  people, and no service moves another's slides.
- **Nothing is lost or made twice.** After everyone has finished editing, all
  devices hold the same library, with every change kept or shown as replaced.
- **One busy church doesn't slow the others.**
- **Too much is refused plainly**, and the service in the room carries on. A
  limit reached must never stop the slides.
- **It recovers by itself** when a server restarts or everyone reconnects at
  once.

## The ladder

Each rung runs until it's clean before the next one starts. The numbers are a
first guess, to be set from what the pilot churches really do.

| Rung | What runs at once |
| --- | --- |
| 1. One service | A slides computer, 2 leaders tapping against each other and the AI, 10 band screens, 3 people practising, someone editing the running service |
| 2. One organization | 3 services like that, 10 people editing the same songs, 2 imports, Ask changing songs |
| 3. Many organizations | 50 organizations at once, one of them ten times busier than the rest |
| 4. Trouble | Rung 3 with dropped and slow connections, laptops asleep and awake, clocks that are wrong, older app versions, a server update in the middle, and the speech server gone |
| 5. A long morning | Rung 2 for 4 hours, watching memory and speed |

**Rung 2 needs story 2 of [DEPENDABLE_ROOM](DEPENDABLE_ROOM.md) first.** Today
two services in one organization share one online room, and each cuts the other
off. We know this fails, so there's no need to stress it to find out.

## How

- **Pretend devices.** One program plays any number of slides computers,
  leaders, band screens, phones and editors, using the same messages the real
  ones send. `relay/test/smoke.mjs` and `serviceRules.test.tsx` are the
  starting points. A few real apps and browsers join in
  ([DEVICE_TESTING](DEVICE_TESTING.md)), so we see what a person would.
- **Random, but repeatable.** Each run has a number. The same number gives the
  same taps, so a fault can be played again.
- **Checked by rules, not by eye.** The list above is tested during the run and
  at its end.
- **On this computer first**, with the server running locally and the AI
  played by a stand-in, which costs nothing. Then on staging. Never on
  production, and only with made-up organizations and public-domain hymns.
- **The real AI only in short runs**, with a cost agreed first. It answers one
  question the stand-in can't: how many services share a graphics card before
  the words come late.

## Done when

- Rungs 1 to 4 pass three runs in a row with different numbers, and rung 5
  once.
- We have written down how many services and organizations it holds, what
  gives way first, and what people see when it does.
- At rung 3, 99 of 100 taps reach every connected screen within 1 second.
- A small version of rung 1 runs on every server change. The rest run before a
  big release.

## Order

1. Pretend devices, and rung 1 on this computer.
2. Rungs 3 and 4 on this computer, with one service per organization.
3. Story 2 of DEPENDABLE_ROOM, once approved, then rung 2.
4. Staging, then a short run with the real AI, then the long morning.
