---
title: My songs are missing
summary: They're probably in your other library.
words: missing lost gone empty disappeared where library switch organization own computer songs deleted where did all go
devices: [computer]
covers:
  - src/components/LibrarySwitcher.tsx
---

Is this a new computer? See [Use another computer](use-another-computer.md).

Otherwise, this happens on a computer that's signed in to an organization. It has two libraries: the organization's, and its own. Signing in opens the organization's.

1. Look at the top left of the window, under the app's name.
2. Press the library's name there, and choose the other one.

Nothing is deleted when you switch, and you can switch back.

The web app shows only an organization's library, not a computer's own songs. If you're in more than one organization, open **Account** there and press **Switch organization**.

:::details[Technical details]
Each library is its own file on the computer. An organization's library is also kept on our server and stays the same on every computer that's signed in. The computer's own library isn't copied to our server, but Ask and other online features send what they need from it when you use them.
:::
