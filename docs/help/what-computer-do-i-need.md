---
title: What computer do I need?
summary: Nearly any computer can show slides. The AI needs a newer Mac.
words: internet offline requirements system specs intel m1 apple silicon windows pc laptop memory old slow linux work
devices: [computer]
covers:
  - src/lib/machinePower.ts
  - sidecar/auto_presenter/asr/machine_check.py
---

| To do this | You need |
| --- | --- |
| Show slides yourself | A Mac with macOS 10.15 or later, or Windows 10 or 11 (experimental) |
| Let the AI follow the songs | A Mac with an Apple chip (M1 or newer) and macOS 14 or later |
| Let the AI follow on another computer | [Listen online](let-the-ai-change-the-slides.md): good internet, and an organization whose plan includes it |
| Plan or practise | Any phone, tablet or computer with a web browser |

You'll also want a second screen, such as a projector or TV.

Showing slides, and band screens on the building's Wi-Fi, work without the internet.

:::details[Which Mac do I have?]
Open the Apple menu and choose "About This Mac". "Chip" followed by "Apple" means an Apple chip. "Processor" means Intel.
:::

:::details[Technical details]
The AI's speech model runs on the graphics part of Apple's chips. The app downloads it once, about 2.2 GB, and then it works offline. Settings, then **AI**, shows what's ready under **What live AI needs on this computer**. The Intel version of the app can't use that chip, even on a Mac that has one, so download the right one.
:::
