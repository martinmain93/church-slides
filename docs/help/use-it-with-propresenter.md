---
title: Use it with ProPresenter
summary: Switch the projector between the two with one button, and keep their slides together.
words: pro presenter propresenter renewed vision switch swap announcements sermon video two programs both alongside together band charts sync follow control banner
devices: [computer]
covers:
  - src/components/presentation/ProPresenterControls.tsx
  - src/components/presentation/ProPresenterSync.tsx
  - src/lib/propresenter/**
---

For a church that runs ProPresenter and Church Slides on the same Mac, with one projector.

## Set it up

Open ProPresenter, then open your service in Church Slides and press **Sync with ProPresenter**. The button is there while ProPresenter is open. Each line of the list ticks itself as you set it up, and says what to do if it isn't ready.

## Switch the projector

1. Open ProPresenter first, with its audience screen set to the projector.
2. In Church Slides, press **Start service**. Your slides cover ProPresenter's.
3. To show ProPresenter, press **ProPresenter** at the top. The button is there while ProPresenter is open.
4. To come back, press **Church Slides**.

## Let the band follow ProPresenter

This needs ProPresenter's network, which you turn on once: in its settings, open "Network" and turn on "Enable Network".

Then, while ProPresenter is on a song from your service, your slides and the band's charts go where it goes. Church Slides never changes ProPresenter's slides this way, whatever anyone presses here. While ProPresenter has the projector, the AI is paused.

On anything else, such as announcements or the sermon, your slides stay where they were.

## Change ProPresenter's slides from here

Turn this on if the band leader's screen, your clicker, spoken requests or the AI should move ProPresenter's slides. It's off until you turn it on, and off again after that service.

1. Put the service's songs in a ProPresenter playlist.
2. Press **Sync with ProPresenter** on the service's page. During a service, it's in the menu at the top (the three dots).
3. Under **Who changes the slides?**, choose **Either one, for this service**, then press **Done**. On the service's page, the button then turns yellow and says **Will control ProPresenter**.

Now move a slide in either program and both follow. A yellow bar stays up for as long as this is on. It turns red when the AI is on Auto, since the AI then moves ProPresenter's slides too. The leader's screen says whose slides they're changing.

When ProPresenter is on something else, such as announcements, the leader and the AI leave it alone. While it's on the projector, your clicker and arrow keys still move it.

To stop, press **Stop controlling**. To turn off only the AI, press **Stop the AI**.

:::details[Who else can control ProPresenter]
ProPresenter doesn't check who's connecting. While "Enable Network" is on, anyone on the same Wi-Fi who knows how can change its slides. Use a network that only your team is on.
:::

:::details[It says ProPresenter isn't showing on the projector]
Your slides stay up, so nobody sees an empty screen. Church Slides tries to turn on ProPresenter's audience screen for you, and it stays on. If that didn't work, open ProPresenter's "Screens" menu, turn on "Audience", and check that its audience screen is set to the projector. Then press **ProPresenter** again.
:::

:::details[They don't stay together]
They go by the words, so the song has to be in your service. After announcements, click a slide of the next song in ProPresenter and they're together again. To change ProPresenter's slides from here, the song also has to be in the playlist you're using. If ProPresenter hasn't got a verse you go to, it stays where it is.

If someone changes ProPresenter's slide at the same moment as you, theirs stands and yours follows.
:::

:::details[Technical details]
If you open ProPresenter after starting the service, the room sees the screen slide across the first time you switch. After that it's clean. If ProPresenter closes while it's on the projector, your slides come back by themselves. The words on ProPresenter's slides are read on this computer during a service and while the setup list is open, and aren't sent or kept. The button isn't on Windows yet.
:::
