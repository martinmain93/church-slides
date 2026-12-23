# Hosted live speech for computers without Apple silicon

Status: **prototype measured, moving to production** (2026-11-27).

On Apple silicon, live AI hears the room with Qwen3-ASR on the computer's
GPU. Other computers (Windows, Intel Macs) run Whisper small.en on the
processor, which is clearly behind (0.295 wrong-slide on the real-time gate).
So these computers get the Mac's own engine, run for them on a rented GPU.

The prototype is measured in `docs/research/HOSTED_SPEECH_GPU.md`:

| Speech | Wrong-slide | Perceived |
|---|---|---|
| Whisper small.en on the processor (today) | 0.295 | 0.182 |
| **Qwen on our speech server, check on the server** | **0.243** | **0.144** |
| The Mac's own Qwen | 0.249 | 0.174 |

That's better on all 9 church recordings. DeepInfra (per call, 0.352) is
dropped.

## User story

> As the operator at a church whose plan includes hosted AI, running Church
> Slides on a Windows laptop, I start the service and the AI follows the
> songs as well as it would on a Mac. The first time, the app tells me in
> one screen that the service's audio will be sent online to be turned into
> words, and I agree once. If the internet drops, the slides keep going as
> best they can, and the AI picks up again by itself when it's back.

## Who gets it

- **Computers without Apple silicon**, signed in to an organization whose
  plan includes hosted speech: asked once (below).
- **Apple silicon too, as a choice** (2026-11-28): Settings → AI → Listen
  online, off by default and never asked, since the Mac follows songs as
  well on its own. Online, the Mac's Qwen engine stands in whenever the
  server is away, and the follower still scores with the Mac's Whisper.
  Not yet measured with the server answering: the 2026-11-28 run (6
  public LibriVox goldens) never reached it, since staging's relay closed
  every connection with 1011 "speech server unavailable", most likely as
  the Modal credits ran out. Its 0.393 wrong-slide (perceived 0.324)
  measured the Mac standing in, against 0.318 (0.136) with Listen online
  off, and found two faults, both fixed (2026-11-30):
  - **The stand-in missed the opening line.** The computer's own engine
    took over 3 s after the start, on new audio only, so the first slide
    waited 22-89 s. It now gets the audio the server never answered (back
    to its last word, at most 10 s; `BACKFILL_S`). This applies on Windows
    and Intel too.
  - **No next-line check while the Mac stood in:** the check only took the
    server's phones. A Mac with the Qwen phone model now runs it on its
    own audio while standing in.

  Real time, server unreachable, same 6 goldens (mains power): 0.313
  wrong-slide (perceived 0.132) against 0.317 (0.131) with Listen online
  off. Before the fixes: 0.399 (0.322).
- **The server decides the plan,** never the app (CONTRIBUTING.md,
  principle 5). No speech in the key answer means "not for this
  organization", and the app quietly uses the processor path, with no
  upgrade prompt.
- **Pilot:** free for every organization, with the daily allowance the AI
  gateway already has (6 hours of audio).
- **Off until the operator agrees.** Once they have, hosted is what live AI
  uses on these computers. Settings → AI can turn it off; the setting shows
  only while the plan has speech.

## The one-time screen

Shown once, on a screen that isn't a service (never in front of the room),
when this computer would use Whisper, the AI is switched on and able to run
here, and the plan has speech; never again once answered. Other first-run
questions wait while it's up.

> **Let the AI listen online?**
> The AI follows songs better online on this computer. While the AI is on,
> the service's audio is sent to our speech server to be turned into words.
> Nothing is kept.
> [Keep it on this computer] [Use online]

Either answer can be changed later in Settings → AI.

## How it works

```
app ──sign-in──▶ api.churchslides.app  POST /v1/orgs/:id/ai/key
 │                 ◀── { key, base_url, …, speech: { url: wss://api…/speech, token, expires_at } }
 └─engine──wss /speech/stream, 0.1 s frames──▶ api.churchslides.app (token, role,
          plan and open streams checked) ──Modal proxy token──▶ speech server (GPU)
          ◀── words (Qwen3-ASR streaming), next-line phones every 0.25 s, "alive" every 1 s
          ──"score" every 2 s (the follower's lines, each sent once)──▶ ◀── "scores"
```

1. **One key answer.** The existing AI key (`hosted_ai.rs`, renewed every
   5 minutes, 15-minute life, role `run_live`) gains a `speech` field: the
   speech server's URL and a token for it. No second key flow.
2. **The token** is HMAC-signed with a secret the Worker and the speech
   server share, and carries the organization id and an expiry. The speech
   server checks it on connect and needs no database.
3. **Audio goes through the Church Slides server** (a `SpeechRelay` object
   per organization, which keeps nothing), because a request to the GPU
   starts one: only that server, with Modal's proxy token, can reach it
   (since 2026-11-28; it used to go straight to the GPU).
