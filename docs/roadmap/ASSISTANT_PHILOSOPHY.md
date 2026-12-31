# What Ask is for, and what it leaves to people

Status: **draft for discussion** (2026-12-30). The rule about whole sets is
the maintainer's. The rest is a proposal to argue with, and the questions at
the end are open. Nothing is built.

## What happened

On 2026-12-30 the maintainer, who leads worship, opened Ask and pressed a
chip offering to make the service for Sunday 3 January. It worked for a while
and came back with a full set: songs the church knows and hadn't played for a
few months.

It worked well, and it was the wrong thing to do. Preparing songs
thoughtfully and prayerfully is part of what it means to lead a worship team.
An app that does it in one tap takes that away, and many churches would come
to lean on it. We'd be sad to have shipped that.

## The rule

**Ask never chooses a whole set.** It can bring a leader ideas and ask good
questions. The leader chooses the songs.

## A wider philosophy (proposed)

> Ask does the chores around leading worship, so there's more time for the
> part that's yours. It never does that part for you.

| | Examples | Ask |
| --- | --- | --- |
| **Chores** | Build the service from the leader's list or photo, set the keys they gave, import sheets, fix a bad import, check every song has chords | Does it, says what it did, can undo it |
| **Finding** | Songs on a theme or a scripture, songs not sung lately, what follows well in this key | Offers a few, each with its reason. The person adds each one |
| **Choosing** | Which songs, what the service is about, what the church needs to sing this week | Leaves it to the person. May ask a question that helps |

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

## Where the app goes against this today

Read from the source on 2026-12-30.

| Where | Today | Proposed |
| --- | --- | --- |
| "Make Sunday 3 Jan" chip (`src/assistant/chips.ts`) | Asks for the service "in the usual shape, with songs we haven't sung in the last few weeks" | "Plan Sunday 3 Jan": opens with the questions above |
| "Fill it like the last service" chip, on an empty service (same file) | Asks for the whole service to be filled with songs | Remove, or use the same opening |
| Ask's instructions (`src/assistant/conversation.ts`, and the iPhone's copy in `AskView.swift`) | "When asked for a service, make it: don't stop to ask whether to." Nothing separates a list the leader gave from songs Ask picks | Keep that for songs the person named. Otherwise suggest a few and ask |
| Claude and others over MCP (`src-tauri/src/mcp/server.rs`) | "To build a service, pick songs with list_songs" | Depends on question 3 |

Already in keeping: **Suggest songs** (three, added one at a time) and **Fits
next**.

The iPhone's Ask is next to gain what the desktop and web have. It shouldn't
copy the first two chips.

## Open questions

1. **When someone asks outright**, "pick me five songs for Sunday": the rule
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
6. **Words spoken in a service**: prayers, a call to worship, what to say
   between songs. Should Ask write them, help with them, or leave them alone?
7. **Rule in the prompt or in the code?** A prompt can be talked round. The app
   could check that songs being added were named by the person or tapped.

## Order of work

1. Settle the philosophy and the questions above, and add the agreed line to
   PRODUCT_PRINCIPLES.
2. Replace the two chips. Small, and it could go first on its own: the rule
   already covers it.
3. Change the instructions on the desktop, web and iPhone, and over MCP if
   question 3 says so (the server's own tools are in its repo).
4. Add cases to `research/eval/ask`: a bare "make Sunday's service" adds no
   songs the person didn't choose, and a list or photo is still built
   straight away.
5. Say it in the help, [ask-the-assistant](../help/ask-the-assistant.md): what
   Ask leaves to you, and why.
