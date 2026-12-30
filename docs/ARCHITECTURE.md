# Architecture

How Church Slides is put together, as it runs today. For why it ended up this
way, follow the links into [done/](done/) and [research/](research/).

## The pieces

```
┌──────────────────────── the church's computer ────────────────────────┐
│                                                                        │
│  Interface (React, src/)          App shell (Rust, Tauri 2, src-tauri/)│
│  operator, audience and    ◄────► windows and screens, SQLite library, │
│  band windows                     audio devices, band-screen server,   │
│        │                          service sharing, MCP server, updater │
│        │ local WebSocket                    │ starts and watches       │
│        ▼                                    ▼                          │
│  AI engine (Python, sidecar/)  ◄────────────┘                          │
│  microphone → speech recognition → follower → slide decisions          │
│                                                                        │
└────────────────────────────────────────────────────────────────────────┘
        │ LAN                                   │ internet (optional)
        ▼                                       ▼
  band and leader screens               online band relay (relay/), in the
  (phones, tablets)                     church's own Cloudflare account
```

| Part | Folder | What it owns |
| --- | --- | --- |
| Shared core | `crates/core/` | The SQLite library and its migrations (`db.rs`, `migrations/`), songs and services, records and the sync cycle: no interface or platform. The desktop uses it directly; the phone apps through `crates/mobile` (UniFFI bindings, `scripts/build_mobile_core.sh`). See [NATIVE_MOBILE](roadmap/NATIVE_MOBILE.md). |
| App shell | `src-tauri/` | Windows and displays (`screens.rs`), sharing a projector with ProPresenter (`projector.rs`, `propresenter.rs`), the library through the core (and when it syncs), starting and restarting the engine (`sidecar.rs`), band screens on the LAN (`band.rs`), operator-to-operator sharing over Bonjour (`peer_sync.rs`), imports from other presentation apps (`other_apps.rs`), the MCP server for AI assistants (`mcp/`), and crash reports (`telemetry.rs`). |
| Interface | `src/` | Every screen: Home, Library and song editor, the service workspace (used both before and during a service), Settings, the debug panel. Talks to the shell through Tauri commands (`src/lib/tauri.ts`) and to the engine over a WebSocket (`src/lib/sidecarClient.ts`). |
| Web app | `src/web/`, `web/` | The same screens in a browser (`app.churchslides.app`). Shared screens read the library through `LibrarySource` (`src/library/`: `desktop.ts` over Tauri, `web/` over a record store synced with the server) and get what only the slides computer has from `src/components/platform.tsx` (the desktop's values: `desktopPlatform.tsx`). Server calls for the team are written once (`src/lib/account/orgApi.ts`). `src/web/` holds only the browser's frame: sign-in, choosing an organization, the tab bar, the pages that hold the shared screens. |
| AI engine | `sidecar/` | Listening and deciding. Optional: with the AI off, or the engine missing, the app presents normally. |
| Online relay | `relay/` | A Cloudflare Worker and Durable Object that pass slide snapshots to band devices when the church's Wi-Fi keeps them apart. Each church deploys it to its own account. |
| Usage stats | `stats/` | A small Worker that receives opt-in usage counts from official builds. |
| Website | `site/` | The download page, changelog and privacy pages (Cloudflare). |
| Help | `docs/help/`, `docs-site/`, `src/help/` | The articles, the Starlight site that shows them at `/docs/`, and the article format and search it shares with the app. |
| Shared types | `shared/codegen.py` | Turns the engine's Pydantic models (`sidecar/auto_presenter/protocol.py`) into `src/types/generated.ts`. Run `pnpm codegen` after changing the protocol. |

## Rules the design keeps

- **The service never stops.** The operator window is the source of truth
  for what's on screen. The engine only suggests moves, and the shell
  doesn't depend on it, so if the engine crashes or restarts the slides and
  band screens carry on.
- **Everything runs locally.** A service's audio never leaves the computer,
  unless the church chooses to listen online. Spoken requests, finding verses
  and chord suggestions send text through the organization's AI gateway
  (DeepInfra behind it; Groq until 2026-12-03), and fall back to a model on
  the computer, or to nothing, without it.
- **The library lives in the shell.** The Rust side owns `library.db`. The
  engine only reads it (for songs that aren't in the service), and the MCP server opens it
  directly, while the app notices changes and refreshes (`library_watch.rs`).
- **The engine socket is the app's.** It binds to 127.0.0.1 on a random
  port and accepts only the app's own window (origin check in
  `sidecar/auto_presenter/server.py`).

## The AI engine

```
microphone ─► capture ─► Whisper, sliding 6 s window ─► timed words
                │                                         │
                │                                         ▼
                ├──► next-line check (phones, ~1 s) ─► forward filter: where in
                │                                      which song (tracker/)
                └──► chords and beats (music/) ──────► score follower (follower/)
                                                          │
                                                          ▼
                     talk and silence gates (decision/singing.py, plan_gate.py)
                                                          │
                                                          ▼
                     lead-time scheduler: move just before the line starts
                                                          │
                                                          ▼
                                     decision ─► interface ─► screen
```

| Stage | Code | Notes |
| --- | --- | --- |
| Capture | `audio/`, `pipeline/audio_session.py` | One capture thread fans frames out to the stages below. |
| Speech | `asr/` | Qwen3-ASR 0.6B streamed on the GPU (`asr/qwen_backend.py`), with Whisper small.en kept for the follower's lyric scorer and as the fallback. Apple silicon on macOS 14+ only: the machine check (`asr/machine_check.py`) says no live AI anywhere else, unless the service listens online ([HOSTED_SPEECH](roadmap/HOSTED_SPEECH.md)). The CPU path (faster-whisper) is kept for research, and Groq's hosted speech was removed (2026-12-03). |
| Next-line check | `follower/next_line.py` | Listens for the first sounds of each likely next line, so the slide can change about a second after the line starts rather than waiting ~3 s for Whisper's words. Apple silicon only. |
| Where are we | `tracker/forward.py` | A dense forward filter over every word position in the service, with repeats and jumps built into its transitions. Built by `decision/production.py`. |
| Score follower | `follower/` | Follows a song's melody and chords against its lead sheet, or against what it learned from the slides alone. |
| Gates | `decision/singing.py`, `decision/plan_gate.py`, `follower/talk.py` | Blank the screen during silence; stop talk between songs moving the slides. |
| Scheduler | `decision/scheduler.py` | Times each move to land just before the band reaches the line. |
| Songs not in the service | `index/` | A phonetic fingerprint of the whole library, for a song that isn't in tonight's set. |
| Spoken requests | `decision/instructions.py` | "Go to the chorus", "bring up John 3:16". |
| Assist | `decision/assist.py` | The operator changes the slides; the AI highlights where it thinks the band is. |

Everything else in `sidecar/auto_presenter/` serves the library side:
importers and chord-sheet reading (`leadsheet/`, `chords/`), meaning search
(`library_search/`), scripture (`scripture/`), hymns (`hymns/`), and service
recordings for evaluation (`recording/`). Each `server_*.py` file wires one
of these to the WebSocket.

## Models

| Model | Used for | Where it comes from |
| --- | --- | --- |
| Qwen3-ASR 0.6B | Speech | Downloaded on first use into the app's data folder, pinned revision (Apache 2.0) |
| Whisper small.en (MLX) | Lyric scorer, speech fallback | Downloaded on first use with Qwen (about 2.2 GB together) |
| Next-line phone models | Next-line check | Bundled; trained by this project, MIT: one on Qwen's audio ([release](https://github.com/martinmain93/church-slides-releases/releases/tag/models-next-line-qwen-gru512x2)), one on Whisper's ([release](https://github.com/martinmain93/church-slides-releases/releases/tag/models-next-line-ngru512x2)) |
| BTC chord model | Chords and beats | Bundled (`scripts/setup_chord_model.py`) |
| e5-small-v2 | Library search by meaning | Bundled (`scripts/setup_search_model.py`) |

`scripts/setup_dev.sh --models` installs the bundled models in a source
checkout. Each model's licence is listed under Settings → Open-source
licences.

## Measuring the engine

Changes to the engine are judged on recorded services, never on feel:

- **Golden recordings**: real services with a human-checked timeline of
  slide changes (`research/eval/bootstrap_golden.py`, `annotate.py`).
- **Real-time gate**: `research/eval/run_follower_eval.py` plays recordings
  through the engine the app runs, at real speed.
- **Performance gate**: `scripts/perf_check.py` against
  `scripts/perf_baseline.json`, run by every release build.

[CONTRIBUTING.md](../CONTRIBUTING.md) lists the numbers a change has to
keep, and [research/README.md](../research/README.md) covers the tools.

## Releases

`scripts/release.sh` builds both Macs locally, then publishes to the public
[releases repo](https://github.com/martinmain93/church-slides-releases) that
the in-app updater reads. `release.sh --windows` adds the Windows installer
from a GitHub Actions run. Crash reports and usage stats are on only in
official builds: the addresses come from `scripts/release.local.env`, which
isn't in the repo, so a build from a fork sends nothing.
