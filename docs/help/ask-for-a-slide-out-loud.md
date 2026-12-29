---
title: Ask for a slide out loud
summary: Say “go to the chorus” near the microphone, and the slide changes.
words: voice command spoken request say speak talk jump chorus verse song bible hear
devices: [computer]
covers:
  - sidecar/auto_presenter/decision/instructions.py
  - src/components/settings/SettingsPage.tsx
---

The [AI](let-the-ai-change-the-slides.md) has to be on. You also need internet, and to be signed in to an organization whose plan includes this.

1. Open **Settings**, then **AI**, and check that **Act on spoken requests** is on.
2. In a service, speak clearly near the microphone the AI listens to.

You can say things like:

- "Let's go back to verse one."
- "Let's sing Amazing Grace."
- "Bring up John 3:16."

:::details[Nothing happened]
Look at the AI button when you open the service. If it says **AI Ready, no spoken requests**, point at it to see why. Don't press it: that turns the AI off. Otherwise, say it again as a short sentence of its own, not over the music.
:::

:::details[Technical details]
The computer turns speech into words. When something sounds like a request, its words go through our server to an AI that works out what was meant. The names of the songs and sections in the service go too, and the Bible passage on the screen or last shown. If the internet is down, requests do nothing and the slides carry on.
:::
