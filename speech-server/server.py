"""The speech server's websocket, as a plain FastAPI app, so it runs anywhere:
on Modal's GPU (`app.py`) or on a Mac's (`serve_local.py`). The protocol is
in README.md; the app's side is `sidecar/auto_presenter/asr/remote_backend.py`.

Nothing here logs or keeps words or audio: only connections, timings and
failures.
"""

import logging
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import tokens

log = logging.getLogger("speech_server")

#: Failed steps in a row before the process gives up and exits, so Modal
#: replaces the container: a kernel that won't load fails every step after
#: (2026-11-26), and a server that answers without words keeps the app off
#: its fallback.
FAILED_STEPS_TO_EXIT = 8


class StepWatch(logging.Handler):
    """Counts "qwen step failed" from the engine; a step with words resets it."""

    def __init__(self, exit=os._exit) -> None:
        super().__init__()
        self.failed = 0
        self._exit = exit

    def emit(self, record: logging.LogRecord) -> None:
        if record.getMessage().startswith("qwen step failed"):
            self.failed += 1
            if self.failed >= FAILED_STEPS_TO_EXIT:
                print(
                    f"{self.failed} steps failed in a row; exiting so the container is replaced",
                    flush=True,
                )
                self._exit(3)

    def ok(self) -> None:
        self.failed = 0


#: How often a stream's totals go to the Church Slides server, which answers
#: whether it may go on (docs/PLANS_AND_USAGE.md in the server repo).
REPORT_EVERY_S = 60.0
#: After a "stop", that organization's new streams are refused this long
#: (as long as a token lasts), on this container; others learn at their
#: next report.
REFUSE_FOR_S = 15 * 60.0
#: A stream closes when no "start" arrives this soon after it opens, or no
#: audio for this long (the app closes its own after 30 s).
START_WITHIN_S = 10.0
IDLE_S = 60.0
#: How often the server says "alive" while audio arrives, with how much it
#: has received: the app drops a stream that goes quiet or falls behind.
ALIVE_EVERY_S = 1.0
#: The largest audio message (1 s of 16 kHz int16), and how far ahead of the
#: wall clock a stream's audio may run (an app catching up after connecting
#: sends up to 4 s at once).
MAX_FRAME_BYTES = 32000
AHEAD_S = 10.0
FASTER_THAN = 1.5
#: Audio waiting for the engine before the stream counts as flooding it, or
#: the engine as stuck (about 10 s of the app's 0.1 s frames).
MAX_QUEUED_FRAMES = 100
#: How long a closing stream waits for its engine to finish.
JOIN_S = 10.0
#: The score follower's span scoring (`"score"` requests, when the server has
#: a scorer): the audio kept for it, and the limits on what one stream may ask.
#: A setlist's spans plus every song's openings came to ~650 on an 8-song set.
SCORE_KEEP_S = 8.0
MAX_SPANS = 4000
MAX_SPAN_CHARS = 200
MAX_SPANS_PER_SCORE = 1000
#: A stream's scoring may use at most this share of its audio's length in GPU
#: time (after `SCORE_ALLOWANCE_S`): the follower uses well under a tenth, so
#: this only stops an app that asks without pause from slowing everyone else's.
SCORE_SHARE = 0.5
SCORE_ALLOWANCE_S = 5.0


