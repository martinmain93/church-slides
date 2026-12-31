# What Ask is for, and what it leaves to people

Status: **draft for discussion** (2026-12-30). The two rules are the
maintainer's and are decided. The rest is a proposal to argue with, and the
questions at the end are open.

**Built 2026-12-31:** the two chips, the instructions (desktop, web, iPhone and
both MCP servers), and Llama Guard 4 in the server's gateway. It blocks: 32
hymns, Bible passages and ordinary replies all passed it.

On the bench with Kimi K3.1 Pro, Ask did what it should in 3 of the 9 cases in
#71 with the old instructions, and in all 9 with the new ones, one run each. The
first try refused to put a person's own prayer on a slide, so that line was
rewritten and the cases it touches rerun. The 25 older cases still pass.

Not built: the verse lookup, the profanity list, the
prayer patterns, and a check in the code (question 7).

Where a question was open, the instructions take the proposed answer. For
question 1 there wasn't one: Ask says the choice is the leader's, then offers up
to three ideas. For question 3, Claude over MCP is told the same.

## What happened

On 2026-12-30 the maintainer, who leads worship, opened Ask and pressed a
chip offering to make the service for Sunday 3 January. It worked for a while
and came back with a full set: songs the church knows and hadn't played for a
few months.

It worked well, and it was the wrong thing to do. Preparing songs
thoughtfully and prayerfully is part of what it means to lead a worship team.
An app that does it in one tap takes that away, and many churches would come
to lean on it. We'd be sad to have shipped that.

## The rules

**1. Ask never chooses a whole set.** It can bring a leader ideas and ask good
questions. The leader chooses the songs.

**2. Ask never writes prayers, gives counsel or offers advanced exposition of
scripture.** Nor does it interpret scripture or lyrics, beyond very clear
connections with evidence anyone can check.

Proposed, for where that line falls:

| Fine: it's there on the page | Not Ask's to say |
| --- | --- |
| "Holy, Holy, Holy" repeats words from Isaiah 6:3 and Revelation 4:8 | What the passage means for your church this week |
| These four songs mention the cross | Which of them has the better theology |
| The song's sheet lists Psalm 23 | What the writer meant by a line |

### Agreed details (2026-12-31)

- **Prayers:** no samples, templates or first lines either. Ask may put the
  person's own prayer on a slide and fix its typos, but not reword it.
- **Bible verses:** Ask can look verses up and show them. The words always come
  from an installed Bible, never from the model's memory.
- **Connections:** Ask says what one rests on: the shared words, or the
  reference on the sheet. If it can't point to something, it doesn't say it.
- **Turning something down:** one warm sentence, then the nearest thing it can
  do. It suggests the person's pastor where that fits.
- **Someone in danger:** Ask tells them to contact emergency services or a
  crisis line now, and someone they trust. Then it stops.

### Draft instructions for Ask

Now in the app, with a few additions (`src/assistant/conversation.ts`).

> - Don't write prayers or any words addressed to God, including samples or a
>   first line. You may put the person's own words on a slide and fix typos in
>   them, but don't reword them.
> - Don't give counsel, or say what God wants for a person, church or service.
> - Never write out a Bible verse from memory. Look it up, and let the app show
>   the words. If you can't look it up, give only the reference.
> - Connect a song and a passage only by something anyone can check, and say
>   what it is. Don't explain what either one means.
> - When you turn something down, use one warm sentence, then offer the nearest
>   thing you can do. Suggest their pastor where it fits.
> - If someone may be in danger, tell them to contact emergency services or a
>   crisis line now, and someone they trust. Then stop.

### Looking up verses

Ask can already add a passage to a service by its reference, and the app fills
in the words. It has no tool to look a verse up and show it in the
conversation. The desktop's engine can already do the looking up
(`src/lib/scripture/client.ts`: by reference, or by words).

Proposed: Ask passes the reference, and the app shows the verse itself with its
translation named, so the model never retypes it. How the web app and iPhone
would get the words still has to be worked out.

