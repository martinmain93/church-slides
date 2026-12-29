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
2. On the one that has the service, open it. Then open "⋯" at the top and choose **Send or get a service…**.
3. Find the other computer in the list and press **Send this service**.
4. On the other computer, press **Review**, check it, then press **Import service**. If that computer is in a service, it asks when the service ends.

**Send my whole library** sends every song, but not your services.

:::details[The other computer isn't in the list]
Both computers show a network code. If the codes are different, they're on different Wi-Fi. If they match, the network may be keeping them apart: open **Other computer not showing up?** and type the address the other one shows.
:::

:::details[Carry it on a USB stick]
In **Songs**, open "⋯" and choose **Export library…**. Copy that file across, and open it with **Import** on the other computer. This carries your songs, chords, keys and services. Nothing on the other computer is deleted, but any of the same songs and services there go back to how they were when you made the file.
:::

:::details[Technical details]
The computers talk to each other directly, normally on port 7778, and find each other with Bonjour. A firewall has to allow both. Nothing goes over the internet.
:::
