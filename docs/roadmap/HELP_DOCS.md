# Help docs: one set of articles for the website, search and Ask

**Status (2026-12-22):** phase 1 is built: the site (`docs-site/`), its search
and checks (`src/help/`), and the first articles (`docs/help/`). Phases 2 to 5
are open, and so are the [questions at the end](#open-questions).

**Kept small on purpose.** There are no users yet, so nobody has asked
anything frequently: there's no FAQ, and "Fix a problem" has only what the app
is known to do. Articles are added when real people get stuck, not before.

## User story

> As a volunteer who has never run slides, I want to type or click what I'm
> stuck on and get a few plain steps, so I can sort it out before the service
> starts, without knowing the app's words for things.

And second, for the person who set the computer up: the technical detail is
there, one click further in.

## The idea

The articles are Markdown files in this repo, in `docs/help/`. Everything
else is made from them:

| Made from the articles | Where |
| --- | --- |
| The help site | `churchslides.app/docs/` |
| Its search box | An index file, searched in the browser |
| Ask's answers to "how do I…" | The same articles and search, built into each app |
| Older versions | The articles as they were at each release's tag |

`docs/help/` is for people using the app. The rest of `docs/` stays as it is,
for people working on it.

## Layout

- **Top bar:** logo, search box, version picker.
- **Home page:** "How can we help?" and six cards: Quickstart, It's Sunday,
  Plan a service, Bring your songs in, Set up the band, Something's not
  working.
- **Left tabs,** in the order a church meets them. One opens at a time and
  shows its articles. On a phone they fold into a menu.

| Tab | Articles to start with |
| --- | --- |
| **Start here** | Quickstart · What computer do I need? |
| **On Sunday** | Start a service and the screens · Keys and clickers · Let the AI change the slides · Ask for a slide out loud |
| **Plan a service** | Build the order · Change a song for one service · Bible passages and text slides · How the slides look |
| **Songs** | Bring your songs in · Which files can I import? · Chords and keys · Ask, the assistant |
| **Band and team** | Band and leader screens · Add people · Practise at home · Use another computer · Which library am I in? |
| **Fix a problem** | The slides aren't following · A tablet won't connect · Nothing on the projector · My songs are missing |
| **Under the hood** | How the AI follows · Song text format · Connect an AI assistant · Networks and the band relay · Privacy and your data · Build from source |

"Under the hood" is always last. Its pages are short and link to
[ARCHITECTURE](../ARCHITECTURE.md) and [SONG_FORMAT](../SONG_FORMAT.md)
instead of repeating them.

### Quickstart

One page, from download to words on the projector, using the hymns that come
with the app:

1. Download and open it (with the way past the Mac's warning).
2. Connect the projector.
3. Open a service with an example hymn and press **Start service**.
4. Change slides with the arrow keys.

It ends with three links: bring your songs in, let the AI follow, set up the
band. The AI isn't in the four steps because not every computer runs it.

### Every article has the same shape

1. One sentence: what this does for you.
2. Which device it's for: slides computer, web, phone.
3. The steps, seven at most.
4. One picture.
5. Expandable extras, closed by default: what goes wrong, less common cases.
6. **Technical details**, also closed, always last.

Rules: plain words, the button names exactly as the screen shows them, no
jargon above "Technical details". If the steps don't fit, it's two articles,
or the screen needs fixing. Large type, good contrast, works by keyboard and
at phone width.

## An article file

```markdown
---
title: Band and leader screens on phones and tablets
summary: Musicians see lyrics and chords that follow the slides.
words: ipad tablet phone qr code musicians singers stage wifi
devices: [computer]
covers:
  - src/components/band/**
---

1. On the slides computer, open the service.
2. Press "⋯", then **Band screens…**.
3. Scan the code with each phone or tablet.

:::details[Technical details]
…
:::
```

- `words`: what people call it, for search. Never shown.
- `covers`: the code it describes, so a change there points at this article.
- **Bold** names something on screen, and a test checks that it exists.

`:::details` becomes a plain HTML `<details>`, which works without JavaScript.
[docs/help/README.md](../help/README.md) is the guide for writing one.

## Search

- Results appear as you type: title, tab and summary, up to six, chosen with
  the arrow keys and Enter.
- One small shared function ranks title, then `words`, then summary, then
  text. It matches the start of a word, and forgives one wrong letter in
  words of four letters or more.
- Nothing typed leaves the browser, so there's no search service or cost.
- No match offers the home page cards and **Send feedback**.
- It searches only the version being read.

It starts from the scoring already written for Ask (`src/assistant/help.ts`
on `claude/ask-finish`), so the site and Ask find the same article. Starlight's
own search is switched off: it knows nothing about `words`.

## Ask

`claude/ask-finish` has a `help` tool with 15 hand-written topics, and tests
for it. Keep the tool; replace the hand-written topics with the articles.

- The build turns `docs/help/` into data inside the desktop and web apps, so
  Ask's answers match the version the person has, and looking an article up
  needs no internet. (Ask itself still does.)
- The tool returns the steps of the best three articles, plus the closed
  parts of the first, without "Technical details" unless asked for.
- Each result carries the article's address, and Ask shows it as an **Open the
  full article** link to that version.
- When nothing fits, Ask says so and doesn't guess at a button. That's the
  tool's rule today.
- The iPhone's Ask is separate Swift code and comes later.

## Keeping it up to date

**Paid services were looked at and turned down** (prices checked 2026-12-22):

| Service | What it does | Why not |
| --- | --- | --- |
| [Mintlify](https://www.mintlify.com/pricing) | Opens a pull request on the docs when code changes | $450 a month billed yearly. The free open-source plan excludes revenue-funded projects, which the paid server may make this one. Docs hosted by them |
| [Promptless](https://promptless.ai/pricing) | The same, also from Slack | From $500 a month |

What they do is worth having, but agents already write most of this code and
know what they just changed. So, in order of how much each catches:

1. **A rule in `AGENTS.md`:** a change a user can see updates its article in
   the same pull request, as the privacy page already works.
2. **A skill, `.claude/skills/update-docs`:** reads the changelog and the
   changes since the last release, uses `covers` to find affected articles,
   edits them, and lists features that have none. Run before each release.
3. **Checks in `pnpm test`,** which fail when: a **bold** name isn't in the
   app's text any more, a link is broken, an article lacks its title, summary
   or words, or a `covers` path matches nothing.
4. **A note on pull requests:** "these articles cover files you changed".
   It never blocks; most code changes don't change what people see.
5. **A release gate:** `release.sh` refuses an X.Y.0 until the help is marked
   reviewed for X.Y, the same way as privacy and terms. For a patch it prints
   the list from step 4.

Only the button-name check notices wording that's gone, and it can't notice
steps that changed order. The skill and the release review are for that.

A GitHub Action that runs Claude on every merge is possible
([docs](https://code.claude.com/docs/en/github-actions)), but it costs tokens
and Actions minutes. Consider it only if articles still fall behind.

### Pictures

Pictures go out of date first. A script takes them from the running app with
a sample library, so they can all be retaken at once. The sample library has
only public-domain hymns and invented names. The skill says which pictures
belong to screens that changed.

## Versions

- **One version per 0.x,** from its newest patch: 0.6, 0.7, not 0.6.1, 0.6.2.
  Patches come out too often to choose between.
- **Addresses:** `/docs/0.6/…` for each version, and `/docs/…` always shows
  the newest. The app links to its own version. Search engines are pointed at
  `/docs/…`.
- **Built from tags.** On each deploy, `release.sh` takes `docs/help/` from
  the newest tag of each 0.x and builds it with today's site design. No copies
  of old articles are kept in the repo.
- **Correcting a released article:** normally wait for the next patch. For an
  urgent one, a small file on `main` can point a version at another commit.
- **Older versions say so,** with a link to the same article in the newest.
- **The picker stays hidden until there are two versions.** History starts at
  the first release that has `docs/help/`; nothing is written for 0.5 and
  before.
- **The web app updates separately.** Its Ask always matches it, but the
  site can be behind on a web-only change until the next release.

## Building the site

[Starlight](https://starlight.astro.build/), a docs framework (MIT), in its
own folder `docs-site/` with its own dependencies, so nothing is added to the
app. It gives the left tabs, phone menu, dark mode and page structure, and
[lets us replace](https://starlight.astro.build/reference/overrides/) its
header and search. It takes the site's colours and Fraunces headings.

Snags, all dealt with in phase 1:

- Its loader reads only `src/content/docs/`, so the build copies the articles
  in first. Versions need that step anyway.
- Astro's `base` setting isn't added to our links for us, so the build
  rewrites links between articles to include the version.
- Astro needs Node 22.23.4 or later. `docs-site/.npmrc` has pnpm fetch it for
  that folder only.
- The [versions add-on](https://github.com/HiDeoo/starlight-versions) says
  it's in early development. We don't use it.

If these cost more than they save, fall back to a small script of our own
that turns Markdown into pages. The articles don't change either way.

The rest of the site stays as it is and gains a **Help** link.
`formats.html` moves into "Which files can I import?", and its old address
keeps redirecting, because installed apps link to it.

## First: move the site to Cloudflare (done 2026-12-22)

`churchslides.app` is a Worker with static files, set up like the web app
(`site/wrangler.jsonc`), so `release.sh` and the docs have one host.

What has to keep working:

| Address | How |
| --- | --- |
| `church-slides.netlify.app/…` | Every released app, up to 0.5.6, opens Privacy, Terms and Import formats there. The Netlify site stays, as one redirect rule (`scripts/netlify-redirect`) |
| `churchslides.app/oauth/desktop-client.json` | Desktop sign-in uses this exact address. It must answer directly, never by redirect |
| `churchslides.app/live/#…` | Band and leader links already on people's devices |
| `www.churchslides.app` | Its own small Worker (`scripts/www-redirect`) |

To go back: put the domain back on the Netlify site and deploy the full site
there, remove the two Workers' custom domains, and restore the DNS records:
A `churchslides.app` to `75.2.60.5`, CNAME `www` to
`church-slides.netlify.app`.

## Phases

Each one is a pull request that's useful by itself.

Phase 2 waits for `claude/ask-finish` to land: its help tool is what reads the
articles.

1. **The site.** `docs-site/`, the layout, search, the article format and its
   checks, Quickstart, and the 15 topics as articles.
   `--site-only` can deploy it. *Done when* someone who hasn't used the app
   gets a hymn on a projector from the Quickstart alone, on Mac and Windows.
2. **Ask and the app.** Ask's `help` reads the articles and links to them.
   Help links in the Help menu and Settings, none on the core screens. *Done
   when* the existing help tests pass on the articles, plus 20 real questions
   that find the right one.
3. **Staying current.** The `AGENTS.md` rule, the `update-docs` skill, the
   pull request note, the release gate, `docs/RELEASING.md`. *Done when* the
   skill, run on a past release's changes, finds the articles it affected.
4. **Pictures** from the script, and "Under the hood". Other articles as
   people need them.
5. **Versions.** Build from tags, the picker, the older-version notice. Ships
   with the second 0.x release that has help. The versioned addresses exist
   from phase 1, so the app's links never break.

Later: the iPhone's Ask, and other languages.

## Open questions

- **Should search engines list the help?** The home, changelog, privacy and
  terms pages say `noindex` today. Suggested: list `/docs/` when phase 1
  launches, since people search for their problem, and decide the home page
  separately.
- **Who tries the Quickstart?** It needs one or two people from a pilot church
  who haven't used the app.