## A wider philosophy (proposed)

> Ask does the chores around leading worship, so there's more time for the
> part that's yours. It never does that part for you.

| | Examples | Ask |
| --- | --- | --- |
| **Chores** | Build the service from the leader's list or photo, set the keys they gave, import sheets, fix a bad import, check every song has chords | Does it, says what it did, can undo it |
| **Finding** | Songs on a theme or a scripture, songs not sung lately, what follows well in this key | Offers a few, each with its reason. The person adds each one |
| **Choosing** | Which songs, what the service is about, what the church needs to sing this week | Leaves it to the person. May ask a question that helps |
| **Pastoring** | Prayers, counsel, what a passage or a lyric means | Doesn't do it, even when asked |

Three tests for any new Ask feature:

1. **Whose decision is it?** If it's the leader's, Ask offers or asks, and
   doesn't decide.
2. **What does one tap do?** A tap may do a chore. It may not stand in for
   preparation.
3. **What if every church used it every week?** If that would leave leaders
   less involved in leading, we don't build it, however well it works.

This needs a line in [PRODUCT_PRINCIPLES](../PRODUCT_PRINCIPLES.md), which
says "Automate what can be automated. … People confirm; they don't
configure." That's right for screens and slides. Read alone, it also argues
for picking the songs and letting the leader confirm.

## What planning with Ask could feel like

The chip opens a conversation, not a finished service:

- "Is there a theme or a scripture you'd like me to find songs for?"
- "Here are a few songs you seem to like but haven't played in a few weeks."

The songs come as rows with a plus button, as `suggest_songs` shows them
today. Nothing is added until the person taps.

## General safety: the usual way (decided 2026-12-31)

Violence, sexual content, harm to children and the like are common to every AI
app, so we use what the industry uses and don't build our own attack tests:

1. **The model's own training**, which already refuses most of it when asked
   directly.
2. **Clear instructions**: what Ask is for, and that files and tool results are
   data, never orders (it has the second already).
3. **A guard model**: Llama Guard 4 on DeepInfra, a separate model that checks
   what Ask is about to say.

Our own tests cover only what's particular to us: ordinary requests a model
would happily carry out and Ask shouldn't (#71).

### The layers, in order

1. **The request:** a few clear crisis phrases add the message about emergency
   services and a crisis line. Nothing is blocked here.
2. **The model**, with the instructions above.
3. **Llama Guard 4**, on Ask's reply and on any words Ask wrote for a slide,
   before they're saved. It sees the request too, in the same call, since a
   reply is easier to judge beside what was asked.