class UsageReporter:
    """Posts a stream's cumulative totals, signed with the shared secret.
    `post(body) -> bool | None`: whether the stream may go on, or None when
    the server couldn't be reached or failed (a timeout, a 5xx: the stream
    goes on, since the service never stops, and the next report carries the
    totals). A report the server refuses (400 or 401: a bad signature, a report
    it can't read) is a stop, or a stream could keep itself from being counted."""

    def __init__(self, secret: str, url: str | None, post=None) -> None:
        self.secret = secret
        self.url = url
        self._post = post or self._http
        # (organization, person, "practice" or None for a service) -> until when
        self._refused: dict[tuple[str, str | None, str | None], float] = {}

    def _http(self, body: bytes) -> bool | None:
        import json
        import urllib.request

        if not self.url:
            return None
        req = urllib.request.Request(
            self.url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-Speech-Signature": tokens.sign(self.secret, body.decode()),
                # Cloudflare refuses urllib's own "Python-urllib/3.x" (403,
                # 2026-11-27): every report failed until this was set
                "User-Agent": "church-slides-speech-server",
            },
        )
        import urllib.error

        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return bool(json.loads(r.read()).get("continue", True))
        except urllib.error.HTTPError as exc:
            # only our server's own refusals (a report it can't read, a bad
            # signature): a proxy's 403 or a 429 is "couldn't be reached"
            if exc.code in (400, 401):
                log.error("usage report refused (%s): stopping the stream", exc.code)
                return False
            log.warning("usage report failed: %s", exc)
            return None
        except Exception as exc:
            log.warning("usage report failed: %s", exc)
            return None

    def report(self, totals: dict) -> bool | None:
        import json

        ok = self._post(json.dumps(totals, separators=(",", ":")).encode())
        if ok is False:
            import time

            self._refused[totals["org"], totals.get("user"), totals.get("kind")] = time.monotonic() + REFUSE_FOR_S
        return ok

    def refused(self, org: str, user: str | None, kind: str | None = None) -> bool:
        """This person's only, and of its own kind: someone taken out of an
        organization doesn't stop the others there, nor practice that ran out a
        service. (An allowance used up is refused by the Church Slides server.)"""
        import time

        until = self._refused.get((org, user, kind))
        return until is not None and until > time.monotonic()


