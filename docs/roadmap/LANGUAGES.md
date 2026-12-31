# More languages

**Status (2026-12-31):** agreed as a direction, nothing built. Each step
needs its own approved user story before code
([CONTRIBUTING](../../CONTRIBUTING.md#process)).

## User story

> As a volunteer whose church doesn't worship in English, I want the app in
> my language and our songs on the screen as they should look, so I can run
> a service without translating the buttons first.

## Three separate jobs

They differ a lot in size, so they ship separately, in this order.

### 1. Songs and Bibles in any language

Bible import and search already handle text that isn't English. Check the
rest with real songs, and fix what fails:

- slides, chords over words, splitting and search in scripts without spaces
  between words;
- right-to-left scripts, on the projector and on the band's screens;
- fonts: every script needs one on Mac, Windows and phones;
- section names ("Verse", "Chorus") in imported files;
- two languages on one slide, which many churches will ask for. That's a
  feature with a story of its own.

### 2. The app in other languages

The interface's words are written straight into the screens, with no
translation system.

- Move them into message files, screen by screen, starting with what a
  volunteer uses on a Sunday.
- Follow the computer's language, with one setting to change it.
- Someone who speaks the language and serves in a church reviews each
  translation. Worship words are easy to get subtly wrong.
- Then the help articles ([HELP_DOCS](HELP_DOCS.md)), the website and Ask.
  The privacy page and terms need more care than a machine translation.

### 3. The AI following songs in other languages

The largest job, and it's research first. English is built into several
parts:

| Part | English today |
| --- | --- |
| Speech to words | Told to expect English |
| Matching what's sung to the lyrics | An English pronunciation dictionary (CMUdict) |
| Next-line check | Uses the same English dictionary |
| Spoken requests | English trigger words and book names |

For each language: recordings we have permission to use, a check of the
speech models on singing, a way to turn words into sounds, and the same
real-time eval English has to pass. Until a language passes, the app says the
AI doesn't follow it yet, and slides are changed by hand.

## Open questions

1. Which language first? Choose by a church ready to test it, not by the
   number of speakers.
2. Who reviews translations, and how do they stay current with each release?
