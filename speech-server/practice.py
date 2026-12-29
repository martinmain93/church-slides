"""`/practice`: follow one person playing at home, and tell their chart where
they are (docs/roadmap/PRACTICE_LISTENING.md). The protocol is in README.md.

Each listener gets an engine process of their own
(`auto_presenter.listener`), since the engine keeps one session per process.
It hears through this server's own `/stream`, as an app would, so the audio is
transcribed, scored, counted and reported there once, like any other stream.

Nothing here logs words or audio, or keeps them, except the practices of our
own listed accounts (`recorder.py`), which the token names.
"""

import asyncio
import json
import logging
import os
import struct
import sys
import threading
import time
import uuid
from pathlib import Path

import numpy as np
import tokens
from recorder import Recording, Recordings

log = logging.getLogger("speech_server")

#: A listener starts with the songs, sent this soon after it connects.
START_WITHIN_S = 10.0
#: The engine process has this long to be ready for audio.
READY_WITHIN_S = 60.0
#: No sound for this long and the listener is closed, for good (4410): one
#: left open holds a GPU, and so would one that kept coming back.
IDLE_S = 60.0
IDLE_CODE = 4410
#: The same for one that sends nothing but a quiet room (a phone left on a
#: music stand): this long without a sound as loud as this, of 1.0. Someone
#: singing near a phone is ten times as loud.
QUIET_S = 5 * 60.0
QUIET_LEVEL = 0.003
#: Someone who left it on: closed after this long, whatever it hears.
LONGEST_S = 3 * 60 * 60.0
#: What one listener may send. A long service is about 12 songs.
MAX_SONGS = 60
MAX_SLIDES = 200
MAX_WORDS = 30_000
MAX_WORD_CHARS = 60
MAX_START_CHARS = 1_000_000
MAX_FRAME_BYTES = 32000
#: A message once it's listening; and one of the app's own events (`log`),
#: which are only for a recording, and only then read.
MAX_TEXT_CHARS = 1000
MAX_LOG_CHARS = 20_000
MAX_LOG_EVENTS = 200
LOG = '{"type":"log",'
#: Audio may run this far ahead of the wall clock (a phone catching up).
AHEAD_S = 10.0
FASTER_THAN = 1.5
#: Messages it may send: the apps send about ten a second.
MESSAGES_PER_S = 40
MESSAGES_AHEAD = 400
#: How often its time is reported, and whether it may go on asked.
REPORT_EVERY_S = 60.0
HEADER = struct.Struct(">cI")
#: The only settings of this server's own an engine process gets: never the
#: secrets.
KEEP_ENV = (
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "PYTHONPATH",
    "VIRTUAL_ENV",
    "SYSTEMROOT",
    "AUTO_PRESENTER_CHORD_MODEL",
)


def read_start(text: str) -> dict:
    """The songs and the place to start, checked: ValueError if it isn't that."""
    if len(text) > MAX_START_CHARS:
        raise ValueError("too long")
    try:
        m = json.loads(text)
    except RecursionError:
        raise ValueError("too deep") from None
    if not isinstance(m, dict) or m.get("type") != "start":
        raise ValueError("not a start")
    songs = m.get("songs")
    if not isinstance(songs, list) or not 0 < len(songs) <= MAX_SONGS:
        raise ValueError("bad songs")
    out, words = [], 0
    for i, s in enumerate(songs):
        slides, sections = s["slides"], s.get("sections") or []
        if not isinstance(slides, list) or len(slides) > MAX_SLIDES:
            raise ValueError("bad slides")
        for slide in slides:
            if not isinstance(slide, list) or not all(
                isinstance(w, str) and len(w) <= MAX_WORD_CHARS for w in slide
            ):
                raise ValueError("a bad slide")
            words += len(slide)
        if not isinstance(sections, list) or not all(isinstance(x, str) and len(x) <= 40 for x in sections):
            raise ValueError("bad sections")
        if sections and len(sections) != len(slides):
            raise ValueError("sections and slides differ")
        song = {"id": str(i), "title": str(s.get("title", ""))[:200], "slides": slides, "sections": sections}
        chords = s.get("chords")
        if chords is not None:
            if not isinstance(chords, list) or len(chords) != 24 or not all(
                type(n) is int and 0 <= n <= MAX_WORDS for n in chords
            ):
                raise ValueError("bad chords")
            song["chords"] = chords
        out.append(song)
    if words > MAX_WORDS:
        raise ValueError("too many words")
    at = m.get("at")
    if at is not None:
        at = place(at[0], at[1], out)
    return {"songs": out, "at": at, "shows_recorded": m.get("shows_recorded") is True}


