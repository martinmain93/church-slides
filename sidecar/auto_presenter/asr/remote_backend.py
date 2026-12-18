"""Speech from a streaming engine on a server (docs/roadmap/HOSTED_SPEECH.md, A).

The server runs the same streaming Qwen3-ASR engine as Apple silicon
(`asr.qwen_backend.QwenStreamer`) on a rented GPU; this end sends the room's
audio over one websocket and hands the words that come back to the session,
as `QwenStreamer` would. The server and its wire protocol: speech-server/
(README.md).

Nothing here waits on the network in the audio path: audio goes out through
a sender thread, words come in on a receiver thread, and the session's
thread only queues frames and drains words. A stream counts as up only while
the server keeps answering: it sends "alive" every second with how much
audio it has received, so a link that stalls, falls behind or goes quiet is
dropped within `SILENT_S` / `MAX_LAG_S`, the same as one that closes. While
no stream is up, the computer's own engine (`fallback`) listens, `RETRY_S`
after the server was last heard; reconnects back off, and a server that
refuses the token isn't asked again until the app has a new one. That also
covers the minute a cold GPU takes to wake.
"""

from __future__ import annotations

import json
import logging
import queue
import random
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Any

import numpy as np

from auto_presenter.asr.types import TranscriptEvent, Word
from auto_presenter.audio.types import AudioFrame

log = logging.getLogger(__name__)
# websockets logs the handshake's headers at DEBUG, the token's among them
logging.getLogger("websockets.client").setLevel(logging.INFO)

#: A pause longer than this starts a new stream (`qwen_backend.GAP_RESET_SECONDS`).
GAP_RESET_SECONDS = 0.5
#: Audio kept for the follower's side passes (`qwen_backend.SIDE_WINDOW_SECONDS`).
SIDE_WINDOW_SECONDS = 6.0
#: How long the server may take to wake (a cold GPU) before a connect fails.
CONNECT_TIMEOUT_S = 120.0
MAX_BACKOFF_S = 30.0
#: Seconds without the server before the computer's own engine takes over.
RETRY_S = 3.0
#: At most this much audio the server never answered goes to the computer's
#: own engine when it takes over, so it hears what the server missed (the
#: opening line, at a session start the server never joined).
BACKFILL_S = 10.0
#: A connected stream that hasn't heard from the server this long is dropped
#: (the server says "alive" every second while audio arrives).
SILENT_S = 3.0
#: A connected stream whose audio the server has received this far behind
#: the room is dropped: an uplink too slow for the audio (it needs about
#: 260 kbit/s).
MAX_LAG_S = 3.0
#: ...for at least this long: the audio held while connecting goes out at
#: once, and the server's next "alive" may still read it as behind.
BEHIND_FOR_S = 2.0
#: A stream up at least this long resets the reconnect backoff; a shorter
#: one (a server that accepts and drops) doubles it.
STABLE_S = 30.0
#: A stream is trusted, and the computer's own engine stops, once it has
#: been up this long.
SETTLE_S = 1.0
#: ...and this long after a stream that didn't last (a server that accepts
#: and drops), so the computer doesn't hand back and forth.
SETTLE_AFTER_DROP_S = 5.0
#: The server's engine this far behind the audio it has received (a step
#: hung, or failing) and the stream is dropped: receiving alone isn't
#: listening.
MAX_ENGINE_LAG_S = 8.0
#: No audio this long (the AI switched off) and the stream closes; the next
#: audio opens a new one.
IDLE_S = 30.0
#: The longest a closing stream waits for its last words.
FINISH_S = 3.0
#: Frames waiting to go out before the stream counts as stalled.
MAX_QUEUED = 100
#: How long a span-scoring request (`RemoteSpanScorer`) waits for the
#: server's answer before that pass is skipped: the follower scores every 2 s.
SCORE_TIMEOUT_S = 1.5
#: ...and one that sends audio of its own: the opening-line watch's priors,
#: every song's spans at once, once a session.
WARM_TIMEOUT_S = 10.0
#: A request still unanswered this long after it was sent is taken as lost.
UNANSWERED_GIVE_UP_S = 10.0
#: Close codes (and the handshake's HTTP 403) that mean "not with this
#: token": a bad or expired token, or the plan's allowance used up.
REFUSED_CODES = {4401, 4402}

