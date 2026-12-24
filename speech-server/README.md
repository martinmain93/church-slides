# Speech server

Live speech for computers without Apple silicon: the Mac's streaming
Qwen3-ASR engine (`sidecar/auto_presenter/asr/qwen_backend.py`) and the
Qwen next-line check, on an NVIDIA GPU rented from Modal, behind a
websocket. The app streams the service's audio in and gets words and
next-line phones back (`asr/remote_backend.py`), with Whisper on the
computer standing in whenever the server is away. It also scores the score
follower's spans with Whisper small.en (`follower/scorer.py`), for computers
that can't score themselves.

Design and plan: `docs/roadmap/HOSTED_SPEECH.md`. Measurements:
`docs/research/HOSTED_SPEECH_GPU.md` (0.243 wrong-slide against 0.295 for
Whisper on the processor).

| File | |
|---|---|
| `app.py` | The Modal app: image, GPUs, scaling |
| `server.py` | The websocket (FastAPI), runs anywhere |
| `practice.py` | Following one person practising, `/practice`: an engine process for each |
| `recorder.py` | Recordings of our own practices (below) |
| `tokens.py` | Speech tokens: minting and checking |
| `serve_local.py` | The server on a Mac's GPU, for checking the protocol |
| `requirements.txt` | The image's packages, pinned |
| `warm/` | Public-domain audio the build compiles the GPU kernels with |
| `tests/` | The websocket with a fake engine |

## Deploy

```sh
scripts/deploy_speech.sh staging
scripts/deploy_speech.sh production     # clean tree, pushed commit
```

The image copies `sidecar/auto_presenter` in at build, so a deploy is tied
to one commit; `/health` reports it as `build`. Each build compiles GPU
kernels on an L4 and an A10 (about 5 minutes when the engine changed).

Each Modal environment needs, once:

```sh
modal environment create <env>
modal secret create --env <env> church-slides-speech SPEECH_TOKEN_SECRET=<random> \
    USAGE_URL=https://<church slides server>/internal/speech/usage
```

The Church Slides server for that environment holds the same secret, and
the workspace's Modal proxy token (Modal's aren't per environment), which
it relays streams with:

```sh
modal workspace proxy-tokens create --name speech-relay --json > <file>   # once; never print it
wrangler secret put MODAL_PROXY_KEY --env <env>      # and MODAL_PROXY_SECRET
```

Staging and production only answer requests carrying it
(`requires_proxy_auth`): a request starts a GPU, so nothing else may reach
them. The app connects to the Church Slides server's `/speech/stream`, which
checks the token, the person and the organization's open streams first
(`src/speech.ts` there). Research (`main`) is reached directly.

## GPU sharing

Up to 4 streams share a GPU (`max_inputs` in `app.py`), and a container
scales down 5 minutes after its last stream closes.

- Every stream's next-line check goes through one batched encoder
  (`next_line.BatchedQwenEncoder`): the windows that arrive within 30 ms
  are encoded together. `SPEECH_BATCH_PHONES=0` encodes one window at a
  time, as before.
- Transcription and scoring take turns under one GPU lock.
  `AUTO_PRESENTER_GPU_LOCK=0` is a trial: no lock, and each thread runs on
  its own MLX stream. Measured 2026-12-18: no faster at 4 streams, so it
  stays off (`docs/research/HOSTED_SPEECH_GPU.md`).

## Test

```sh
cd sidecar && uv run --with fastapi==0.165.0 --with httpx==0.28.1 --with uvicorn==0.54.0 python -m pytest ../speech-server/tests -q
```

## Protocol (version 0)

`GET /health` → `{"ok": true, "load_s", "gpu", "build"}`.

Adding a message kind is backwards compatible: each side ignores kinds it
doesn't know, and `ready` says what the server offers.

`wss://<host>/stream`, with the token in `Authorization: Bearer <token>`
(or `X-Speech-Token`, as the Church Slides server relays it), never in the
URL, which ends up in access logs. A missing, forged or expired token is
refused before the websocket opens (HTTP 403).

Tokens are `<payload>.<signature>`, both base64url without padding. The
payload is JSON `{"exp": <unix seconds>, "org": "<organization id>"}`; the
signature is HMAC-SHA256 of the payload text with the shared secret
(`tokens.py`).