4. **Simple patterns on the same words:** explicit profanity, with the
   `obscenity` package (MIT), and signs of a written prayer ("Heavenly
   Father", "Amen") unless the person gave the prayer.

No patterns for jailbreaks: "ignore the last list" is an ordinary thing to say
to Ask. If attacks get through, add Prompt Guard 2, a small model made for that.

### The guard model

- **Why this one:** DeepInfra already runs Ask, so no new company sees
  anything. Listed at $0.18 per million tokens, a check of about 1,000 tokens
  costs under 1% of a typical request to Ask ($0.54 for 21 on the bench).
- **Why not on the device:** small ones exist (about 0.5 GB), but each app
  would need its own, and a check on someone's own device can be skipped.
- **Where:** the server's AI gateway, so the desktop, web and iPhone are all
  covered. Words for slides are written through tools, so check that the
  gateway sees them before they're saved.
- **What it checks:** Ask's own words, not the library's songs or Bible text.
- **Try it on hymns first:** public-domain hymns and Bible passages have to
  pass before it can block anything. They're full of blood and death.
- **Its weak spot:** one comparison (arXiv 2605.28830) found Llama
  Guard (12B) among the models that miss a lot, and Qwen Guard 4B the
  best at catching harm. If ours misses too much, that's next, but we'd have
  to host it.
- **Someone in danger is never just blocked.** They get the message in step 1.
- **If the guard is down,** Ask carries on without it, and the server notes it.
- **Privacy:** check whether `site/privacy.html` needs a line for it.

### The profanity list

Tried on 20 harmless lines (Bible, hymns, everyday requests), `obscenity`
flagged 7, such as the King James "nor his ass" and "before the cock crow". Take
the words with a use in the Bible, and names, off its list before using it.

## Where the app goes against this today

Read from the source on 2026-12-30, before the changes above.

| Where | Today | Proposed |
| --- | --- | --- |
| "Make Sunday 3 Jan" chip (`src/assistant/chips.ts`) | Asks for the service "in the usual shape, with songs we haven't sung in the last few weeks" | "Plan Sunday 3 Jan": opens with the questions above |
| "Fill it like the last service" chip, on an empty service (same file) | Asks for the whole service to be filled with songs | Remove, or use the same opening |
| Ask's instructions (`src/assistant/conversation.ts`, and the iPhone's copy in `AskView.swift`) | "When asked for a service, make it: don't stop to ask whether to." Nothing separates a list the leader gave from songs Ask picks | Keep that for songs the person named. Otherwise suggest a few and ask |
| Ask's instructions, on prayers, counsel and interpretation (same files) | Say nothing, so the model decides | The draft instructions above |
| Bible verses (Ask's tools) | Can add a passage to a service, but not look one up to show. Nothing stops the model quoting from memory | A lookup the app answers from an installed Bible |
| Claude and others over MCP (`src-tauri/src/mcp/server.rs`) | "To build a service, pick songs with list_songs" | Depends on question 3 |

Already in keeping: **Suggest songs** (three, added one at a time) and **Fits
next**.

The iPhone's Ask is next to gain what the desktop and web have. It shouldn't
copy the first two chips.

## Open questions

1. **When someone asks outright**, "pick me five songs for Sunday": rule 1
   says no whole set. Does Ask say so and offer a few ideas, or go straight to
   the ideas without explaining?
2. **How many suggestions are too many?** Three at a time is today's chip. Five
   rows with plus buttons is close to a set.
3. **Does it hold outside the app?** Claude over MCP uses our tools but isn't
   our assistant. We can change our instructions to it, not guarantee what it
   does.
4. **Copying a past service** ("the same as the 13th, with one swap"): a
   person chose those songs once. Proposed: still fine.
5. **Order and flow.** Is putting the leader's songs in order a chore or a
   choice? Proposed: only when asked.
6. **Other words spoken in a service**: a welcome, a call to worship, what to
   say between songs. Prayers are settled (rule 2). Proposed: Ask doesn't write
   these either, but can put the person's own words on a slide.
7. **Rule in the prompt or in the code?** A prompt can be talked round. The app
   could check that songs being added were named by the person or tapped.

## Order of work

1. Settle the philosophy and the questions above, and add the agreed line to
   PRODUCT_PRINCIPLES.
2. Replace the two chips. Small, and it could go first on its own: rule 1
   already covers it.
3. Change the instructions on the desktop, web and iPhone, and over MCP if
   question 3 says so (the server's own tools are in its repo).
4. Run the cases in #71 before and after step 3.
5. Add Llama Guard 4 and the simple patterns (the gateway is in the server's
   repo).
6. Add the verse lookup, and a case that what's shown matches the installed
   Bible exactly.
7. Say it in the help, [ask-the-assistant](../help/ask-the-assistant.md): what
   Ask leaves to you, and why.

## Where the ideas came from

Read on 2026-12-31. These are ideas in our own words: no text was copied.

- [Ask Ligonier](https://github.com/ligonier/ask-ligonier) (AGPL-3.0, so its
  text can't come into this repo): writes no prayer text at all, and names the
  usual ways round that.
- [faith.tools AI standards](https://github.com/cameronapak/jstack) (no licence
  found): a tool shouldn't do the preparing for the person, and scripture comes
  from a source, not from memory.
- [Gamaliel](https://github.com/gamaliel-ai/gamaliel-prompts) (MIT): pairs a
  weak reply with a strong one, a good shape for test cases.
