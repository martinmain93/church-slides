---
title: Keys and clickers
summary: Change slides with the keyboard or a presentation clicker.
words: keyboard shortcut arrow remote clicker next previous slide space page down blank black pointer
devices: [computer]
covers:
  - src/lib/presentation/keymap.ts
  - src/components/presentation/LiveKeysHelp.tsx
---

During a service, press `?` to see this list on the screen.

| Press | To |
| --- | --- |
| Right arrow, Space or Page Down | Go to the next slide |
| Left arrow or Page Up | Go back a slide |
| Down arrow | Go to the next song |
| Up arrow | Go to the song before |
| 1 to 9 | Go to that slide of the song |
| Home or End | Go to the first words, or the last slide, of the song |
| B or full stop | Make the screen black. Press it again to bring the words back |

Most presentation clickers work as they are: plug one in and try it before the service.

:::details[Technical details]
Clickers send Page Up, Page Down, a full stop, F5 and Escape. In a one-screen service, Escape leaves full screen and F5 goes back to it. Escape never ends a service.
:::