_END = object()  # the sender's "say end, then stop"


class RemoteStreamingBackend:
    """`ASRBackend` whose words come from a speech server's websocket."""

    def __init__(
        self, url: str, token: Callable[[], str | None], *, whisper=None, fallback=None
    ) -> None:
        self.url = url.rstrip("/")
        self._token = token
        #: The computer's own windowed engine (Whisper on the processor), used
        #: while the server can't be reached.
        self.fallback = fallback
        #: The session's own Whisper, for the follower (as `QwenStreamingBackend.whisper`).
        self.whisper = whisper
        self.ready_info: dict[str, Any] = {}
        #: The next-line check's phones, when the follower runs it on the
        #: server: `(t_end, logits[T, P], server_ms)` per tick, on the
        #: receiver thread (`next_line.RemotePhones.push` queues them).
        self.on_phones: Callable[..., None] | None = None
        #: True while the computer's own engine is listening in the server's
        #: place (the streaming session's, for the operator's status pill).
        self.falling_back = False
        #: The last token the server refused: not tried again.
        self.refused_token: str | None = None
        #: The stream up now (`RemoteStreamer`), for `RemoteSpanScorer`.
        self.stream: _Stream | None = None
        #: Run the session's side pass (the follower's scoring) on a thread of
        #: its own, not the audio loop: set when the follower scores on the
        #: server, whose answer takes a round trip.
        self.offload_side_pass = False

    def name(self) -> str:
        return "remote-qwen3-asr"

    def token(self) -> str | None:
        """The token to connect with, or None (none yet, or the server
        refused it: the app renews it every few minutes)."""
        token = self._token()
        return token if token and token != self.refused_token else None

    def connect(self, token: str):
        from websockets.sync.client import connect

        # the token goes in a header, not the URL, so no log along the way keeps it
        ws = connect(
            f"{self.url}/stream",
            additional_headers={"Authorization": f"Bearer {token}"},
            open_timeout=CONNECT_TIMEOUT_S,
            max_size=2**22,
            compression=None,
        )
        ready = json.loads(ws.recv(timeout=CONNECT_TIMEOUT_S))
        if ready.get("type") != "ready":
            ws.close_socket()
            raise ConnectionError(f"unexpected first message {ready.get('type')!r}")
        self.ready_info = ready
        return ws

    def warm(self) -> None:
        """Warm the computer's own engines. The server isn't woken here: the
        first audio does that (nothing goes online before the AI listens)."""
        for engine in (self.fallback, self.whisper):
            if engine is not None and hasattr(engine, "warm"):
                engine.warm()

    def span_scorer(self) -> RemoteSpanScorer:
        """The follower's span scorer, run on the speech server."""
        return RemoteSpanScorer(self)

    def streamer(self, **kwargs: Any) -> RemoteStreamer:
        return RemoteStreamer(self, **kwargs)

    def transcribe(self, frames: Iterable[AudioFrame]) -> Iterator[TranscriptEvent]:
        return (e for e in self.streamer().transcribe(frames) if e.is_final)


def _refused(exc: Exception) -> bool:
    """Refused before the stream began: the handshake's 403, or a close
    straight after it."""
    response = getattr(exc, "response", None)  # websockets' InvalidStatus
    if getattr(response, "status_code", None) == 403:
        return True
    rcvd = getattr(exc, "rcvd", None)  # websockets' ConnectionClosed
    return getattr(rcvd, "code", None) in REFUSED_CODES


