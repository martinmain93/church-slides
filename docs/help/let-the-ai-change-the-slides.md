---
title: Let the AI change the slides
summary: The computer listens to the singing and moves the slides for you.
words: automatic auto follow listen microphone audio input line in sound desk ai tracking assist pill hands free setup
devices: [computer]
covers:
  - src/components/presentation/AIStatusPill.tsx
  - src/components/settings/AiRequirements.tsx
  - src/components/onboarding/AudioSetupWizard.tsx
---

It needs a Mac with an Apple chip (M1 or newer) and macOS 14 or later. See [What computer do I need?](what-computer-do-i-need.md)

Set it up once, before Sunday, while you have internet:

1. Open **Settings**, then **AI**. If there's a **Download now** button, press it and wait for it to finish.
2. Go to **Audio** and choose what to listen to. Vocals from the sound desk work much better than a laptop's own microphone.
3. Press **Test input** and sing. The level should move.
4. Open a service. The button beside **Start service** should say **AI Ready**. If it says **Turn on AI**, press it. If it says **AI Not Ready**, press it and finish the setup.
5. Press **Start service**. If the AI button says **AI: assisting**, press it and choose **Change slides for me**. It remembers for next time.
6. When the band sings, the button says **AI: tracking**.

You can move a slide yourself at any time. The AI carries on from there.

While the AI changes the slides, the words scroll with the singing. To show one slide at a time instead, open "⋯" at the top, choose **Display look…**, then **Slides**.

:::details[What the AI button says]
- **AI: ready**: it's waiting to hear words it knows.
- **AI: tracking**: it's following and changing the slides.
- **AI: assisting**: you change the slides, and it points out where the band has gone.
- **AI: following you**: you moved a slide, so it's letting you lead for a moment.
- **AI: searching**: it lost its place, so it's leaving the slide alone until it's sure.
:::

:::details[The screen went blank by itself]
When nobody has sung for a while, the AI blanks the screen. The words come back with the singing. To bring them back yourself, press the AI button and choose **Assist me**.
:::

:::details[I want to change the slides, with some help]
With a projector connected, press the AI button during a service and choose **Assist me**. You change the slides, and it points out where the band has gone. **Change slides for me** hands it back, and **AI off** stops it listening.
:::

:::details[Listen online instead]
The listening can happen on our server instead of on your Mac. Open **Settings**, then **AI**, and turn on **Listen online**. You need to be signed in to an organization whose plan includes it, with good internet for the whole service. The service's sound goes to our server while the AI is on, and isn't kept.
:::

:::details[Technical details]
The AI compares what it hears with the words and the melody of the songs in the service, and moves the slide just before the next line. That runs on the Mac, with no internet, unless you turn on **Listen online**. [Requests out loud](ask-for-a-slide-out-loud.md) use the internet.

The app listens to the first two channels of the input you choose, mixed together. From a USB sound desk, send the vocals to channels 1 and 2.

[How it's built](https://github.com/martinmain93/church-slides/blob/main/docs/ARCHITECTURE.md#the-ai-engine) goes further.
:::