def place(item, slide, songs: list) -> list[int]:
    """A place in the songs, as sent by the person: ValueError if it's not one."""
    item = int(item)
    if not 0 <= item < len(songs):
        raise ValueError("no such song")
    return [item, max(0, min(int(slide), max(0, len(songs[item]["slides"]) - 1)))]


def loud(pcm: bytes) -> bool:
    """Whether 16-bit sound is more than a quiet room."""
    x = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    return bool(len(x)) and float(np.sqrt(np.mean(x * x))) > QUIET_LEVEL


class Beside:
    """This same app on a port of this computer only, for the engine processes
    beside it. On Modal the app has no address they could reach: requests come
    in through Modal's proxy. Started by the first listener, on the event loop
    the app already runs on, so both ways in share one set of streams."""

    def __init__(self, api) -> None:
        self._api = api
        self._serving = None

    async def __call__(self) -> str:
        # Up once `_serve` returns, for as long as `running` is: one server
        # for every listener.
        s = self._serving
        if s is None or (s.done() and (s.cancelled() or s.exception() or self.running.done())):
            self._serving = asyncio.ensure_future(self._serve())
        # shielded: one listener leaving mustn't stop it for the others
        return await asyncio.shield(self._serving)

    async def _serve(self) -> str:
        import contextlib
        import socket

        import uvicorn

        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(self._api, lifespan="off", log_level="warning"))
        # the process's signals stay with whoever runs it
        server.capture_signals = contextlib.nullcontext
        self.server, self.running = server, asyncio.ensure_future(server.serve(sockets=[sock]))
        while not server.started:
            if self.running.done():
                raise RuntimeError("the loopback server didn't start")
            await asyncio.sleep(0.01)
        return f"ws://127.0.0.1:{sock.getsockname()[1]}"


def log_events(text: str) -> list[dict]:
    """The events in an app's `log` message; none if it isn't one."""
    try:
        events = json.loads(text).get("events")
    except (ValueError, RecursionError):
        return []
    return [e for e in events[:MAX_LOG_EVENTS] if isinstance(e, dict)] if isinstance(events, list) else []


def engine_command() -> list[str]:
    return [sys.executable, "-m", "auto_presenter.listener"]


