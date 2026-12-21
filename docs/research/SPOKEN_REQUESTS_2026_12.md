# Spoken requests, December 2026

**Question:** spoken requests ("let's go to the bridge", "bring up John
3:16") did nothing in a real session on 2026-12-19. Why? And is gpt-oss-20b
still the right model, now that DeepInfra runs larger, faster models?

**Short answer:** the engine kept the organization's AI key it was built
with. The key lasts 15 minutes, so every request after that was refused
(401) and shown as "no action". Fixed: the key is read again on every call.
Of 14 hosted models benched, **DeepSeek V4.1 Flash** was the only one that
was both perfect (45/45 twice) and faster than gpt-oss-20b. It is now the
default. The on-device ollama fallback is gone: it scored 20/45, was rarely
running, and masked nothing in this incident.

## The live fault

The released app's log, from 10:12:11Z on 2026-12-19: every spoken request
went to `https://api.churchslides.app/ai/v1`, got `HTTP Error 401:
Unauthorized`, and was then shown as "no action". That included "Go to the
first slide of Holy Forever".

- The gateway's keys (`csa_…`) last 15 minutes (`AI_KEY_TTL_MS`). The app
  renews `hosted_ai.json` about every 5 minutes.
- `_build_instruction_backend` copied the key into the `GenericLLMBackend`
  when the engine was built, and the engine was only built when it was
  `None`: once per app session.
- The ollama fallback should have caught the failed calls, but ollama wasn't
  running, so nothing did.

Fixed: `GenericLLMBackend.endpoint` is a function asked on every call
(`_hosted_endpoint`). The engine is also rebuilt at every service start, so
signing in mid-session takes effect. Test:
`test_the_organizations_key_is_read_afresh_on_every_call`.

Still open: the operator panel shows a failed call as "no action". The
protocol has no field for "couldn't reach the AI".

## The model bake-off

`research/eval/bench_spoken_requests.py`: 45 scored typed utterances (song
and section requests, scripture, half-said requests, sung lines, verbatim
lines from a live set) plus 2 "either", with the real prompt and tools.
Temperature 0, the app's 8 s timeout. Each model was run twice, straight to
DeepInfra, with a scoped $0.50 token per model. The wrapper is
`auto-presenter-research/work/spoken_2026_12/bench_deepinfra_bakeoff.py`.

| Model | Right (run 1, run 2) | Median per call | What it got wrong |
|---|---|---|---|
| **DeepSeek-V4.1-Flash** | **45, 45** | **0.63, 0.65 s** | nothing |
| gpt-oss-120b-Ultra | 45, 45 | 1.27, 1.31 s | nothing; twice as slow |
| Qwen3.8-Flash | 45, 45 | 2.18, 2.33 s | too slow |
| Qwen3.6-35B-A3B | 44 (+1 failed), 45 | 1.29, 1.22 s | "take the verse down now" |
| gpt-oss-20b (the old default) | 44, 44 | 0.70, 0.72 s | "take the verse down now", both runs |
| gemma-4-31B-it-turbo | 44, 44 | 0.70, 0.64 s | waits after "Can we bring up Jeremiah" |
| Qwen3-235B-A22B-Instruct-2507 | 43, 44 | 0.71, 0.74 s | once ignored "Let's all stand and sing…" |
| Mistral-Small-3.2-24B | 43, 44 (+1 failed) | 0.94, 0.85 s | |
| DeepSeek-V4-Flash | 43, 43 | 0.81, 0.73 s | waits after bare "Jeremiah", "Hebrews" |
| gemma-4-26B-A4B | 43, 43 | 0.67, 0.65 s | the same |
| Llama-4-Scout-17B | 41, 41 | 0.58, 0.55 s | **shows scripture on a bare "Hebrews"** |
| Qwen3-Next-80B-A3B | 41, 40 | 0.47, 0.47 s | fastest; can't do "the next few verses" |
| Nemotron-3.5-Lightning | 42, 40 | 0.50, 0.52 s | **acts on non-requests** (shows Jeremiah 29:11, moves on a sung line) |
| GLM-5.3-Flash | 38, 39 | 0.64, 0.61 s | leaves out the song in "go to the bridge of …" |

The same bench through the production gateway, gpt-oss-20b: 45/45 at
0.71 s, then 43/44 (one failed call) at 0.79 s.

For comparison, the local models measured in November
([DECISION_MODELS_2026_11](DECISION_MODELS_2026_11.md)), on an M1:
qwen2.5:3b (the shipped fallback) 20/45 at 1.8 s, and qwen2.5:7b 34/45 at
4.6 s. Run again today, the 3B fallback failed all 47 calls: it was cold, and
missed the 8 s timeout.

What it says:

1. **The bench is nearly saturated.** The good models are within one or two
   cases of each other, so a one-case gap is noise. Wrong moves in front of
   the room weigh most, so Nemotron, Llama-4-Scout and GLM are out whatever
   their total.
2. **DeepSeek V4.1 Flash is the one clean, fast result.** It got all 90 calls
   right with no failed calls, and it handles "take the verse down", which
   gpt-oss-20b misses every time.
3. **Cost is a wash.** Its list price is higher (input $0.20 vs $0.03 per
   million tokens), but DeepInfra caches its prompt: a repeat call with the
   same 2.7k-token prefix cost $0.00002 against $0.0004 for the first. The
   gateway now prices cached input separately.

**False triggers on talk (2026-12-21).** The transcripts of the 265-minute
talk-only set (sermons and meetings) were replayed through the real wake gate:
3,388 utterances pass it. Every third one (1,130, spread over all eight
recordings) went to both models, straight to DeepInfra, 16 at a time:

| Model | Acted on talk | Failed calls | p50 / p90 / p99 |
|---|---|---|---|
| **DeepSeek V4.1 Flash** | **2** | **0** | **0.58 / 0.70 / 1.60 s** |
| gpt-oss-20b | 4 | 18 (8 s timeout) | 1.96 / 3.82 / 8.19 s |

DeepSeek's two were "Let's start over" in a meeting (moved to verse 1) and a
preacher reading Psalm 132:17 aloud (it showed 132:7). This is an offline
replay, so it leaves out the engine's own checks after the model answers. The
script is `auto-presenter-research/work/spoken_2026_12/talk_replay.py`.

Not measured: a third run at another time of day, and a real-time run on
recordings with spoken moments.

## What changed

- The default model is `deepseek-v4.1-flash` (DeepSeek V4.1 Flash) through
  the organization's gateway. gpt-oss-20b stays in the catalog for
  comparison, and Gemini stays for a key of one's own.
- The ollama fallback, its model catalog entries, the download in settings,
  and `ollama_manager` are removed. With no organization and no key, spoken
  requests are off. Losing the network mid-service makes requests fail, and
  the slides keep following the singing.
- On by default for anyone signed in to an organization. That was already the
  rule (`apply_session_spoken_instructions`); with the fallback gone, it is
  now the only way it turns on by itself.
- The server's gateway allows `deepseek-ai/DeepSeek-V4.1-Flash`
  (`AI_MODELS.chat`). **Deploy the server before releasing the app:** until
  then the gateway refuses the model, and every request fails.
