---
title: My songs are missing
summary: They're probably in your other library, one click away.
words: missing lost gone empty disappeared where library switch organization own computer songs deleted
devices: [computer]
covers:
  - src/components/LibrarySwitcher.tsx
---

A computer that's signed in has two libraries: the organization's, and its own. Signing in opens the organization's.

1. Look at the top left of the window, under the app's name.
2. Press the library's name there, and choose the other one.

Nothing is deleted when you switch, and you can switch back.

:::details[Technical details]
Each library is its own file on the computer. An organization's library is also kept on our server and matches itself up on every computer that's signed in. The computer's own library never leaves it, unless you send it or export it.
:::
