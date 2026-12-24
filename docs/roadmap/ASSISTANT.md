# The assistant: AI in the app and on the web

Status: **built** (2026-12-02), as proposed, with these decisions: one Ask
for both apps; done straight away except deletes; a stronger model than
`gpt-oss-120b`, run by DeepInfra through the organization's allowance (the
default, and one other chosen per device in Account); a microphone as well
as typing; a photo of a song list and song files handed to it; and **charting chords by
voice removed** (it rarely charted well; anything like it builds on Ask).
This covers "Next up" items 2 (AI on the web) and 4 (an assistant in the
app) together, because they turn out to be one thing.

## The problem

AI that helps plan a service exists today, in three places, each reached in
its own way:

| Where | What it does | How |
| --- | --- | --- |
| Claude, ChatGPT (outside the app) | Builds services, finds and edits songs, sets keys | MCP: the desktop's tools (`src-tauri/src/mcp/tools.rs`) or the server's (`church-slides-server/src/mcp/tools.ts`, same names and arguments) |
| Spoken requests, live (slides computer) | "Go to the chorus", "show John 3:16" | The AI engine (Python), the organization's allowance through the server's AI gateway |
| Song editor's Voice button (slides computer) | Charts chords from speech | The AI engine (Python), Groq. Removed with this work |

The web app has none of it. A person in the app who wants "next Sunday's
service, from last week's, with Amazing Grace in G" has to open Claude.

## The proposal

