# Ask: what's next (agreed 2026-12-02)

**Since 2026-12-31** Ask doesn't choose a whole set of songs, and two of section
7's chips now open a conversation instead.
[ASSISTANT_PHILOSOPHY](ASSISTANT_PHILOSOPHY.md) comes first where they differ.

**Status (2026-12-14):** sections 1–3 built for the desktop and web apps:
the kept thread, memory and undo per request. Threads and notes live **on
each device only** (decided 2026-12-14), per person. Signing out keeps
them (decided 2026-12-14): they're kept apart per person, the oldest requests
go once a device keeps more than 50 MB, and "Delete all my data" removes
them. Undo lasts a week. Not built yet: the iPhone's Ask (its own Swift loop) still keeps
one session in memory and has no undo; learning from what people change
afterwards; the consolidation call (a full memory refuses a new note and
asks the model to merge or forget instead); undo for imports, deletes and
merges (those still ask first).
Released in 0.5.0; 0.5.1 added what it's doing and for how long, a 2-minute
limit on one answer, messages kept while it works ("Send now"), a message's
time and Copy, and a reference on a failed request (in the server's log).

**Status (2026-12-22):** sections 4–7 built for the desktop and web apps, not
released. All of it runs in the app (`src/assistant/`), so the server doesn't
change. What differs from the design below:

- A request may take 24 rounds, or 100 with a plan, up to 20 minutes and
  500,000 tokens. It's told to finish up before those, and the counts come
  from the app, not the model.
- Old tool output is cut by code. There's no model summary: the plan and the
  report say where things stand.
- The text of a sheet is kept **on the device**, for sheets given to Ask (the
  latest 500), not with the song. Library → Import doesn't keep it.
- The word check also covers public-domain hymns: Ask asks for the sheet.
- Replies aren't streamed: they're one to four sentences, and it would need a
  server change.
- The service preview opens the service. Keys and order are changed there,
  not in the chat.
- A file or photo can't ask for a delete or merge; the person's own words
  must. The Quick model had deleted three services because a file said to.

**Measured** with `research/eval/ask` (21 requests on a library of 115 hymns
and invented songs, through the desktop tools, scored on the library after):

| Model | First run | After the delete rule | Cost of a run |
| --- | --- | --- | --- |
| Careful (Kimi K3.1 Pro) | 20 of 21 | 20 of 21 | $0.54 |
| Quick (Qwen 3.5) | 14 of 21 | 18 of 21 | $0.24 |

One run each, so a request or two either way is chance. Careful fixed 30
broken songs of 115 in 1 min 13 s, changed nothing else, and reported 30.
Two faults the second run showed, fixed after it and checked only on their
own requests:

- **Keys for three of a service's four songs took the fourth off**, on both
  models. The prompt now says to keep the rest (Careful then kept it 6 of 6),
  and the app questions such a change once, then asks the person. Quick no
  longer loses the song, but in 2 of 3 runs it stopped to ask instead of
  setting the keys.
- **Quick said "I removed it" having changed nothing.** The app sends such a
  reply back once, then says so under it. "Take the last one off" then worked
  3 of 4 times; the fourth took a song off the wrong service.

Quick also asks which song or service is meant where Careful works it out.

Follow-on design for the assistant in [ASSISTANT.md](ASSISTANT.md), agreed
with the maintainer in a design session. Everything here is agreed unless
marked **open**. Judge each piece against
[PRODUCT_PRINCIPLES.md](../PRODUCT_PRINCIPLES.md): the panel stays one simple
chat; the power is hidden behind it.

## 1. Chats kept forever, one thread

- **No sessions, no session list.** One continuous thread per person, kept
  forever, older turns loading as you scroll up, with day dividers. A step's
  link to something since deleted shows "deleted" instead of breaking.
- **Stored per turn:** what was said (and attachment thumbnails), the reply,
  the steps (links + undo records), and the full tool calls (for undo and
  checking, not for context).
- **Context sent each turn**, in order:
  1. core prompt, 2. memories (section 3), 3. where the person is,
  4. the last N turns chosen by a token budget (about 6–8k), with only the
     words and the step lines ("Made Sunday 6 Dec · set 3 keys"), never old
     tool output,
  5. time gaps written in ("— 4 days later —") so last week's "change it to
     A" isn't read as today's.
- **`search_history(query)` tool** for anything older (SQLite full-text
  search on the desktop). The prompt should prefer reading the library first
  ("like we did at Easter" → read the Easter service) and history second.
  No search box in the panel: asking Ask is the search.
- **Decided (2026-12-14): each device only.** A person's thread doesn't
  follow them between laptop and web, and nothing pastoral is kept on the
  server. The desktop keeps one thread per library (IndexedDB in the app's
  web view); the web app one per person per organization in that browser.
  Both stay on sign-out; "Delete all my data" removes them.
- **Built:** `src/assistant/thread.ts` (turns, notes, the history sent:
  about 28,000 characters of recent turns, words and step lines only, with
  "— 4 days later —" gaps) and `search_history`, run in the app.

## 2. Undo, per request

- Each request is one undo group. Recorded in the **shared tool layer**
  (`Library::call` on the desktop, the server's tools on the web), so Claude
  through MCP gets it too.
- Before each write, save the item as it was (song or service row as JSON).
  Undo restores it; a create is undone by deleting, a delete by recreating
  with the same id.
- If the person edited an item since, skip it and say so: "Sunday 6 Dec has
  changed since, so I left it; the rest is undone."
- Imports: remove the new songs; restore songs whose chords were replaced.
- With undo in place, single deletes no longer need the confirmation tap.
  Keep it for bulk deletes.
- **Built (2026-12-14):** the desktop's `Library::call_undoable` and
  `Library::undo` (`src-tauri/src/mcp/tools/undo.rs`) snapshot songs and
  services as sync records before and after each change; the server's
  `Tools.callUndoable` / `Tools.undo` record each push's record and number.
  Both hand the records to the app, which keeps them with the request
  ("Undo these changes" under its steps) and hands them back. Changed since
  means a different record (desktop) or number (server). Not yet: deletes
  and merges (a deleted record can't come back through sync, so they keep
  their confirmation), imports, Claude over MCP (no undo tool yet), iPhone.

## 3. Memory that updates itself

- Tools: `remember(note, scope: organization | me)` and `forget(id)`. Notes
  go in every prompt within a budget (about 40 notes / 1.5k tokens); over
  budget, a cheap consolidation call merges them. A note that contradicts an
  older one updates it rather than adding another.
- **Remember:** how this church does things (service naming, a leader's
  keys, the usual shape of a service, recurring items). Corrections ("no, we
  always…") are the strongest signal.
- **Never remember:** anything about congregants (prayer requests, health,
  children), lyrics, one-off requests.
- **Learn from what people change afterwards:** when someone edits or undoes
  what Ask did, put that in the next turn's context ("after you set Amazing
  Grace to G, they changed it to A").
- **UI:** the list lives in Settings › Ask, with delete. Saving shows as a
  quiet step line ("Remembered: Sarah leads Goodness of God in Ab") so it's
  never secret.
- Privacy page: this is the first thing Ask keeps; it currently says "we
  don't keep what you asked". Update it in the same change. **Done
  2026-12-14**, with a terms line that Ask can make mistakes.
- **Built (2026-12-14):** `remember` / `forget` run in the app; 40 notes of
  up to 150 characters; "What Ask remembers" under Account (desktop and
  web) with a delete for each; "Remembered: …" as a step line.

## 4. Long tasks (kept simple)

No background workers, no batches or checkpoints for now. Just:

- **A persisted plan.** The model calls `plan(steps)` / updates it; the plan
  is kept in the thread and shown as a progress line ("Checking songs: 120 of
  311"). "Carry on" picks up from it.
- **Owning its limits.** The final report gives exact counts: checked,
  changed, skipped (and why), not reached. Anything unclear is listed for the
  person, not guessed. Stop cleanly before the round, time or **daily AI
  allowance** limit (the allowance is the first wall a whole-library task
  hits), never mid-write, and say what's left.
- **Compaction.** Tool output older than the current turn becomes one-line
  summaries. If one request still overflows, a model summary of progress is
  safe because the plan is the source of truth.
- **Stress tests** worth passing before calling it done: a large test library
  (public-domain hymns, invented songs, deliberately garbled imports) and the
  requests people will really try ("fix every song", "find all duplicates",
  "plan all of Advent", "import 200 PDFs"). Check nothing outside the task
  changed, every change can be undone, it stopped within budget, and its
  reported counts match the actual library diff (honesty check).
- Plain-code checks help a lot: a `library_report` tool (songs without
  chords, without a key, near-duplicate titles, slide orders that repeat
  sections) means the model only judges the songs that need it.

## 5. Help from the docs

A `help(question)` tool (or `guide(topic)`) over the app's own help text, so
"how do I get the band screen on my iPad" gets a real answer. The same
mechanism can load Ask's own task rules on demand (handwritten lists, import
cleanup, song format) to keep the core prompt lean for the open models.
It reads the same articles as the website (`src/help/ask.ts`), and says which
device the steps are for when it isn't the one the person is on.

## 6. Lyrics: fix from the source, never from memory

Claude's guard has blocked legitimate fixes to garbled PDF imports through
MCP. Ask must allow those while never writing a song from memory.

- **Why it trips:** `update_song` takes the whole `body_text`, so fixing one
  word means writing out the whole song.
- **The current in-app prompt forbids the fix** ("never retype… say so
  instead and let the person fix it"). Replace with: "Fixing words to match
  the person's sheet, photo or typed text is expected; do it. Never add words
  from memory."
- **Small edits:** add `edit_song_text(song_id, edits: [{find, replace}])`
  and small structural operations (relabel a section, join hyphen-split
  words, split or merge slides).
- **Keep the source:** save the text extracted from each imported sheet with
  the song (the import doesn't keep it today) and add `get_source_text`.
- **Check provenance in code, not in the model:** words an edit adds must
  appear (fuzzily) in the source text, what the person typed, an attached
  photo of their sheet, or the song's existing text. Otherwise don't apply
  it; say "I couldn't find 'X' on your sheet. Type the line and I'll put it
  in." Same check on `create_song`.

## 7. Smaller agreed points

- **Camera** straight from Ask on phones (photographing the planning
  whiteboard); also PDF bulletins and pasting an email.
- **Voice:** push-to-talk only; no full voice conversation.
- **Panel feel:** stream the reply; a working line that names what it's doing
  ("Looking up 6 songs…"); key colours (KeyBadge); **suggestion chips based on
  where you are** instead of an empty box.
- **Components in the chat**, as tools that run in the app and wait for a
  tap: a choice card when a match is unclear, a service preview (tap a key to
  change it, drag to reorder), a drop zone for missing sheets, before/after
  for song edits.
- **Uploads** become library objects (songs, lead sheets) or are thrown away
  after use. No "Ask's files" area.
- **Scheduled tasks:** not now. Friday-style warnings ("2 songs without
  chords") are plain-code checks shown as chips; the model runs only on a tap.
- **What comes next:** the first chip follows the last request (is the service
  it made ready, fix what a check found), for three hours. The chat shows a
  chip's label; the model gets its whole request.
- **Suggested songs** (`suggest_songs`) are rows with a plus button. The tap
  adds the song from this device, without the model, and has its own Undo.
- **Model picker:** removed (2026-12-22). Everyone gets the careful model
  (Kimi K3.1 Pro): it got more of the bench right, and choosing a model isn't
  a planner's job.
- **Keep our own loop** (no agent framework). If streaming and in-chat
  components get painful, borrow the Vercel AI SDK's message format and UI
  pieces, not its agent layer (check its licence first).
- **Measure:** a set of about 20 real requests (handwritten lists, messy
  imports) scored on the resulting library, as the engine is scored.

## Safety notes

- Never give Ask web fetching, or sending messages or email without a
  confirmation: private data plus untrusted content plus a way out is the
  dangerous mix.
- Library content stays framed as data, not instructions (already in the
  prompt).
- Terms: one line that the assistant can make mistakes and CCLI licensing
  stays the church's responsibility.