class _Stream:
    """One websocket, opened and fed by its own threads.

    Connecting can take a minute (a cold GPU), so it happens off the audio
    path: frames wait meanwhile, only the newest `PENDING_S` of them, and
    the stream starts at the oldest one kept. Nothing here blocks the
    caller: a stalled socket is shut from a thread of its own.
    """

    PENDING_S = 4.0

    def __init__(self, backend: RemoteStreamingBackend, words: queue.Queue, token: str) -> None:
        self.backend = backend
        self.words = words
        self.token = token
        self.closed = threading.Event()
        self.connected = threading.Event()
        #: when it connected, and when the server last said anything (monotonic)
        self.up_at = 0.0
        self.heard_at = 0.0
        #: the audio clock the server has received up to (its "alive"), and
        #: the newest frame handed to this stream
        self.acked_t: float | None = None
        self.sent_t = 0.0
        self._behind_since: float | None = None
        #: how far the server's engine has got (its "alive" `done`)
        self.done_t: float | None = None
        #: the server refused this token (a 403 at connect, or 4401/4402)
        self.refused = False
        self._lock = threading.Lock()
        self._pending: list[AudioFrame] = []
        self._abandoned = False
        self._out: queue.Queue = queue.Queue(maxsize=MAX_QUEUED)
        self.ws: Any = None
        #: The server scores spans (its "ready" says so); the span texts sent
        #: on this stream, by the index the server keeps them under; requests
        #: waiting for their "scores".
        self.scores_ok = False
        self._span_ids: dict[str, int] = {}
        self._next_id = 0
        self._waiting: dict[int, tuple[threading.Event, list]] = {}
        #: A request that timed out here but may still be scoring there:
        #: (its id, when it was sent). The server scores one at a time per
        #: stream, so another sent now would only come back "busy".
        self._unanswered: tuple[int, float] | None = None
        threading.Thread(target=self._run, daemon=True, name="speech-send").start()

    def _run(self) -> None:
        try:
            ws = self.backend.connect(self.token)
        except Exception as exc:
            self.refused = _refused(exc)
            log.warning("speech server unreachable: %s", type(exc).__name__ if self.refused else exc)
            self.closed.set()
            return
        self.scores_ok = bool(self.backend.ready_info.get("scores"))
        with self._lock:
            self.ws = ws
            pending, self._pending = self._pending, []
            self.up_at = self.heard_at = time.monotonic()
            self.connected.set()
        if self.closed.is_set():  # abandoned while connecting
            _close_socket(ws)
            return
        try:
            t0 = pending[0].t_start if pending else 0.0
            ws.send(
                json.dumps(
                    {"type": "start", "t0": t0, "phones": self.backend.on_phones is not None}
                )
            )
            for f in pending:
                ws.send(_pcm(f))
            threading.Thread(target=self._receiver, daemon=True, name="speech-recv").start()
            while True:
                try:
                    item = self._out.get(timeout=IDLE_S)
                except queue.Empty:
                    item = _END  # no audio for a while (the AI is off): free the server
                if item is None:
                    return
                if item is _END:
                    ws.send(json.dumps({"type": "end"}))
                    return
                ws.send(item)
        except Exception as exc:
            if not self.closed.is_set():
                log.warning("speech stream send failed: %s", exc)
            self.abandon()

    def _receiver(self) -> None:
        ws = self.ws
        try:
            for raw in ws:
                self.heard_at = time.monotonic()
                m = json.loads(raw)
                kind = m.get("type")
                if kind == "alive":
                    self.acked_t = float(m["t"])
                    if m.get("done") is not None:  # older servers don't say
                        self.done_t = float(m["done"])
                elif kind == "words":
                    self.words.put(m)
                elif kind == "phones" and (on := self.backend.on_phones) is not None:
                    on(float(m["t_end"]), _logits(m), m.get("ms"))
                elif kind == "scores":
                    with self._lock:
                        waiter = self._waiting.pop(int(m["id"]), None)
                        if self._unanswered and self._unanswered[0] == int(m["id"]):
                            self._unanswered = None
                    if waiter is not None:
                        waiter[1].append(m)
                        waiter[0].set()
        except Exception as exc:
            if not self.closed.is_set():
                log.warning("speech stream closed: %s", exc)
        finally:
            if getattr(ws, "close_code", None) in REFUSED_CODES:
                self.refused = True
                log.warning("speech server stopped the stream (%s)", ws.close_code)
            self.closed.set()
            self._put(None)  # the sender stops too
            with self._lock:
                waiting, self._waiting = self._waiting, {}
            for event, _ in waiting.values():
                event.set()  # nothing more will come

    def _put(self, item) -> bool:
        try:
            self._out.put_nowait(item)
            return True
        except queue.Full:
            return False

    def send(self, frame: AudioFrame) -> None:
        if self.sent_t and 1e-3 < frame.t_start - self.sent_t <= GAP_RESET_SECONDS:
            # a few frames dropped on the way: silence in their place, or the
            # server's clock (t0 + what it was sent) falls behind the room's
            gap = frame.t_start - self.sent_t
            self.send(AudioFrame(samples=np.zeros(int(round(gap * 16000)), np.float32),
                                 t_start=self.sent_t, t_end=frame.t_start))
        self.sent_t = frame.t_end
        with self._lock:
            if not self.connected.is_set():
                self._pending.append(frame)
                while self._pending and frame.t_end - self._pending[0].t_start > self.PENDING_S:
                    self._pending.pop(0)
                return
        if not self._put(_pcm(frame)):
            log.warning("speech stream stalled; dropping it")
            self.abandon()

    def score(
        self,
        spans: list[str],
        place_among: int | None,
        t_end: float | None,
        audio: np.ndarray | None,
        timeout: float | None = None,
    ) -> dict | None:
        """Ask the server to score `spans` against its audio up to `t_end` (or
        against `audio`, sent along), and wait for the answer: its "scores"
        message, or None (not connected, no scorer there, busy, too slow).
        Goes out in order with the audio, so the server has the window."""
        import base64

        timeout = SCORE_TIMEOUT_S if timeout is None else timeout
        if not self.connected.is_set() or self.closed.is_set() or not self.scores_ok:
            return None
        event = threading.Event()
        box: list = []
        with self._lock:
            if self._unanswered is not None:
                if time.monotonic() - self._unanswered[1] < UNANSWERED_GIVE_UP_S:
                    return {"error": "still scoring"}
                self._waiting.pop(self._unanswered[0], None)
                self._unanswered = None
            rid = self._next_id
            self._next_id += 1
            new = [s for s in dict.fromkeys(spans) if s not in self._span_ids]
            ids = dict(self._span_ids)
            for s in new:
                ids[s] = len(ids)
            msg: dict[str, Any] = {
                "type": "score",
                "id": rid,
                "add": new,
                "spans": [ids[s] for s in spans],
                "place_among": place_among,
            }
            if t_end is None:
                pcm = (np.clip(np.asarray(audio), -1.0, 1.0) * 32767.0).astype("<i2")
                msg["audio"] = base64.b64encode(pcm.tobytes()).decode()
            else:
                msg["t_end"] = round(t_end, 4)
            if not self._put(json.dumps(msg)):
                return None
            # only once it's on its way: the server numbers spans as they arrive
            self._span_ids = ids
            self._waiting[rid] = (event, box)
        if not event.wait(timeout) or not box:
            with self._lock:
                if rid in self._waiting:  # not answered yet: wait for it before the next
                    self._unanswered = (rid, time.monotonic() - timeout)
            return None
        return box[0]

    def healthy(self, now: float) -> bool:
        """Connected, and the server keeps up: heard from lately, and the
        audio it has received isn't far behind."""
        if not self.connected.is_set() or self.closed.is_set():
            return False
        if now - self.heard_at > SILENT_S:
            return False
        if self.done_t is not None and self.sent_t - self.done_t > MAX_ENGINE_LAG_S:
            return False
        if self.acked_t is None or self.sent_t - self.acked_t <= MAX_LAG_S:
            self._behind_since = None
            return True
        if self._behind_since is None:
            self._behind_since = now
        return now - self._behind_since < BEHIND_FOR_S

    def abandon(self) -> None:
        """Drop it now: its threads end and the socket shuts, off the caller's
        thread (a stalled send holds the socket's lock)."""
        self.closed.set()
        self._put(None)
        with self._lock:
            ws, first = self.ws, not self._abandoned
            self._abandoned = True
        if ws is not None and first:
            threading.Thread(target=_close_socket, args=(ws,), daemon=True).start()

    def finish(self, wait: bool = False) -> None:
        """Ask the server for the last words, then close: within `FINISH_S`
        at most. `wait`: block until then (the session's end); otherwise it
        happens in the background."""
        if not self.connected.is_set():
            self.abandon()
            return
        if not self._put(_END):
            self.abandon()
            return

        def close() -> None:
            self.closed.wait(FINISH_S)
            self.abandon()

        if wait:
            close()
        else:
            threading.Thread(target=close, daemon=True, name="speech-finish").start()