def make_api(
    backend,
    *,
    secret: str,
    gpu: str,
    load_s: float,
    build: str = "dev",
    phone_head=None,
    encode=None,
    watch: StepWatch | None = None,
    reporter: UsageReporter | None = None,
    report_every_s: float = REPORT_EVERY_S,
    scorer=None,
):
    """`backend`: a loaded `QwenStreamingBackend`. `phone_head`: the Qwen
    next-line phone model (`next_line.PhoneHead`); with it, a stream that
    starts with `"phones": true` also gets the check's phones: every
    `next_line.TICK_S` of audio, the trailing `WINDOW_S` through Qwen's audio
    tower (`encode`, by default `next_line.BatchedQwenEncoder(backend)`) and the
    head, as on the Mac. `reporter`: where each stream's usage goes (none:
    not reported). `scorer`: the score follower's span scorer
    (`follower.scorer.MLXSpanScorer`, Whisper small.en); with it, the app can
    send `"score"` requests and the follower runs for computers that can't
    score themselves (docs/roadmap/HOSTED_SPEECH.md)."""
    import asyncio
    import base64
    import json
    import math
    import queue
    import threading
    import time
    import uuid

    import numpy as np
    from fastapi import FastAPI, WebSocket, WebSocketDisconnect

    from auto_presenter.asr.mlx_backend import own_gpu_stream
    from auto_presenter.audio.types import SAMPLE_RATE, AudioFrame
    from auto_presenter.follower import next_line

    if phone_head is not None and encode is None:
        # every stream's checks through one batched encoder (one GPU pass for
        # all the windows that arrive together); SPEECH_BATCH_PHONES=0: one
        # encoder pass per stream, as before
        if os.environ.get("SPEECH_BATCH_PHONES", "1") == "1":
            encode = next_line.BatchedQwenEncoder(backend)
        else:
            encode = next_line.qwen_encoder(backend)
    if watch is None:
        watch = StepWatch()
    logging.getLogger("auto_presenter.asr.qwen_backend").addHandler(watch)

    api = FastAPI()
    ready = {
        "type": "ready",
        "load_s": round(load_s, 1),
        "gpu": gpu,
        "build": build,
        "scores": scorer is not None,
    }

    @api.get("/health")
    def health():
        return {"ok": True, "load_s": round(load_s, 1), "gpu": gpu, "build": build}

    def token_of(ws) -> str:
        """From the header (the app, or the front relaying it), never the URL:
        a URL ends up in access logs."""
        for name in ("x-speech-token", "authorization"):
            v = ws.headers.get(name, "")
            if v:
                return v.removeprefix("Bearer ").strip()
        return ""

    # (no `from __future__ import annotations` in this file: FastAPI must see
    # `WebSocket` itself, or it reads `ws` as a missing query parameter)
    @api.websocket("/stream")
    async def stream(ws: WebSocket):
        claims = tokens.verify(secret, token_of(ws))
        if claims is None:
            await ws.close(code=4401)
            return
        org = claims.get("org", "-")
        if reporter is not None and reporter.refused(org, claims.get("user"), claims.get("kind")):
            await ws.close(code=4402)
            return
        await ws.accept()
        opened = time.monotonic()
        stream_id = uuid.uuid4().hex
        #: GPU time this stream's steps and checks took (the ledger's gpu_seconds)
        gpu_s = [0.0]
        #: the audio clock the engine has taken in up to
        done_t = [0.0]
        log.info("stream open org=%s stream=%s", org, stream_id)
        await ws.send_text(json.dumps(ready))
        loop = asyncio.get_running_loop()
        frames: queue.Queue = queue.Queue(maxsize=MAX_QUEUED_FRAMES + 1)
        outbox: asyncio.Queue = asyncio.Queue()
        #: why the stream ended early: a close code for the app
        ended = asyncio.Event()
        close_code = [1000]

        def end(code: int) -> None:
            if not ended.is_set():
                close_code[0] = code
                ended.set()

        def run() -> None:
            last_pass = [0.0]

            class Timer:
                def __enter__(self):
                    self.t = time.monotonic()

                def __exit__(self, *a):
                    last_pass[0] = time.monotonic() - self.t
                    gpu_s[0] += last_pass[0]

            def gen():
                while (f := frames.get()) is not None:
                    done_t[0] = f.t_start  # how far the engine has got: the app checks it
                    yield f

            streamer = backend.streamer(pass_timer=Timer)
            failed = False
            try:
                with own_gpu_stream():
                    for ev in streamer.transcribe(gen()):
                        watch.ok()
                        msg = {
                            "type": "words",
                            "final": ev.is_final,
                            "segment_id": ev.segment_id,
                            "ends_segment": ev.ends_segment,
                            "pass_s": round(last_pass[0], 3),
                            "words": [[w.text, w.t_start, w.t_end, w.confidence] for w in ev.words],
                        }
                        loop.call_soon_threadsafe(outbox.put_nowait, json.dumps(msg))
            except Exception:
                log.exception("stream failed org=%s", org)
                failed = True
            finally:
                loop.call_soon_threadsafe(outbox.put_nowait, None)
                if failed:
                    # an open socket with no words would keep the app off its
                    # own engine: close it, and the app falls back at once
                    loop.call_soon_threadsafe(end, 1011)

        async def sender() -> None:
            while (m := await outbox.get()) is not None:
                await ws.send_text(m)

        phones = None

        def on_logits(t_end: float, logits) -> None:
            ms = phones.ms[-1] if phones is not None and phones.ms else None
            if ms is not None:
                gpu_s[0] += ms / 1000.0
            msg = {
                "type": "phones",
                "t_end": round(t_end, 3),
                "shape": list(logits.shape),
                "logits": base64.b64encode(np.asarray(logits).astype("<f2").tobytes()).decode(),
                "ms": None if ms is None else round(ms, 1),
            }
            loop.call_soon_threadsafe(outbox.put_nowait, json.dumps(msg))

        #: the last `SCORE_KEEP_S` of audio, as (t_start, samples), and the
        #: span texts this stream has sent, by index
        kept: list[tuple[float, np.ndarray]] = []
        span_texts: list[str] = []
        scoring = [False]
        #: GPU seconds this stream's scoring has taken
        score_s = [0.0]
        score_tasks: set = set()

        def window(t_end: float):
            """The trailing `WINDOW_S` of kept audio ending at `t_end`."""
            from auto_presenter.follower.scorer import WINDOW_S

            if not kept:
                return None
            t0 = kept[0][0]
            audio = np.concatenate([a for _, a in kept])
            hi = min(len(audio), max(0, round((t_end - t0) * SAMPLE_RATE)))
            lo = max(0, hi - int(WINDOW_S * SAMPLE_RATE))
            return audio[lo:hi] if hi - lo >= SAMPLE_RATE else None

        def score_request(m: dict) -> None:
            """A `"score"` request: score spans against this stream's audio up
            to `t_end` (or against `audio` sent with it), and answer with
            `"scores"`. One at a time per stream: another while one runs is
            answered "busy" (the app scores again at its next tick)."""
            rid = int(m["id"])
            add = m.get("add") or []
            if not isinstance(add, list) or len(span_texts) + len(add) > MAX_SPANS:
                raise ValueError("too many spans")
            for text in add:
                if not isinstance(text, str) or not 0 < len(text) <= MAX_SPAN_CHARS:
                    raise ValueError("a bad span")
            span_texts.extend(add)
            idx = m.get("spans")
            if not isinstance(idx, list) or not 0 < len(idx) <= MAX_SPANS_PER_SCORE:
                raise ValueError("bad spans")
            texts = [span_texts[int(i)] for i in idx]  # IndexError: a bad index
            among = m.get("place_among")
            among = None if among is None else max(1, min(int(among), len(texts)))

            def answer(**kw) -> None:
                outbox.put_nowait(json.dumps({"type": "scores", "id": rid, **kw}))

            if scorer is None:
                return answer(error="no scorer")
            if scoring[0] or score_s[0] > SCORE_SHARE * audio_seconds() + SCORE_ALLOWANCE_S:
                return answer(error="busy")
            if m.get("audio") is not None:
                raw = base64.b64decode(m["audio"], validate=True)
                if len(raw) % 2 or len(raw) > 2 * int(SCORE_KEEP_S * SAMPLE_RATE):
                    raise ValueError("bad score audio")
                audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
                t_end = None
            else:
                t_end = float(m["t_end"])
                if not math.isfinite(t_end):
                    raise ValueError("bad t_end")
                audio = window(t_end)
                if audio is None:
                    return answer(error="no audio")
            scoring[0] = True

            def work():
                started = time.monotonic()
                try:
                    with own_gpu_stream():
                        result = scorer.score(audio, texts, place_among=among)
                    return result, time.monotonic() - started
                except Exception:
                    log.exception("scoring failed org=%s", org)
                    return None, time.monotonic() - started

            async def run_score() -> None:
                try:
                    result, took = await asyncio.to_thread(work)
                    # the GPU time itself, not the wait for the lock behind
                    # this stream's own transcription or other streams
                    held = took
                    if result is not None and (t := (result.timings or {}).get("total")):
                        held = min(took, float(t))
                    gpu_s[0] += held
                    score_s[0] += held
                finally:
                    scoring[0] = False
                if result is None:
                    return answer(error="failed")
                answer(
                    t_end=t_end,
                    scores=[round(float(x), 4) for x in result.scores],
                    best=int(result.best),
                    place_s=round(float(result.place_s), 3),
                    ms=round(took * 1000, 1),
                )

            task = asyncio.create_task(run_score())
            score_tasks.add(task)
            task.add_done_callback(score_tasks.discard)

        worker = threading.Thread(target=run, daemon=True)
        send_task = asyncio.create_task(sender())
        #: the stream's clock (the app's, from its "start"), and the audio it
        #: has actually sent: what is counted, whatever the clock says
        t = 0.0
        samples = [0]
        started = False
        last_audio = opened
        last_alive = 0.0

        def audio_seconds() -> float:
            return samples[0] / SAMPLE_RATE

        def totals(final: bool) -> dict:
            return {
                "stream": stream_id,
                "org": org,
                "user": claims.get("user"),
                "audio_seconds": round(audio_seconds(), 1),
                # `/practice` reports its own clock, which runs before the first
                # sound and between its streams
                "wall_seconds": 0.0 if claims.get("kind") == "practice" else round(time.monotonic() - opened, 1),
                "gpu_seconds": round(gpu_s[0], 2),
                "gpu": gpu,
                "build": build,
                "final": final,
                # "practice" is counted apart from services
                **({"kind": claims["kind"]} if claims.get("kind") else {}),
            }

        async def lease() -> None:
            """Report every `report_every_s`; a "stop" closes the stream (the
            app's own engine takes over)."""
            while True:
                await asyncio.sleep(report_every_s)
                if await asyncio.to_thread(reporter.report, totals(False)) is False:
                    log.info("stream stopped by the server org=%s stream=%s", org, stream_id)
                    end(4402)
                    return

        async def watchdog() -> None:
            """No "start", no audio for a while, or audio faster than real time."""
            while True:
                await asyncio.sleep(1.0)
                now = time.monotonic()
                if not started and now - opened > START_WITHIN_S:
                    return end(1008)
                if now - last_audio > IDLE_S:
                    return end(1000)

        def handle(msg) -> bool:
            """One message from the app; False at its "end"."""
            nonlocal t, started, phones, last_audio, last_alive
            if msg.get("text") is not None:
                m = json.loads(msg["text"])
                kind = m.get("type") if isinstance(m, dict) else None
                if kind == "start":
                    if started:
                        raise ValueError("a second start")
                    t0 = float(m.get("t0", 0.0))
                    if not math.isfinite(t0) or not 0.0 <= t0 < 1e7:
                        raise ValueError("t0 out of range")
                    t = t0
                    done_t[0] = t0
                    if m.get("phones") and phone_head is not None:
                        phones = next_line.PhoneListener(encode, phone_head, on_logits)
                    worker.start()
                    started = True
                elif kind == "score":
                    score_request(m)
                elif kind == "end":
                    return False
                return True
            data = msg.get("bytes")
            if not data or not started:
                return True
            if len(data) % 2 or len(data) > MAX_FRAME_BYTES:
                raise ValueError("not 16-bit audio of at most 1 s")
            now = time.monotonic()
            n = len(data) // 2
            samples[0] += n
            if audio_seconds() > FASTER_THAN * (now - opened) + AHEAD_S:
                raise OverflowError("audio faster than real time")
            pcm = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768.0
            try:
                frames.put_nowait(AudioFrame(samples=pcm, t_start=t, t_end=t + n / SAMPLE_RATE))
            except queue.Full:
                raise OverflowError("the engine is this far behind") from None
            kept.append((t, pcm))
            while kept and t + n / SAMPLE_RATE - kept[0][0] > SCORE_KEEP_S + 1.0:
                kept.pop(0)
            t += n / SAMPLE_RATE
            last_audio = now
            if phones is not None:
                phones.feed(pcm, t)
            if now - last_alive >= ALIVE_EVERY_S:
                last_alive = now
                outbox.put_nowait(
                    json.dumps({"type": "alive", "t": round(t, 3), "done": round(done_t[0], 3)})
                )
            return True

        lease_task = asyncio.create_task(lease()) if reporter is not None else None
        watch_task = asyncio.create_task(watchdog())
        ended_task = asyncio.create_task(ended.wait())
        try:
            while not ended.is_set():
                recv = asyncio.ensure_future(ws.receive())
                done, _ = await asyncio.wait({recv, ended_task}, return_when=asyncio.FIRST_COMPLETED)
                if recv not in done:
                    recv.cancel()
                    break
                msg = recv.result()
                if msg["type"] == "websocket.disconnect":
                    break
                if not handle(msg):
                    break
        except (WebSocketDisconnect, RuntimeError):
            pass  # the app went away
        except (ValueError, TypeError, KeyError, IndexError, OverflowError) as exc:
            log.warning("stream closed org=%s stream=%s: %s", org, stream_id, exc)
            end(1008)
        finally:
            for task in (lease_task, watch_task, ended_task):
                if task is not None:
                    task.cancel()
            try:
                frames.put_nowait(None)
            except queue.Full:  # the engine 10 s behind: one frame less, and it stops
                frames.get_nowait()
                frames.put_nowait(None)
            if phones is not None:
                phones.stop()
            for task in list(score_tasks):
                task.cancel()
            try:
                if started:
                    if ended.is_set() and close_code[0] != 1000:
                        while True:  # the engine stops at once: no more words wanted
                            try:
                                frames.get_nowait()
                            except queue.Empty:
                                break
                        frames.put(None)
                    await asyncio.to_thread(worker.join, JOIN_S)  # a hung step mustn't hold the handler
                    if worker.is_alive():
                        outbox.put_nowait(None)
                else:
                    outbox.put_nowait(None)
                try:
                    await send_task
                    await ws.close(code=close_code[0])
                except Exception:
                    pass
            finally:
                # always counted, however it ended; the app's wake-up
                # connection carries no audio, so isn't a stream to count
                if reporter is not None and samples[0] > 0:
                    # its own thread, not awaited: a handler cancelled while
                    # closing still sends it
                    threading.Thread(target=reporter.report, args=(totals(True),), daemon=True).start()
                log.info(
                    "stream closed org=%s stream=%s after %.0f s, %.0f s of audio, %.1f GPU s (%s)",
                    org,
                    stream_id,
                    time.monotonic() - opened,
                    audio_seconds(),
                    gpu_s[0],
                    close_code[0],
                )

    return api