4. **The app's engine** uses `asr/remote_backend.py` with Whisper on the
   processor as the fallback, and the Qwen next-line check fed by the
   server's phones (`next_line.RemotePhones`, `qwen_tuning()`). Since
   2026-12-16 the score follower scores on the server too
   (`RemoteSpanScorer`, section 6); before that, computers without Apple
   silicon had no follower, and so no next-line check, which lives inside
   it.
5. **The protocol is public** (`docs/server-protocol/`, a new "Speech"
   section): another server could run its own speech server.

## When it fails

The service never stops, and nothing shows an error to the room. Built and
tested in the prototype:

1. **No answer for 3 s:** Whisper on the processor takes over silently. "No
   answer" is anything that stops words arriving: the link down, a stalled
   or too-slow uplink (the server's `alive` 3 s behind what was sent), a
   server gone quiet, or a stream refused. The app reconnects with backoff
   (doubling after any stream that lasts under 30 s), doesn't retry a token
   the server refused, and switches back once the server answers again.
2. **No processor path** (a computer too slow for it): the screen blanks,
   and the app retries with backoff, as for any absolute failure.
3. **A broken server** (steps failing) exits after 8 failures in a row, so
   Modal replaces it, rather than answering without words.

## Production plan

Decided 2026-11-27: the speech server lives in **this public repo**, and
runs in the **existing Modal workspace** with separate staging and
production environments.

### 1. Measure what's left (in progress)

- **GPU load with the check on:** done. 4 streams per GPU still hold
  (final words p50 1.7–1.8 s, phones 0.11 s late, a check 39 ms with 4 at
  once); beyond 4, Modal starts another container.
- **Talk-only false moves:** done, and fixed (below).
- **Lead time across a switch:** the lead follows the median delay of the
  last 200 words, so after a switch it may lag about a minute behind.

### 2. Speech server out of research (done 2026-11-27)

- **`speech-server/`** at the repo root: `app.py` (Modal), `server.py`
  (websocket), `tokens.py`, `serve_local.py`, tests (tokens, words, phones,
  the watchdog). The protocol is in its README.
- **Pinned:** every image package (`requirements.txt`), the models by
  revision, the phone model by SHA-256 from the app's own release, and
  public-domain warm-up audio in the repo. Nothing comes from this Mac.
- **Environments:** `staging` (live, checked end to end: WER 0.239, final
  words p50 1.69 s, every phone tick) and `production` in the existing
  workspace, each with its own token secret as a Modal Secret.
- **`scripts/deploy_speech.sh staging|production`:** production needs a
  clean tree at a pushed commit; it checks `/health` reports the build.
- **Logs:** connections (organization id, duration, seconds of audio),
  timings and failures, never words or audio.
- **Still yours:** a spend limit in Modal's dashboard.

### 3. Server (built 2026-11-27, merged and in production 2026-11-28)

- **Plans** (`pilot`: ai + speech; `free`: none), the plan an organization
  is on in D1, with room for billing (source, external reference, dates).
- **A usage ledger** per organization: one record per gateway call or
  speech stream (who, how much, provider and model or GPU, estimated cost;
  never content), daily sums, kept 400 days. `GET /v1/orgs/:id/usage` for
  owners and admins. Design: the server repo's `docs/PLANS_AND_USAGE.md`.
- **`/ai/key`** answers `features` and `speech: {url, token, expiresAt}`.
  The gateway tags calls by feature (`agent` reserved for the in-app
  assistant).
- **The speech server reports** each stream every 60 s and at close; the
  answer is a lease, so an organization off the plan or over its allowance
  is stopped (4402) and falls back to Whisper.

### 4. App (built 2026-11-27)

- `hosted_ai.rs` keeps `features` and `speech` beside the AI key; the
  engine reads the token fresh at each connect (`api_keys.hosted_speech`).
- `start_audio_session.online_speech`: the operator's answer, only where
  Whisper would listen. The engine streams to the speech server with
  Whisper standing in.
- The one-time "Listen online?" question (`OnlineSpeechPrompt`, held during
  a service), Settings → AI → Listen online, and "on this computer" on the
  AI pill while Whisper stands in (`pipeline_health.speech_online`).
- **Not covered yet:** computers too slow for Whisper on the processor
  (no fallback there, so they'd need the blank-and-retry path). The
  DeepInfra per-call backend (`asr_hosted`) was removed 2026-11-28; its
  numbers stay in `docs/research/HOSTED_SPEECH_DEEPINFRA.md`.

### False moves during talk (fixed 2026-11-27, 2d3d52d)

The talk-only bench on the hosted path made **4 false moves in 265 min**
(the Mac's path and the processor-only control: 0). All four were the score
follower's in-song advances, let through the plan gate. Two causes:

- **Common-word phrases released the follower's talk hold.** Its talk
  latch let go after 3 words in phrases that are also in the song, and
  "the same", "have a", "for all" are in most songs. Qwen hears talk
  more completely than Whisper does, so it met them more often. Now only a
  phrase with a content word releases the hold, or counts as the song's
  first line.
- **Meeting-room tone read as a band.** The 6 s harmony mean passes the
  bar on some talk (one meeting reads as a band 25–30% of the time), and a
  band makes the gate treat the room as not talking. The gate now needs
  the band held for 45 s (`BandPresence.sustained`). In the goldens, none
  of the 198 sung in-song moves needed the band for that exemption at
  under 45 s.

Measured in real time after the fix:

| | before | after |
|---|---|---|
| Hosted talk bench, the 3 recordings that moved (146 min) | 4 moves | **0** |
| Hosted sung gate (9 church goldens) | 0.243 | 0.240 |
| Mac MLX sung gate | 0.277 (2026-11-19) | 0.244 |

The other 5 talk recordings (120 min) made no moves before and the change
only holds more, so they weren't rerun. The Mac run was in Low Power Mode;
its "before" is on older code, so it shows no regression, not a gain.

### Released (2026-11-28, app 0.3.2)

- **App 0.3.2** (Mac and Windows) has Listen online, with the review fixes.
- **Speech server** `4d25d8f6` on production, behind Modal proxy auth;
  **server** main `20e4fb9` (the relay) on staging and production.
- **Checked on production:** a 90 s clip through `api.churchslides.app/speech`
  gave 303 words, final words 1.4 s after they were sung; both usage
  reports landed (200).
- **2026-12-23:** the engine's machine check was refusing live AI on Windows and
  Intel before Listen online was looked at, so it couldn't be turned on there.
  Fixed; still to be tried on a real one.
- **Not yet:** the in-app check on a Windows or Intel computer. The site's
  Windows download button still says 0.3.1 (Netlify refused the deploy:
  account credits used up); Windows apps update through the feed.

### Deployed (2026-11-28, before the review fixes)

- **Speech server** build `c514ad77` on Modal `production` and `staging`,
  with `USAGE_URL` pointing at each environment's server.
- **Server** `main` (0411d03) on production: migration 0007 (plans),
  `SPEECH_URL` and `SPEECH_TOKEN_SECRET` set, so `/ai/key` hands out speech.
- **Checked:** a 130 s stream for the production organization gave words
  and phones, and all 3 usage reports reached `api.churchslides.app`
  (200); the same on staging.
- **Not yet:** the app side (`hosted-speech`) isn't merged or released, so
  no installed app asks for speech yet. The in-app check on a Windows or
  Intel computer is still to do.

### Review fixes (2026-11-28)

Five reviewers (code, security, performance, UX, server) went through PR
#16, then again after the fixes. Most came from one choice: the app fell
back only when the socket closed.

| Probe (real sockets, fake server) | before | after |
|---|---|---|
| Link black-holed mid-song | no words for 85 s; Stop hung | Whisper in 3.1 s; ends on time |
| Uplink at 200 kbit/s (needs ~260) | words 26 s late after 69 s | stream dropped, lag capped near 3 s |
| Server accepts, then drops | 37 connects in 8 s, no Whisper | backoff; Whisper at once |
| 4402 stop | 52 connects a minute | 1; that token isn't retried |
| Stop with a busy side pass | 13 of 30 left a stream open | 0 of 30 |

Also fixed: the speech server counts audio from samples (a client set its
own clock before, and could switch off its metering), closes on bad or
flooding input and when its engine dies, and only the Church Slides
server's relay can reach the GPU (it checks the token, the person's role
and the organization's 3 streams first). A running stream is stopped only
when the person no longer runs services there, or well past the allowance.
The band's 45 s reading needs 45 s heard. Usage records are pruned daily.
The pill says "on this computer" in every state, the question waits for
the AI to be on, and an answer can't be lost to Settings.

**Mac sung gate after the band change** (9 church goldens, mains power):
0.260 against 0.244 before. One recording made the difference (0.336 →
0.513); rerun on the same code it scored 0.311, so that was run-to-run
noise, not the change (0.238 with the rerun counted instead).

**On staging, through the relay** (speech server and Worker from these
branches): a 90 s public-domain clip gave 293 words, final words 1.33 s
after they were sung, on a warm A10. The first, cold run lost one stream to
the held-audio burst reading as "behind", fixed since (`BEHIND_FOR_S`).

**Deploy order** (the new app needs the new speech server: the old one
reads the token from the URL and sends no `alive`): speech server, then the
Worker with `MODAL_PROXY_KEY`/`MODAL_PROXY_SECRET`, then the app release. A
Worker deploy drops every open stream, so production deploys go outside
service hours.

**Left open:** every new organization gets the pilot (speech included), so
the per-organization cap doesn't stop someone making many organizations;
`DEFAULT_PLAN=free` with pilots set by hand would. Tokens and reports share
one signing key (not exploitable). A stream asks for phones only when it
starts. The speech token's renewal follows the gateway key's expiry.

### 5. Privacy, terms and release

- **`site/privacy.html` changes meaning:** it says today that live audio
  never leaves the computer. Hosted speech sends it to a server we run (on
  Modal, in the United States), which turns it into words and keeps
  neither. Name Modal as a service provider. `site/terms.html`: check.
- CHANGELOG line; `docs/FEATURES.md`; move this file to `docs/done/`.
- Release with the server change first, so older apps simply see no
  `speech`.

### 6. The score follower on the server (built 2026-12-16)

Windows and Intel Macs listening online had words from the server but no
score follower: its span scorer runs on Apple silicon's GPU (MLX), and the
processor path (ONNX base.en) is offered only on Apple silicon. Without
the follower there's no next-line check either. The 0.243 above was
measured with the follower forced on, scoring on the Mac's processor, so
it isn't what these computers got.

**How.** The server already has the room's audio. Every 2 s the app sends
`"score"`: the follower's lines (each text once per stream, then by index)
and where its window ends on the audio clock. The server scores the last
6 s with Whisper small.en (the model Apple silicon uses) under the GPU lock
and answers `"scores"`. No answer within 1.5 s: that pass is skipped and
the follower goes on with words and chords. One request at a time per
stream: the app waits for a late answer before sending another. Scoring
may use at most half the stream's audio time in GPU time (lock wait not
counted). An older server's `ready` has no `"scores"`, so either side can
ship first. The server keeps 8 s of audio and the line texts while the
stream is open, nothing after (`site/privacy.html` updated).

**Measured** (real time, this M1 with `serve_local.py` sharing its GPU
between Qwen and scoring, 9 church goldens, no sheets, `--backend whisper
--tunable asr_remote=true`; work/score_follower_online/):

| Follower | Wrong-slide | Perceived | Anticipation | Dropped |
|---|---|---|---|---|
| Off (what Windows got) | 0.352 | 0.183 | -147 ms | 148 |
| **On the server** | **0.272** | **0.175** | +791 ms | 0 |
| On this Mac's processor (ONNX base.en) | 0.250 | 0.151 | +788 ms | 0 |

The app's engine went from 125% of a core (processor scorer) to 10%.
Answers came back 0.82 s after the window's end (median; p90 1.30 s); the
first version, before three fixes (one request at a time, the openings
watch not asking again after a skipped pass, the GPU budget counting held
time only), skipped a third of the passes on a 4-song set and measured
0.277. The gap to the processor scorer is most likely that lag, on a GPU
also running Qwen; a Modal L4 should answer faster.

**On Modal** (staging, A10, through the staging relay; 2026-12-16, 3 of
the goldens, about 25 minutes of GPU): answers 0.24-0.29 s after the
window's end (median; p90 0.30-0.37 s), against 0.82 s on the shared M1,
and almost no passes skipped (724 scored, against 735 on the processor).

| Same 3 goldens | Wrong-slide |
|---|---|
| Follower off | 0.369 |
| On the server, M1 | 0.232 |
| **On the server, Modal** | **0.199** |
| On this Mac's processor | 0.164 |

So the M1's lag explained part of the gap, not all of it; 3 recordings is
a small sample. The image (mlx-whisper 0.4.3 without torch) builds and
loads in 8.4 s.

**Load check (2026-12-17).** Four recordings started at once from one
organization. The relay lets an organization have 3 live streams
(`MAX_STREAMS_PER_ORG`), so the fourth was refused with a 429 and ran with
no server at all (0.528). The other three shared one A10:

| Recording | Answer lag alone (median / p90) | With 3 streams | Wrong-slide alone | With 3 |
|---|---|---|---|---|
| 115044 | 0.29 / 0.37 s | 0.37 / 0.69 s | 0.202 | 0.161 |
| 214054 | 0.24 / 0.30 s | 0.27 / 0.69 s | 0.178 | 0.206 |
| 214759 | – | 0.36 / 0.67 s | – | 0.308 |

No passes were skipped on the three streams. The p90 roughly doubles but
stays under the M1's 1.3 s, and wrong-slide moves within run-to-run noise.
So `max_inputs=4` stays. A fourth stream on the same GPU (only possible
from a second organization) wasn't measured.

**Left:** release the server to production before the app.

### Later

- **Batching steps** across streams, to raise 4 streams per GPU.
- **Regions** beyond us-east, if churches far away show late words.
