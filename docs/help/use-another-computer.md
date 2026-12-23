---
title: Use another computer
summary: Move a service or all your songs to a second computer.
words: sync send transfer usb copy laptop share second new computer replace move network backup
devices: [computer]
covers:
  - src/components/peerSync/**
---

If both computers are signed in to the same organization, there's nothing to do. They share its songs and services.

If not, put both on the same Wi-Fi:

1. Open Church Slides on both computers.
2. On the one that has the service, open it. Then open "⋯" at the top and choose **Send or get a setlist…**. A setlist is a service.
3. Find the other computer in the list and press **Send this service**.
4. On the other computer, check it and accept it.

**Send my whole library** sends every song.

:::details[The other computer isn't in the list]
Both computers show a network code. If the codes are different, they're on different Wi-Fi. If they match, the network may be keeping them apart: open **Other computer not showing up?** and type the address the other one shows.
:::

:::details[Carry it on a USB stick]
In **Songs**, open "⋯" and choose **Export library…**. Copy that file across, and open it with **Import** on the other computer. When it asks, choose **Merge** to keep the songs already there. This carries the words, not the chords or services.
:::

:::details[Technical details]
The computers talk to each other directly, normally on port 7778, and find each other with Bonjour. A firewall has to allow both. Nothing goes over the internet.
:::