| Direction | Message |
|---|---|
| server → client | `{"type": "ready", "load_s", "gpu", "build", "scores": <bool>}` once connected |
| client → server | `{"type": "start", "t0": <audio seconds of the first sample>, "phones": <bool>}` |
| client → server | binary: 16 kHz mono int16 little-endian PCM, contiguous from `t0` |
| server → client | `{"type": "words", "final": bool, "segment_id": int, "ends_segment": bool, "pass_s": float, "words": [[text, t_start, t_end, confidence], …]}` |
| server → client | `{"type": "phones", "t_end": <audio s>, "shape": [frames, phones], "logits": <base64 float16>, "ms": <server ms>}` every 0.25 s of audio, when `phones` was asked for |
| server → client | `{"type": "alive", "t": <audio s received up to>, "done": <audio s the engine has taken in>}` every second while audio arrives |
| client → server | `{"type": "score", "id": int, "add": [<span text>, …], "spans": [<index>, …], "place_among": int \| null, "t_end": <audio s>}`: score spans against the stream's own audio, the 6 s before `t_end`. Each span's text is sent once per stream (`add`, up to 4000 in all, 200 characters each) and then named by its index; up to 1000 a request. With `"audio": <base64 int16>` (up to 8 s) in place of `t_end`, that audio is scored instead (the opening-line watch's priors) |
| server → client | `{"type": "scores", "id", "t_end", "scores": [mean log-probability per span], "best": <index into spans>, "place_s": <when the best span's last word started, s from the window's start>, "ms": <server ms>}`, or `{"type": "scores", "id", "error": "busy" \| "no audio" \| "no scorer" \| "failed"}`. One request at a time per stream; one sent while another runs, or once scoring has used half the stream's audio length in GPU time, is answered `busy` |
| client → server | `{"type": "end"}`: flush the last words and close |

Word times are on the audio clock the client set with `t0`. The app drops a
stream that says nothing for 3 s, whose `alive` stays more than 3 s behind
what it has sent for 2 s (a stalled link, an uplink slower than the audio's
260 kbit/s), or whose engine (`done`) is 8 s behind (a step hung or
failing), and its own engine listens meanwhile. Frames the app dropped on
the way are sent as silence, so the server's clock stays the room's.

The server closes a stream:

| Code | When |
|---|---|
| 1000 | after `end`, or no audio for 60 s |
| 1008 | no `start` within 10 s, a second `start`, a `t0` that isn't a finite clock, audio that isn't 16-bit or is over 1 s a message, audio arriving faster than 1.5× real time, the engine 10 s behind, or a `score` request outside the limits above |
| 1011 | the engine failed (the app falls back at once rather than wait on a silent socket) |
| 4402 | the Church Slides server said stop (below) |

Audio is counted from the samples received, whatever `t0` says, and the
last report is sent however the stream ends.

A stream the Church Slides server says to stop (the person no longer runs
services there, or today's use is well past the allowance) is closed with
code 4402, and that person's new streams of the same kind (a service, or a
practice) are refused (HTTP 403) on that container for 15 minutes; other containers learn at their first
report. The app doesn't retry that token, and its own engine takes over.

## Practice

`wss://<host>/practice` follows one person playing at home and says where
their chart should be (`docs/roadmap/PRACTICE_LISTENING.md`). Its token has
`"kind": "practice"`; any other is refused, and so is someone whose practice
has been told to stop.

Each listener gets an engine process of their own
(`python -m auto_presenter.listener`), which hears through this server's own
`/stream`: the audio is transcribed, scored and reported there, like any
other stream, with `"kind": "practice"` in the reports. The process gets no
secrets, and its log leaves out the words sung. `/practice` reports the time
it was held itself (`wall_seconds`, as stream `practice-<listener>`), since a
listener that sends no sound opens no `/stream`; its `/stream` reports the
sound, and no time. A stop is for that person's practice only: their services
and everyone else's practice still connect.

| Direction | Message |
|---|---|
| client → server | `{"type": "start", "songs": [{"title", "slides": [[<word>, …], …], "sections": ["verse:1", …], "chords": [<24 counts>]}, …], "at": [<song>, <slide>], "shows_recorded": true}` within 10 s. `shows_recorded`: this app says so on screen when it's recorded (below) |
| server → client | `{"type": "listening"}`: send audio from now on |
| client → server | binary: 16 kHz mono int16 little-endian PCM |
| server → client | `{"type": "track", "item", "word", "rate", "correction", "settle", "limit", "jump", "confidence"}` every second or so while singing is heard: where the singing is and how fast it's moving, as `FlowTrack` in `src/lib/presentation/flow.ts` reads it |
| server → client | `{"type": "at", "item", "slide"}` when the slide being sung changes |
| server → client | `{"type": "words", "on"}`: words are being heard, or none have been for 3 seconds (and the time one takes to be heard). The place in the song stands either way |
| server → client | `{"type": "key", "item", "shift"}`: the key being played, 0 to 11 semitones up from the song's `chords`. Only once it's sure, and again if it changes |
| client → server | `{"type": "here", "item", "slide"}`: the person opened another song by hand |
| server → client | `{"type": "recorded"}` just before `listening`, so before any sound is kept: this practice is being recorded (below). The app says so on screen |
| client → server | `{"type":"log","events":[{…}, …]}`: what the app did (scrolls, taps), up to 20,000 characters, about once a second. Only after `recorded`; ignored otherwise. It must begin exactly so |
| client → server | `{"type": "end"}` |

`chords` is optional: how often the song's chart writes each chord, in the
chart's own key (root × 2 counted from C, and 1 more for a minor). Without it
there's no `key` message. A song's own lift into its last chorus is reported
like any other key: the app decides what to offer (`src/lib/practice/useListen.ts`).

| Code | When |
|---|---|
| 1000 | after `end` |
| 1008 | a `start` that isn't one, audio that isn't (as for `/stream`), or far more than 40 messages a second |
| 1011 | the engine stopped: worth connecting again |
| 1013 | the Church Slides server: this person's own last ones are still being let go of. Worth connecting again |
| 4401, 4402 | refused, as for `/stream` |
| 4408 | three hours: someone left it on |
| 4410 | no sound sent for 60 s (other messages don't count), or nothing louder than a quiet room for five minutes |
| 4429 | the Church Slides server: the organization's places are taken. Reason `practising somewhere else`: their newer connection took this one's |

### Recording our own practices

A practice is kept only when its token says `"rec": true` and its `start`
says `"shows_recorded": true` (both exactly). The Church Slides server signs
the first for the accounts listed in its `DEV_RECORDING_EMAILS`, and never
for a service; nothing in the messages can ask for it. The second keeps an
app from before this, which can't show "Recorded", from being recorded.

**Only the developers' own accounts go on that list, never a tester's or an
organization's, without changing the privacy page first**: it says Listen's
sound isn't kept.

`recorder.py` keeps the sound, the songs, every message, the app's own `log`
events and the engine's trace in a folder for each connection, on the Modal
Volume `church-slides-practice-recordings` of that environment (`meta.json`
holds ids, never an email). A failing disk ends the recording, not the
practice, and one that can't begin is never announced or kept. Those over 30
days old are deleted once a day (`expire_recordings`), and as a recording starts;
the job fails if any is left. **An older build has no such job**: before going
back to one, delete the recordings (`list` marks those past their time). Copies
fetched to a computer are yours to delete. Only the web app sends `log` events;
an iPhone's recording has none.

```sh
scripts/practice_recordings.py production list
scripts/practice_recordings.py production get --latest    # audio.wav, recording.json
scripts/practice_recordings.py show <folder>
scripts/practice_recordings.py production delete <name>
```

They hold real songs and voices: never put one in this repository.
`PRACTICE_RECORDINGS_DIR=<folder>` does the same for `serve_local.py`, with
a token minted with `rec=True`.

The engine processes reach `/stream` through a loopback port of their own
(`Beside`), since on Modal the app has no address on its own computer. The
image needs the chord model on the deploying computer
(`scripts/setup_chord_model.py`).

## Usage reports

Every 60 s and when a stream closes, the server posts that stream's totals
to `USAGE_URL` (the Church Slides server's `/internal/speech/usage`):

```json
{"stream": "<id>", "org": "...", "user": "...", "audio_seconds": 600.0,
 "wall_seconds": 610.2, "gpu_seconds": 118.4, "gpu": "NVIDIA L4, 8.9",
 "build": "...", "final": false}
```

signed in `X-Speech-Signature` (HMAC-SHA256 of the body, base64url, with
the shared secret). `gpu_seconds` is the time the stream's steps and checks
held the GPU. The answer is `{"continue": bool}`. When the server can't be
reached or fails (a timeout, a 5xx), the stream goes on and the next report
carries the totals; a report it refuses (400 or 401) stops the stream.

## What it keeps

Nothing, but for our own practices (above). It holds a stream's last 8 s of audio and the span texts it was
sent (song words) only while the stream is open. It logs connections
(organization id, duration, seconds of audio, GPU seconds, scoring
included), timings and failures, never words, songs or audio, and
reports the same counts to the Church Slides server. Modal sees the
Church Slides server's address, not the church's.

## Failures

- **Steps failing 8 in a row** (a GPU kernel that won't load): the process
  exits, so Modal replaces the container. A server that answers without
  words would keep the app off its fallback.
- **No GPU free:** Modal takes the next type in `GPUS`, then waits; the app
  uses Whisper meanwhile.
