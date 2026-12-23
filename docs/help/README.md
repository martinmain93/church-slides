# Writing the help

These articles are the help site, `churchslides.app/docs/`. They're for the
people using Church Slides, many of whom have never run slides. The plan and
the reasons are in [HELP_DOCS](../roadmap/HELP_DOCS.md).

An article is one Markdown file, listed under a tab in `contents.json`:

```markdown
---
title: Band and leader screens
summary: One sentence saying what this does for you.
words: what people call it, ipad tablet wifi, for search and never shown
devices: [computer, web, phone]
covers:
  - src/components/band/**
---

1. Seven steps at most.

:::details[What goes wrong, or a less common case]
Closed until it's opened.
:::

:::details[Technical details]
Always last.
:::
```

- **Bold is only for names on the screen,** spelled as the app spells them.
  A check fails when one isn't in the app any more. Put the names of other
  things (macOS buttons, what to say aloud) in quotes, and what to type in
  `backticks`.
- One word for one thing: the "slides computer" runs the service, a "service"
  is the order of songs (never a setlist), the "web app" is the one in the
  browser. "Press" a button, "click" a slide, a song or a word, and "open "⋯"
  at the top and choose" a menu item.
- Say exactly what leaves the computer, and check it against
  `site/privacy.html`. Never "nothing" or "only" unless the code says so.
- Link to another article by its file: `[Add people](add-people.md)`. Other
  links are whole addresses.
- Try the steps in the app before writing them down.
- Write down what the app does, not trouble we imagine. A fix or a question
  earns its place when someone has met it.
- A picture is `![What it shows, in a sentence](pictures/the-article.webp)`,
  after the steps. It's taken by a script, never by hand: add it to
  `docs-site/scripts/pictures.mjs` and run `pnpm pictures` in `docs-site/`.
- `phone` means the iPhone and iPad app. Don't use it until people can get it.
- No jargon outside "Technical details", and no lyrics that are in copyright.

`pnpm test` checks all of this that a computer can. To see the site:

```sh
cd docs-site
pnpm install      # the first time; it fetches the newer Node that Astro needs
pnpm dev          # http://localhost:4321/docs/
```

`scripts/release.sh` builds the help into the website: these articles as the
newest version, and each earlier 0.x as it was at its last release. The
articles for a version are the ones at its tag, so there's never an old copy
to edit. After changing the app, `node scripts/help_for_changes.mjs` lists the
articles to look at again.
