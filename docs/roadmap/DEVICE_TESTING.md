# Testing on every kind of device

**Status:** planned 2026-12-23, not started. For the bigger release and the
public beta, which meets computers we've never seen.

## Why

People use Church Slides on Macs, Windows computers, iPhones, iPads and any
browser. Most of the testing happens on one new Mac. The faults that slip
through are the ones that Mac can't show: line endings on Windows, an old
Safari, a small screen, an engine that won't start.

## What's checked today

| | Checked by itself | Gap |
| --- | --- | --- |
| Mac, Windows, Linux | `compat.yml` runs the engine's tests, builds the app and starts the engine | Nobody opens the app and runs a service. In December the Mac jobs often stopped at 15 minutes with no machine given to them |
| Web app, band and leader pages | Interface tests in a simulated page | No real browser, so no layout, touch or old Safari |
| iPhone and iPad | UI tests, run by hand in the simulator | Not run on each change; few screen sizes |
| Android | Nothing | Its browser is used for the web app now; the app comes later |

## The plan

Each step is useful alone. The same short service is used everywhere: sign in,
open a service, start it, move the slides, follow on a second device, lose the
connection, come back, end.

1. **Make the checks we have dependable.** Find why the Mac jobs get no
   machine, so a red mark means a fault again.
2. **Web pages in real browsers, on every change.** The web app, and the band
   and leader pages, in Chromium, Firefox and WebKit, at phone, tablet and
   laptop size, light and dark, with large text and with only a keyboard.
3. **iPhone and iPad simulators, before each release.** A small and a large
   iPhone and an iPad, on the oldest iOS we support and the newest.
4. **The installed desktop app on virtual computers, before each release.**
   Windows 10 and 11, and the oldest and newest macOS that can be virtualised.
   Install, open, run the short service from a recording, update from the last
   version, and check the library is still there.
5. **Android**: its browser on an emulator with step 2, then the app when
   there is one.

## What a virtual device can't show

These need a real one, and a short list to go through before a big release:

- a real microphone, and a phone locking or taking a call while it listens
- a projector plugged in, pulled out, and plugged in again
- how fast the AI is: a virtual computer has no real graphics chip
- church Wi-Fi, low battery and an old, slow laptop
- the oldest Intel Macs, which may not run virtually on the Macs we have

## Done when

- Every platform we say we support has the short service run on it before a
  release, by itself where possible and by a person where not.
- A failure names the device and step, with a picture of the screen.
- The checks on each change take under 15 minutes. Slower ones run before a
  release.

## To decide

- **Rent real devices from a testing service, or borrow them?** Suggested:
  borrow for the real-device list until the beta, then look at the cost.
- **Which oldest versions do we promise?** The README says macOS 10.15 and
  Windows 10. Keep each only if step 4 or a real computer can check it.