**One assistant, the same in both apps.** An **Ask** button in the sidebar
(and the phone's tab bar) opens a panel. You type, or tap the microphone and
say, what you want. It does it and says what it did, with a link to each
service or song it touched.

- **Its actions are the MCP tools, not a new set.** On the slides computer
  it uses the desktop's own tools, on the library that's open (it works with
  a personal library too). On the web it uses the server's tools, on the
  organization's library. Claude outside the app and Ask inside it can do
  exactly the same things, and a fix to a tool fixes both.
- **It knows where you are.** Asked from a service or a song, "this
  service" and "this song" mean that one.
- **It asks before deleting.** A tool marked destructive (delete a song, a
  service) waits for a tap on "Delete" in the panel. Everything else is
  done straight away, as the MCP tools already allow.
- **Who sees it:** people who plan services (owner, admin, operator, set
  leader) in an organization whose plan has `agent`. On the slides computer,
  those who run services (the app keeps the AI key for them). Without it
  there's no Ask button, rather than a button that fails.
- **The model:** an open model DeepInfra runs, through the organization's
  AI gateway (`POST /ai/v1/chat/completions` with feature `agent`), metered
  apart from spoken requests. Speech is transcribed by the same gateway.
- **Photos and song files** (2026-12-02): a photo of a handwritten list
  goes to the model; song files are imported by the app's own importer
  (the Import button's default choices) and the model gets a report of what
  came in, to check and fix. Ask never looks through the computer: the
  desktop's `find_song_files` and `import_song_files` are left out of its
  tools. `get_song` and `find_songs` say which keys a song was played in
  lately (`recent_services`), for suggesting one.

### What it can't do (yet)

- **Chords.** The tools edit words, order and keys, not chord placements.
- **Running the live service** ("next slide") stays with the slides
  computer's spoken requests: they need the room's audio and the presenter.
- **Bible text on the web:** Ask can add "John 3:16-18" to a service by
  reference; the slides computer fills in the verses, as today.
- **Files:** `find_song_files` and `import_song_files` exist only on the
  slides computer.

## How it's built

1. **The server** (church-slides-server):
   - The AI gateway answers browsers (CORS on `/ai/v1/*`; a key, not a
     cookie, so any origin is safe, as the band API already does).
   - `GET /v1/orgs/{id}/assistant/tools` and `POST …/assistant/call`: the
     MCP tools for the app's own sign-in (an app token isn't an MCP token).
     The audit log names "Church Slides assistant". Same role checks.
2. **The desktop** (Rust): two commands, `assistant_tools` (the specs) and
   `assistant_call` (the same `Library::call` the MCP server uses), and
   `assistant_key` (the AI key the app already keeps for the engine).
3. **Shared** (`src/assistant/`): the conversation loop (send, run the
   tools it asks for, repeat, at most a few rounds), the panel, and the
   microphone. Each app hands it its tools and key (`AssistantProvider`),
   so the panel and loop exist once.
4. **Privacy page:** typed requests and the library details the assistant
   reads go through our server to DeepInfra.

## As built

- **Shared** (`src/assistant/`): `conversation.ts` (the loop, OpenAI-style
  chat with tools against the gateway), `attachments.ts` (photos, imports), `Assistant.tsx` (provider, panel,
  Ask button, model setting), `mic.ts`, `models.ts`, `backend.ts`.
- **Web** (`src/web/assistant.ts`): the server's tools and the AI key; Ask
  is a tab between Songs and Account.
- **Desktop** (`src/lib/desktopAssistant.ts`, `src-tauri/src/assistant.rs`):
  the app's own tools in-process; Ask is in the sidebar and in a service's
  header. Hidden while a service is presented.
- **Server** (church-slides-server): `/ai/v1/messages` with CORS,
  `/v1/orgs/{id}/assistant/{tools,call}`, the `agent` feature on the pilot
  plan (`AGENT_DAILY_*`), the models' prices in the usage ledger; needs
  `DEEPINFRA_API_KEY`.
- **Live from the web** stays out, but nothing here assumes the web can't
  present: the assistant takes its tools and "where you are" from the app.

## Tried on real services (2026-12-02)

Three real weeks, on the desktop and the web, against a copy of the
church's library (370 songs, its services up to Nov 15) and DeepInfra:
Dec 6 from a phone photo of the handwritten list then that week's PDFs;
Nov 29 as a typed list with no keys plus 6 PDFs; Nov 22 with informal
titles and a two-column medley sheet.

- **Models:** Kimi K3.1 Pro made each service unprompted, in order, with
  keys from past services, and said what was missing. Qwen 3.5 read the
  photo less well (took a line above the heading and a theme note for
  songs) and stopped to ask instead of building. Kimi is the default.
  DeepSeek V4 Pro can't read photos. Kimi rounds take 5 to 150 s; a whole
  week with imports took 1 to 5 minutes.
- **Fixed from the runs:** files picked from the picker were dropped (the
  list was read after the picker was cleared); Ask didn't appear until 10
  minutes after signing in; reasoning used up a 4k answer; it reworded a
  lyric from memory ("that cross" to "the cross"); the importer matched a
  sheet to the wrong one of three songs called "Joy to the World" (now by
  words); past keys were the chart's current key, not the one played
  (now "as written" when a service kept none); the server's tools couldn't
  set a service's date, and its records didn't carry it.
- **Importer, fixed after (2026-12-02):** a two-column sheet whose title
  sits over both columns now splits (Refiner's Fire + Agnes Dei: 2 slides to
  7); a medley sheet with a title-sized name per song is titled by them and
  gets a part each, in the key it opens in (Wait for the Lord / My Peace:
  Em); a sheet whose words and chords are drawn as pictures (SongSelect lead
  sheets from some printers: In Christ Alone and 22 others in the church's
  folder) is reported as such, saying to download the chord sheet, instead
  of becoming a one-slide song. Checked over all 644 PDFs in the church's
  Song sheets folder (`scripts/check_pdf_import.ts`): besides these, only
  better splits (Seasons, In the River); keys of sheets that print theirs
  unchanged (371 of 400 right, as before).
- **Importer, fixed after (2026-12-03):** a sheet in two columns that then
  runs full width (Reason: verses and choruses side by side, the bridge
  across the page) reads in order, cut at the paragraph break above the
  full-width part, and only where every line has a real gutter (not a gap
  between words) and each column has several lines; 10 sheets in the
  folder read better (Reason, Fight My Battles, O Come O Come Emmanuel…),
  none worse except
  one centred byline now read as a lyric line (Did You Feel the Mountains
  Tremble). A byline's "A" and "I" stay words ("A little hint of…"), and a
  key printed after the names is read as the key.
- **Duplicates:** Ask can merge two copies of a song (`merge_songs`, on the
  desktop and the server): services switch to the kept song with their
  keys, and chords, lead sheets and credits move over where it has none. It
  asks first, like a delete.
- **Review round (2026-12-03), fixed:** the server's merge is one push
  and checks the role first; Stop part way keeps the steps already done in
  the history; a set leader's Ask-only key isn't used by the engine; desktop
  Ask checks the person's role in an organization's library like the
  server does; a photo counts as about 1,500 tokens against the allowance,
  not its bytes; the "+" in the service search adds once on a double click
  and stays in view on long titles; old search results dim while new ones
  load; Ask names each step as it works ("Looking up songs…"), uses a name
  the person gives, makes a new service when asked for a new one, says when
  it changed a song other services use, and asks for missing sheets to be
  dropped on it; the model choice read Careful or Quick
  (removed 2026-12-22: always Careful).
- **Noticed, left:** learned timings (the engine's own store) aren't moved
  by a merge; letters lost to fi/fl ligatures in some PDFs ("fnished");
  two songs with one title look alike in the search; the network popover
  opens by itself when another operator is on the network.
- **Still open:** Ask fixing a song's words rewrites the whole body, which
  can drop chords on a melisma line; the fix is small edits checked against
  the source (ASSISTANT_NEXT.md section 6).


## Speed (2026-12-03)

"Tell me about this week's setlist" took 17-20 s on the web. Our tools took
milliseconds; the time was the model thinking before each of three answers
(list the services, open one, write the reply).

- **Thinking turned down.** Kimi K3.1 on one short reply: 26 s as it was,
  3.9 s with `reasoning_effort: "low"`, 1.5 s with none. Qwen ignores "low"
  (2,000 thinking tokens, 33 s) and took 2.0 s with none. Careful (Kimi) now
  thinks "low", Quick (Qwen) not at all (`models.ts`); the gateway passes the
  setting on from a known list only.
- **The coming services go with each request** (id, date, name, up to four),
  so "this week's" doesn't need a trip to list them.

Same question, same model, end to end on the web: 20.5 s before, 6.8 s after
(two trips, same answer). "Make a service for Sunday 27 Dec from last week's,
but swap Greatness for Living Hope and put Agnus Dei in A": done right in 11 s.
Not yet re-checked at low thinking: reading a photo of a handwritten list, the
reason Kimi is the default. Answers vary several seconds run to run.

Next, if needed: stream the reply as it's written (the gateway refuses
streaming today), so the words start appearing while the model finishes.