def _close_socket(ws) -> None:
    try:
        (getattr(ws, "close_socket", None) or ws.close)()
    except Exception:
        pass


def _logits(m: dict) -> np.ndarray:
    """A "phones" message's logits: base64 float16, `shape` [frames, phones]."""
    import base64

    raw = np.frombuffer(base64.b64decode(m["logits"]), dtype="<f2")
    return raw.reshape(m["shape"]).astype(np.float32)


def _pcm(frame: AudioFrame) -> bytes:
    return (np.clip(frame.samples, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


class _Local:
    """The computer's own engine on its own thread, fed frame by frame: a
    windowed one (Whisper), or one that streams its own words (Qwen on
    Apple silicon, `streamer`)."""

    def __init__(self, backend, words: queue.Queue, pass_timer) -> None:
        from auto_presenter.asr.streaming import SlidingWindowWrapper

        self._frames: queue.Queue = queue.Queue()
        self._stopped = False
        hooks = {"pass_timer": pass_timer} if pass_timer is not None else {}
        if hasattr(backend, "streamer"):
            self._wrapper = backend.streamer(emission_observer=self._emit(words), **hooks)
        else:
            self._wrapper = SlidingWindowWrapper(
                backend, emission_observer=self._emit(words), **hooks
            )
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _emit(self, words: queue.Queue):
        def emit(ev, at) -> None:
            if not self._stopped:  # once the server is back, its words alone
                words.put((ev, at))

        return emit

    def _run(self) -> None:
        def frames():
            while (f := self._frames.get()) is not None:
                yield f

        try:
            for _ in self._wrapper.transcribe(frames()):
                pass  # words reach the session through the emission observer
        except Exception:
            log.exception("the computer's own engine stopped")

    def send(self, frame: AudioFrame) -> None:
        self._frames.put(frame)

    def stop(self, wait: bool = False) -> None:
        self._stopped = not wait  # at the end, its last words still count
        self._frames.put(None)
        if wait:
            self._thread.join(10.0)


@dataclass
class RemoteStreamer:
    """Stands where `QwenStreamer` stands in `AudioSession`, with its hooks."""

    backend: RemoteStreamingBackend
    emission_observer: Callable[[TranscriptEvent, float], None] | None = None
    pass_timer: Callable[[], AbstractContextManager[object]] | None = None
    side_pass: Callable[[list[AudioFrame], float], None] | None = None
    side_pass_seconds: float = 2.0

    def name(self) -> str:
        return f"streaming({self.backend.name()})"

    #: True while the computer's own engine is listening in the server's place.
    falling_back: bool = False

    def transcribe(self, frames: Iterable[AudioFrame]) -> Iterator[TranscriptEvent]:
        words: queue.Queue = queue.Queue()
        stream: _Stream | None = None
        local: _Local | None = None
        #: when the server was last known good (a fresh start counts)
        last_up = time.monotonic()
        next_try = 0.0
        backoff = 0.0
        settle = SETTLE_S
        side: list[AudioFrame] = []
        recent: list[AudioFrame] = []  # the last BACKFILL_S of audio
        last_side_t = float("-inf")
        expected_t: float | None = None
        latest_t = 0.0
        ended = False
        offload: _SidePasses | None = None
        try:
            for frame in frames:
                if expected_t is not None and frame.t_start - expected_t > GAP_RESET_SECONDS:
                    # paused and resumed: a new stream, as on the Mac, and a fresh start
                    if stream is not None:
                        stream.finish()
                        stream = None
                    side, recent = [], []
                    last_up = time.monotonic()
                    yield from self._drain(words, latest_t)
                expected_t = latest_t = frame.t_end
                side.append(frame)
                while side and frame.t_end - side[0].t_start > SIDE_WINDOW_SECONDS:
                    side.pop(0)
                recent.append(frame)
                while recent and frame.t_end - recent[0].t_start > BACKFILL_S:
                    recent.pop(0)

                now = time.monotonic()
                if stream is not None and stream.connected.is_set() and not stream.healthy(now):
                    if not stream.closed.is_set():
                        log.warning("speech server not keeping up; dropping the stream")
                    stream.abandon()
                if stream is not None and stream.closed.is_set():
                    # never connected, dropped or refused: try again later
                    lived = now - stream.up_at if stream.connected.is_set() else 0.0
                    backoff = 0.0 if lived >= STABLE_S else min(MAX_BACKOFF_S, max(2.0, backoff * 2))
                    settle = SETTLE_S if lived >= STABLE_S else SETTLE_AFTER_DROP_S
                    if stream.connected.is_set():
                        # gone, not just quiet: the computer listens now (and hears
                        # back to the last word the server gave)
                        last_up = min(last_up, now - RETRY_S)
                    if stream.refused:
                        self.backend.refused_token = stream.token
                    stream = None
                    next_try = now + backoff * random.uniform(0.8, 1.2)
                if stream is None and now >= next_try:
                    if (token := self.backend.token()) is not None:
                        stream = _Stream(self.backend, words, token)
                    else:
                        next_try = now + 5.0  # no usable token yet: look again soon
                self.backend.stream = stream
                if stream is not None:
                    stream.send(frame)

                if stream is not None and stream.healthy(now) and now - stream.up_at >= settle:
                    last_up = stream.heard_at  # so a quiet server is covered RETRY_S after its last word
                    if local is not None:
                        log.info("speech server answering; the computer's own engine stops")
                        local.stop()
                        local = None
                elif local is None and self.backend.fallback is not None and now - last_up >= RETRY_S:
                    log.warning("speech server unavailable; the computer's own engine takes over")
                    local = _Local(self.backend.fallback, words, self.pass_timer)
                    # from the server's last word (or the start): what it never answered
                    since_t = frame.t_end - (now - last_up)
                    for f in recent[:-1]:
                        if f.t_end > since_t:
                            local.send(f)
                self.falling_back = local is not None
                self.backend.falling_back = self.falling_back
                if local is not None:
                    local.send(frame)

                if self.side_pass is not None and frame.t_end - last_side_t >= self.side_pass_seconds:
                    last_side_t = frame.t_end
                    if self.backend.offload_side_pass:
                        if offload is None:
                            offload = _SidePasses(self.side_pass)
                        offload.submit(list(side), frame.t_end)
                    else:
                        try:
                            self.side_pass(side, frame.t_end)
                        except Exception:
                            log.exception("side pass failed; transcription carries on")
                yield from self._drain(words, latest_t)
            ended = True
        finally:
            if offload is not None:
                offload.stop()
            self.backend.stream = None
            # also when the session stops mid-way (the generator is closed):
            # nothing may stay open on the server or here
            if stream is not None:
                stream.finish(wait=ended)
            if local is not None:
                local.stop(wait=ended)
            self.falling_back = self.backend.falling_back = False
        yield from self._drain(words, latest_t)

    def _drain(self, words: queue.Queue, now_t: float) -> Iterator[TranscriptEvent]:
        while True:
            try:
                m = words.get_nowait()
            except queue.Empty:
                return
            if isinstance(m, tuple):  # from the computer's own engine
                event, available_at = m
                if self.emission_observer is not None:
                    self.emission_observer(event, available_at)
                yield event
                continue
            out = [Word(text=w[0], t_start=w[1], t_end=w[2], confidence=w[3]) for w in m["words"]]
            if not out:
                continue
            event = TranscriptEvent(
                words=out,
                is_final=m["final"],
                segment_id=m["segment_id"],
                ends_segment=m["ends_segment"],
            )
            if self.emission_observer is not None:
                # when this end could first act: the audio clock as it arrived
                self.emission_observer(event, now_t)
            yield event


class _SidePasses:
    """The session's side pass on a thread of its own: the newest request
    only, so a slow answer skips a tick rather than building a queue, and the
    audio loop never waits on the network."""

    def __init__(self, side_pass: Callable[[list[AudioFrame], float], None]) -> None:
        self._side_pass = side_pass
        self._cv = threading.Condition()
        self._next: tuple[list[AudioFrame], float] | None = None
        self._stopped = False
        self._thread = threading.Thread(target=self._run, daemon=True, name="side-pass")
        self._thread.start()

    def submit(self, frames: list[AudioFrame], t_end: float) -> None:
        with self._cv:
            self._next = (frames, t_end)
            self._cv.notify()

    def stop(self) -> None:
        with self._cv:
            self._stopped = True
            self._cv.notify()

    def _run(self) -> None:
        while True:
            with self._cv:
                while self._next is None and not self._stopped:
                    self._cv.wait()
                if self._stopped:
                    return
                frames, t_end = self._next
                self._next = None
            try:
                self._side_pass(frames, t_end)
            except Exception:
                log.exception("side pass failed; transcription carries on")


class RemoteSpanScorer:
    """The score follower's span scorer on the speech server
    (`follower.scorer.Scorer`): Whisper small.en on its GPU, the same model
    Apple silicon scores with, for computers that can't score themselves.
    The server has the room's audio already, so a pass sends only the spans
    (each text once per stream) and the window's end on the audio clock.
    No stream, or no answer in time: that pass is skipped (None), and the
    follower goes on with words and chords."""

    repo = "speech-server/whisper-small.en"

    #: a line in the log every this many skipped passes, with why
    SKIP_REPORT_EVERY = 25

    def __init__(self, backend: RemoteStreamingBackend) -> None:
        self.backend = backend
        self.skips: Counter[str] = Counter()

    def _skip(self, why: str) -> None:
        self.skips[why] += 1
        if self.skips.total() % self.SKIP_REPORT_EVERY == 0:
            log.info("server scoring skipped %d passes: %s", self.skips.total(), dict(self.skips))

    def score(
        self,
        audio_16k: np.ndarray,
        spans: list[str],
        place_among: int | None = None,
        t_end: float | None = None,
    ):
        from auto_presenter.follower.scorer import ScoreResult

        stream = self.backend.stream
        if not spans:
            return None
        if stream is None:
            self._skip("no stream")
            return None
        started = time.monotonic()
        if t_end is not None:
            m = stream.score(spans, place_among, t_end, None)
        else:  # audio of its own (the openings' priors): rare, and many spans
            m = stream.score(spans, place_among, None, audio_16k, timeout=WARM_TIMEOUT_S)
        if m is None:
            self._skip("no answer")
            return None
        if m.get("error") or len(m.get("scores") or ()) != len(spans):
            self._skip(str(m.get("error") or "short"))
            return None
        total = time.monotonic() - started
        return ScoreResult(
            np.asarray(m["scores"], np.float32),
            int(m["best"]),
            float(m["place_s"]),
            {"total": total, "server": float(m.get("ms") or 0.0) / 1000.0},
        )