def add_practice(
    api, *, secret: str, stream_url=None, reporter=None, command=engine_command, recordings: Recordings | None = None
) -> None:
    """Add `/practice` to the speech server. `stream_url`: this same server, as
    a process beside it reaches it (`ws://127.0.0.1:<port>`); without one, it
    opens a port for them (`Beside`). `reporter`: where the time each listener
    held is counted (`server.UsageReporter`): their sound is counted by
    `/stream`, but one that sends none holds a GPU all the same.
    `recordings`: where a practice whose token says so is kept; without it,
    none is."""
    from fastapi import WebSocket, WebSocketDisconnect

    beside = Beside(api)
    package = str(Path(__import__("auto_presenter").__file__).resolve().parents[1])

    def environment() -> dict:
        env = {k: os.environ[k] for k in KEEP_ENV if k in os.environ}
        env["PYTHONPATH"] = os.pathsep.join(p for p in (package, env.get("PYTHONPATH")) if p)
        # several of these share a computer, and none has much to do at once
        for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "MKL_NUM_THREADS"):
            env[k] = "1"
        return env

    @api.websocket("/practice")
    async def practice(ws: WebSocket):
        token = ws.headers.get("x-speech-token") or ws.headers.get("authorization", "").removeprefix("Bearer ").strip()
        claims = tokens.verify(secret, token)
        if claims is None or claims.get("kind") != "practice":
            await ws.close(code=4401)
            return
        org, user = claims.get("org", "-"), claims.get("user")
        if reporter is not None and reporter.refused(org, user, "practice"):
            await ws.close(code=4402)
            return
        await ws.accept()
        opened = time.monotonic()
        listener = uuid.uuid4().hex
        engine = None
        recording: Recording | None = None
        relay = recv = waiting = None
        code = 1000
        samples = 0
        ready = asyncio.Event()
        log.info("practice open org=%s listener=%s", org, listener)

        def totals(final: bool) -> dict:
            return {
                "stream": f"practice-{listener}",
                "org": org,
                "user": user,
                "audio_seconds": 0.0,
                "wall_seconds": round(time.monotonic() - opened, 1),
                "gpu_seconds": 0.0,
                "gpu": "",
                "build": None,
                "final": final,
                "kind": "practice",
            }

        async def until_stopped() -> None:
            """Report the time held; done when the server says to stop."""
            while True:
                await asyncio.sleep(REPORT_EVERY_S)
                if await asyncio.to_thread(reporter.report, totals(False)) is False:
                    return

        lease = asyncio.create_task(until_stopped()) if reporter is not None else None

        async def from_engine() -> None:
            async for line in engine.stdout:
                m = json.loads(line)
                if m.get("type") == "failed":
                    return
                if m.get("type") == "listening":
                    # Before any sound: what they aren't told of isn't kept.
                    if recording is not None and recording.on:
                        await ws.send_text('{"type":"recorded"}')
                        recording.told()
                    elif recording is not None:
                        recording.trace.unlink(missing_ok=True)  # what's heard goes nowhere
                    ready.set()
                await ws.send_text(line.decode().rstrip("\n"))
                if recording is not None:
                    recording.event("out", m, samples)

        def to_engine(kind: bytes, body: bytes) -> None:
            engine.stdin.write(HEADER.pack(kind, len(body)) + body)

        try:
            first = await asyncio.wait_for(ws.receive(), START_WITHIN_S)
            if first["type"] == "websocket.disconnect":
                return
            start = read_start(first.get("text") or "")
            # An app from before there were recordings couldn't say it's being
            # recorded, so it never is.
            shows = start.pop("shows_recorded")
            url = stream_url or await beside()
            env = environment()
            if recordings is not None and claims.get("rec") is True and shows:
                try:
                    recording = Recording(recordings, listener, org, user, start)
                    env["AUTO_PRESENTER_FOLLOWER_TRACE"] = str(recording.trace)
                except Exception as exc:
                    log.warning("practice not recorded listener=%s: %s", listener, type(exc).__name__)
            engine = await asyncio.create_subprocess_exec(
                *command(),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                env=env,
            )
            # its own token, for as long as a listener can last: the person's
            # was checked just now
            own = tokens.mint(secret, LONGEST_S + 600, org=org, user=user, kind="practice")
            to_engine(b"J", json.dumps({"type": "start", "url": url, "token": own, **start}).encode())
            relay = asyncio.create_task(from_engine())
            waiting = asyncio.create_task(ready.wait())
            recv = asyncio.ensure_future(ws.receive())
            # What they send meanwhile is kept, but not that they've gone: a
            # start nobody waits for mustn't go on.
            early = []
            until = time.monotonic() + READY_WITHIN_S
            while not ready.is_set():
                left = until - time.monotonic()
                if left <= 0 or relay.done():
                    raise RuntimeError("the engine didn't start")
                await asyncio.wait({relay, waiting, recv}, timeout=left, return_when=asyncio.FIRST_COMPLETED)
                if recv.done():
                    msg = recv.result()
                    if msg["type"] == "websocket.disconnect":
                        return
                    if len(msg.get("bytes") or b"") > MAX_FRAME_BYTES or len(msg.get("text") or "") > MAX_LOG_CHARS or len(early) >= 64:
                        raise ValueError("too much before it was listening")
                    early.append(msg)
                    recv = asyncio.ensure_future(ws.receive())
            log.info("practice listening listener=%s after %.1f s", listener, time.monotonic() - opened)
            began = heard = louder = time.monotonic()
            messages = 0
            while True:
                if time.monotonic() - opened > LONGEST_S:
                    code = 4408
                    break
                if early:
                    msg = early.pop(0)
                else:
                    left = max(0.0, heard + IDLE_S - time.monotonic())
                    watched = {recv, relay} | ({lease} if lease else set())
                    done, _ = await asyncio.wait(watched, timeout=left, return_when=asyncio.FIRST_COMPLETED)
                    if lease in done:
                        code = 4402
                        break
                    if relay in done:
                        raise RuntimeError("the engine stopped")
                    if recv not in done:
                        code = IDLE_CODE
                        break
                    msg = recv.result()
                    if msg["type"] == "websocket.disconnect":
                        break
                    recv = asyncio.ensure_future(ws.receive())
                messages += 1
                if messages > MESSAGES_PER_S * (time.monotonic() - began) + MESSAGES_AHEAD:
                    raise ValueError("too many messages")
                if msg.get("text") is not None:
                    if len(msg["text"]) > MAX_LOG_CHARS:
                        raise ValueError("a message too long")
                    if msg["text"].startswith(LOG):
                        if recording is not None and recording.on:
                            for e in log_events(msg["text"]):
                                recording.event("log", e, samples)
                        continue
                    m = json.loads(msg["text"][:MAX_TEXT_CHARS])
                    if recording is not None and m.get("type") in ("here", "end"):
                        recording.event("in", m, samples)
                    if m.get("type") == "end":
                        break
                    if m.get("type") == "here":
                        item, slide = place(m["item"], m["slide"], start["songs"])
                        to_engine(b"J", json.dumps({"type": "here", "item": item, "slide": slide}).encode())
                        await engine.stdin.drain()
                        louder = time.monotonic()
                    continue
                data = msg.get("bytes") or b""
                if len(data) % 2 or len(data) > MAX_FRAME_BYTES:
                    raise ValueError("not 16-bit audio of at most 1 s")
                if data:
                    heard = time.monotonic()
                if loud(data):
                    louder = time.monotonic()
                elif time.monotonic() - louder > QUIET_S:
                    code = IDLE_CODE
                    break
                samples += len(data) // 2
                if samples / 16000 > FASTER_THAN * (time.monotonic() - began) + AHEAD_S:
                    raise ValueError("audio faster than real time")
                to_engine(b"A", data)
                if recording is not None:
                    recording.sound(data)
                await engine.stdin.drain()
        except (WebSocketDisconnect, asyncio.TimeoutError):
            pass  # they went away, or never began
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError) as exc:
            # the kind of mistake only: the message could hold their words
            log.warning("practice closed listener=%s: %s", listener, type(exc).__name__)
            code = 1008
        except (RuntimeError, ConnectionError) as exc:
            log.warning("practice failed listener=%s: %s", listener, exc)
            code = 1011
        finally:
            # One that never got to listen because of us isn't held against
            # their day: the app keeps trying, and each one counts.
            if reporter is not None and not (code == 1011 and not ready.is_set()):
                # its own thread, not awaited: a handler cancelled while
                # closing still sends it
                threading.Thread(target=reporter.report, args=(totals(True),), daemon=True).start()
            for task in (relay, recv, waiting, lease):
                if task is not None:
                    task.cancel()
            if engine is not None and engine.returncode is None:
                # it ends when its input does; not waiting on it past a moment,
                # nor at all while it's still loading
                try:
                    if not ready.is_set():
                        engine.kill()
                    engine.stdin.close()
                    await asyncio.wait_for(engine.wait(), 8.0)
                except (asyncio.TimeoutError, ConnectionError):
                    engine.kill()
                    await engine.wait()
                except asyncio.CancelledError:
                    engine.kill()
                    raise
                finally:
                    if recording is not None:
                        recording.close(code, samples)
            elif recording is not None:
                recording.close(code, samples)
            try:
                await ws.close(code=code)
            except Exception:
                pass  # already closed
            log.info(
                "practice closed listener=%s after %.0f s, %.0f s of audio (%d)",
                listener,
                time.monotonic() - opened,
                samples / 16000,
                code,
            )
